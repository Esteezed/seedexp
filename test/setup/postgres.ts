// Base de test : un PostgreSQL Docker jetable, de la même image que docker-compose.yml.
// db/acces.sql crée des rôles valables pour tout le serveur : on ne peut pas le rejouer
// dans le PostgreSQL de la démo. Chaque lancement des tests part donc d'un serveur vide.
//
// Ordre identique à docker/db/init.sh : acces.sql, schema.sql, referentiel.sql, mots de passe.
// Entre acces.sql et schema.sql, on photographie les accès pour test/authz/structure.test.ts.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import type { TestProject } from 'vitest/node';
import { accessSnapshot, publicTables, type AccessSnapshot } from '../authz/access-snapshot.ts';
import { TEMPLATE_DB } from './constants.ts';

const POSTGRES_IMAGE = 'postgres:17-alpine';

export type TestDatabaseInfo = {
  host: string;
  port: number;
  superPassword: string;
  loginPassword: string;
  workerPassword: string;
  snapshotAfterAcces: AccessSnapshot;
};

declare module 'vitest' {
  export interface ProvidedContext {
    pg: TestDatabaseInfo;
  }
}

const root = fileURLToPath(new URL('../..', import.meta.url));
const readSql = (file: string) => readFileSync(`${root}/db/${file}`, 'utf8');

function docker(args: string[]): string {
  try {
    return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? '';
    throw new Error(`Docker est nécessaire aux tests d'accès (docker ${args[0]}) : ${stderr.trim()}`);
  }
}

async function waitForPostgres(url: string) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const sql = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 2 });
    try {
      await sql`SELECT 1`;
      await sql.end();
      return;
    } catch {
      await sql.end({ timeout: 0 });
      if (Date.now() > deadline) throw new Error('PostgreSQL de test injoignable après 60 s');
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

export default async function setup(project: TestProject) {
  const info = {
    host: '127.0.0.1',
    superPassword: 'test-super',
    loginPassword: 'test-login',
    workerPassword: 'test-worker',
  };
  const name = `releve-test-${process.pid}-${Date.now()}`;
  docker([
    'run', '-d', '--rm', '--name', name,
    '-e', `POSTGRES_PASSWORD=${info.superPassword}`,
    '--tmpfs', '/var/lib/postgresql/data',
    '-v', `${root}/data:/seed/data:ro`,
    '-p', '127.0.0.1::5432',
    POSTGRES_IMAGE,
    '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off',
  ]);
  const teardown = () => {
    try {
      docker(['rm', '-f', name]);
    } catch {
      // déjà arrêté
    }
  };

  try {
    const port = Number(docker(['port', name, '5432/tcp']).split('\n')[0]!.split(':').pop());
    const url = (db: string) => `postgres://postgres:${info.superPassword}@${info.host}:${port}/${db}`;
    await waitForPostgres(url('postgres'));

    const admin = postgres(url('postgres'), { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE ${TEMPLATE_DB}`);
    const tpl = postgres(url(TEMPLATE_DB), { max: 1, onnotice: () => {} });
    await tpl.unsafe(readSql('acces.sql'));
    const snapshotAfterAcces = await accessSnapshot(tpl, await publicTables(tpl));
    await tpl.unsafe(readSql('schema.sql'));
    await tpl.unsafe(readSql('referentiel.sql'));
    await tpl.unsafe(`ALTER ROLE app_login PASSWORD '${info.loginPassword}'`);
    await tpl.unsafe(`ALTER ROLE app_worker PASSWORD '${info.workerPassword}'`);
    await tpl.end();
    await admin.end();

    project.provide('pg', { ...info, port, snapshotAfterAcces });
  } catch (error) {
    teardown();
    throw error;
  }
  return teardown;
}
