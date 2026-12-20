// Ce que la console de l'opérateur lit, hors de la base : l'instantané du worker, les réponses
// enregistrées (pour la durée de l'appel d'origine) et le dernier rapport de `npm run eval`.
// On n'en garde que des chiffres : jamais la réponse du modèle, jamais un titre.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { opsSnapshotSchema, type OpsSnapshot } from '../../shared/ops-snapshot.ts';

/** L'instantané, ou null s'il manque ou ne se lit pas : la console le dit au lieu d'inventer. */
export function loadSnapshot(file: string): OpsSnapshot | null {
  try {
    return opsSnapshotSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

const recordingSchema = z.object({
  meeting_id: z.string(),
  model: z.string(),
  prompt_version: z.string(),
  duration_ms: z.number().int(),
});

export type Recording = z.infer<typeof recordingSchema>;

/** Durée de l'appel à Mistral qui a produit chaque réponse enregistrée, par réunion. */
export function loadRecordings(dir: string): Map<string, Recording> {
  const recordings = new Map<string, Recording>();
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => /^m-\d+\.json$/.test(f));
  } catch {
    return recordings;
  }
  for (const file of files) {
    const parsed = recordingSchema.safeParse(JSON.parse(readFileSync(join(dir, file), 'utf8')));
    if (parsed.success) recordings.set(parsed.data.meeting_id, parsed.data);
  }
  return recordings;
}

export type EvalScore = { precision: number; recall: number; dues_ok: number; dues_total: number };
export type EvalSummary = EvalScore & {
  report: string;
  measured_at: string;
  model: string;
  prompt_version: string;
  meetings: Record<string, EvalScore>;
};

const ROW = /^\| (m-\d+|\*\*Total\*\*) \| \d+ \| \d+ \| \d+ \| [^|]+ \| (\d+) % \| (\d+) % \| (\d+) \/ (\d+) \|$/;

/** Le résumé du dernier rapport (eval/resultats/, nommé par sa date) : précision, rappel, échéances. */
export function loadEvalSummary(dir: string): EvalSummary | null {
  let report: string | undefined;
  try {
    report = readdirSync(dir).filter((f) => f.endsWith('.md')).sort().at(-1);
  } catch {
    return null;
  }
  if (report === undefined) return null;
  const text = readFileSync(join(dir, report), 'utf8');
  const when = /^# Évaluation du (\d{4}-\d{2}-\d{2}) à (\d{2}:\d{2})/m.exec(text);
  const model = /^- Modèle : ([^,]+), prompt ([^,]+),/m.exec(text);
  if (when === null || model === null) return null;
  const meetings: Record<string, EvalScore> = {};
  let total: EvalScore | null = null;
  for (const line of text.split('\n')) {
    const row = ROW.exec(line.trim());
    if (row === null) continue;
    const score = { precision: Number(row[2]), recall: Number(row[3]), dues_ok: Number(row[4]), dues_total: Number(row[5]) };
    if (row[1] === '**Total**') total = score;
    else meetings[row[1]!] = score;
  }
  if (total === null) return null;
  return {
    ...total,
    report,
    measured_at: `${when[1]}T${when[2]}:00Z`,
    model: model[1]!.trim(),
    prompt_version: model[2]!.trim(),
    meetings,
  };
}
