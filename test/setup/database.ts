// Une base par fichier de test, copiée du modèle préparé par test/setup/postgres.ts.
// Les rôles sont communs au serveur, les tables, règles et droits sont copiés avec la base.
import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { inject } from 'vitest';
import { TEMPLATE_DB } from './constants.ts';

export type TestDb = {
  name: string;
  /** Superutilisateur : seulement pour préparer ou inspecter, jamais pour le code testé. */
  superuser: Sql;
  /** Connexion de l'API, sans aucun droit par elle-même. */
  login: Sql;
  /** Connexion du worker. */
  worker: Sql;
  /** Adresse de connexion en app_login, pour ouvrir un pool à part (par exemple d'une seule connexion). */
  loginUrl: string;
  close(): Promise<void>;
};

export async function createTestDatabase(): Promise<TestDb> {
  const pg = inject('pg');
  const url = (user: string, password: string, db: string) =>
    `postgres://${user}:${password}@${pg.host}:${pg.port}/${db}`;
  const name = `t_${randomUUID().replaceAll('-', '')}`;

  const admin = postgres(url('postgres', pg.superPassword, 'postgres'), { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE_DB}`);
  await admin.end();

  const options = { max: 5, onnotice: () => {} };
  const superuser = postgres(url('postgres', pg.superPassword, name), options);
  const login = postgres(url('app_login', pg.loginPassword, name), options);
  const worker = postgres(url('app_worker', pg.workerPassword, name), options);
  return {
    name,
    superuser,
    login,
    worker,
    loginUrl: url('app_login', pg.loginPassword, name),
    async close() {
      await Promise.all([superuser.end(), login.end(), worker.end()]);
    },
  };
}
