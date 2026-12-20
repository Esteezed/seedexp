// Les quatre rôles du point 4 du cadrage : ce que chacun peut faire, et surtout ce qu'il ne peut pas.
import { fileURLToPath } from 'node:url';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { createReportFixture, type ReportFixture } from '../setup/fixtures.ts';
import { publicTables } from './access-snapshot.ts';
import { asConnected, asRole, sqlErrorCode } from './as-role.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let testDb: TestDb;
let f: ReportFixture;
let tables: string[];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await loadDataDirectory(new Db(testDb.login), dataDir);
  f = await createReportFixture(testDb.superuser);
  tables = await publicTables(testDb.superuser);
});
afterAll(async () => {
  await testDb?.close();
});

/** Chaque instruction doit être refusée faute de droit (42501). */
async function expectAllDenied(run: (statement: string) => Promise<unknown>, statements: string[]) {
  for (const statement of statements) {
    expect(await sqlErrorCode(() => run(statement)), statement).toBe('42501');
  }
}

describe('app_login : la connexion de l’API, sans aucun droit par elle-même', () => {
  test('ne lit aucune table sans prendre un rôle : une requête oubliée échoue', async () => {
    expect(tables.length).toBeGreaterThan(15);
    await expectAllDenied((s) => testDb.login.unsafe(s), tables.map((t) => `SELECT 1 FROM ${t} LIMIT 1`));
  });

  test('ne peut pas appeler authz.demo_users() sans prendre app_api', async () => {
    expect(await sqlErrorCode(() => testDb.login`SELECT * FROM authz.demo_users()`)).toBe('42501');
  });

  test('ne peut prendre ni le rôle du worker ni celui du superutilisateur', async () => {
    for (const role of ['app_worker', 'postgres']) {
      const code = await sqlErrorCode(() => testDb.login.begin((tx) => tx.unsafe(`SET LOCAL ROLE ${role}`)));
      expect(code, role).toBe('42501');
    }
  });
});

describe('app_api : ce que les règles autorisent à la personne', () => {
  test('sans utilisateur, aucune ligne nulle part, et la réponse brute du modèle reste interdite', async () => {
    for (const table of tables) {
      const outcome = await asRole(testDb.login, 'app_api', null, (tx) =>
        tx.unsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table}`))
        .then((rows) => rows[0]!.n)
        .catch((error: { code?: string }) => error.code);
      expect(outcome, table).toBe(table === 'extraction' ? '42501' : 0);
    }
  });

  test('la seule lecture sans utilisateur : la liste du sélecteur, sans e-mail', async () => {
    const rows = await asRole(testDb.login, 'app_api', null, (tx) => tx`SELECT * FROM authz.demo_users()`);
    expect(rows).toHaveLength(22);
    expect(Object.keys(rows[0]!).sort()).toEqual(['id', 'name', 'org_name', 'title']);
  });

  test('n’écrit jamais la transcription, l’historique, les personnes ni les partages bloqués', async () => {
    await expectAllDenied((s) => asRole(testDb.login, 'app_api', 'u-102', (tx) => tx.unsafe(s)), [
      `INSERT INTO turn (meeting_id, idx, speaker, start_s, end_s, text) VALUES ('m-001', 999, 'x', 0, 1, 'x')`,
      `INSERT INTO revision (meeting_id, kind, target_id, before) VALUES ('m-001', 'item', ${f.notShared}, '{}')`,
      `UPDATE revision SET changed_by = 'u-102'`,
      `DELETE FROM revision`,
      `INSERT INTO blocked_share (meeting_id, target_name, target_org) VALUES ('m-001', 'u-201', 'org-trois-rivieres')`,
      `DELETE FROM blocked_share`,
      `INSERT INTO app_user (id, org_id, name, title, email, role) VALUES ('u-999', 'org-tilleul', 'x', 'x', 'x', 'admin')`,
      `UPDATE app_user SET role = 'admin'`,
      `INSERT INTO meeting (id, org_id, title, owner_id) VALUES ('m-999', 'org-tilleul', 'x', 'u-102')`,
      `DELETE FROM meeting`,
    ]);
  });
});

describe('app_ingest : ajoute une réunion, ses accès et sa transcription', () => {
  const run = (s: string) => asRole(testDb.login, 'app_ingest', null, (tx) => tx.unsafe(s));

  test('ne relit jamais une transcription, ni le compte rendu', async () => {
    await expectAllDenied(run, [
      'SELECT text FROM turn', 'SELECT title FROM item', 'SELECT context FROM topic',
      'SELECT quote FROM item_evidence', 'SELECT raw_response FROM extraction',
    ]);
  });

  test('ne modifie ni ne supprime rien', async () => {
    await expectAllDenied(run, [
      `UPDATE meeting SET title = 'x'`, 'DELETE FROM meeting',
      `UPDATE meeting_access SET level = 'owner'`, 'DELETE FROM meeting_access',
      `UPDATE turn SET text = 'x'`, 'DELETE FROM turn',
      'DELETE FROM blocked_share', `UPDATE job SET status = 'done'`,
    ]);
  });

  test('n’écrit pas le compte rendu', async () => {
    await expectAllDenied(run, [
      `INSERT INTO topic (meeting_id, title, context) VALUES ('m-001', 'x', 'x')`,
      `INSERT INTO item (org_id, meeting_id, topic_id, title) VALUES ('org-tilleul', 'm-001', ${f.topicId}, 'x')`,
    ]);
  });
});

describe('app_worker : lit les deux organisations, écrit le compte rendu', () => {
  const run = (s: string) => asConnected(testDb.worker, (tx) => tx.unsafe(s));

  test('lit les réunions et les transcriptions des deux organisations', async () => {
    const counts = await asConnected(testDb.worker, async (tx) => ({
      organizations: (await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM organization`)[0]!.n,
      meetings: (await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM meeting`)[0]!.n,
      transcripts: (await tx<{ n: number }[]>`SELECT count(DISTINCT meeting_id)::int AS n FROM turn`)[0]!.n,
    }));
    expect(counts).toEqual({ organizations: 2, meetings: 12, transcripts: 12 });
  });

  test('écrit le compte rendu : sujets, éléments, citations, notes, termes inconnus, titre court', async () => {
    const writes = (tx: TransactionSql) => [
      tx`INSERT INTO topic (meeting_id, title, context) VALUES ('m-001', 'Sujet', 'Contexte')`,
      tx`INSERT INTO item (org_id, meeting_id, topic_id, title) VALUES ('org-tilleul', 'm-001', ${f.topicId}, 'Élément')`,
      tx`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${f.notShared}, 3, 'Citation')`,
      tx`UPDATE item_note SET note = 'Note' WHERE item_id = ${f.notShared}`,
      tx`INSERT INTO unknown_term (meeting_id, term, spoken_meaning) VALUES ('m-001', 'PEDAN', null)`,
      tx`UPDATE item SET title = 'Proposé' WHERE id = ${f.notShared}`,
      tx`UPDATE meeting SET short_title = 'Titre court' WHERE id = 'm-001'`,
    ];
    const results = await asConnected(testDb.worker, async (tx) => {
      const out: number[] = [];
      for (const query of writes(tx)) out.push((await query).count);
      return out;
    });
    expect(results).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  test('ne touche ni aux partages, ni aux accès, ni au glossaire, ni à la transcription', async () => {
    await expectAllDenied(run, [
      `INSERT INTO item_share (org_id, item_id, user_id) VALUES ('org-tilleul', ${f.notShared}, 'u-108')`,
      'DELETE FROM item_share',
      `INSERT INTO meeting_access (org_id, meeting_id, user_id, level) VALUES ('org-tilleul', 'm-001', 'u-108', 'shared')`,
      'DELETE FROM meeting_access',
      `INSERT INTO glossary_term (org_id, term, meaning, added_by) VALUES ('org-tilleul', 'X', 'x', 'u-102')`,
      `UPDATE glossary_term SET meaning = 'x'`,
      `INSERT INTO turn (meeting_id, idx, speaker, start_s, end_s, text) VALUES ('m-001', 999, 'x', 0, 1, 'x')`,
      `UPDATE turn SET text = 'x'`,
      'DELETE FROM turn',
      `UPDATE meeting SET title = 'x'`,
      `UPDATE meeting SET owner_id = 'u-103'`,
    ]);
  });

  test('ne lit ni les partages, ni les liens entre décisions, ni les relectures, ni l’historique', async () => {
    await expectAllDenied(run, [
      'SELECT 1 FROM item_share', 'SELECT 1 FROM replacement', 'SELECT 1 FROM review',
      'SELECT 1 FROM revision', 'SELECT 1 FROM blocked_share',
    ]);
  });
});
