// Règles 5 et 8, tenues par PostgreSQL et pas seulement par le code du worker :
// le worker ne marque rien « Fait », ne signe rien au nom d'une personne, et ne touche
// ni à une ligne ajoutée, corrigée ou cochée par une personne, ni à une ligne partagée
// ou reliée à une autre. Il ne voit pas les partages : une fonction lui dit seulement si
// une ligne est libre, et personne d'autre ne peut l'appeler.
import { fileURLToPath } from 'node:url';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { asConnected, asRole, sqlErrorCode } from '../authz/as-role.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let db: TestDb;
let topicId: number;
let manualTopicId: number;
const ids: Record<string, number> = {};

const worker = <T>(fn: (tx: TransactionSql) => Promise<T>) => asConnected(db.worker, fn);
const workerCode = (fn: (tx: TransactionSql) => Promise<unknown>) => sqlErrorCode(() => worker(fn));

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  const su = db.superuser;
  [{ id: topicId }] = await su<[{ id: number }]>`
    INSERT INTO topic (meeting_id, title, context, origin) VALUES ('m-001', 'Sujet IA', 'Contexte', 'ai') RETURNING id`;
  const item = async (name: string, extra: Record<string, unknown> = {}) => {
    const [row] = await su<[{ id: number }]>`
      INSERT INTO item ${su({ org_id: 'org-tilleul', meeting_id: 'm-001', topic_id: topicId, title: name, origin: 'ai', ...extra })}
      RETURNING id`;
    await su`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${row.id}, 1, 'Citation')`;
    await su`INSERT INTO item_note (item_id, missing_ref) VALUES (${row.id}, 'Grille')`;
    ids[name] = row.id;
  };
  await item('libre');
  await item('libre2');
  await item('ajoutée', { origin: 'manual', created_by: 'u-103' });
  await item('cochée', { done_at: new Date(), done_by: 'u-103' });
  await item('partagée');
  await item('ancienne');
  await item('nouvelle');
  await su`INSERT INTO item_share (org_id, item_id, user_id, shared_by) VALUES ('org-tilleul', ${ids['partagée']!}, 'u-108', 'u-102')`;
  await su`INSERT INTO replacement (old_item_id, new_item_id, linked_by) VALUES (${ids['ancienne']!}, ${ids['nouvelle']!}, 'u-102')`;
  // Une correction faite par une personne, par la porte normale de l'API
  await item('corrigée');
  await new Db(db.login).withUser('u-103', (tx) => tx`UPDATE item SET title = 'Corrigée' WHERE id = ${ids['corrigée']!}`);
  // Un sujet créé par une personne (« Ajouts des participants »)
  manualTopicId = await new Db(db.login).withUser('u-103', async (tx) => {
    const [row] = await tx<[{ id: number }]>`
      INSERT INTO topic (meeting_id, title, context) VALUES ('m-001', 'Ajouts des participants', '') RETURNING id`;
    return row.id;
  });
});
afterAll(async () => {
  await db?.close();
});

const protectedLines = ['ajoutée', 'cochée', 'partagée', 'ancienne', 'nouvelle', 'corrigée'];

describe('une ligne ajoutée par une personne est signée par la base', () => {
  test('auteur et origine viennent de l’identité, pas de la requête', async () => {
    const row = await new Db(db.login).withUser('u-103', async (tx) => {
      const [inserted] = await tx`
        INSERT INTO item (org_id, meeting_id, topic_id, title, origin, created_by)
        VALUES ('org-tilleul', 'm-001', ${topicId}, 'Ajout', 'ai', 'u-102')
        RETURNING origin, created_by`;
      return { ...inserted };
    });
    expect(row).toEqual({ origin: 'manual', created_by: 'u-103' });
  });

  test('un sujet ajouté par une personne est signé aussi', async () => {
    const [topic] = await db.superuser`SELECT origin, created_by FROM topic WHERE id = ${manualTopicId}`;
    expect({ ...topic }).toEqual({ origin: 'manual', created_by: 'u-103' });
  });
});

describe('le worker ne décide rien à la place d’une personne', () => {
  test('il ne peut pas créer une ligne déjà « Faite », ni la signer au nom de quelqu’un', async () => {
    const attempts = [
      { done_at: new Date(), done_by: 'u-103', kind: 'action' },
      { created_by: 'u-103' },
    ];
    for (const extra of attempts) {
      const code = await workerCode((tx) => tx`
        INSERT INTO item ${tx({ org_id: 'org-tilleul', meeting_id: 'm-001', topic_id: topicId, title: 'x', origin: 'ai', ...extra })}`);
      expect(code, JSON.stringify(Object.keys(extra))).toBe('42501');
    }
  });

  test('il ne peut pas cocher « Fait » sur une ligne libre', async () => {
    const code = await workerCode((tx) => tx`
      UPDATE item SET done_at = now(), done_by = 'u-103' WHERE id = ${ids['libre']!}`);
    expect(code).toBe('42501');
  });

  test.each(protectedLines)('ligne %s : ni modifiée, ni supprimée, ni sa citation, ni sa note', async (name) => {
    const id = ids[name]!;
    const statements = [
      (tx: TransactionSql) => tx`UPDATE item SET title = 'Écrasé' WHERE id = ${id}`,
      (tx: TransactionSql) => tx`DELETE FROM item_evidence WHERE item_id = ${id}`,
      (tx: TransactionSql) => tx`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${id}, 2, 'x')`,
      (tx: TransactionSql) => tx`UPDATE item_note SET missing_ref = 'Écrasé' WHERE item_id = ${id}`,
      (tx: TransactionSql) => tx`DELETE FROM item_note WHERE item_id = ${id}`,
      (tx: TransactionSql) => tx`DELETE FROM item WHERE id = ${id}`,
    ];
    for (const [i, statement] of statements.entries()) {
      expect(await workerCode(statement), `${name} #${i}`).toBe('42501');
    }
  });

  test('une ligne libre se remplace : citation, note et ligne supprimées', async () => {
    const id = ids['libre']!;
    const counts = await worker(async (tx) => [
      (await tx`DELETE FROM item_evidence WHERE item_id = ${id}`).count,
      (await tx`DELETE FROM item_note WHERE item_id = ${id}`).count,
      (await tx`DELETE FROM item WHERE id = ${id}`).count,
    ]);
    expect(counts).toEqual([1, 1, 1]);
  });

  test('un sujet ajouté ou corrigé par une personne n’est ni modifié ni supprimé', async () => {
    const corrected = await new Db(db.login).withUser('u-103', async (tx) => {
      const [row] = await tx<[{ id: number }]>`
        INSERT INTO topic (meeting_id, title, context) VALUES ('m-001', 'Corrigé', 'x') RETURNING id`;
      return row.id;
    });
    for (const id of [manualTopicId, corrected]) {
      expect(await workerCode((tx) => tx`UPDATE topic SET context = 'Écrasé' WHERE id = ${id}`)).toBe('42501');
      expect(await workerCode((tx) => tx`DELETE FROM topic WHERE id = ${id}`)).toBe('42501');
    }
  });

  test('un sujet de l’IA non corrigé se modifie', async () => {
    const result = await worker((tx) => tx`UPDATE topic SET context = 'Nouveau' WHERE id = ${topicId}`);
    expect(result.count).toBe(1);
  });
});

describe('worker.item_is_free : réservée au worker', () => {
  test('le worker sait quelles lignes sont libres, sans lire les partages', async () => {
    const rows = await worker((tx) => tx<{ title: string; free: boolean }[]>`
      SELECT title, worker.item_is_free(id) AS free FROM item WHERE meeting_id = 'm-001' ORDER BY id`);
    const byTitle = Object.fromEntries(rows.map((r) => [r.title, r.free]));
    expect(byTitle).toMatchObject({
      libre: true, libre2: true, ajoutée: false, cochée: false, partagée: false,
      ancienne: false, nouvelle: false, Corrigée: false,
    });
  });

  test('ni app_api ni app_ingest ne peuvent l’appeler : elle révélerait un partage', async () => {
    for (const role of ['app_api', 'app_ingest'] as const) {
      const code = await sqlErrorCode(() =>
        asRole(db.login, role, 'u-102', (tx) => tx`SELECT worker.item_is_free(${ids['partagée']!})`),
      );
      expect(code, role).toBe('42501');
    }
  });
});

describe('les personnes gardent la main', () => {
  test('une participante corrige et coche « Fait » une ligne proposée par l’IA', async () => {
    const row = await new Db(db.login).withUser('u-103', async (tx) => {
      const [updated] = await tx`
        UPDATE item SET title = 'Corrigé', done_at = now(), done_by = 'u-103' WHERE id = ${ids['libre2']!}
        RETURNING updated_by, done_by`;
      return { ...updated };
    });
    expect(row).toEqual({ updated_by: 'u-103', done_by: 'u-103' });
  });
});
