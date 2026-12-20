// Worker : processus séparé, connecté en app_worker. Il lit les deux organisations et écrit
// le compte rendu, sans pouvoir accorder un accès ni toucher une ligne humaine (db/schema.sql).
// Avec MISTRAL_API_KEY : appels payants à Mistral. Sans : réponses enregistrées de fixtures/mistral/.
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { z } from 'zod';
import { readEnv } from '../shared/env.ts';
import { errorCode, log } from '../shared/log.ts';
import { MistralExtractor, RECORDINGS_DIR, ReplayExtractor, type Extractor } from './extractor.ts';
import { DEFAULT_TIMINGS } from './jobs.ts';
import { createScorer, readModelChoice, relaunchIfRequested } from './operator.ts';
import { workOnce, type WorkerDeps } from './process.ts';
import { writeSnapshot } from './snapshot.ts';

const env = readEnv(
  z.object({
    DATABASE_URL: z.string().min(1),
    POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
    // Analyses menées en même temps. Dans une organisation, toujours une seule à la fois.
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
    MISTRAL_API_KEY: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
    REPLAY_DIR: z.string().default(RECORDINGS_DIR),
    REPLAY_DELAY_MS: z.coerce.number().int().min(0).default(3000),
    // Réunions dont la première analyse échoue, séparées par des virgules : SIMULATE_FAILURE=m-007
    SIMULATE_FAILURE: z.string().default(''),
    // Instantané de la console de l'opérateur, sans contenu de réunion. Vide : pas d'instantané.
    OPS_SNAPSHOT_FILE: z.string().default(''),
    OPS_SNAPSHOT_MS: z.coerce.number().int().positive().default(2000),
    // Corrigés de l'évaluation : la console compare la qualité des modèles sur m-003, m-010, m-011
    EVAL_ATTENDU_DIR: z.string().default('eval/attendu'),
  }),
  process.env,
);

const sql = postgres(env.DATABASE_URL, {
  max: env.WORKER_CONCURRENCY + 2,
  onnotice: () => {},
  connection: { application_name: 'releve-worker' },
});

const extractor: Extractor = env.MISTRAL_API_KEY
  ? new MistralExtractor(env.MISTRAL_API_KEY)
  : new ReplayExtractor(resolve(env.REPLAY_DIR), env.REPLAY_DELAY_MS);

// Les demandes de la console, à côté de l'instantané : le modèle choisi, la relance
const opsDir = env.OPS_SNAPSHOT_FILE === '' ? '' : dirname(env.OPS_SNAPSHOT_FILE);
const modelFile = opsDir === '' ? '' : join(opsDir, 'modele.json');
const relaunchFile = opsDir === '' ? '' : join(opsDir, 'relance.json');

const deps: WorkerDeps = {
  sql,
  extractor,
  simulateFailure: new Set(env.SIMULATE_FAILURE.split(',').map((s) => s.trim()).filter(Boolean)),
  timings: DEFAULT_TIMINGS,
  heartbeatMs: 30_000,
  // Sans clé, seules les réponses enregistrées du modèle de départ existent : le choix est ignoré
  settings: env.MISTRAL_API_KEY ? () => readModelChoice(modelFile) : () => extractor.settings,
  scoreMeeting: createScorer(resolve(env.EVAL_ATTENDU_DIR)),
};

let stopping = false;

async function slot(): Promise<void> {
  while (!stopping) {
    try {
      const outcome = await workOnce(deps);
      if (outcome === 'idle') await sleep(env.POLL_INTERVAL_MS);
    } catch (error) {
      log.error({ event: 'worker_erreur', code: errorCode(error) });
      await sleep(env.POLL_INTERVAL_MS);
    }
  }
}

/** Toutes les deux secondes : la console voit la file avancer, et sait que le worker tourne. */
async function snapshots(): Promise<void> {
  while (!stopping && env.OPS_SNAPSHOT_FILE !== '') {
    try {
      await relaunchIfRequested(sql, relaunchFile);
      await writeSnapshot(sql, env.OPS_SNAPSHOT_FILE, extractor.source);
    } catch (error) {
      log.warn({ event: 'instantane_erreur', code: errorCode(error) });
    }
    await sleep(env.OPS_SNAPSHOT_MS);
  }
}

log.info({ event: 'worker_pret', code: extractor.source, count: env.WORKER_CONCURRENCY });
const slots = Array.from({ length: env.WORKER_CONCURRENCY }, () => slot());
void snapshots();

// Arrêt : on termine les analyses en cours si elles finissent vite. Sinon leur bail expire
// et un autre worker les reprend : rien n'est perdu.
process.on('SIGTERM', () => {
  stopping = true;
  void Promise.race([Promise.all(slots), sleep(10_000)])
    .then(() => sql.end({ timeout: 5 }))
    .then(() => process.exit(0));
});
