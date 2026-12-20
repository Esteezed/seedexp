// Une ligne lue seule : par le lien copié, dans « Partagé avec moi » et dans « Mes actions ».
// Un élément partagé seul ne montre jamais la réunion d'origine, ni son titre (cadrage, point 4).
// Sans la case « Inclure le contexte et la citation » : ni sujet, ni contexte, ni citation.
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
const M001_TITLE = 'Point hebdo – mission Albane (semaine 1)';

let db: TestDb;
let app: NestFastifyApplication;
let f: ReportFixture;
const cookies = new Map<string, string>();

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  f = await createReportFixture(db.superuser);
  // Hugo (u-102) a partagé deux lignes de m-001 : à u-105 sans la case, à u-106 avec.
  // Chacun en est aussi le responsable, ce qui les fait entrer dans « Mes actions ».
  await db.superuser`UPDATE item SET owner_id = 'u-105', due_date = '2026-10-20' WHERE id = ${f.sharedWithoutQuote}`;
  await db.superuser`UPDATE item SET owner_id = 'u-106' WHERE id = ${f.sharedWithQuote}`;
  await db.superuser`UPDATE item SET owner_id = 'u-103' WHERE id = ${f.notShared}`;
  app = await createTestApp(db);
  for (const user of ['u-102', 'u-103', 'u-105', 'u-106', 'u-201']) cookies.set(user, await signIn(app, user));
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

const get = (user: string, url: string) => call(app, 'GET', url, { cookie: cookies.get(user)! });

describe('une ligne par son lien', () => {
  test('partagée sans la case : la ligne seule, sans réunion, sujet, contexte ni citation', async () => {
    const result = await get('u-105', `/api/items/${f.sharedWithoutQuote}`);
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({
      id: f.sharedWithoutQuote,
      title: 'Élément partagé sans citation',
      owner: { id: 'u-105' },
      meeting: null,
      topic: null,
      evidence: [],
      note: null,
      shared: { by: { id: 'u-102', name: 'Hugo Lemaire' }, at: expect.any(String), include_quote: false },
    });
    expect(result.body).not.toContain(M001_TITLE);
    expect(result.body).not.toContain('m-001');
    expect(result.body).not.toContain('Contexte de test');
    expect(result.body).not.toContain('Citation de test');
  });

  test('partagée avec la case : sujet, contexte et citation, toujours sans la réunion', async () => {
    const result = await get('u-106', `/api/items/${f.sharedWithQuote}`);
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({
      meeting: null,
      topic: { id: f.topicId, title: 'Sujet de test', context: 'Contexte de test' },
      // La citation est lisible, la transcription ne l'est pas : ni locuteur ni horodatage
      evidence: [{ turn_idx: 5, quote: 'Citation de test', speaker: null, start: null }],
      note: { missing_ref: 'Grille', note: 'Note de test' },
      shared: { include_quote: true },
    });
    expect(result.body).not.toContain(M001_TITLE);
    expect(result.body).not.toContain('m-001');
  });

  test('participant : la ligne avec sa réunion, son sujet et sa citation située dans la transcription', async () => {
    const result = await get('u-103', `/api/items/${f.notShared}`);
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({
      meeting: { id: 'm-001', title: M001_TITLE },
      topic: { id: f.topicId },
      evidence: [{ turn_idx: 5, quote: 'Citation de test', speaker: expect.any(String), start: expect.any(Number) }],
      shared: null,
    });
  });

  test('sans partage, le lien ne mène à rien : 404 indiscernable', async () => {
    const cases: [string, string][] = [
      ['u-105', `/api/items/${f.sharedWithQuote}`],
      ['u-105', `/api/items/${f.notShared}`],
      ['u-106', `/api/items/${f.sharedWithoutQuote}`],
      ['u-201', `/api/items/${f.notShared}`],
      ['u-102', '/api/items/999999'],
      ['u-102', '/api/items/abc'],
      ['u-102', '/api/items/-1'],
      ['u-102', '/api/items/1e3'],
    ];
    for (const [user, url] of cases) {
      const result = await get(user, url);
      expect(result.status, `${user} ${url}`).toBe(404);
      expect(result.body).toBe(NOT_FOUND);
    }
  });
});

describe('Partagé avec moi', () => {
  test('les lignes reçues, avec qui les a partagées et quand, jamais la réunion', async () => {
    const without = await get('u-105', '/api/shared-with-me');
    expect(without.json.items).toEqual([
      expect.objectContaining({
        id: f.sharedWithoutQuote, title: 'Élément partagé sans citation', topic: null,
        shared: { by: { id: 'u-102', name: 'Hugo Lemaire', title: expect.any(String) }, at: expect.any(String), include_quote: false },
      }),
    ]);
    const withQuote = await get('u-106', '/api/shared-with-me');
    expect(withQuote.json.items).toEqual([
      expect.objectContaining({ id: f.sharedWithQuote, topic: { id: f.topicId, title: 'Sujet de test', context: 'Contexte de test' } }),
    ]);
    for (const result of [without, withQuote]) {
      expect(result.body).not.toContain(M001_TITLE);
      expect(result.body).not.toContain('m-001');
      expect(result.json.items[0]).not.toHaveProperty('meeting');
    }
  });

  test('même pour une personne qui peut lire la réunion, c’est une ligne, pas une réunion', async () => {
    await db.superuser`
      INSERT INTO item_share (org_id, item_id, user_id, shared_by) VALUES ('org-tilleul', ${f.notShared}, 'u-103', 'u-102')`;
    const { json, body } = await get('u-103', '/api/shared-with-me');
    expect(json.items.map((i: { id: number }) => i.id)).toEqual([f.notShared]);
    expect(body).not.toContain(M001_TITLE);
    await db.superuser`DELETE FROM item_share WHERE item_id = ${f.notShared} AND user_id = 'u-103'`;
  });

  test('la citation, seulement si la case a été cochée : l’aperçu du partage dit vrai', async () => {
    const without = await get('u-105', '/api/shared-with-me');
    expect(without.json.items[0].evidence).toEqual([]);
    const withQuote = await get('u-106', '/api/shared-with-me');
    expect(withQuote.json.items[0].evidence).toEqual([{ turn_idx: 5, quote: 'Citation de test', speaker: null, start: null }]);
  });

  test('une ligne retirée du compte rendu n’y apparaît plus, et revient si on la remet', async () => {
    await db.superuser`UPDATE item SET state = 'rejected' WHERE id = ${f.sharedWithoutQuote}`;
    expect((await get('u-105', '/api/shared-with-me')).json.items).toEqual([]);
    await db.superuser`UPDATE item SET state = 'proposed' WHERE id = ${f.sharedWithoutQuote}`;
    expect((await get('u-105', '/api/shared-with-me')).json.items).toHaveLength(1);
  });

  test('rien de reçu : liste vide', async () => {
    expect((await get('u-102', '/api/shared-with-me')).json).toEqual({ items: [] });
  });
});

describe('Mes actions', () => {
  test('mes actions avec leur sujet, leur contexte et leur réunion', async () => {
    const { json } = await get('u-103', '/api/me/actions');
    expect(json.items).toEqual([
      expect.objectContaining({
        id: f.notShared,
        topic: { id: f.topicId, title: 'Sujet de test', context: 'Contexte de test' },
        meeting: { id: 'm-001', title: M001_TITLE, short_title: null, started_at: expect.any(String) },
      }),
    ]);
  });

  test('une action reçue par partage : jamais la réunion, et le sujet seulement si la case est cochée', async () => {
    const without = await get('u-105', '/api/me/actions');
    expect(without.json.items).toEqual([expect.objectContaining({ id: f.sharedWithoutQuote, meeting: null, topic: null })]);
    const withQuote = await get('u-106', '/api/me/actions');
    expect(withQuote.json.items).toEqual([
      expect.objectContaining({ id: f.sharedWithQuote, meeting: null, topic: expect.objectContaining({ id: f.topicId }) }),
    ]);
    for (const result of [without, withQuote]) expect(result.body).not.toContain(M001_TITLE);
  });

  test('la case « prise en compte » ne se coche que si la personne peut écrire dans la réunion', async () => {
    expect((await get('u-103', '/api/me/actions')).json.items).toEqual([expect.objectContaining({ id: f.notShared, can_ack: true })]);
    expect((await get('u-105', '/api/me/actions')).json.items).toEqual([
      expect.objectContaining({ id: f.sharedWithoutQuote, can_ack: false }),
    ]);
  });

  test('ni les décisions, ni les lignes rejetées, ni les actions des autres', async () => {
    await db.superuser`UPDATE item SET kind = 'decision' WHERE id = ${f.sharedWithoutQuote}`;
    await db.superuser`UPDATE item SET state = 'rejected' WHERE id = ${f.sharedWithQuote}`;
    expect((await get('u-105', '/api/me/actions')).json.items).toEqual([]);
    expect((await get('u-106', '/api/me/actions')).json.items).toEqual([]);
    expect((await get('u-102', '/api/me/actions')).json.items).toEqual([]);
  });

  test('sans personne choisie : 401', async () => {
    for (const url of ['/api/me/actions', '/api/shared-with-me', `/api/items/${f.notShared}`]) {
      expect((await call(app, 'GET', url)).status, url).toBe(401);
    }
  });
});
