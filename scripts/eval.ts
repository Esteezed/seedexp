// npm run eval : qualité de l'extraction sur m-003, m-010 et m-011, contre eval/attendu/.
//
//   npm run eval                     avec MISTRAL_API_KEY : appelle Mistral, PAYANT, avec l'accord
//                                    écrit du responsable du projet (CLAUDE.md) ;
//                                    sans clé : relit les réponses enregistrées (fixtures/mistral/)
//   npm run eval -- --enregistrees   relit les réponses enregistrées même si une clé est là
//
// La réponse passe par la même préparation et la même validation que dans le worker, puis les
// éléments de tous les sujets sont mis à plat et comparés au corrigé (scripts/eval-compare.ts).
// Le rapport, daté, avec le modèle et la version du prompt, est affiché puis écrit dans
// eval/resultats/. Il cite les titres : c'est son rôle, et il ne sert qu'à mesurer, pas à
// ajuster le prompt. Ce n'est pas un journal de l'application.
// L'évaluation ne bloque jamais un commit : elle ne fait pas partie de npm run check.
// Un corrigé ou une réponse qui manque est signalé, et le code de sortie vaut 1.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { loadContextsFromData, type MeetingContext } from '../worker/context.ts';
import {
  MISTRAL_SETTINGS, MistralExtractor, RECORDINGS_DIR, recordedResponseSchema, type RecordedResponse,
} from '../worker/extractor.ts';
import { JobError } from '../worker/jobs.ts';
import { prepare, type PreparedInput } from '../worker/prepare.ts';
import { PROMPT_VERSION } from '../worker/prompt.ts';
import { parseResponse, validateExtraction, type Envelope } from '../worker/validate.ts';
import {
  compareMeeting, corrigeSchema, flattenItems, ownerText, summarize,
  type Corrige, type Counts, type ExpectedItem, type MeetingComparison,
} from './eval-compare.ts';

/** Les trois réunions qui servent à mesurer (cadrage, point 8). */
const EVAL_MEETINGS = ['m-003', 'm-010', 'm-011'];

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const unknownArgs = args.filter((a) => a !== '--enregistrees');
if (unknownArgs.length > 0) {
  console.error(`Option inconnue : ${unknownArgs.join(' ')}. Seule option : --enregistrees`);
  process.exit(1);
}
const key = args.includes('--enregistrees') ? undefined : process.env.MISTRAL_API_KEY?.trim() || undefined;
const source = key ? 'mistral' : 'enregistrees';

type Obtained = { raw: string; tokensIn: number | null; tokensOut: number | null; note: string | null };
type MeetingRun =
  | { meetingId: string; problem: string }
  | {
    meetingId: string; problem: null; corrige: Corrige; comparison: MeetingComparison; response: Obtained;
    dropped: number; datesRemoved: number;
  };

function readCorrige(meetingId: string): Corrige | string {
  let text: string;
  try {
    text = readFileSync(join(root, 'eval', 'attendu', `${meetingId}.json`), 'utf8');
  } catch {
    return 'corrigé manquant dans eval/attendu/';
  }
  const parsed = corrigeSchema.safeParse(JSON.parse(text));
  if (!parsed.success) return 'corrigé illisible';
  if (parsed.data.meeting_id !== meetingId) return 'le corrigé porte un autre identifiant de réunion';
  return parsed.data;
}

/** Sans clé : la réponse enregistrée, à condition qu'elle vienne du même modèle et du même prompt. */
function readRecorded(meetingId: string, input: PreparedInput): Obtained | string {
  let recorded: RecordedResponse;
  try {
    recorded = recordedResponseSchema.parse(
      JSON.parse(readFileSync(join(root, RECORDINGS_DIR, `${meetingId}.json`), 'utf8')),
    );
  } catch {
    return `réponse enregistrée absente de ${RECORDINGS_DIR}/`;
  }
  if (recorded.model !== input.settings.model || recorded.prompt_version !== input.promptVersion) {
    return `réponse enregistrée périmée (${recorded.model}, prompt ${recorded.prompt_version})`;
  }
  const note = recorded.input_hash === input.inputHash
    ? null
    : 'entrée différente de celle de l’enregistrement (réglages ou glossaire)';
  return { raw: recorded.raw_response, tokensIn: recorded.tokens_in, tokensOut: recorded.tokens_out, note };
}

/** Avec une clé : un appel, et une seule relance si tout le JSON est invalide, comme le worker. */
async function callMistral(extractor: MistralExtractor, meetingId: string, input: PreparedInput): Promise<Obtained | string> {
  let tokensIn = 0;
  let tokensOut = 0;
  for (let call = 1; call <= 2; call++) {
    try {
      const response = await extractor.extract(meetingId, input);
      tokensIn += response.tokensIn ?? 0;
      tokensOut += response.tokensOut ?? 0;
      if (parseResponse(response.raw)) {
        return { raw: response.raw, tokensIn, tokensOut, note: call === 2 ? 'réponse obtenue à la relance' : null };
      }
    } catch (error) {
      return `échec ${error instanceof JobError ? error.code : 'erreur'}`;
    }
  }
  return 'réponse invalide deux fois';
}

async function run(context: MeetingContext | undefined, meetingId: string, extractor: MistralExtractor | null): Promise<MeetingRun> {
  const corrige = readCorrige(meetingId);
  if (typeof corrige === 'string') return { meetingId, problem: corrige };
  if (!context) return { meetingId, problem: 'réunion absente de data/' };
  const input = prepare(context, MISTRAL_SETTINGS);
  const response = extractor ? await callMistral(extractor, meetingId, input) : readRecorded(meetingId, input);
  if (typeof response === 'string') return { meetingId, problem: response };
  const envelope: Envelope | null = parseResponse(response.raw);
  if (!envelope) return { meetingId, problem: 'réponse illisible' };
  const extraction = validateExtraction(envelope, context, input.glossary);
  const comparison = compareMeeting(corrige, flattenItems(extraction));
  const { dropped, datesRemoved } = extraction.counts;
  return { meetingId, problem: null, corrige, comparison, response, dropped, datesRemoved };
}

// --- Rapport (Markdown, lisible dans le terminal comme dans Git) ---

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const percent = (value: number | null) => (value === null ? '-' : `${Math.round(value * 100)} %`);
const linesOf = (list: number[]) => `lignes ${list.join(', ')}`;
const kindLabel = { action: 'Action', decision: 'Décision' } as const;

function expectedOwner(e: ExpectedItem): string {
  if (e.kind === 'decision') return '';
  if (e.state === 'to_clarify') return `, à clarifier entre ${[...(e.owner_candidates ?? [])].sort().join(', ')}`;
  return `, ${e.owner ?? 'personne'}`;
}

function dueStats(comparison: MeetingComparison): { ok: number; total: number } {
  const checked = comparison.found.filter((f) => f.dueOk !== null);
  return { ok: checked.filter((f) => f.dueOk).length, total: checked.length };
}

function countsRow(name: string, counts: Counts, optional: string, due: { ok: number; total: number }): string {
  return `| ${name} | ${counts.found} | ${counts.missed} | ${counts.extra} | ${optional} | `
    + `${percent(counts.precision)} | ${percent(counts.recall)} | ${due.total === 0 ? '-' : `${due.ok} / ${due.total}`} |`;
}

function render(runs: MeetingRun[], startedAt: Date): string {
  const ok = runs.filter((r): r is Extract<MeetingRun, { problem: null }> => r.problem === null);
  const out: string[] = [];
  out.push(`# Évaluation du ${startedAt.toISOString().slice(0, 16).replace('T', ' à ')} (UTC)`, '');
  out.push(`- Modèle : ${MISTRAL_SETTINGS.model}, prompt ${PROMPT_VERSION}, température ${MISTRAL_SETTINGS.temperature}, `
    + `limite de sortie ${MISTRAL_SETTINGS.maxTokens} tokens`);
  out.push(`- Réponses : ${source === 'mistral' ? 'appel à Mistral' : `enregistrées (${RECORDINGS_DIR}/)`}`);
  out.push('- Comparaison par type, responsable et lignes communes. Un élément optional ne compte ni comme oubli ni comme erreur.');
  out.push('');

  const problems = runs.filter((r) => r.problem !== null);
  if (problems.length > 0) {
    out.push('## À régler', '');
    for (const r of problems) out.push(`- **${r.meetingId}** : ${r.problem}. Cette réunion n’est pas comptée.`);
    out.push('');
  }

  out.push('## Résumé', '');
  out.push('| Réunion | Trouvés | Oubliés | En trop | Optional trouvés | Précision | Rappel | Échéances justes |');
  out.push('|---|---|---|---|---|---|---|---|');
  for (const r of ok) {
    const c = r.comparison;
    const optionalTotal = c.optionalFound.length + c.optionalMissed.length;
    out.push(countsRow(r.meetingId, c.counts, `${c.optionalFound.length} / ${optionalTotal}`, dueStats(c)));
  }
  const due = ok.map((r) => dueStats(r.comparison)).reduce((a, b) => ({ ok: a.ok + b.ok, total: a.total + b.total }), { ok: 0, total: 0 });
  const optFound = ok.reduce((n, r) => n + r.comparison.optionalFound.length, 0);
  const optTotal = ok.reduce((n, r) => n + r.comparison.optionalFound.length + r.comparison.optionalMissed.length, 0);
  out.push(countsRow('**Total**', summarize(ok.map((r) => r.comparison)), `${optFound} / ${optTotal}`, due));
  out.push('');
  out.push('Précision : part des éléments extraits qui sont attendus. Rappel : part des éléments attendus qui sont trouvés.');
  out.push('');

  for (const r of ok) {
    const c = r.comparison;
    out.push(`## ${r.meetingId}${r.corrige.title ? ` : ${cell(r.corrige.title)}` : ''}`, '');
    const tokens = `${r.response.tokensIn ?? '?'} tokens en entrée, ${r.response.tokensOut ?? '?'} en sortie`;
    out.push(`${tokens}. Retirés par la validation : ${r.dropped} morceau(x) de réponse invalide(s) (élément, sujet, voix, terme...), `
      + `${r.datesRemoved} échéance(s).`
      + `${r.response.note ? ` Note : ${r.response.note}.` : ''}`, '');

    out.push(`**Trouvés (${c.found.length})**`, '');
    for (const f of c.found) {
      const dueNote = f.dueOk === false ? ` Échéance attendue ${f.expected.due ?? 'aucune'}, trouvée ${f.extracted.dueDate ?? 'aucune'}.` : '';
      out.push(`- ${kindLabel[f.expected.kind]}${expectedOwner(f.expected)} : « ${cell(f.expected.title)} », `
        + `extrait comme « ${cell(f.extracted.title)} » (${linesOf(f.commonLines)} en commun).${dueNote}`);
    }
    if (c.found.length === 0) out.push('- aucun');
    out.push('');

    out.push(`**Oubliés (${c.missed.length})**`, '');
    for (const m of c.missed) {
      out.push(`- ${kindLabel[m.expected.kind]}${expectedOwner(m.expected)} : « ${cell(m.expected.title)} » `
        + `(${linesOf(m.expected.evidence)}). ${m.reason}.`);
    }
    if (c.missed.length === 0) out.push('- aucun');
    out.push('');

    out.push(`**En trop (${c.extra.length})**`, '');
    for (const x of c.extra) {
      const owner = x.extracted.kind === 'action' ? `, ${ownerText(x.extracted)}` : '';
      const named = x.probable.length > 0 ? ` Erreur probable : ${x.probable.map(cell).join(' ; ')}.` : '';
      out.push(`- ${kindLabel[x.extracted.kind]}${owner} : « ${cell(x.extracted.title)} » (${linesOf(x.extracted.evidence)}).${named}`);
    }
    if (c.extra.length === 0) out.push('- aucun');
    out.push('');

    if (c.optionalFound.length + c.optionalMissed.length > 0) {
      out.push(`**Optional (${c.optionalFound.length} trouvé(s) sur ${c.optionalFound.length + c.optionalMissed.length})**`, '');
      for (const o of c.optionalFound) out.push(`- trouvé : « ${cell(o.expected.title)} », extrait comme « ${cell(o.extracted.title)} »`);
      for (const o of c.optionalMissed) out.push(`- non trouvé : « ${cell(o.title)} » (${linesOf(o.evidence)})`);
      out.push('');
    }
  }
  return out.join('\n');
}

// --- Lancement ---

const startedAt = new Date();
const contexts = new Map(loadContextsFromData(join(root, 'data')).map((c) => [c.meetingId, c]));
const extractor = key ? new MistralExtractor(key) : null;
const runs: MeetingRun[] = [];
for (const meetingId of EVAL_MEETINGS) runs.push(await run(contexts.get(meetingId), meetingId, extractor));

const report = render(runs, startedAt);
const outDir = join(root, 'eval', 'resultats');
mkdirSync(outDir, { recursive: true });
const stamp = startedAt.toISOString().slice(0, 16).replace(':', '-');
const file = join(outDir, `${stamp}_${MISTRAL_SETTINGS.model}_prompt-${PROMPT_VERSION}_${source}.md`);
writeFileSync(file, report + '\n');
console.log(report);
console.log(`Rapport écrit dans ${relative(root, file)}`);
process.exit(runs.some((r) => r.problem !== null) ? 1 : 0);
