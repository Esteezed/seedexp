// Tables ajoutées par db/schema.sql : leur règle, leurs droits, et la réponse brute du modèle
// que app_api ne doit jamais pouvoir lire (point 4 du cadrage).
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { asConnected, asRole, sqlErrorCode } from './as-role.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let db: TestDb;
let users: string[];

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  users = (await db.superuser<{ id: string }[]>`SELECT id FROM app_user ORDER BY id`).map((r) => r.id);
});
afterAll(async () => {
  await db?.close();
});

async function readableMeetings(userId: string): Promise<string[]> {
  const rows = await db.superuser<{ meeting_id: string }[]>`
    SELECT meeting_id FROM meeting_access WHERE user_id = ${userId} ORDER BY meeting_id`;
  return rows.map((r) => r.meeting_id);
}

for (const table of ['meeting_speaker', 'job'] as const) {
  test(`${table} : chacun ne voit que les lignes des réunions qu'il peut lire`, async () => {
    expect(users.length).toBe(22);
    for (const userId of users) {
      const visible = await asRole(db.login, 'app_api', userId, (tx) =>
        tx.unsafe<{ meeting_id: string }[]>(`SELECT DISTINCT meeting_id FROM ${table} ORDER BY meeting_id`),
      );
      expect(visible.map((r) => r.meeting_id), userId).toEqual(await readableMeetings(userId));
    }
  });

  test(`${table} : rien sans utilisateur`, async () => {
    const rows = await asRole(db.login, 'app_api', null, (tx) => tx.unsafe(`SELECT * FROM ${table}`));
    expect(rows).toHaveLength(0);
  });

  test(`${table} : app_api ne peut ni ajouter, ni modifier, ni supprimer`, async () => {
    const statements = [
      `INSERT INTO ${table} (meeting_id) VALUES ('m-001')`,
      `UPDATE ${table} SET meeting_id = meeting_id`,
      `DELETE FROM ${table}`,
    ];
    for (const statement of statements) {
      const code = await sqlErrorCode(() => asRole(db.login, 'app_api', 'u-102', (tx) => tx.unsafe(statement)));
      expect(code, statement).toBe('42501');
    }
  });

  test(`${table} : app_ingest ajoute, mais ne modifie ni ne supprime`, async () => {
    for (const statement of [`UPDATE ${table} SET meeting_id = meeting_id`, `DELETE FROM ${table}`]) {
      const code = await sqlErrorCode(() => asRole(db.login, 'app_ingest', null, (tx) => tx.unsafe(statement)));
      expect(code, statement).toBe('42501');
    }
  });
}

test('extraction : ni app_api ni app_ingest ne peuvent lire la réponse brute du modèle', async () => {
  for (const role of ['app_api', 'app_ingest'] as const) {
    const code = await sqlErrorCode(() =>
      asRole(db.login, role, 'u-102', (tx) => tx`SELECT raw_response FROM extraction`),
    );
    expect(code, role).toBe('42501');
  }
});

test('extraction : le worker la lit et l’écrit, sans la modifier ensuite', async () => {
  const rows = await asConnected(db.worker, (tx) => tx`SELECT count(*)::int AS n FROM extraction`);
  expect(rows[0]?.n).toBe(0);
  const code = await sqlErrorCode(() => asConnected(db.worker, (tx) => tx`UPDATE extraction SET model = model`));
  expect(code).toBe('42501');
});

test('le worker lit les voix et les jobs, sans toucher aux voix ; il ne crée un job qu’avec sa réunion', async () => {
  const counts = await asConnected(db.worker, async (tx) => {
    const [speakers] = await tx`SELECT count(*)::int AS n FROM meeting_speaker`;
    const [jobs] = await tx`SELECT count(*)::int AS n FROM job`;
    return { speakers: speakers?.n, jobs: jobs?.n };
  });
  expect(counts.jobs).toBe(12);
  expect(counts.speakers).toBeGreaterThan(0);
  // La relance de la console de Seedext (démo) : un job neuf, en attente, pour une réunion sans job actif
  const created = await asConnected(db.worker, async (tx) => {
    await tx`UPDATE job SET status = 'done' WHERE meeting_id = 'm-001'`;
    const [job] = await tx`INSERT INTO job (org_id, meeting_id) VALUES ('org-tilleul', 'm-001') RETURNING status`;
    return job?.status;
  });
  expect(created).toBe('pending');
  for (const statement of [
    // Ni l'état, ni le modèle, ni les compteurs : seulement l'organisation et la réunion
    `INSERT INTO job (org_id, meeting_id, status) VALUES ('org-tilleul', 'm-001', 'done')`,
    `UPDATE meeting_speaker SET label = label`,
  ]) {
    const code = await sqlErrorCode(() => asConnected(db.worker, (tx) => tx.unsafe(statement)));
    expect(code, statement).toBe('42501');
  }
});
