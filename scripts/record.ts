// npm run record : appelle le vrai Mistral, PAYANT, et enregistre la réponse de chaque réunion
// de data/ dans fixtures/mistral/. Sans clé, le worker relit ensuite ces fichiers.
// À lancer seulement avec l'accord écrit du responsable du projet (CLAUDE.md).
//
//   npm run record                 toutes les réunions qui ne sont pas à jour
//   npm run record -- m-001 m-007  seulement celles-ci
//
// Une réunion dont la réponse enregistrée a déjà la même empreinte d'entrée n'est pas rappelée.
// La sortie ne montre que des identifiants, des durées et des compteurs de tokens (règle 10).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadContextsFromData } from '../worker/context.ts';
import {
  MISTRAL_SETTINGS, MistralExtractor, RECORDINGS_DIR, recordedResponseSchema, TruncatedResponse, type RecordedResponse,
} from '../worker/extractor.ts';
import { JobError } from '../worker/jobs.ts';
import { prepare } from '../worker/prepare.ts';
import { parseResponse } from '../worker/validate.ts';

const root = resolve(import.meta.dirname, '..');
const dataDir = join(root, 'data');
const outDir = join(root, RECORDINGS_DIR);

const key = process.env.MISTRAL_API_KEY?.trim();
if (!key) {
  console.error('MISTRAL_API_KEY manque : rien n’est appelé. Mettez la clé dans .env (jamais dans Git).');
  process.exit(1);
}

const wanted = process.argv.slice(2);
const contexts = loadContextsFromData(dataDir).filter((c) => wanted.length === 0 || wanted.includes(c.meetingId));
const unknown = wanted.filter((id) => !contexts.some((c) => c.meetingId === id));
if (unknown.length > 0) {
  console.error(`Réunions inconnues : ${unknown.join(', ')}`);
  process.exit(1);
}

function existing(meetingId: string): RecordedResponse | null {
  try {
    return recordedResponseSchema.parse(JSON.parse(readFileSync(join(outDir, `${meetingId}.json`), 'utf8')));
  } catch {
    return null;
  }
}

mkdirSync(outDir, { recursive: true });
const extractor = new MistralExtractor(key);
let totalIn = 0;
let totalOut = 0;
let failures = 0;

for (const context of contexts) {
  const input = prepare(context, MISTRAL_SETTINGS);
  const previous = existing(context.meetingId);
  if (previous && previous.input_hash === input.inputHash) {
    console.log(`${context.meetingId} : déjà à jour, pas d’appel`);
    continue;
  }
  // Comme le worker : une seule relance si tout le JSON est invalide
  let saved = false;
  for (let call = 1; call <= 2 && !saved; call++) {
    const started = Date.now();
    try {
      const response = await extractor.extract(context.meetingId, input);
      const durationMs = Date.now() - started;
      totalIn += response.tokensIn ?? 0;
      totalOut += response.tokensOut ?? 0;
      const tokens = `${response.tokensIn ?? '?'} tokens en entrée, ${response.tokensOut ?? '?'} en sortie, ${durationMs} ms`;
      if (!parseResponse(response.raw)) {
        console.log(`${context.meetingId} : réponse illisible (${tokens})`);
        continue;
      }
      const recorded: RecordedResponse = {
        meeting_id: context.meetingId,
        model: input.settings.model,
        prompt_version: input.promptVersion,
        input_hash: input.inputHash,
        recorded_at: new Date().toISOString(),
        tokens_in: response.tokensIn,
        tokens_out: response.tokensOut,
        duration_ms: durationMs,
        raw_response: response.raw,
      };
      writeFileSync(join(outDir, `${context.meetingId}.json`), JSON.stringify(recorded, null, 2) + '\n');
      console.log(`${context.meetingId} : enregistrée (${tokens})`);
      saved = true;
    } catch (error) {
      if (error instanceof TruncatedResponse) {
        // Payée quand même : on la compte, et on la garde hors du dépôt pour comprendre la coupure
        totalIn += error.tokensIn ?? 0;
        totalOut += error.tokensOut ?? 0;
        const kept = join(tmpdir(), `releve-${context.meetingId}-tronquee.txt`);
        writeFileSync(kept, error.raw);
        console.log(`${context.meetingId} : échec reponse_tronquee (${error.tokensIn ?? '?'} tokens en entrée, `
          + `${error.tokensOut ?? '?'} en sortie, texte reçu dans ${kept})`);
        break;
      }
      const code = error instanceof JobError ? error.code : 'erreur';
      console.log(`${context.meetingId} : échec ${code}`);
      break;
    }
  }
  if (!saved) failures++;
}

console.log(`Total : ${totalIn} tokens en entrée, ${totalOut} en sortie, ${failures} échec(s).`);
process.exit(failures > 0 ? 1 : 0);
