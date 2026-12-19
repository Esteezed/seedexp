// Tables écrites par l'extraction (étape 4) : « Écartés » et suggestions de voix.
// Même règle que la transcription : on les voit si on peut lire la réunion, sinon rien.
// Seul le worker les écrit ; app_api et app_ingest n'y écrivent rien.
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { asConnected, asRole, sqlErrorCode } from '../authz/as-role.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let db: TestDb;
let users: string[];

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  users = (await db.superuser<{ id: string }[]>`SELECT id FROM app_user ORDER BY id`).map((r) => r.id);
  // Une ligne par réunion dans chaque table, écrite comme le ferait le worker
  const meetings = await db.superuser<{ id: string; org_id: string }[]>`SELECT id, org_id FROM meeting ORDER BY id`;
  for (const m of meetings) {
    await db.worker`
      INSERT INTO set_aside (org_id, meeting_id, position, title, reason, evidence)
      VALUES (${m.org_id}, ${m.id}, 0, 'Écarté', 'vague', '{0}')`;
    const [voice] = await db.superuser<{ label: string }[]>`
      SELECT label FROM meeting_speaker WHERE meeting_id = ${m.id} ORDER BY label LIMIT 1`;
    const [person] = await db.superuser<{ user_id: string }[]>`
      SELECT user_id FROM meeting_access WHERE meeting_id = ${m.id} ORDER BY user_id LIMIT 1`;
    await db.worker`
      INSERT INTO speaker_suggestion (org_id, meeting_id, label, user_id, evidence)
      VALUES (${m.org_id}, ${m.id}, ${voice!.label}, ${person!.user_id}, '{0}')`;
  }
});
afterAll(async () => {
  await db?.close();
});

async function readableMeetings(userId: string): Promise<string[]> {
  const rows = await db.superuser<{ meeting_id: string }[]>`
    SELECT meeting_id FROM meeting_access WHERE user_id = ${userId} ORDER BY meeting_id`;
  return rows.map((r) => r.meeting_id);
}

for (const table of ['set_aside', 'speaker_suggestion'] as const) {
  test(`${table} : chacun ne voit que les lignes des réunions qu'il peut lire`, async () => {
    expect(users).toHaveLength(22);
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

  test(`${table} : app_api et app_ingest n'écrivent rien`, async () => {
    const statements = [
      `INSERT INTO ${table} (meeting_id) VALUES ('m-001')`,
      `UPDATE ${table} SET meeting_id = meeting_id`,
      `DELETE FROM ${table}`,
    ];
    for (const role of ['app_api', 'app_ingest'] as const) {
      for (const statement of statements) {
        const code = await sqlErrorCode(() => asRole(db.login, role, 'u-102', (tx) => tx.unsafe(statement)));
        expect(code, `${role} ${statement}`).toBe('42501');
      }
    }
  });

  test(`${table} : le worker remplace les lignes, sans les modifier`, async () => {
    const deleted = await asConnected(db.worker, (tx) => tx.unsafe(`DELETE FROM ${table} WHERE meeting_id = 'm-001'`));
    expect(deleted.count).toBe(1);
    const code = await sqlErrorCode(() =>
      asConnected(db.worker, (tx) => tx.unsafe(`UPDATE ${table} SET evidence = evidence`)),
    );
    expect(code).toBe('42501');
  });
}

test('une suggestion de voix ne peut pas désigner une personne d’une autre organisation', async () => {
  const code = await sqlErrorCode(() =>
    asConnected(db.worker, async (tx) => {
      const [voice] = await tx<{ label: string }[]>`SELECT label FROM meeting_speaker WHERE meeting_id = 'm-001' LIMIT 1`;
      await tx`DELETE FROM speaker_suggestion WHERE meeting_id = 'm-001'`;
      await tx`
        INSERT INTO speaker_suggestion (org_id, meeting_id, label, user_id, evidence)
        VALUES ('org-tilleul', 'm-001', ${voice!.label}, 'u-201', '{0}')`;
    }),
  );
  expect(code).toBe('23503');
});

test('une suggestion ne vaut que pour une voix de la réunion', async () => {
  const code = await sqlErrorCode(() =>
    asConnected(db.worker, (tx) => tx`
      INSERT INTO speaker_suggestion (org_id, meeting_id, label, user_id, evidence)
      VALUES ('org-tilleul', 'm-001', 'Voix inventée', 'u-102', '{0}')`),
  );
  expect(code).toBe('23503');
});
