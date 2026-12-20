// Une analyse, du job pris au compte rendu enregistré :
// préparer (code), appeler le modèle (LLM) ou reprendre la réponse gardée, valider (code),
// enregistrer (code). Les logs ne contiennent que des identifiants, durées, compteurs et codes.
import type { Sql } from 'postgres';
import { errorCode, log } from '../shared/log.ts';
import { loadContextFromDb } from './context.ts';
import type { EvalCounts } from './eval-compare.ts';
import type { Extractor } from './extractor.ts';
import {
  claimJob, DEFAULT_TIMINGS, failJob, JobError, LeaseLost, recoverStaleJobs, renewLease, setStage,
  type JobTimings, type Lease,
} from './jobs.ts';
import { prepare, type ModelSettings, type PreparedInput } from './prepare.ts';
import { saveExtraction } from './save.ts';
import { parseResponse, validateExtraction, type Envelope, type ValidExtraction } from './validate.ts';

export type WorkerDeps = {
  sql: Sql;
  extractor: Extractor;
  /** SIMULATE_FAILURE : réunions dont la première analyse échoue, pour montrer « Échec » et « Réessayer ». */
  simulateFailure: ReadonlySet<string>;
  timings: JobTimings;
  /** Fréquence de renouvellement du bail pendant le travail. */
  heartbeatMs: number;
  /** Réglages de l'appel, relus à chaque analyse : le modèle choisi dans la console. Par défaut, ceux de l'extracteur. */
  settings?: () => ModelSettings;
  /** Qualité contre le corrigé, pour les réunions qui en ont un (console de l'opérateur). */
  scoreMeeting?: (meetingId: string, extraction: ValidExtraction) => EvalCounts | null;
};

export const defaultDeps = (sql: Sql, extractor: Extractor): WorkerDeps => ({
  sql, extractor, simulateFailure: new Set(), timings: DEFAULT_TIMINGS, heartbeatMs: 30_000,
});

type Obtained = {
  envelope: Envelope;
  source: 'mistral' | 'replay' | 'stored';
  tokensIn: number | null;
  tokensOut: number | null;
};

const addTokens = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));

/**
 * La réponse du modèle pour cette entrée. Déjà gardée pour exactement la même entrée
 * (même empreinte) : aucun nouvel appel. Sinon un appel, et une seule relance si tout
 * le JSON est invalide. Seule une réponse lisible est gardée.
 */
async function obtainResponse(deps: WorkerDeps, lease: Lease, input: PreparedInput, signal: AbortSignal): Promise<Obtained> {
  const [stored] = await deps.sql<{ raw_response: string; tokens_in: number | null; tokens_out: number | null }[]>`
    SELECT raw_response, tokens_in, tokens_out FROM extraction
    WHERE meeting_id = ${lease.meetingId} AND input_hash = ${input.inputHash}
    ORDER BY id DESC LIMIT 1`;
  const storedEnvelope = stored ? parseResponse(stored.raw_response) : null;
  if (stored && storedEnvelope) {
    return { envelope: storedEnvelope, source: 'stored', tokensIn: stored.tokens_in, tokensOut: stored.tokens_out };
  }

  let tokensIn: number | null = null;
  let tokensOut: number | null = null;
  for (let call = 1; call <= 2; call++) {
    const started = Date.now();
    const response = await deps.extractor.extract(lease.meetingId, input, signal);
    const durationMs = Date.now() - started;
    tokensIn = addTokens(tokensIn, response.tokensIn);
    tokensOut = addTokens(tokensOut, response.tokensOut);
    const envelope = parseResponse(response.raw);
    log.info({
      event: 'modele_reponse', job_id: lease.id, meeting_id: lease.meetingId, duration_ms: durationMs,
      tokens_in: response.tokensIn ?? undefined, tokens_out: response.tokensOut ?? undefined,
      code: envelope ? deps.extractor.source : 'json_invalide',
    });
    if (envelope) {
      await deps.sql`
        INSERT INTO extraction (org_id, meeting_id, job_id, input_hash, model, prompt_version, raw_response,
                                tokens_in, tokens_out, duration_ms)
        VALUES (${lease.orgId}, ${lease.meetingId}, ${lease.id}, ${input.inputHash}, ${input.settings.model},
                ${input.promptVersion}, ${response.raw}, ${response.tokensIn}, ${response.tokensOut}, ${durationMs})`;
      return { envelope, source: deps.extractor.source, tokensIn, tokensOut };
    }
  }
  // Deux réponses illisibles pour la même entrée : une troisième le serait sans doute aussi
  throw new JobError('reponse_invalide', false);
}

async function isFirstJob(sql: Sql, lease: Lease): Promise<boolean> {
  const [row] = await sql<[{ first: number }]>`SELECT min(id) AS first FROM job WHERE meeting_id = ${lease.meetingId}`;
  return row.first === lease.id;
}

export type RunOutcome = 'done' | 'pending' | 'failed' | 'lost';

export async function runJob(deps: WorkerDeps, lease: Lease): Promise<RunOutcome> {
  const started = Date.now();
  const ids = { job_id: lease.id, meeting_id: lease.meetingId, org_id: lease.orgId };
  const controller = new AbortController();
  const heartbeat = setInterval(() => {
    renewLease(deps.sql, lease)
      .then((ours) => {
        if (!ours) controller.abort();
      })
      .catch(() => {});
  }, deps.heartbeatMs);
  log.info({ event: 'analyse_debut', ...ids, count: lease.attempts });

  try {
    if (deps.simulateFailure.has(lease.meetingId) && (await isFirstJob(deps.sql, lease))) {
      throw new JobError('echec_simule', true);
    }
    const context = await loadContextFromDb(deps.sql, lease.meetingId);
    if (!context) throw new JobError('reunion_introuvable', false);
    const input = prepare(context, deps.settings?.() ?? deps.extractor.settings);
    const obtained = await obtainResponse(deps, lease, input, controller.signal);
    if (controller.signal.aborted) throw new LeaseLost();

    await setStage(deps.sql, lease, 'validation');
    const extraction = validateExtraction(obtained.envelope, context, input.glossary);
    const evaluation = deps.scoreMeeting?.(lease.meetingId, extraction) ?? null;
    const durationMs = Date.now() - started;
    const saved = await saveExtraction(deps.sql, lease, context, extraction, {
      model: input.settings.model,
      reasoningEffort: input.settings.reasoningEffort,
      promptVersion: input.promptVersion,
      responseSource: obtained.source,
      tokensIn: obtained.tokensIn,
      tokensOut: obtained.tokensOut,
      durationMs,
      evaluation,
    });
    log.info({
      event: 'analyse_terminee', ...ids, duration_ms: durationMs, count: saved.inserted,
      tokens_in: obtained.tokensIn ?? undefined, tokens_out: obtained.tokensOut ?? undefined, code: obtained.source,
    });
    log.info({ event: 'validation_retraits', ...ids, count: extraction.counts.dropped });
    log.info({ event: 'lignes_protegees_gardees', ...ids, count: saved.kept });
    return 'done';
  } catch (error) {
    if (error instanceof LeaseLost || controller.signal.aborted) {
      log.warn({ event: 'bail_perdu', ...ids });
      return 'lost';
    }
    const failure = error instanceof JobError ? error : new JobError(errorCode(error), true);
    const status = await failJob(deps.sql, lease, failure, deps.timings);
    log.warn({ event: status === 'pending' ? 'analyse_a_reprendre' : 'analyse_echec', ...ids, code: failure.code, count: lease.attempts });
    return status ?? 'lost';
  } finally {
    clearInterval(heartbeat);
  }
}

/** Un passage de boucle : reprendre les jobs abandonnés, puis prendre et traiter un job. */
export async function workOnce(deps: WorkerDeps): Promise<RunOutcome | 'idle'> {
  const recovered = await recoverStaleJobs(deps.sql, deps.timings);
  if (recovered > 0) log.warn({ event: 'jobs_abandonnes_repris', count: recovered });
  const lease = await claimJob(deps.sql);
  if (!lease) return 'idle';
  return runJob(deps, lease);
}
