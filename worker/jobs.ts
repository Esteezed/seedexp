// File de jobs : une analyse par réunion, prise avec FOR UPDATE SKIP LOCKED.
// Dans une organisation, les réunions passent l'une après l'autre, dans l'ordre d'arrivée.
// Les organisations avancent en parallèle. Le compteur de tentatives sert de bail : une écriture
// faite par un worker qui a perdu son job (repris après un arrêt) ne s'applique pas.
import type { Sql, TransactionSql } from 'postgres';
import type { ReasoningEffort } from '../shared/models.ts';
import type { EvalCounts } from './eval-compare.ts';

export const MAX_ATTEMPTS = 3;

export type Lease = { id: number; orgId: string; meetingId: string; attempts: number };

export type JobTimings = {
  /** Attente avant la 2e puis la 3e tentative : de plus en plus espacées. */
  retryDelaysMs: readonly number[];
  /** Un job en cours dont le bail n'a pas été renouvelé depuis ce délai est repris. */
  staleAfterMs: number;
};

export const DEFAULT_TIMINGS: JobTimings = { retryDelaysMs: [5_000, 20_000], staleAfterMs: 120_000 };

/** Échec d'une tentative. transient : une nouvelle tentative peut réussir. Le code est fixe, sans donnée. */
export class JobError extends Error {
  readonly code: string;
  readonly transient: boolean;
  constructor(code: string, transient: boolean) {
    super(code);
    this.name = 'JobError';
    this.code = code;
    this.transient = transient;
  }
}

/** Le job a été repris par un autre worker : on s'arrête sans rien écrire. */
export class LeaseLost extends Error {
  constructor() {
    super('bail_perdu');
    this.name = 'LeaseLost';
  }
}

/**
 * Prend le prochain job prêt. Un job n'est pris que s'il est le premier non terminé de son
 * organisation : ni un autre en cours, ni un plus ancien en attente de nouvelle tentative.
 */
export async function claimJob(sql: Sql): Promise<Lease | null> {
  try {
    const [row] = await sql<{ id: number; org_id: string; meeting_id: string; attempts: number }[]>`
      WITH next AS (
        SELECT j.id FROM job j
        WHERE j.status = 'pending' AND j.run_after <= now()
          AND j.id = (SELECT min(h.id) FROM job h WHERE h.org_id = j.org_id AND h.status IN ('pending', 'running'))
        ORDER BY j.id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      UPDATE job SET status = 'running', attempts = job.attempts + 1, locked_at = now(),
                     stage = 'analysis', error_code = NULL
      FROM next WHERE job.id = next.id
      RETURNING job.id, job.org_id, job.meeting_id, job.attempts`;
    return row ? { id: row.id, orgId: row.org_id, meetingId: row.meeting_id, attempts: row.attempts } : null;
  } catch (error) {
    // Deux workers sur la même organisation au même instant : l'index unique tranche
    if ((error as { code?: string }).code === '23505') return null;
    throw error;
  }
}

/** Renouvelle le bail. false : le job n'est plus à nous. */
export async function renewLease(sql: Sql, lease: Lease): Promise<boolean> {
  const result = await sql`
    UPDATE job SET locked_at = now()
    WHERE id = ${lease.id} AND status = 'running' AND attempts = ${lease.attempts}`;
  return result.count === 1;
}

export async function setStage(sql: Sql, lease: Lease, stage: 'analysis' | 'validation'): Promise<void> {
  const result = await sql`
    UPDATE job SET stage = ${stage}, locked_at = now()
    WHERE id = ${lease.id} AND status = 'running' AND attempts = ${lease.attempts}`;
  if (result.count !== 1) throw new LeaseLost();
}

/** Dans la transaction d'enregistrement : verrouille le job, ou échoue s'il n'est plus à nous. */
export async function holdLease(tx: TransactionSql, lease: Lease): Promise<void> {
  const rows = await tx`
    SELECT id FROM job WHERE id = ${lease.id} AND status = 'running' AND attempts = ${lease.attempts}
    FOR UPDATE`;
  if (rows.length !== 1) throw new LeaseLost();
}

export type JobResult = {
  model: string;
  /** Le raisonnement envoyé avec l'appel ; null s'il ne l'est pas. */
  reasoningEffort: ReasoningEffort | null;
  promptVersion: string;
  responseSource: 'mistral' | 'replay' | 'stored';
  tokensIn: number | null;
  tokensOut: number | null;
  durationMs: number;
  /** Qualité mesurée contre le corrigé, pour les seules réunions qui en ont un. */
  evaluation?: EvalCounts | null;
};

/** Dans la même transaction que l'enregistrement du compte rendu. */
export async function finishJob(tx: TransactionSql, lease: Lease, result: JobResult): Promise<void> {
  const e = result.evaluation ?? null;
  await tx`
    UPDATE job SET status = 'done', stage = NULL, locked_at = NULL, finished_at = now(), error_code = NULL,
                   model = ${result.model}, reasoning_effort = ${result.reasoningEffort},
                   prompt_version = ${result.promptVersion},
                   response_source = ${result.responseSource},
                   tokens_in = ${result.tokensIn}, tokens_out = ${result.tokensOut}, duration_ms = ${result.durationMs},
                   eval_found = ${e?.found ?? null}, eval_missed = ${e?.missed ?? null}, eval_extra = ${e?.extra ?? null},
                   eval_dues_ok = ${e?.dues_ok ?? null}, eval_dues_total = ${e?.dues_total ?? null}
    WHERE id = ${lease.id} AND status = 'running' AND attempts = ${lease.attempts}`;
}

/**
 * Échec d'une tentative : nouvelle tentative plus tard si l'erreur est passagère et qu'il en
 * reste, sinon « Échec ». Renvoie l'état écrit, ou null si le job n'était plus à nous.
 */
export async function failJob(
  sql: Sql,
  lease: Lease,
  error: JobError,
  timings: JobTimings = DEFAULT_TIMINGS,
): Promise<'pending' | 'failed' | null> {
  const retry = error.transient && lease.attempts < MAX_ATTEMPTS;
  const delayMs = retry ? (timings.retryDelaysMs[lease.attempts - 1] ?? timings.retryDelaysMs.at(-1) ?? 0) : 0;
  const status = retry ? 'pending' : 'failed';
  const result = await sql`
    UPDATE job SET status = ${status}, stage = NULL, locked_at = NULL, error_code = ${error.code},
                   run_after = now() + make_interval(secs => ${delayMs / 1000}),
                   finished_at = CASE WHEN ${status} = 'failed' THEN now() END
    WHERE id = ${lease.id} AND status = 'running' AND attempts = ${lease.attempts}`;
  return result.count === 1 ? status : null;
}

/**
 * Reprend les jobs abandonnés par un worker arrêté : leur bail n'est plus renouvelé.
 * Une reprise compte comme une tentative. Renvoie le nombre de jobs repris.
 */
export async function recoverStaleJobs(sql: Sql, timings: JobTimings = DEFAULT_TIMINGS): Promise<number> {
  const result = await sql`
    UPDATE job SET status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'failed' ELSE 'pending' END,
                   finished_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN now() END,
                   stage = NULL, locked_at = NULL, error_code = 'abandonne', run_after = now()
    WHERE status = 'running' AND locked_at < now() - make_interval(secs => ${timings.staleAfterMs / 1000})`;
  return result.count;
}
