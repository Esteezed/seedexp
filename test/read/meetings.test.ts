// Routes de lecture des réunions. Chaque réponse est comparée aux accès de la base,
// eux-mêmes vérifiés contre la matrice du cadrage par test/authz/matrix.test.ts.
// Pas d'accès = 404, avec exactement le même corps qu'une réunion qui n'existe pas.
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { createReportFixture, type ReportFixture } from '../setup/fixtures.ts';
import { call, createTestApp, signIn } from '../setup/http.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const NOT_FOUND = '{"error":"introuvable"}';

let db: TestDb;
let app: NestFastifyApplication;
let f: ReportFixture;
let users: string[];
let meetings: string[];
/** user_id → (meeting_id → niveau), lu par le superutilisateur */
const access = new Map<string, Map<string, string>>();
const cookies = new Map<string, string>();

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  f = await createReportFixture(db.superuser);
  // Le compte rendu de test : une action, une décision, une ligne rejetée, et un sujet « Aussi abordé »
  await db.superuser`
    UPDATE item SET kind = 'action', origin = 'ai', owner_id = 'u-103', due_text = 'jeudi', due_date = '2026-10-08', position = 1
    WHERE id = ${f.notShared}`;
  await db.superuser`UPDATE item SET kind = 'decision', origin = 'ai', position = 0 WHERE id = ${f.sharedWithoutQuote}`;
  await db.superuser`UPDATE item SET state = 'rejected', origin = 'ai', position = 2 WHERE id = ${f.sharedWithQuote}`;
  await db.superuser`UPDATE topic SET origin = 'ai', position = 0, evidence = '{4,5}' WHERE id = ${f.topicId}`;
  await db.superuser`
    INSERT INTO topic (meeting_id, title, context, origin, position, evidence)
    VALUES ('m-001', 'Parking', 'Travaux jusqu’en mars', 'ai', 1, '{9}')`;

  users = (await db.superuser<{ id: string }[]>`SELECT id FROM app_user ORDER BY id`).map((r) => r.id);
  meetings = (await db.superuser<{ id: string }[]>`SELECT id FROM meeting ORDER BY id`).map((r) => r.id);
  for (const user of users) access.set(user, new Map());
  for (const row of await db.superuser<{ user_id: string; meeting_id: string; level: string }[]>`
    SELECT user_id, meeting_id, level FROM meeting_access`) {
    access.get(row.user_id)!.set(row.meeting_id, row.level);
  }
  app = await createTestApp(db);
  for (const user of users) cookies.set(user, await signIn(app, user));
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

const get = (user: string, url: string) => call(app, 'GET', url, { cookie: cookies.get(user)! });

test('la base de comparaison est celle du cadrage : 22 personnes, 12 réunions, 54 accès', () => {
  expect(users).toHaveLength(22);
  expect(meetings).toHaveLength(12);
  expect([...access.values()].reduce((n, m) => n + m.size, 0)).toBe(54);
});

describe('chaque personne, chaque réunion', () => {
  test('la liste contient exactement les réunions accessibles, la plus récente d’abord', async () => {
    for (const user of users) {
      const result = await get(user, '/api/meetings');
      expect(result.status).toBe(200);
      const ids = result.json.meetings.map((m: { id: string }) => m.id);
      expect([...ids].sort(), user).toEqual([...access.get(user)!.keys()].sort());
      expect(result.json.total).toBe(ids.length);
      const dates = result.json.meetings.map((m: { started_at: string }) => Date.parse(m.started_at));
      expect(dates).toEqual([...dates].sort((a, b) => b - a));
    }
  });

  test('réunion, transcription, compte rendu : 200 avec accès, sinon 404 indiscernable', async () => {
    for (const user of users) {
      for (const meeting of meetings) {
        const allowed = access.get(user)!.has(meeting);
        for (const suffix of ['', '/transcript', '/report']) {
          const result = await get(user, `/api/meetings/${meeting}${suffix}`);
          expect(result.status, `${user} ${meeting}${suffix}`).toBe(allowed ? 200 : 404);
          if (!allowed) expect(result.body).toBe(NOT_FOUND);
        }
      }
    }
  });

  test('une réunion qui n’existe pas, ou un identifiant mal formé : le même 404', async () => {
    for (const url of ['/api/meetings/m-999', '/api/meetings/m-999/report', "/api/meetings/m-001'--", '/api/meetings/%00']) {
      const result = await get('u-102', url);
      expect(result.status, url).toBe(404);
      expect(result.body).toBe(NOT_FOUND);
    }
  });

  test('sans personne choisie : 401 partout', async () => {
    for (const url of ['/api/meetings', '/api/meetings/m-001', '/api/meetings/m-001/transcript', '/api/meetings/m-001/report']) {
      const result = await call(app, 'GET', url);
      expect(result.status, url).toBe(401);
    }
  });
});

describe('page d’une réunion', () => {
  test('niveau d’accès et droits de chacun, depuis meeting_access', async () => {
    const expected = { 'u-102': 'owner', 'u-103': 'participant', 'u-101': 'shared' } as const;
    for (const [user, level] of Object.entries(expected)) {
      const { json } = await get(user, '/api/meetings/m-001');
      expect(json).toMatchObject({
        id: 'm-001',
        my_level: level,
        can_edit: level !== 'shared',
        is_owner: level === 'owner',
      });
    }
  });

  test('les personnes qui ont accès, avec fonction et e-mail ; les voix ; l’état de l’analyse', async () => {
    const { json } = await get('u-103', '/api/meetings/m-001');
    const people = json.people.map((p: { id: string; level: string }) => [p.id, p.level]);
    expect(people.sort()).toEqual(
      [['u-101', 'shared'], ['u-102', 'owner'], ['u-103', 'participant'], ['u-104', 'participant'], ['u-107', 'participant']],
    );
    expect(json.people[0]).toEqual(expect.objectContaining({ name: expect.any(String), title: expect.any(String), email: expect.any(String) }));
    expect(json.speakers.length).toBeGreaterThan(0);
    expect(json.job).toEqual({
      status: 'pending', stage: null, attempts: 0, error_code: null, response_source: null, model: null,
      prompt_version: null, tokens_in: null, tokens_out: null, duration_ms: null,
    });
    expect(json.started_at).toBe('2026-10-05T07:30:00.000Z');
  });

  test('chaque voix : ses prises de parole, la première, et la suggestion de l’analyse tant qu’elle est à associer', async () => {
    await db.worker`
      INSERT INTO speaker_suggestion (org_id, meeting_id, label, user_id, evidence)
      VALUES ('org-trois-rivieres', 'm-012', 'Speaker 2', 'u-203', '{2,5}')`;
    const turns = await db.superuser<{ speaker: string; n: number; first: number }[]>`
      SELECT speaker, count(*)::int AS n, min(idx) AS first FROM turn WHERE meeting_id = 'm-012'
      GROUP BY speaker ORDER BY min(idx)`;
    const { json } = await get('u-212', '/api/meetings/m-012');
    expect(json.speakers).toEqual(turns.map((t) => ({
      label: t.speaker, user_id: null, external_idx: null, status: 'to_associate', turns: t.n, first_turn: t.first,
      suggestion: t.speaker === 'Speaker 2' ? { user_id: 'u-203', external_idx: null, evidence: [2, 5] } : null,
    })));
    // Une fois la voix associée par une personne, la suggestion ne sert plus
    await db.superuser`UPDATE meeting_speaker SET status = 'matched', user_id = 'u-212' WHERE meeting_id = 'm-012' AND label = 'Speaker 2'`;
    const after = await get('u-203', '/api/meetings/m-012');
    expect(after.json.speakers.find((s: { label: string }) => s.label === 'Speaker 2').suggestion).toBeNull();
  });

  test('partage bloqué : un compteur pour la propriétaire seulement, jamais la personne visée', async () => {
    expect((await get('u-207', '/api/meetings/m-010')).json.blocked_shares).toBe(1);
    for (const user of ['u-201', 'u-204', 'u-206', 'u-214']) {
      expect((await get(user, '/api/meetings/m-010')).json.blocked_shares, user).toBe(0);
    }
    const { body } = await get('u-207', '/api/meetings/m-010');
    expect(body).not.toContain('u-103');
    expect((await get('u-103', '/api/meetings/m-010')).status).toBe(404);
  });

  test('la transcription, dans l’ordre, avec les horodatages en secondes', async () => {
    const [{ n }] = await db.superuser<[{ n: number }]>`SELECT count(*)::int AS n FROM turn WHERE meeting_id = 'm-004'`;
    const { json } = await get('u-102', '/api/meetings/m-004/transcript');
    expect(json.turns).toHaveLength(n);
    expect(json.turns.map((t: { idx: number }) => t.idx)).toEqual([...Array(n).keys()]);
    expect(json.turns[0]).toEqual({
      idx: 0, speaker: expect.any(String), start: expect.any(Number), end: expect.any(Number), text: expect.any(String),
    });
  });
});

describe('compte rendu', () => {
  test('les sujets dans l’ordre, chacun avec ses lignes, citations et notes', async () => {
    const { json } = await get('u-104', '/api/meetings/m-001/report');
    expect(json.topics.map((t: { title: string }) => t.title)).toEqual(['Sujet de test', 'Parking']);
    const [topic, alsoDiscussed] = json.topics;
    expect(topic).toMatchObject({ id: f.topicId, context: 'Contexte de test', evidence: [4, 5], origin: 'ai' });
    expect(topic.items.map((i: { id: number }) => i.id)).toEqual([f.sharedWithoutQuote, f.notShared, f.sharedWithQuote]);
    const action = topic.items[1];
    expect(action).toMatchObject({
      kind: 'action', state: 'proposed', title: 'Élément non partagé', origin: 'ai',
      owner: { id: 'u-103', name: expect.any(String), title: expect.any(String) },
      due_text: 'jeudi', due_date: '2026-10-08', done: null, corrected: null,
      evidence: [{ turn_idx: 5, quote: 'Citation de test', speaker: expect.any(String), start: expect.any(Number) }],
      note: { missing_ref: 'Grille', note: 'Note de test' },
    });
    expect(topic.items[2].state).toBe('rejected');
    expect(alsoDiscussed).toMatchObject({ title: 'Parking', context: 'Travaux jusqu’en mars', items: [] });
  });

  test('les écartés pas encore gardés, dans l’ordre, avec leurs lignes', async () => {
    const [a, b] = await db.worker<{ id: number }[]>`
      INSERT INTO set_aside (org_id, meeting_id, position, title, reason, evidence) VALUES
        ('org-tilleul', 'm-001', 0, 'Peut-être un atelier', 'vague', '{3,4}'),
        ('org-tilleul', 'm-001', 1, 'Si le budget suit', 'conditional', '{7}'),
        ('org-tilleul', 'm-001', 2, 'Déjà gardé', 'withdrawn', '{8}')
      RETURNING id`;
    await db.superuser`UPDATE set_aside SET kept_item_id = ${f.notShared} WHERE meeting_id = 'm-001' AND position = 2`;
    const { json } = await get('u-104', '/api/meetings/m-001/report');
    expect(json.set_aside).toEqual([
      { id: a!.id, title: 'Peut-être un atelier', reason: 'vague', evidence: [3, 4] },
      { id: b!.id, title: 'Si le budget suit', reason: 'conditional', evidence: [7] },
    ]);
  });

  test('la personne à qui toute la réunion est partagée lit le même compte rendu', async () => {
    const owner = await get('u-102', '/api/meetings/m-001/report');
    const shared = await get('u-101', '/api/meetings/m-001/report');
    // Le même contenu. Seuls les partages de lignes diffèrent : la règle de item_share ne les
    // montre qu'aux personnes présentes, une personne qui lit seulement n'en voit aucun.
    type Report = { topics: { items: { shares: unknown[] }[] }[] };
    const withoutShares = (report: Report) => ({
      ...report,
      topics: report.topics.map((t) => ({ ...t, items: t.items.map((item) => ({ ...item, shares: null })) })),
    });
    expect(withoutShares(shared.json)).toEqual(withoutShares(owner.json));
    expect(owner.json.topics.flatMap((t: Report['topics'][number]) => t.items).some((i: { shares: unknown[] }) => i.shares.length > 0)).toBe(true);
    expect(shared.json.topics.flatMap((t: Report['topics'][number]) => t.items).every((i: { shares: unknown[] }) => i.shares.length === 0)).toBe(true);
  });

  test('la liste résume chaque réunion : sujets avec au moins une ligne, décisions et actions', async () => {
    const { json } = await get('u-102', '/api/meetings');
    const m001 = json.meetings.find((m: { id: string }) => m.id === 'm-001');
    expect(m001).toMatchObject({
      title: 'Point hebdo – mission Albane (semaine 1)', short_title: null, duration_minutes: expect.any(Number),
      my_level: 'owner', topics: ['Sujet de test'], decisions: 1, actions: 1,
      job: { status: 'pending', stage: null, attempts: 0, error_code: null },
    });
  });

  test('le déroulé de chaque carte : une barre par prise de parole, reprise si le compte rendu la cite', async () => {
    const { json } = await get('u-102', '/api/meetings');
    const m001 = json.meetings.find((m: { id: string }) => m.id === 'm-001');
    const [{ turns }] = await db.superuser<[{ turns: number }]>`SELECT count(*)::int AS turns FROM turn WHERE meeting_id = 'm-001'`;
    expect(m001.timeline).toHaveLength(turns);
    const cited = m001.timeline.flatMap(([, , isCited]: [number, number, boolean], idx: number) => (isCited ? [idx] : []));
    // Turn 5 : citée par les lignes ; 4 et 5 : le sujet de test ; 9 : « Parking », un fait « Aussi abordé »
    expect(cited).toEqual([4, 5, 9]);
    expect(m001.timeline[0]).toEqual([expect.any(Number), expect.any(Number), false]);
  });

  test('« Vient d’arriver » : les réunions dont l’analyse n’est pas finie, sans filtre de recherche', async () => {
    await db.superuser`
      UPDATE job SET status = 'done' WHERE meeting_id IN ('m-001', 'm-002', 'm-003')`;
    const { json } = await get('u-102', `/api/meetings?q=${encodeURIComponent('semaine 1')}`);
    expect(json.meetings.map((m: { id: string }) => m.id)).toEqual(['m-001']);
    expect(json.arriving.map((m: { id: string }) => m.id)).toEqual(['m-004']);
    await db.superuser`UPDATE job SET status = 'pending' WHERE meeting_id IN ('m-001', 'm-002', 'm-003')`;
  });
});
