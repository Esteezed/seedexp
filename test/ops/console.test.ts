// Console de l'opérateur (Seedext) : ce que coûtent les analyses, pour les deux organisations.
// Elle ne montre aucun contenu de réunion : des identifiants, des statuts, des tokens et des
// durées, comme les logs (règle 10). Une session client, même admin, n'y a pas accès : 404 (règle 3).
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createApp } from '../../api/app.ts';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { writeSnapshot } from '../../worker/snapshot.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { call, INGEST_KEY, SESSION_SECRET, signIn } from '../setup/http.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const evalDir = fileURLToPath(new URL('../../eval/resultats', import.meta.url));
const recordingsDir = fileURLToPath(new URL('../../fixtures/mistral', import.meta.url));

let db: TestDb;
let app: NestFastifyApplication;
let snapshotFile: string;

const MEETING_KEYS = [
  'analysis_ms', 'attempts', 'call_ms', 'cost_eur', 'duration_minutes', 'error_code', 'eval', 'has_corrige', 'id', 'model',
  'org_id', 'paid_eur', 'profile', 'prompt_version', 'response_source', 'stage', 'status', 'tokens_in', 'tokens_out', 'turns',
];

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  // Deux analyses finies, comme le worker les laisse : l'une relue, l'autre payée
  await db.superuser`
    UPDATE job SET status = 'done', finished_at = now(), model = 'mistral-small-2603', prompt_version = 'v2',
                   response_source = 'replay', tokens_in = 3306, tokens_out = 1123, duration_ms = 3200, attempts = 1
    WHERE meeting_id = 'm-003'`;
  await db.superuser`
    UPDATE job SET status = 'done', finished_at = now(), model = 'mistral-small-2603', prompt_version = 'v2',
                   response_source = 'mistral', tokens_in = 1000000, tokens_out = 1000000, duration_ms = 9000, attempts = 1
    WHERE meeting_id = 'm-010'`;
  await db.superuser`UPDATE job SET status = 'failed', finished_at = now(), attempts = 3, error_code = 'reponse_invalide' WHERE meeting_id = 'm-007'`;
  snapshotFile = join(mkdtempSync(join(tmpdir(), 'releve-ops-')), 'instantane.json');
  await writeSnapshot(db.worker, snapshotFile, 'replay');
  app = await createApp({
    db: new Db(db.login), ingestKey: INGEST_KEY, sessionSecret: SESSION_SECRET,
    ops: { snapshotFile, evalDir, recordingsDir, modelFile: join(snapshotFile, '..', 'modele.json'), relaunchFile: join(snapshotFile, '..', 'relance.json') },
  });
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

async function operator(): Promise<string> {
  const result = await call(app, 'POST', '/api/ops/session');
  expect(result.status).toBe(200);
  const cookie = result.setCookie.find((c) => c.startsWith('releve_ops='));
  expect(cookie).toBeDefined();
  expect(cookie).toMatch(/HttpOnly/i);
  return cookie!.split(';')[0]!;
}

describe('qui ouvre la console', () => {
  test('personne sans session opérateur : 404, comme une page qui n’existe pas', async () => {
    expect((await call(app, 'GET', '/api/ops/usage')).status).toBe(404);
  });

  test('une session client, même admin, dans l’une ou l’autre organisation : 404', async () => {
    for (const admin of ['u-101', 'u-201']) {
      const result = await call(app, 'GET', '/api/ops/usage', { cookie: await signIn(app, admin) });
      expect(result.status, admin).toBe(404);
    }
  });

  test('un cookie opérateur forgé, non signé : 404', async () => {
    expect((await call(app, 'GET', '/api/ops/usage', { cookie: 'releve_ops=seedext' })).status).toBe(404);
  });

  test('la session opérateur n’ouvre aucune route des clients', async () => {
    const cookie = await operator();
    expect((await call(app, 'GET', '/api/me', { cookie })).status).toBe(401);
    expect((await call(app, 'GET', '/api/meetings', { cookie })).status).toBe(401);
  });

  test('se ferme', async () => {
    const result = await call(app, 'DELETE', '/api/ops/session', { cookie: await operator() });
    expect(result.status).toBe(204);
    expect(result.setCookie.join(';')).toMatch(/releve_ops=;/);
  });
});

describe('ce que la console montre', () => {
  test('les 12 réunions des deux organisations, avec leur statut', async () => {
    const result = await call(app, 'GET', '/api/ops/usage', { cookie: await operator() });
    expect(result.status).toBe(200);
    const usage = result.json;
    expect(usage.meetings).toHaveLength(12);
    expect(usage.orgs.map((o: { id: string }) => o.id).sort()).toEqual(['org-tilleul', 'org-trois-rivieres']);
    const byId = Object.fromEntries(usage.meetings.map((m: { id: string }) => [m.id, m]));
    expect(byId['m-003'].status).toBe('done');
    expect(byId['m-007']).toMatchObject({ status: 'failed', attempts: 3, error_code: 'reponse_invalide' });
    expect(byId['m-001'].status).toBe('pending');
  });

  test('aucun contenu de réunion : ni titre, ni nom, ni e-mail, ni texte prononcé', async () => {
    const result = await call(app, 'GET', '/api/ops/usage', { cookie: await operator() });
    for (const meeting of result.json.meetings) expect(Object.keys(meeting).sort()).toEqual(MEETING_KEYS);
    const meetings = JSON.parse(readFileSync(join(dataDir, 'meetings.json'), 'utf8')) as { title: string }[];
    const users = JSON.parse(readFileSync(join(dataDir, 'users.json'), 'utf8')) as { name: string }[];
    for (const { title } of meetings) expect(result.body).not.toContain(title);
    for (const { name } of users) expect(result.body).not.toContain(name);
    expect(result.body).not.toContain('@');
    // L'instantané écrit par le worker non plus
    const snapshot = readFileSync(snapshotFile, 'utf8');
    for (const { title } of meetings) expect(snapshot).not.toContain(title);
    for (const { name } of users) expect(snapshot).not.toContain(name);
  });

  test('le coût en euros : l’appel d’origine, et ce qui a été payé pendant ce lancement', async () => {
    const usage = (await call(app, 'GET', '/api/ops/usage', { cookie: await operator() })).json;
    const price = usage.prices;
    const byId = Object.fromEntries(usage.meetings.map((m: { id: string }) => [m.id, m]));
    // Un million de tokens lus et un million écrits, payés en direct
    expect(byId['m-010'].cost_eur).toBeCloseTo(price.input_eur_per_million + price.output_eur_per_million, 6);
    expect(byId['m-010'].paid_eur).toBeCloseTo(byId['m-010'].cost_eur, 6);
    // Une réponse relue : l'appel d'origine a coûté, ce lancement n'a rien payé
    expect(byId['m-003'].cost_eur).toBeGreaterThan(0);
    expect(byId['m-003'].paid_eur).toBe(0);
    expect(byId['m-001'].cost_eur).toBeNull();
    expect(usage.totals.paid_eur).toBeCloseTo(byId['m-010'].cost_eur, 6);
  });

  test('le score du dernier rapport, pour une analyse finie du même modèle et du même prompt qui a un corrigé', async () => {
    const usage = (await call(app, 'GET', '/api/ops/usage', { cookie: await operator() })).json;
    const byId = Object.fromEntries(usage.meetings.map((m: { id: string }) => [m.id, m]));
    expect(byId['m-003'].eval).toMatchObject({ precision: expect.any(Number), recall: expect.any(Number) });
    expect(byId['m-010'].eval).not.toBeNull();
    // Pas encore analysée : un score n'appartient qu'à une analyse, d'un modèle donné
    expect(byId['m-011'].status).toBe('pending');
    expect(byId['m-011'].eval).toBeNull();
    expect(byId['m-001'].eval).toBeNull();
    expect(usage.eval).toMatchObject({ prompt_version: expect.any(String), precision: expect.any(Number) });
  });

  test('la durée de l’appel d’origine, lue dans la réponse enregistrée', async () => {
    const usage = (await call(app, 'GET', '/api/ops/usage', { cookie: await operator() })).json;
    const byId = Object.fromEntries(usage.meetings.map((m: { id: string }) => [m.id, m]));
    expect(byId['m-003'].call_ms).toBeGreaterThan(0);
    expect(byId['m-003'].analysis_ms).toBe(3200);
  });
});

test('sans instantané du worker, la console le dit au lieu d’inventer', async () => {
  const empty = await createApp({
    db: new Db(db.login), ingestKey: INGEST_KEY, sessionSecret: SESSION_SECRET,
    ops: {
      snapshotFile: join(tmpdir(), 'absent', 'instantane.json'), evalDir, recordingsDir,
      modelFile: join(tmpdir(), 'absent', 'modele.json'), relaunchFile: join(tmpdir(), 'absent', 'relance.json'),
    },
  });
  try {
    const opened = await call(empty, 'POST', '/api/ops/session');
    const cookie = opened.setCookie.find((c) => c.startsWith('releve_ops='))!.split(';')[0]!;
    const result = await call(empty, 'GET', '/api/ops/usage', { cookie });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ worker: null, meetings: [] });
  } finally {
    await empty.close();
  }
});
