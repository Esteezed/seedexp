// Worker : processus séparé, connecté en app_worker (lit les deux organisations, écrit le compte rendu).
// Étape 1 : il vérifie sa connexion et signale le nombre de jobs en attente.
// La préparation, l'appel au modèle et la validation arrivent à l'étape 4.
import postgres from 'postgres';
import { z } from 'zod';
import { readEnv } from '../shared/env.ts';
import { errorCode, log } from '../shared/log.ts';

const env = readEnv(
  z.object({
    DATABASE_URL: z.string().min(1),
    POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  }),
  process.env,
);

const sql = postgres(env.DATABASE_URL, {
  max: 2,
  onnotice: () => {},
  connection: { application_name: 'releve-worker' },
});

let lastCount = -1;
async function tick() {
  try {
    const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM job WHERE status = 'pending'`;
    if (row && row.n !== lastCount) {
      lastCount = row.n;
      log.info({ event: 'jobs_en_attente', count: row.n });
    }
  } catch (error) {
    log.error({ event: 'worker_erreur', code: errorCode(error) });
  }
}

log.info({ event: 'worker_pret' });
await tick();
const timer = setInterval(() => void tick(), env.POLL_INTERVAL_MS);

process.on('SIGTERM', () => {
  clearInterval(timer);
  void sql.end({ timeout: 5 }).then(() => process.exit(0));
});
