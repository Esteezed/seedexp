// Partager (cadrage, point 4). Toutes les routes passent par withUser : la base décide.
// - Une personne présente partage des lignes avec des collègues de son organisation, et retire
//   un partage de ligne. Une personne qui lit seulement ne partage rien.
// - Le propriétaire seul partage tout le compte rendu, en lecture seule, et retire ce partage.
// - Sans droit, la réponse est un 404, comme pour une réunion qui n'existe pas (règle 3).
// Les données de test sont inventées ; les personnes et les réunions sont celles du jeu fourni.
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { call, createTestApp, signIn } from '../setup/http.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const NOT_FOUND = { error: 'introuvable' };
const INVALID = { error: 'donnees_invalides' };
// m-002 : u-102 propriétaire ; u-103, u-104 et u-107 participants ; u-101 lit par partage
const MEETING = 'm-002';
const OWNER = 'u-102';
const INES = 'u-103';
const THEO = 'u-104';
const SHARED = 'u-101';
// Cabinet Tilleul, sans accès à m-002
const SOPHIE = 'u-105';
const ANTOINE = 'u-106';
const OTHER_ORG = 'u-201';

let db: TestDb;
let app: NestFastifyApplication;
let topicId: number;
let otherMeetingItem: number;
const cookies = new Map<string, string>();

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  [{ id: topicId }] = await db.worker<[{ id: number }]>`
    INSERT INTO topic (meeting_id, title, context, origin, position) VALUES (${MEETING}, 'Sujet', 'Contexte du sujet', 'ai', 0)
    RETURNING id`;
  const [{ id: otherTopic }] = await db.worker<[{ id: number }]>`
    INSERT INTO topic (meeting_id, title, context, origin, position) VALUES ('m-005', 'Autre', 'Autre contexte', 'ai', 0)
    RETURNING id`;
  otherMeetingItem = await aiItem('m-005', otherTopic);
  app = await createTestApp(db);
  for (const user of [OWNER, INES, THEO, SHARED, SOPHIE, ANTOINE, OTHER_ORG]) cookies.set(user, await signIn(app, user));
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

beforeEach(async () => {
  await db.superuser`DELETE FROM item_share`;
  await db.superuser`DELETE FROM meeting_access WHERE meeting_id = ${MEETING} AND user_id IN (${SOPHIE}, ${ANTOINE})`;
});

const as = (user: string) => ({
  get: (url: string) => call(app, 'GET', url, { cookie: cookies.get(user)! }),
  post: (url: string, body: unknown = {}) => call(app, 'POST', url, { cookie: cookies.get(user)!, body }),
  delete: (url: string) => call(app, 'DELETE', url, { cookie: cookies.get(user)! }),
});

/** Une ligne proposée par l'analyse, avec sa citation. */
async function aiItem(meetingId = MEETING, topic = topicId, state = 'proposed'): Promise<number> {
  const [row] = await db.worker<{ id: number }[]>`
    INSERT INTO item (org_id, meeting_id, topic_id, kind, title, state, due_text, origin)
    VALUES ('org-tilleul', ${meetingId}, ${topic}, 'action', 'Texte de l’analyse', ${state}, 'jeudi', 'ai')
    RETURNING id`;
  await db.worker`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${row!.id}, 2, 'Citation recopiée')`;
  return row!.id;
}

const shares = () => db.superuser<{ item_id: number; user_id: string; include_quote: boolean; shared_by: string }[]>`
  SELECT item_id, user_id, include_quote, shared_by FROM item_share ORDER BY item_id, user_id`;

const access = (userId: string) => db.superuser<{ level: string }[]>`
  SELECT level FROM meeting_access WHERE meeting_id = ${MEETING} AND user_id = ${userId}`;

const shareLines = (user: string, body: unknown) => as(user).post(`/api/meetings/${MEETING}/shares`, body);

describe('partager des lignes', () => {
  let first: number;
  let second: number;
  beforeEach(async () => {
    first = await aiItem();
    second = await aiItem();
  });

  test('une personne présente partage deux lignes avec deux collègues : signé par elle, sans la case', async () => {
    const result = await shareLines(INES, { item_ids: [first, second], user_ids: [SOPHIE, ANTOINE], include_quote: false });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ shared: 4 });
    expect(await shares()).toEqual([
      { item_id: first, user_id: SOPHIE, include_quote: false, shared_by: INES },
      { item_id: first, user_id: ANTOINE, include_quote: false, shared_by: INES },
      { item_id: second, user_id: SOPHIE, include_quote: false, shared_by: INES },
      { item_id: second, user_id: ANTOINE, include_quote: false, shared_by: INES },
    ].sort((a, b) => a.item_id - b.item_id || a.user_id.localeCompare(b.user_id)));

    // Sophie reçoit des lignes, ni la réunion, ni le sujet, ni la citation
    const received = await as(SOPHIE).get('/api/shared-with-me');
    expect(received.json.items.map((i: { id: number }) => i.id).sort()).toEqual([first, second].sort());
    expect(received.json.items[0].shared.by).toMatchObject({ id: INES });
    const line = await as(SOPHIE).get(`/api/items/${first}`);
    expect(line.status).toBe(200);
    expect(line.json).toMatchObject({ meeting: null, topic: null, evidence: [] });
    expect((await as(SOPHIE).get(`/api/meetings/${MEETING}`)).status).toBe(404);
  });

  test('avec la case : le collègue lit le sujet, son contexte et la citation, jamais la réunion', async () => {
    expect((await shareLines(INES, { item_ids: [first], user_ids: [SOPHIE], include_quote: true })).status).toBe(200);
    const line = await as(SOPHIE).get(`/api/items/${first}`);
    expect(line.json.meeting).toBeNull();
    expect(line.json.topic).toMatchObject({ title: 'Sujet', context: 'Contexte du sujet' });
    expect(line.json.evidence.map((e: { quote: string }) => e.quote)).toEqual(['Citation recopiée']);
  });

  test('partager à nouveau ajoute la case, mais ne la retire jamais en silence', async () => {
    await shareLines(INES, { item_ids: [first], user_ids: [SOPHIE], include_quote: false });
    const upgraded = await shareLines(THEO, { item_ids: [first], user_ids: [SOPHIE], include_quote: true });
    expect(upgraded.json).toEqual({ shared: 1 });
    expect(await shares()).toEqual([{ item_id: first, user_id: SOPHIE, include_quote: true, shared_by: THEO }]);

    const again = await shareLines(INES, { item_ids: [first], user_ids: [SOPHIE], include_quote: false });
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ shared: 0 });
    expect(await shares()).toEqual([{ item_id: first, user_id: SOPHIE, include_quote: true, shared_by: THEO }]);
  });

  test('le propriétaire partage aussi des lignes', async () => {
    expect((await shareLines(OWNER, { item_ids: [first], user_ids: [SOPHIE], include_quote: false })).status).toBe(200);
    expect(await shares()).toHaveLength(1);
  });

  test.each([
    ['une personne qui lit par partage', SHARED],
    ['une autre organisation', OTHER_ORG],
    ['un collègue sans accès', SOPHIE],
  ])('%s ne partage rien : 404', async (_label, user) => {
    const result = await shareLines(user, { item_ids: [first], user_ids: [ANTOINE], include_quote: false });
    expect(result.status).toBe(404);
    expect(result.json).toEqual(NOT_FOUND);
    expect(await shares()).toEqual([]);
  });

  test('une réunion qui n’existe pas : la même réponse', async () => {
    const result = await as(INES).post('/api/meetings/m-999/shares', { item_ids: [first], user_ids: [SOPHIE], include_quote: false });
    expect(result.status).toBe(404);
    expect(result.json).toEqual(NOT_FOUND);
  });

  test('une ligne d’une autre réunion dans la liste : 404, et rien n’est écrit', async () => {
    const result = await shareLines(INES, { item_ids: [first, otherMeetingItem], user_ids: [SOPHIE], include_quote: false });
    expect(result.status).toBe(404);
    expect(await shares()).toEqual([]);
  });

  test('une ligne retirée du compte rendu ne se partage pas', async () => {
    const removed = await aiItem(MEETING, topicId, 'rejected');
    const result = await shareLines(INES, { item_ids: [first, removed], user_ids: [SOPHIE], include_quote: false });
    expect(result.status).toBe(400);
    expect(result.json).toEqual({ error: 'ligne_retiree' });
    expect(await shares()).toEqual([]);
  });

  test('une personne d’une autre organisation : inconnue, et rien n’est écrit', async () => {
    const result = await shareLines(INES, { item_ids: [first], user_ids: [SOPHIE, OTHER_ORG], include_quote: false });
    expect(result.status).toBe(400);
    expect(result.json).toEqual({ error: 'destinataire_inconnu' });
    expect(await shares()).toEqual([]);
  });

  test('ni à soi-même, ni à une personne qui lit déjà la réunion', async () => {
    expect((await shareLines(INES, { item_ids: [first], user_ids: [INES], include_quote: false })).json)
      .toEqual({ error: 'destinataire_invalide' });
    for (const reader of [THEO, SHARED, OWNER]) {
      const result = await shareLines(INES, { item_ids: [first], user_ids: [reader], include_quote: false });
      expect(result.status).toBe(400);
      expect(result.json).toEqual({ error: 'destinataire_a_deja_acces' });
    }
    expect(await shares()).toEqual([]);
  });

  test.each([
    ['sans ligne', { item_ids: [], user_ids: [SOPHIE], include_quote: false }],
    ['sans destinataire', { item_ids: [1], user_ids: [], include_quote: false }],
    ['sans la case', { item_ids: [1], user_ids: [SOPHIE] }],
    ['un auteur envoyé par le client', { item_ids: [1], user_ids: [SOPHIE], include_quote: false, shared_by: OWNER }],
    ['un identifiant mal formé', { item_ids: [1], user_ids: ["u-105' OR 1=1"], include_quote: false }],
  ])('corps refusé : %s', async (_label, body) => {
    const result = await shareLines(INES, body);
    expect(result.status).toBe(400);
    expect(result.json).toEqual(INVALID);
  });
});

describe('voir et retirer un partage de ligne', () => {
  let id: number;
  beforeEach(async () => {
    id = await aiItem();
    await shareLines(INES, { item_ids: [id], user_ids: [SOPHIE], include_quote: true });
  });

  const reportItem = async (user: string) => {
    const report = await as(user).get(`/api/meetings/${MEETING}/report`);
    return report.json.topics.flatMap((t: { items: unknown[] }) => t.items).find((i: { id: number }) => i.id === id);
  };

  test('chaque ligne partagée dit avec qui, pour les personnes présentes', async () => {
    const item = await reportItem(THEO);
    expect(item.shares).toEqual([
      { user: { id: SOPHIE, name: 'Sophie Garnier', title: expect.any(String) }, include_quote: true,
        by: { id: INES, name: 'Inès Benali', title: expect.any(String) }, at: expect.any(String) },
    ]);
  });

  test('une personne qui lit par partage ne voit pas à qui les lignes sont partagées', async () => {
    expect((await reportItem(SHARED)).shares).toEqual([]);
  });

  test('une autre personne présente retire le partage : le collègue ne voit plus rien, aussitôt', async () => {
    const result = await as(THEO).delete(`/api/items/${id}/shares/${SOPHIE}`);
    expect(result.status).toBe(204);
    expect(await shares()).toEqual([]);
    expect((await as(SOPHIE).get(`/api/items/${id}`)).status).toBe(404);
    expect((await as(SOPHIE).get('/api/shared-with-me')).json.items).toEqual([]);
  });

  test.each([
    ['une personne qui lit par partage', SHARED],
    ['une autre organisation', OTHER_ORG],
    ['le collègue qui a reçu la ligne', SOPHIE],
  ])('%s ne retire rien : 404', async (_label, user) => {
    const result = await as(user).delete(`/api/items/${id}/shares/${SOPHIE}`);
    expect(result.status).toBe(404);
    expect(result.json).toEqual(NOT_FOUND);
    expect(await shares()).toHaveLength(1);
  });

  test('un partage qui n’existe pas : 404', async () => {
    expect((await as(THEO).delete(`/api/items/${id}/shares/${ANTOINE}`)).status).toBe(404);
    expect((await as(THEO).delete(`/api/items/${id}/shares/pas-un-id`)).status).toBe(404);
  });
});

describe('partager tout le compte rendu', () => {
  const shareMeeting = (user: string, body: unknown) => as(user).post(`/api/meetings/${MEETING}/access`, body);

  test('le propriétaire le partage : le collègue lit la réunion et sa transcription, sans corriger', async () => {
    const result = await shareMeeting(OWNER, { user_ids: [SOPHIE, ANTOINE] });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ shared: 2 });
    expect(await access(SOPHIE)).toEqual([{ level: 'shared' }]);
    const meeting = await as(SOPHIE).get(`/api/meetings/${MEETING}`);
    expect(meeting.status).toBe(200);
    expect(meeting.json).toMatchObject({ my_level: 'shared', can_edit: false, is_owner: false });
    expect((await as(SOPHIE).get(`/api/meetings/${MEETING}/transcript`)).status).toBe(200);
  });

  test.each([
    ['une personne présente', INES],
    ['une personne qui lit par partage', SHARED],
    ['une autre organisation', OTHER_ORG],
  ])('%s ne le partage pas : 404', async (_label, user) => {
    const result = await shareMeeting(user, { user_ids: [SOPHIE] });
    expect(result.status).toBe(404);
    expect(result.json).toEqual(NOT_FOUND);
    expect(await access(SOPHIE)).toEqual([]);
  });

  test('ni à une autre organisation, ni à soi-même, ni à une personne qui a déjà accès', async () => {
    expect((await shareMeeting(OWNER, { user_ids: [SOPHIE, OTHER_ORG] })).json).toEqual({ error: 'destinataire_inconnu' });
    expect((await shareMeeting(OWNER, { user_ids: [OWNER] })).json).toEqual({ error: 'destinataire_invalide' });
    expect((await shareMeeting(OWNER, { user_ids: [INES] })).json).toEqual({ error: 'destinataire_a_deja_acces' });
    expect(await access(SOPHIE)).toEqual([]);
    expect(await access(INES)).toEqual([{ level: 'participant' }]);
  });

  test('corps refusé : sans destinataire, ou avec un niveau envoyé par le client', async () => {
    expect((await shareMeeting(OWNER, { user_ids: [] })).json).toEqual(INVALID);
    expect((await shareMeeting(OWNER, { user_ids: [SOPHIE], level: 'participant' })).json).toEqual(INVALID);
  });

  test('le propriétaire retire ce partage : le collègue ne voit plus rien, aussitôt', async () => {
    await shareMeeting(OWNER, { user_ids: [SOPHIE] });
    const result = await as(OWNER).delete(`/api/meetings/${MEETING}/access/${SOPHIE}`);
    expect(result.status).toBe(204);
    expect(await access(SOPHIE)).toEqual([]);
    expect((await as(SOPHIE).get(`/api/meetings/${MEETING}`)).status).toBe(404);
  });

  test('personne d’autre ne retire ce partage, et le propriétaire ne retire jamais un participant', async () => {
    await shareMeeting(OWNER, { user_ids: [SOPHIE] });
    for (const user of [INES, SHARED, OTHER_ORG, SOPHIE]) {
      expect((await as(user).delete(`/api/meetings/${MEETING}/access/${SOPHIE}`)).status).toBe(404);
    }
    expect(await access(SOPHIE)).toEqual([{ level: 'shared' }]);
    expect((await as(OWNER).delete(`/api/meetings/${MEETING}/access/${INES}`)).status).toBe(404);
    expect(await access(INES)).toEqual([{ level: 'participant' }]);
  });
});

describe('collègues à qui partager', () => {
  test('ceux de mon organisation, sauf moi, avec leur fonction et leur e-mail', async () => {
    const result = await as(INES).get('/api/colleagues');
    expect(result.status).toBe(200);
    const ids = result.json.colleagues.map((c: { id: string }) => c.id);
    // Par nom : Antoine, Camille, Hugo, Karim, Léa, Sophie, Théo
    expect(ids).toEqual(['u-106', 'u-101', 'u-102', 'u-108', 'u-107', 'u-105', 'u-104']);
    expect(result.json.colleagues.find((c: { id: string }) => c.id === SOPHIE))
      .toEqual({ id: SOPHIE, name: 'Sophie Garnier', title: 'Responsable des ressources humaines', email: expect.stringContaining('@') });
  });

  test('l’autre organisation ne voit que les siens', async () => {
    const ids = (await as(OTHER_ORG).get('/api/colleagues')).json.colleagues.map((c: { id: string }) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id: string) => id.startsWith('u-2'))).toBe(true);
  });

  test('sans personne choisie : 401', async () => {
    expect((await call(app, 'GET', '/api/colleagues')).status).toBe(401);
  });
});
