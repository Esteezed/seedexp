// POST /api/ingest/meetings : clé de service, codes de réponse, et aucun contenu de réunion
// ni dans les réponses d'erreur ni dans les logs (règle 10).
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createApp } from '../../api/app.ts';
import { Db } from '../../api/db.ts';
import { readDataPayloads } from '../../api/ingest/load-data.ts';
import { setLogSink } from '../../shared/log.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const KEY = 'cle-de-service-pour-les-tests';
const SESSION_SECRET = 'secret-de-session-pour-les-tests-0123456789';
const SECRET = 'MARQUEUR-CONFIDENTIEL-7f3a';
const dataDir = fileURLToPath(new URL('../../data', import.meta.url));

let db: TestDb;
let app: NestFastifyApplication;
const logs: string[] = [];
const bodies: string[] = [];

// Une réunion dont le titre et une prise de parole portent un marqueur à ne jamais retrouver
const base = readDataPayloads(dataDir).find((p) => p.id === 'm-001')!;
const secretMeeting = {
  ...base,
  id: 't-http',
  title: `Réunion ${SECRET}`,
  turns: [...base.turns, { speaker: 'Hugo Lemaire', start: 500, end: 510, text: `Le code est ${SECRET}` }],
};

async function post(body: unknown, key: string | null = KEY, raw = false) {
  const response = await app.getHttpAdapter().getInstance().inject({
    method: 'POST',
    url: '/api/ingest/meetings',
    headers: {
      'content-type': 'application/json',
      ...(key === null ? {} : { authorization: `Bearer ${key}` }),
    },
    payload: raw ? (body as string) : JSON.stringify(body),
  });
  bodies.push(response.body);
  return { status: response.statusCode, json: response.json() as Record<string, unknown> };
}

beforeAll(async () => {
  setLogSink((line) => logs.push(line));
  db = await createTestDatabase();
  app = await createApp({ db: new Db(db.login), ingestKey: KEY , sessionSecret: SESSION_SECRET });
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  setLogSink(null);
});

test('sans clé ou avec une mauvaise clé : 401, rien n’est écrit', async () => {
  expect((await post(secretMeeting, null)).status).toBe(401);
  expect((await post(secretMeeting, 'mauvaise-cle-de-service')).status).toBe(401);
  const [row] = await db.superuser`SELECT count(*)::int AS n FROM meeting`;
  expect(row!.n).toBe(0);
});

test('données invalides : 400, avec le chemin et le code de chaque erreur, sans les valeurs', async () => {
  const invalid = { ...secretMeeting, duration_minutes: SECRET, turns: [{ speaker: SECRET, start: 'x' }] };
  const { status, json } = await post(invalid);
  expect(status).toBe(400);
  expect(json.error).toBe('donnees_invalides');
  expect(json.issues).toEqual(
    expect.arrayContaining([
      { path: 'duration_minutes', code: 'invalid_type' },
      { path: 'turns.0.start', code: 'invalid_type' },
    ]),
  );
});

test('JSON illisible : 400, sans recopier le texte reçu', async () => {
  const { status, json } = await post(`{"title": "${SECRET}", `, KEY, true);
  expect(status).toBe(400);
  expect(json).toEqual({ error: 'requete_invalide' });
});

test('réunion valide : 202, puis 202 avec le même job si elle revient', async () => {
  const first = await post(secretMeeting);
  expect(first.status).toBe(202);
  expect(first.json).toEqual({ meeting_id: 't-http', job_id: expect.any(Number), already_received: false });

  const again = await post(secretMeeting);
  expect(again.status).toBe(202);
  expect(again.json).toEqual({ meeting_id: 't-http', job_id: first.json.job_id, already_received: true });
});

test('même identifiant, autre contenu : 409', async () => {
  const { status, json } = await post({ ...secretMeeting, title: 'Un autre titre' });
  expect(status).toBe(409);
  expect(json).toEqual({ error: 'contenu_different', meeting_id: 't-http' });
});

test('référence inconnue : 422 avec les identifiants en cause', async () => {
  const { status, json } = await post({ ...secretMeeting, id: 't-http-2', participant_ids: ['u-102', 'u-999'] });
  expect(status).toBe(422);
  expect(json).toEqual({ error: 'utilisateur_inconnu', ids: ['u-999'] });
});

test('erreur interne : 500 générique, et le log ne garde que le code', async () => {
  const broken = await createTestDatabase();
  const brokenApp = await createApp({ db: new Db(broken.login), ingestKey: KEY , sessionSecret: SESSION_SECRET });
  await broken.close(); // la base ne répond plus
  const response = await brokenApp.getHttpAdapter().getInstance().inject({
    method: 'POST',
    url: '/api/ingest/meetings',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    payload: JSON.stringify({ ...secretMeeting, id: 't-http-3' }),
  });
  bodies.push(response.body);
  await brokenApp.close();
  expect(response.statusCode).toBe(500);
  expect(response.json()).toEqual({ error: 'erreur_interne' });
  expect(logs.some((l) => JSON.parse(l).event === 'erreur_interne')).toBe(true);
});

test('les logs ne contiennent que des identifiants, des durées, des compteurs et des codes', () => {
  expect(logs.length).toBeGreaterThan(0);
  for (const line of logs) {
    expect(line).not.toContain(SECRET);
    expect(line).not.toContain('Point hebdo');
    expect(line).not.toContain('Bon, on est tous là');
  }
  expect(logs.map((l) => JSON.parse(l))).toContainEqual(
    expect.objectContaining({ event: 'reunion_recue', meeting_id: 't-http', turns: secretMeeting.turns.length }),
  );
});

test('aucune réponse ne recopie le contenu reçu', () => {
  for (const body of bodies) expect(body).not.toContain(SECRET);
});
