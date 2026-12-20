// Démarrage de l'API. Connexion en app_login seulement : jamais en superutilisateur.
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { readEnv } from '../shared/env.ts';
import { errorCode, log } from '../shared/log.ts';
import { createApp, DEFAULT_DEMO_TODAY, DEFAULT_OPS } from './app.ts';
import { connect, Db } from './db.ts';
import { loadDataDirectory } from './ingest/load-data.ts';

const env = readEnv(
  z.object({
    DATABASE_URL: z.string().min(1),
    INGEST_KEY: z.string().min(16),
    SESSION_SECRET: z.string().min(32),
    // Sans date fixe, toutes les actions d'octobre seraient en retard
    DEMO_TODAY: z.iso.date().default(DEFAULT_DEMO_TODAY),
    PORT: z.coerce.number().int().positive().default(3000),
    // Charger data/ au démarrage, par le même code que la porte d'entrée. Sans effet si déjà chargé.
    LOAD_DATA_ON_START: z.enum(['true', 'false']).default('false'),
    DATA_DIR: z.string().min(1).default('data'),
    // Console de l'opérateur : l'instantané écrit par le worker, les rapports d'évaluation, les réponses enregistrées
    OPS_SNAPSHOT_FILE: z.string().min(1).default(DEFAULT_OPS.snapshotFile),
    EVAL_DIR: z.string().min(1).default(DEFAULT_OPS.evalDir),
    REPLAY_DIR: z.string().min(1).default(DEFAULT_OPS.recordingsDir),
  }),
  process.env,
);

const db = new Db(connect(env.DATABASE_URL, 'releve-api'));
const app = await createApp({
  db, ingestKey: env.INGEST_KEY, sessionSecret: env.SESSION_SECRET, demoToday: env.DEMO_TODAY,
  // Les demandes au worker vivent à côté de son instantané, dans le volume partagé
  ops: {
    snapshotFile: env.OPS_SNAPSHOT_FILE, evalDir: env.EVAL_DIR, recordingsDir: env.REPLAY_DIR,
    modelFile: join(dirname(env.OPS_SNAPSHOT_FILE), 'modele.json'),
    relaunchFile: join(dirname(env.OPS_SNAPSHOT_FILE), 'relance.json'),
  },
});
app.enableShutdownHooks();
await app.listen({ port: env.PORT, host: '0.0.0.0' });
log.info({ event: 'api_prete' });

if (env.LOAD_DATA_ON_START === 'true') {
  try {
    const started = performance.now();
    const result = await loadDataDirectory(db, env.DATA_DIR);
    log.info({
      event: 'donnees_chargees', count: result.created + result.alreadyReceived,
      duration_ms: Math.round(performance.now() - started),
    });
  } catch (error) {
    log.error({ event: 'chargement_echoue', code: errorCode(error) });
    process.exit(1);
  }
}
