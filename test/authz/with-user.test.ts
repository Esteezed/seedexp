// Les portes de l'API : withUser pour une personne, withIngest pour l'arrivée des réunions.
// Le rôle et l'identité sont locaux à la transaction : sinon ils resteraient sur la connexion
// et serviraient à la personne suivante. On le vérifie sur un pool d'une seule connexion.
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let testDb: TestDb;
let single: Sql;
let db: Db;

const sessionState = async () => {
  const [row] = await single<{ role: string; uid: string | null }[]>`
    SELECT current_user AS role, current_setting('app.user_id', true) AS uid`;
  return { role: row!.role, uid: row!.uid ?? '' };
};
const meetingIds = (rows: { id: string }[]) => rows.map((r) => r.id);

beforeAll(async () => {
  testDb = await createTestDatabase();
  await loadDataDirectory(new Db(testDb.login), dataDir);
  single = postgres(testDb.loginUrl, { max: 1, onnotice: () => {} });
  db = new Db(single);
});
afterAll(async () => {
  await single?.end();
  await testDb?.close();
});

test('withUser prend app_api et l’identité, pour la transaction seulement', async () => {
  expect(await sessionState()).toEqual({ role: 'app_login', uid: '' });
  const inside = await db.withUser('u-102', async (tx) => {
    const [row] = await tx`SELECT current_user AS role, current_setting('app.user_id', true) AS uid`;
    return row;
  });
  expect(inside).toEqual({ role: 'app_api', uid: 'u-102' });
  expect(await sessionState()).toEqual({ role: 'app_login', uid: '' });
});

test('après une erreur, rien ne reste sur la connexion', async () => {
  await expect(
    db.withUser('u-102', async (tx) => {
      await tx`SELECT 1`;
      throw new Error('échec volontaire');
    }),
  ).rejects.toThrow('échec volontaire');
  expect(await sessionState()).toEqual({ role: 'app_login', uid: '' });
});

test('sur la même connexion, la personne suivante ne voit que ses réunions', async () => {
  const hugo = await db.withUser('u-102', async (tx) => meetingIds(await tx`SELECT id FROM meeting ORDER BY id`));
  const helene = await db.withUser('u-201', async (tx) => meetingIds(await tx`SELECT id FROM meeting ORDER BY id`));
  expect(hugo).toEqual(['m-001', 'm-002', 'm-003', 'm-004']);
  expect(helene).toEqual(['m-007', 'm-010']);
});

test('un identifiant mal formé est refusé avant toute requête', async () => {
  for (const bad of ['', ' ', "u-1'; SELECT 1; --", 'x'.repeat(65)]) {
    await expect(db.withUser(bad, async () => 'jamais')).rejects.toMatchObject({ code: 'identifiant_invalide' });
  }
  expect(await sessionState()).toEqual({ role: 'app_login', uid: '' });
});

test('withIngest prend app_ingest, pour la transaction seulement', async () => {
  const inside = await db.withIngest(async (tx) => {
    const [row] = await tx`SELECT current_user AS role, current_setting('app.user_id', true) AS uid`;
    return row;
  });
  expect(inside).toMatchObject({ role: 'app_ingest' });
  expect(await sessionState()).toEqual({ role: 'app_login', uid: '' });
});

test('sans porte, la connexion de l’API ne lit rien', async () => {
  await expect(single`SELECT id FROM meeting`).rejects.toMatchObject({ code: '42501' });
});
