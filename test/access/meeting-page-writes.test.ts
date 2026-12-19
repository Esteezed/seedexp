// Droits ouverts à l'étape 6, tous sur des tables de schema.sql (jamais sur celles de acces.sql) :
// - associer une voix (meeting_speaker) : une personne présente, vers une personne de la réunion ;
// - garder un « Écarté » (set_aside.kept_item_id) : vers une ligne de la même réunion ;
// - relancer une analyse (job) : une personne présente, si aucune analyse n'est en cours.
// Une personne à qui la réunion est partagée lit seulement ; une autre organisation ne voit rien.
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { asConnected, asRole, sqlErrorCode } from '../authz/as-role.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const MEETING = 'm-001';
let db: TestDb;
let participant: string;
let shared: string;
let voice: string;
let itemId: number;
let otherMeetingItem: number;
let setAsideId: number;

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  const level = async (lvl: string) => (await db.superuser<{ user_id: string }[]>`
    SELECT user_id FROM meeting_access WHERE meeting_id = ${MEETING} AND level = ${lvl} ORDER BY user_id LIMIT 1`)[0]!.user_id;
  participant = await level('participant');
  shared = await level('shared');
  voice = (await db.superuser<{ label: string }[]>`
    SELECT label FROM meeting_speaker WHERE meeting_id = ${MEETING} ORDER BY label LIMIT 1`)[0]!.label;
  const item = async (meetingId: string, org: string) => {
    const [topic] = await db.superuser<{ id: number }[]>`
      INSERT INTO topic (meeting_id, title, context) VALUES (${meetingId}, 'Sujet', '') RETURNING id`;
    return (await db.superuser<{ id: number }[]>`
      INSERT INTO item (org_id, meeting_id, topic_id, title) VALUES (${org}, ${meetingId}, ${topic!.id}, 'Ligne') RETURNING id`)[0]!.id;
  };
  itemId = await item(MEETING, 'org-tilleul');
  otherMeetingItem = await item('m-002', 'org-tilleul');
  setAsideId = (await db.worker<{ id: number }[]>`
    INSERT INTO set_aside (org_id, meeting_id, position, title, reason, evidence)
    VALUES ('org-tilleul', ${MEETING}, 0, 'Écarté', 'vague', '{0}') RETURNING id`)[0]!.id;
});
afterAll(async () => {
  await db?.close();
});

describe('associer une voix', () => {
  const associate = (userId: string, target: string | null, status = 'matched') =>
    asRole(db.login, 'app_api', userId, (tx) => tx`
      UPDATE meeting_speaker SET user_id = ${target}, external_idx = NULL, status = ${status}
      WHERE meeting_id = ${MEETING} AND label = ${voice}`);

  test('une personne présente associe une voix à une personne de la réunion', async () => {
    expect((await associate(participant, participant)).count).toBe(1);
  });

  test('ou la note comme personne externe, sans compte', async () => {
    expect((await associate(participant, null, 'external')).count).toBe(1);
  });

  test('une personne à qui la réunion est partagée, ou d’une autre organisation, ne change rien', async () => {
    expect((await associate(shared, participant)).count).toBe(0);
    expect((await associate('u-201', participant)).count).toBe(0);
  });

  test('jamais vers une personne absente de la réunion, même de la même organisation', async () => {
    const outsider = (await db.superuser<{ id: string }[]>`
      SELECT u.id FROM app_user u WHERE u.org_id = 'org-tilleul'
        AND NOT EXISTS (SELECT 1 FROM meeting_access a WHERE a.meeting_id = ${MEETING} AND a.user_id = u.id)
      ORDER BY u.id LIMIT 1`)[0]!.id;
    expect(await sqlErrorCode(() => associate(participant, outsider))).toBe('42501');
  });

  test('ni le nom de la voix ni la réunion ne se modifient', async () => {
    for (const statement of [
      `UPDATE meeting_speaker SET label = 'Autre' WHERE meeting_id = '${MEETING}'`,
      `UPDATE meeting_speaker SET meeting_id = 'm-002' WHERE meeting_id = '${MEETING}'`,
      `INSERT INTO meeting_speaker (org_id, meeting_id, label, status) VALUES ('org-tilleul', '${MEETING}', 'X', 'to_associate')`,
      `DELETE FROM meeting_speaker WHERE meeting_id = '${MEETING}'`,
    ]) {
      expect(await sqlErrorCode(() => asRole(db.login, 'app_api', participant, (tx) => tx.unsafe(statement))), statement)
        .toBe('42501');
    }
  });

  test('la porte d’entrée et le worker ne touchent pas aux voix', async () => {
    const statement = `UPDATE meeting_speaker SET status = 'external', user_id = NULL, external_idx = NULL`;
    expect(await sqlErrorCode(() => asRole(db.login, 'app_ingest', null, (tx) => tx.unsafe(statement)))).toBe('42501');
    expect(await sqlErrorCode(() => asConnected(db.worker, (tx) => tx.unsafe(statement)))).toBe('42501');
  });
});

describe('garder un « Écarté »', () => {
  const keep = (userId: string, target: number) =>
    asRole(db.login, 'app_api', userId, (tx) => tx`UPDATE set_aside SET kept_item_id = ${target} WHERE id = ${setAsideId}`);

  test('une personne présente le relie à la ligne créée dans la même réunion', async () => {
    expect((await keep(participant, itemId)).count).toBe(1);
  });

  test('jamais vers une ligne d’une autre réunion', async () => {
    expect(await sqlErrorCode(() => keep(participant, otherMeetingItem))).toBe('42501');
  });

  test('une personne à qui la réunion est partagée ne change rien', async () => {
    expect((await keep(shared, itemId)).count).toBe(0);
  });

  test('le reste de la ligne ne se modifie pas', async () => {
    const code = await sqlErrorCode(() => asRole(db.login, 'app_api', participant, (tx) => tx`
      UPDATE set_aside SET title = 'Autre' WHERE id = ${setAsideId}`));
    expect(code).toBe('42501');
  });
});

describe('relancer une analyse', () => {
  const retry = (userId: string, meetingId = MEETING, org = 'org-tilleul') =>
    asRole(db.login, 'app_api', userId, (tx) => tx`INSERT INTO job (org_id, meeting_id) VALUES (${org}, ${meetingId})`);

  test('une personne présente demande une nouvelle analyse quand aucune ne tourne', async () => {
    await db.superuser`UPDATE job SET status = 'failed', locked_at = NULL WHERE meeting_id = ${MEETING}`;
    expect((await retry(participant)).count).toBe(1);
  });

  test('pas deux analyses à la fois pour une réunion', async () => {
    await db.superuser`UPDATE job SET status = 'pending', locked_at = NULL WHERE meeting_id = ${MEETING}`;
    expect(await sqlErrorCode(() => retry(participant))).toBe('42501');
    await db.superuser`UPDATE job SET status = 'failed' WHERE meeting_id = ${MEETING}`;
  });

  test('ni une personne à qui la réunion est partagée, ni une autre organisation', async () => {
    expect(await sqlErrorCode(() => retry(shared))).toBe('42501');
    expect(await sqlErrorCode(() => retry('u-201'))).toBe('42501');
  });

  test('seulement la réunion et son organisation : l’état et le reste sont ceux de la base', async () => {
    const code = await sqlErrorCode(() => asRole(db.login, 'app_api', participant, (tx) => tx`
      INSERT INTO job (org_id, meeting_id, status) VALUES ('org-tilleul', ${MEETING}, 'done')`));
    expect(code).toBe('42501');
    const update = await sqlErrorCode(() => asRole(db.login, 'app_api', participant, (tx) => tx`
      UPDATE job SET status = 'done' WHERE meeting_id = ${MEETING}`));
    expect(update).toBe('42501');
  });
});
