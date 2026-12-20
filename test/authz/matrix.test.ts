// Test de référence du cadrage (point 4) : 22 utilisateurs, 12 réunions, 54 accès,
// plus zéro accès sans utilisateur. La matrice est écrite ici en dur, recopiée du cadrage :
// elle ne se déduit jamais de la base, sinon le test vérifierait la base par elle-même.
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { asRole } from './as-role.ts';

const ALBANE = ['u-101', 'u-102', 'u-103', 'u-104', 'u-107'];
const EXPECTED: Record<string, string[]> = {
  'm-001': ALBANE,
  'm-002': ALBANE,
  'm-003': ALBANE,
  'm-004': ALBANE,
  'm-005': ['u-104', 'u-105'],
  'm-006': ['u-101', 'u-105', 'u-106', 'u-108'],
  'm-007': ['u-201', 'u-202', 'u-205', 'u-208', 'u-209', 'u-210', 'u-211', 'u-213'],
  'm-008': ['u-202', 'u-208', 'u-209', 'u-210'],
  'm-009': ['u-203', 'u-204', 'u-205', 'u-207'],
  'm-010': ['u-201', 'u-204', 'u-206', 'u-207', 'u-214'],
  'm-011': ['u-202', 'u-203', 'u-208', 'u-209', 'u-210'],
  'm-012': ['u-203', 'u-212'],
};
const expectedFor = (userId: string) =>
  Object.keys(EXPECTED)
    .filter((meetingId) => EXPECTED[meetingId]!.includes(userId))
    .sort();

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let testDb: TestDb;
let db: Db;
let users: string[];

beforeAll(async () => {
  testDb = await createTestDatabase();
  db = new Db(testDb.login);
  await loadDataDirectory(db, dataDir);
  users = (await testDb.superuser<{ id: string }[]>`SELECT id FROM app_user ORDER BY id`).map((r) => r.id);
});
afterAll(async () => {
  await testDb?.close();
});

test('la matrice du cadrage compte 22 utilisateurs, 12 réunions et 54 accès', () => {
  expect(users).toHaveLength(22);
  expect(Object.keys(EXPECTED)).toHaveLength(12);
  expect(Object.values(EXPECTED).flat()).toHaveLength(54);
});

test('chaque utilisateur lit exactement ses réunions et leurs transcriptions, et rien d’autre', async () => {
  // En parallèle : les identités ne doivent jamais se mélanger entre connexions du pool
  await Promise.all(
    users.map(async (userId) => {
      const seen = await db.withUser(userId, async (tx) => ({
        meetings: (await tx<{ id: string }[]>`SELECT id FROM meeting ORDER BY id`).map((r) => r.id),
        transcripts: (await tx<{ meeting_id: string }[]>`
          SELECT DISTINCT meeting_id FROM turn ORDER BY meeting_id`).map((r) => r.meeting_id),
        accessLists: (await tx<{ meeting_id: string }[]>`
          SELECT DISTINCT meeting_id FROM meeting_access ORDER BY meeting_id`).map((r) => r.meeting_id),
      }));
      const expected = expectedFor(userId);
      expect(seen.meetings, `${userId} : réunions`).toEqual(expected);
      expect(seen.transcripts, `${userId} : transcriptions`).toEqual(expected);
      expect(seen.accessLists, `${userId} : listes d'accès`).toEqual(expected);
    }),
  );
});

test('la liste des accès d’une réunion est celle de la matrice', async () => {
  for (const [meetingId, allowed] of Object.entries(EXPECTED)) {
    const reader = allowed[0]!;
    const rows = await db.withUser(reader, (tx) => tx<{ user_id: string }[]>`
      SELECT user_id FROM meeting_access WHERE meeting_id = ${meetingId} ORDER BY user_id`);
    expect(rows.map((r) => r.user_id), meetingId).toEqual([...allowed].sort());
  }
});

test('zéro accès sans utilisateur', async () => {
  const tables = ['meeting', 'turn', 'meeting_access', 'app_user', 'organization', 'blocked_share'];
  for (const table of tables) {
    const rows = await asRole(testDb.login, 'app_api', null, (tx) => tx.unsafe(`SELECT * FROM ${table}`));
    expect(rows, table).toHaveLength(0);
  }
});

test('zéro accès avec un identifiant qui ne correspond à personne', async () => {
  const seen = await db.withUser('u-999', async (tx) => ({
    meetings: await tx`SELECT id FROM meeting`,
    turns: await tx`SELECT meeting_id FROM turn`,
    users: await tx`SELECT id FROM app_user`,
  }));
  expect(seen).toEqual({ meetings: [], turns: [], users: [] });
});

test('le rôle admin ne donne pas accès au contenu des réunions', async () => {
  const admins = await testDb.superuser<{ id: string }[]>`SELECT id FROM app_user WHERE role = 'admin' ORDER BY id`;
  expect(admins.map((a) => a.id)).toEqual(['u-101', 'u-201', 'u-205']);
  for (const { id } of admins) {
    const meetings = await db.withUser(id, (tx) => tx<{ id: string }[]>`SELECT id FROM meeting ORDER BY id`);
    expect(meetings.map((m) => m.id), id).toEqual(expectedFor(id));
  }
  // Exemples parlants : l'associée gérante ne lit pas l'entretien RH, ni la DSI le point quotidien
  expect(expectedFor('u-101')).not.toContain('m-005');
  expect(expectedFor('u-205')).not.toContain('m-008');
});

test('chacun ne voit que les personnes de son organisation', async () => {
  const seen = await db.withUser('u-207', (tx) => tx<{ id: string }[]>`SELECT id FROM app_user ORDER BY id`);
  expect(seen.map((u) => u.id)).toEqual(users.filter((id) => id.startsWith('u-2')));
});
