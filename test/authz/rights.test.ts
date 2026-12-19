// Tableau des droits du point 4 du cadrage, ligne par ligne, sur m-001 :
// propriétaire u-102, participante u-103, réunion partagée avec u-101 (admin),
// un élément partagé avec u-105 sans citation, un autre avec u-106 avec citation,
// u-108 de la même organisation sans aucun accès, u-201 d'une autre organisation.
// Chaque écriture se fait dans une transaction annulée : les tests restent indépendants.
import { fileURLToPath } from 'node:url';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { createReportFixture, type ReportFixture } from '../setup/fixtures.ts';
import { asRole, sqlErrorCode } from './as-role.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let testDb: TestDb;
let f: ReportFixture;

const as = <T>(userId: string, fn: (tx: TransactionSql) => Promise<T>) => asRole(testDb.login, 'app_api', userId, fn);
const ids = (rows: { id: number }[]) => rows.map((r) => r.id);
const itemIds = (rows: { item_id: number }[]) => rows.map((r) => r.item_id);

beforeAll(async () => {
  testDb = await createTestDatabase();
  await loadDataDirectory(new Db(testDb.login), dataDir);
  f = await createReportFixture(testDb.superuser);
});
afterAll(async () => {
  await testDb?.close();
});

const OWNER = 'u-102';
const PARTICIPANT = 'u-103';
const MEETING_SHARE = 'u-101';
const ITEM_SHARE = 'u-105';
const ITEM_SHARE_QUOTE = 'u-106';
const COLLEAGUE = 'u-108';
const OTHER_ORG = 'u-201';
const WRITERS = [OWNER, PARTICIPANT];
const READ_ONLY = [MEETING_SHARE, ITEM_SHARE, ITEM_SHARE_QUOTE, COLLEAGUE, OTHER_ORG];

async function view(userId: string) {
  return as(userId, async (tx) => ({
    meeting: (await tx`SELECT title FROM meeting WHERE id = 'm-001'`).length,
    turns: (await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM turn WHERE meeting_id = 'm-001'`)[0]!.n,
    items: ids(await tx<{ id: number }[]>`SELECT id FROM item ORDER BY id`),
    evidence: itemIds(await tx<{ item_id: number }[]>`SELECT DISTINCT item_id FROM item_evidence ORDER BY item_id`),
    notes: itemIds(await tx<{ item_id: number }[]>`SELECT item_id FROM item_note ORDER BY item_id`),
    topics: ids(await tx<{ id: number }[]>`SELECT id FROM topic ORDER BY id`),
  }));
}

describe('lecture', () => {
  test('propriétaire, participante et réunion partagée : réunion, transcription, éléments, citations, sujet', async () => {
    const all = [f.sharedWithoutQuote, f.sharedWithQuote, f.notShared];
    for (const userId of [OWNER, PARTICIPANT, MEETING_SHARE]) {
      expect(await view(userId), userId).toEqual({
        meeting: 1, turns: 31, items: all, evidence: all, notes: all, topics: [f.topicId],
      });
    }
  });

  test('élément partagé sans la case : l’élément seul, ni réunion, ni transcription, ni sujet, ni citation', async () => {
    expect(await view(ITEM_SHARE)).toEqual({
      meeting: 0, turns: 0, items: [f.sharedWithoutQuote], evidence: [], notes: [], topics: [],
    });
  });

  test('élément partagé avec la case : l’élément, sa citation, sa note et son sujet, rien de plus', async () => {
    expect(await view(ITEM_SHARE_QUOTE)).toEqual({
      meeting: 0, turns: 0, items: [f.sharedWithQuote], evidence: [f.sharedWithQuote],
      notes: [f.sharedWithQuote], topics: [f.topicId],
    });
  });

  test('un élément partagé seul ne montre jamais le titre de la réunion d’origine', async () => {
    for (const userId of [ITEM_SHARE, ITEM_SHARE_QUOTE]) {
      // u-105 et u-106 lisent d'autres réunions (m-005, m-006) : on regarde celle de l'élément
      const rows = await as(userId, (tx) => tx`
        SELECT m.title FROM meeting m JOIN item i ON i.meeting_id = m.id WHERE i.id IN ${tx([f.sharedWithoutQuote, f.sharedWithQuote])}`);
      expect(rows, userId).toEqual([]);
    }
  });

  test('sans accès, même organisation ou non : rien', async () => {
    for (const userId of [COLLEAGUE, OTHER_ORG]) {
      expect(await view(userId), userId).toEqual({ meeting: 0, turns: 0, items: [], evidence: [], notes: [], topics: [] });
    }
  });
});

describe('corriger, ajouter, rejeter, partager des lignes : propriétaire et participante seulement', () => {
  test('corriger une ligne', async () => {
    for (const userId of [...WRITERS, ...READ_ONLY]) {
      const result = await as(userId, (tx) => tx`UPDATE item SET title = 'Corrigé' WHERE id = ${f.sharedWithQuote}`);
      expect(result.count, userId).toBe(WRITERS.includes(userId) ? 1 : 0);
    }
  });

  test('corriger le contexte d’un sujet et le titre court', async () => {
    for (const userId of [...WRITERS, ...READ_ONLY]) {
      const counts = await as(userId, async (tx) => ({
        topic: (await tx`UPDATE topic SET context = 'Corrigé' WHERE id = ${f.topicId}`).count,
        shortTitle: (await tx`UPDATE meeting SET short_title = 'Titre court' WHERE id = 'm-001'`).count,
      }));
      const expected = WRITERS.includes(userId) ? 1 : 0;
      expect(counts, userId).toEqual({ topic: expected, shortTitle: expected });
    }
  });

  test('la correction est signée et l’ancienne version gardée par la base', async () => {
    const after = await as(PARTICIPANT, async (tx) => {
      await tx`UPDATE item SET title = 'Corrigé par Inès' WHERE id = ${f.notShared}`;
      const [item] = await tx`SELECT version, updated_by FROM item WHERE id = ${f.notShared}`;
      const history = await tx`
        SELECT changed_by, before ->> 'title' AS before_title FROM revision
        WHERE kind = 'item' AND target_id = ${f.notShared}`;
      return { item, history: history.map((h) => ({ ...h })) };
    });
    expect(after.item).toEqual({ version: 2, updated_by: PARTICIPANT });
    expect(after.history).toEqual([{ changed_by: PARTICIPANT, before_title: 'Élément non partagé' }]);
  });

  test('ajouter un sujet, un élément et sa citation', async () => {
    const statements = (tx: TransactionSql) => [
      () => tx`INSERT INTO topic (meeting_id, title, context) VALUES ('m-001', 'Ajouts des participants', '')`,
      () => tx`INSERT INTO item (org_id, meeting_id, topic_id, title) VALUES ('org-tilleul', 'm-001', ${f.topicId}, 'Ajouté')`,
      () => tx`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${f.notShared}, 7, 'Citation')`,
    ];
    for (const userId of [...WRITERS, ...READ_ONLY]) {
      for (let i = 0; i < 3; i++) {
        const code = await sqlErrorCode(() => as(userId, (tx) => statements(tx)[i]!()));
        expect(code, `${userId}, écriture ${i}`).toBe(WRITERS.includes(userId) ? null : '42501');
      }
    }
  });

  test('rejeter est un changement d’état : personne ne supprime un élément ou un sujet', async () => {
    for (const userId of [OWNER, PARTICIPANT]) {
      for (const statement of [`DELETE FROM item WHERE id = ${f.notShared}`, `DELETE FROM topic WHERE id = ${f.topicId}`]) {
        expect(await sqlErrorCode(() => as(userId, (tx) => tx.unsafe(statement))), statement).toBe('42501');
      }
    }
  });

  test('partager une ligne avec un collègue, et retirer un partage de ligne', async () => {
    for (const userId of [...WRITERS, ...READ_ONLY]) {
      const share = await sqlErrorCode(() =>
        as(userId, (tx) => tx`
          INSERT INTO item_share (org_id, item_id, user_id) VALUES ('org-tilleul', ${f.notShared}, ${COLLEAGUE})`),
      );
      expect(share, `${userId} partage`).toBe(WRITERS.includes(userId) ? null : '42501');
      const unshare = await as(userId, (tx) => tx`DELETE FROM item_share WHERE item_id = ${f.sharedWithoutQuote}`);
      expect(unshare.count, `${userId} retire`).toBe(WRITERS.includes(userId) ? 1 : 0);
    }
  });

  test('qui reçoit une ligne voit avec qui elle est partagée seulement pour lui-même', async () => {
    const rows = await as(ITEM_SHARE, (tx) => tx<{ user_id: string }[]>`SELECT user_id FROM item_share`);
    expect(rows.map((r) => r.user_id)).toEqual([ITEM_SHARE]);
    const all = await as(PARTICIPANT, (tx) => tx<{ user_id: string }[]>`SELECT user_id FROM item_share ORDER BY user_id`);
    expect(all.map((r) => r.user_id)).toEqual([ITEM_SHARE, ITEM_SHARE_QUOTE]);
  });

  test('impossible de partager une ligne avec une autre organisation', async () => {
    const code = await sqlErrorCode(() =>
      as(OWNER, (tx) => tx`
        INSERT INTO item_share (org_id, item_id, user_id) VALUES ('org-tilleul', ${f.notShared}, ${OTHER_ORG})`),
    );
    expect(code).toBe('23503');
  });
});

describe('partager tout le compte rendu, en lecture seule : le propriétaire seulement', () => {
  const shareMeeting = (tx: TransactionSql, level: string) => tx`
    INSERT INTO meeting_access (org_id, meeting_id, user_id, level) VALUES ('org-tilleul', 'm-001', ${COLLEAGUE}, ${level})`;

  test('le propriétaire partage le compte rendu ; personne d’autre', async () => {
    for (const userId of [OWNER, PARTICIPANT, MEETING_SHARE, ITEM_SHARE, COLLEAGUE]) {
      const code = await sqlErrorCode(() => as(userId, (tx) => shareMeeting(tx, 'shared')));
      expect(code, userId).toBe(userId === OWNER ? null : '42501');
    }
  });

  test('un partage du compte rendu donne la lecture, pas l’écriture', async () => {
    expect(await sqlErrorCode(() => as(OWNER, (tx) => shareMeeting(tx, 'participant')))).toBe('42501');
    expect(await sqlErrorCode(() => as(OWNER, (tx) => shareMeeting(tx, 'owner')))).toBe('42501');
  });

  test('le propriétaire retire un partage du compte rendu, jamais un participant', async () => {
    const removed = await as(OWNER, async (tx) => ({
      shared: (await tx`DELETE FROM meeting_access WHERE meeting_id = 'm-001' AND user_id = ${MEETING_SHARE}`).count,
      participant: (await tx`DELETE FROM meeting_access WHERE meeting_id = 'm-001' AND user_id = ${PARTICIPANT}`).count,
    }));
    expect(removed).toEqual({ shared: 1, participant: 0 });
    const byParticipant = await as(PARTICIPANT, (tx) => tx`
      DELETE FROM meeting_access WHERE meeting_id = 'm-001' AND user_id = ${MEETING_SHARE}`);
    expect(byParticipant.count).toBe(0);
  });

  test('impossible de partager le compte rendu avec une autre organisation', async () => {
    const code = await sqlErrorCode(() =>
      as(OWNER, (tx) => tx`
        INSERT INTO meeting_access (org_id, meeting_id, user_id, level) VALUES ('org-tilleul', 'm-001', ${OTHER_ORG}, 'shared')`),
    );
    expect(code).toBe('23503');
  });
});

test('le reste de la réunion est en lecture seule pour tout le monde', async () => {
  for (const userId of [OWNER, PARTICIPANT]) {
    for (const statement of [
      `UPDATE meeting SET title = 'Autre' WHERE id = 'm-001'`,
      `UPDATE meeting SET owner_id = 'u-103' WHERE id = 'm-001'`,
      `UPDATE turn SET text = 'Autre' WHERE meeting_id = 'm-001'`,
      `DELETE FROM turn WHERE meeting_id = 'm-001'`,
    ]) {
      expect(await sqlErrorCode(() => as(userId, (tx) => tx.unsafe(statement))), `${userId} : ${statement}`).toBe('42501');
    }
  }
});
