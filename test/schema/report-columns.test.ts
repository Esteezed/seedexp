// Colonnes métier du compte rendu, ajoutées par db/schema.sql aux tables de acces.sql.
// Les accès ne changent pas (test/authz/structure.test.ts). Ici : les valeurs que la base impose.
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { createReportFixture, type ReportFixture } from '../setup/fixtures.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));

let db: TestDb;
let api: Db;
let f: ReportFixture;

beforeAll(async () => {
  db = await createTestDatabase();
  api = new Db(db.login);
  await loadDataDirectory(api, dataDir);
  f = await createReportFixture(db.superuser);
});
afterAll(async () => {
  await db?.close();
});

async function sqlError(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'inconnu';
  }
}

describe('sujets et éléments', () => {
  test('sans précision, une ligne est une ligne humaine : le worker devra dire lui-même « ai »', async () => {
    const [topic] = await db.superuser<{ origin: string; position: number; evidence: number[] }[]>`
      INSERT INTO topic (meeting_id, title, context) VALUES ('m-002', 'Sujet', 'Contexte')
      RETURNING origin, position, evidence`;
    expect(topic).toEqual({ origin: 'manual', position: 0, evidence: [] });
    const [item] = await db.superuser<{ origin: string; state: string; done_at: Date | null }[]>`
      INSERT INTO item (org_id, meeting_id, topic_id, title)
      VALUES ('org-tilleul', 'm-001', ${f.topicId}, 'Ligne') RETURNING origin, state, done_at`;
    expect(item).toEqual({ origin: 'manual', state: 'proposed', done_at: null });
  });

  test('le responsable, l’auteur et la personne qui coche « Fait » sont de la même organisation', async () => {
    for (const set of ["owner_id = 'u-201'", "created_by = 'u-201'", "done_by = 'u-201', done_at = now()"]) {
      const code = await sqlError(() => db.superuser.unsafe(`UPDATE item SET ${set} WHERE id = ${f.notShared}`));
      expect(code, set).toBe('23503');
    }
  });

  test('« Fait » : une date et une personne, et seulement pour une action', async () => {
    const withoutPerson = await sqlError(() => db.superuser`UPDATE item SET done_at = now() WHERE id = ${f.notShared}`);
    expect(withoutPerson).toBe('23514');
    const onDecision = await sqlError(() => db.superuser`
      UPDATE item SET kind = 'decision', done_at = now(), done_by = 'u-102' WHERE id = ${f.notShared}`);
    expect(onDecision).toBe('23514');
  });

  test('type, état et origine : seulement les valeurs prévues', async () => {
    for (const [column, value] of [['kind', 'information'], ['state', 'done'], ['origin', 'llm']]) {
      const code = await sqlError(() => db.superuser.unsafe(
        `UPDATE item SET ${column} = '${value}' WHERE id = ${f.notShared}`,
      ));
      expect(code, column).toBe('23514');
    }
  });
});

describe('partage d’une ligne', () => {
  test('l’auteur du partage est la personne connectée, jamais une valeur envoyée', async () => {
    const [row] = await api.withUser('u-102', (tx) => tx<{ shared_by: string; recent: boolean }[]>`
      INSERT INTO item_share (org_id, item_id, user_id, shared_by)
      VALUES ('org-tilleul', ${f.notShared}, 'u-108', 'u-101')
      RETURNING shared_by, shared_at > now() - interval '1 minute' AS recent`);
    expect(row).toEqual({ shared_by: 'u-102', recent: true });
  });

  test('un partage a toujours un auteur', async () => {
    const code = await sqlError(() => db.superuser`
      INSERT INTO item_share (org_id, item_id, user_id) VALUES ('org-tilleul', ${f.notShared}, 'u-107')`);
    expect(code).toBe('23502');
  });
});
