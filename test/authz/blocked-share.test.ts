// Partage entre organisations (point 4 du cadrage) : dans meetings.json, m-010 (Mutuelle des
// Trois Rivières) est partagée avec u-103, du Cabinet Tilleul. Ce partage n'est jamais appliqué.
// Seul le propriétaire, u-207, le voit. La personne visée ne voit rien. Rien ne permet de forcer.
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { asRole, sqlErrorCode } from './as-role.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let testDb: TestDb;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  db = new Db(testDb.login);
  await loadDataDirectory(db, dataDir);
});
afterAll(async () => {
  await testDb?.close();
});

test('seul le propriétaire de m-010 voit le partage bloqué', async () => {
  for (const userId of ['u-201', 'u-204', 'u-206', 'u-207', 'u-214', 'u-103', 'u-102']) {
    const rows = await db.withUser(userId, (tx) => tx`SELECT meeting_id, target_name, target_org FROM blocked_share`);
    const expected = userId === 'u-207' ? [{ meeting_id: 'm-010', target_name: 'u-103', target_org: 'org-tilleul' }] : [];
    expect(rows.map((r) => ({ ...r })), userId).toEqual(expected);
  }
});

test('la personne visée ne voit rien de m-010', async () => {
  const seen = await db.withUser('u-103', async (tx) => ({
    meeting: await tx`SELECT id FROM meeting WHERE id = 'm-010'`,
    turns: await tx`SELECT idx FROM turn WHERE meeting_id = 'm-010'`,
    access: await tx`SELECT user_id FROM meeting_access WHERE meeting_id = 'm-010'`,
    speakers: await tx`SELECT label FROM meeting_speaker WHERE meeting_id = 'm-010'`,
    jobs: await tx`SELECT id FROM job WHERE meeting_id = 'm-010'`,
    blocked: await tx`SELECT meeting_id FROM blocked_share`,
    otherOrg: await tx`SELECT id FROM app_user WHERE org_id = 'org-trois-rivieres'`,
  }));
  for (const [name, rows] of Object.entries(seen)) expect(rows, name).toHaveLength(0);
});

test('aucun moyen de forcer ce partage, même avec les rôles qui contournent les règles', async () => {
  const insert = (org: string) =>
    `INSERT INTO meeting_access (org_id, meeting_id, user_id, level) VALUES ('${org}', 'm-010', 'u-103', 'shared')`;
  // Le propriétaire, par l'API : la clé composite refuse une personne d'une autre organisation
  expect(await sqlErrorCode(() => asRole(testDb.login, 'app_api', 'u-207', (tx) => tx.unsafe(insert('org-trois-rivieres'))))).toBe('23503');
  // L'arrivée des réunions contourne la sécurité par ligne, pas la clé composite
  for (const org of ['org-trois-rivieres', 'org-tilleul']) {
    expect(await sqlErrorCode(() => asRole(testDb.login, 'app_ingest', null, (tx) => tx.unsafe(insert(org)))), org).toBe('23503');
  }
});
