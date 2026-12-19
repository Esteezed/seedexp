// Les deux garde-fous du point 4 du cadrage :
// 1. toutes les tables de public ont la sécurité par ligne activée ;
// 2. db/schema.sql n'a changé aucune règle ni aucun droit des tables de db/acces.sql.
import { afterAll, beforeAll, expect, inject, test } from 'vitest';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { accessSnapshot, type AccessSnapshot } from './access-snapshot.ts';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db?.close();
});

test('toutes les tables de public ont la sécurité par ligne activée', async () => {
  const rows = await db.superuser<{ relname: string }[]>`
    SELECT relname FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relrowsecurity`;
  expect(rows.map((r) => r.relname)).toEqual([]);
});

const unchanged: (keyof AccessSnapshot)[] = [
  'tableFlags',
  'tableGrants',
  'columnGrants',
  'policies',
  'roles',
  'memberships',
  'schemaGrants',
  'defaultPrivileges',
];

test.each(unchanged)('tables de acces.sql : %s identiques à acces.sql seul', async (key) => {
  const reference = inject('pg').snapshotAfterAcces;
  const current = await accessSnapshot(db.superuser, reference.tables);
  expect(current[key]).toEqual(reference[key]);
});

test('les fonctions authz de acces.sql sont intactes', async () => {
  const reference = inject('pg').snapshotAfterAcces;
  const current = await accessSnapshot(db.superuser, reference.tables);
  type Fn = { signature: string };
  const bySignature = new Map((current.authzFunctions as Fn[]).map((f) => [f.signature, f]));
  for (const fn of reference.authzFunctions as Fn[]) {
    expect(bySignature.get(fn.signature)).toEqual(fn);
  }
});
