// Les demandes de la console de l'opérateur, côté worker : le modèle choisi, la relance des
// analyses, et la qualité mesurée sur les réunions qui ont un corrigé. L'API écrit les demandes
// dans des fichiers du volume partagé ; elle n'a aucune porte vers la base pour cela (règle 1).
// Un outil de démo, pour mesurer ce que rapporte un modèle plus grand.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { errorCode, log } from '../shared/log.ts';
import { modelProfile } from '../shared/models.ts';
import { corrigeSchema, evalCounts, type Corrige, type EvalCounts } from './eval-compare.ts';
import { MISTRAL_SETTINGS } from './extractor.ts';
import type { ModelSettings } from './prepare.ts';
import type { ValidExtraction } from './validate.ts';

/** Les réunions qui servent à mesurer (cadrage, point 8), comme `npm run eval`. */
export const EVAL_MEETINGS = ['m-003', 'm-010', 'm-011'];

const choiceSchema = z.object({ model: z.string() });

/** Les réglages d'un modèle du catalogue. Le modèle de départ garde exactement les siens. */
export function settingsFor(model: string): ModelSettings {
  const profile = modelProfile(model);
  if (profile === undefined || model === MISTRAL_SETTINGS.model) return MISTRAL_SETTINGS;
  return { ...MISTRAL_SETTINGS, model: profile.id, reasoningEffort: profile.reasoning_effort };
}

/** Le modèle choisi dans la console. Sans choix lisible, le modèle de départ. */
export function readModelChoice(file: string): ModelSettings {
  if (!file) return MISTRAL_SETTINGS;
  try {
    const choice = choiceSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    return settingsFor(choice.model);
  } catch {
    return MISTRAL_SETTINGS;
  }
}

/**
 * « Relancer l'analyse » : une nouvelle analyse pour chaque réunion qui n'en a pas déjà une en
 * attente ou en cours, puis la demande est effacée. La nouvelle extraction remplace les lignes
 * du modèle et garde celles des personnes (règle 8). Renvoie le nombre d'analyses demandées.
 */
export async function relaunchIfRequested(sql: Sql, file: string): Promise<number> {
  if (!file || !existsSync(file)) return 0;
  // L'index unique « une analyse active par réunion » écarte les doublons, même entre deux workers
  const created = await sql`
    INSERT INTO job (org_id, meeting_id)
    SELECT org_id, id FROM meeting ORDER BY id
    ON CONFLICT (meeting_id) WHERE status IN ('pending', 'running') DO NOTHING`;
  rmSync(file, { force: true });
  log.info({ event: 'relance_demandee', count: created.count });
  return created.count;
}

/** Mesure une réunion contre son corrigé, si elle en a un. Les corrigés sont lus une fois. */
export function createScorer(attenduDir: string): (meetingId: string, extraction: ValidExtraction) => EvalCounts | null {
  const corriges = new Map<string, Corrige>();
  for (const meetingId of EVAL_MEETINGS) {
    try {
      const corrige = corrigeSchema.parse(JSON.parse(readFileSync(join(attenduDir, `${meetingId}.json`), 'utf8')));
      if (corrige.meeting_id === meetingId) corriges.set(meetingId, corrige);
    } catch (error) {
      log.warn({ event: 'corrige_illisible', meeting_id: meetingId, code: errorCode(error) });
    }
  }
  return (meetingId, extraction) => {
    const corrige = corriges.get(meetingId);
    return corrige === undefined ? null : evalCounts(corrige, extraction);
  };
}
