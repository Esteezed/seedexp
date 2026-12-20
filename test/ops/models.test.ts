// Console de l'opérateur : choisir le modèle des analyses, relancer les 12 réunions, comparer.
// Un outil de démo pour Seedext, qui paie les tokens : mesurer ce que rapporte un modèle plus
// grand. L'API écrit la demande dans un fichier que lit le worker ; elle ne touche pas la base.
// Une session client, même admin, n'y a pas accès : 404 (règle 3).
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createApp } from '../../api/app.ts';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { DEFAULT_MODEL, MODELS } from '../../shared/models.ts';
import { writeSnapshot } from '../../worker/snapshot.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { call, INGEST_KEY, SESSION_SECRET, signIn } from '../setup/http.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const evalDir = fileURLToPath(new URL('../../eval/resultats', import.meta.url));
const recordingsDir = fileURLToPath(new URL('../../fixtures/mistral', import.meta.url));
const LARGE = 'mistral-large-4-0:high';
const MEDIUM = 'mistral-large-4-0:medium';

let db: TestDb;
let app: NestFastifyApplication;
let opsDir: string;
const files = () => ({
  snapshotFile: join(opsDir, 'instantane.json'),
  modelFile: join(opsDir, 'modele.json'),
  relaunchFile: join(opsDir, 'relance.json'),
});

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  opsDir = mkdtempSync(join(tmpdir(), 'releve-ops-'));
  await writeSnapshot(db.worker, files().snapshotFile, 'replay');
  app = await createApp({
    db: new Db(db.login), ingestKey: INGEST_KEY, sessionSecret: SESSION_SECRET,
    ops: { ...files(), evalDir, recordingsDir },
  });
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

async function operator(): Promise<string> {
  const result = await call(app, 'POST', '/api/ops/session');
  return result.setCookie.find((c) => c.startsWith('releve_ops='))!.split(';')[0]!;
}
const usage = async () => (await call(app, 'GET', '/api/ops/usage', { cookie: await operator() })).json;

describe('qui choisit le modèle et relance', () => {
  test('sans session opérateur, ou avec une session client, même admin : 404, et rien n’est écrit', async () => {
    const cookies = [undefined, await signIn(app, 'u-101'), await signIn(app, 'u-201'), 'releve_ops=seedext'];
    for (const cookie of cookies) {
      const options = { body: { model: DEFAULT_MODEL }, ...(cookie ? { cookie } : {}) };
      expect((await call(app, 'POST', '/api/ops/model', options)).status, String(cookie)).toBe(404);
      expect((await call(app, 'POST', '/api/ops/relaunch', { ...(cookie ? { cookie } : {}) })).status, String(cookie)).toBe(404);
    }
    expect(existsSync(files().modelFile)).toBe(false);
    expect(existsSync(files().relaunchFile)).toBe(false);
  });

  test('un modèle hors du catalogue : 400, rien n’est écrit', async () => {
    const cookie = await operator();
    for (const body of [{ model: 'gpt-x' }, { model: '' }, {}, { model: DEFAULT_MODEL, extra: 1 }]) {
      expect((await call(app, 'POST', '/api/ops/model', { cookie, body })).status, JSON.stringify(body)).toBe(400);
    }
    expect(existsSync(files().modelFile)).toBe(false);
  });
});

describe('choisir le modèle', () => {
  test('par défaut, le modèle de départ ; le catalogue avec ses prix', async () => {
    const u = await usage();
    expect(u.current_model).toBe(DEFAULT_MODEL);
    expect(u.models.map((m: { id: string }) => m.id)).toEqual(MODELS.map((m) => m.id));
    for (const m of u.models) {
      expect(m).toMatchObject({ input_eur_per_million: expect.any(Number), output_eur_per_million: expect.any(Number) });
    }
  });

  test('sans clé, seul le modèle enregistré est disponible : un autre est refusé (409)', async () => {
    const cookie = await operator();
    const result = await call(app, 'POST', '/api/ops/model', { cookie, body: { model: LARGE } });
    expect(result.status).toBe(409);
    expect(result.json).toEqual({ error: 'cle_absente' });
    expect(existsSync(files().modelFile)).toBe(false);
    const large = (await usage()).models.find((m: { id: string }) => m.id === LARGE);
    expect(large.available).toBe(false);
  });

  test('avec une clé, le worker en direct : le choix est écrit pour lui, et la console le relit', async () => {
    await writeSnapshot(db.worker, files().snapshotFile, 'mistral');
    try {
      const cookie = await operator();
      const result = await call(app, 'POST', '/api/ops/model', { cookie, body: { model: LARGE } });
      expect(result.status).toBe(200);
      expect(JSON.parse(readFileSync(files().modelFile, 'utf8'))).toMatchObject({ model: LARGE });
      expect((await usage()).current_model).toBe(LARGE);
      for (const profile of ['mistral-5-flash', MEDIUM]) {
        expect((await call(app, 'POST', '/api/ops/model', { cookie, body: { model: profile } })).status).toBe(200);
        expect((await usage()).current_model).toBe(profile);
      }
      // Revenir au modèle de départ reste toujours possible
      expect((await call(app, 'POST', '/api/ops/model', { cookie, body: { model: DEFAULT_MODEL } })).status).toBe(200);
      expect((await usage()).current_model).toBe(DEFAULT_MODEL);
    } finally {
      await writeSnapshot(db.worker, files().snapshotFile, 'replay');
    }
  });
});

describe('relancer', () => {
  test('la demande est écrite pour le worker, et la console la montre en attente', async () => {
    expect((await usage()).relaunch_pending).toBe(false);
    const result = await call(app, 'POST', '/api/ops/relaunch', { cookie: await operator() });
    expect(result.status).toBe(202);
    expect(JSON.parse(readFileSync(files().relaunchFile, 'utf8'))).toMatchObject({ requested_at: expect.any(String) });
    expect((await usage()).relaunch_pending).toBe(true);
  });
});

describe('comparer les modèles', () => {
  test('une ligne par modèle et prompt : la dernière analyse de chaque réunion, son coût, sa qualité additionnée', async () => {
    const su = db.superuser;
    // Small 4 : m-003 et m-010, avec leur mesure. Puis Large 4 sur les mêmes réunions.
    await su`
      UPDATE job SET status = 'done', finished_at = now(), model = ${DEFAULT_MODEL}, reasoning_effort = 'none',
                     prompt_version = 'v2', response_source = 'replay', tokens_in = 1000000, tokens_out = 0, duration_ms = 3000, attempts = 1,
                     eval_found = 6, eval_missed = 1, eval_extra = 1, eval_dues_ok = 2, eval_dues_total = 3
      WHERE meeting_id IN ('m-003', 'm-010')`;
    for (const meeting of ['m-003', 'm-010']) {
      await su`
        INSERT INTO job (org_id, meeting_id, status, finished_at, model, reasoning_effort, prompt_version, response_source,
                         tokens_in, tokens_out, duration_ms, attempts,
                         eval_found, eval_missed, eval_extra, eval_dues_ok, eval_dues_total)
        SELECT org_id, id, 'done', now(), 'mistral-large-4-0', 'high', 'v2', 'mistral', 0, 1000000, 40000, 1, 7, 0, 0, 3, 3
        FROM meeting WHERE id = ${meeting}`;
    }
    // Le même modèle, raisonnement moyen, sur m-011 : une autre ligne
    await su`
      INSERT INTO job (org_id, meeting_id, status, finished_at, model, reasoning_effort, prompt_version, response_source,
                       tokens_in, tokens_out, duration_ms, attempts)
      SELECT org_id, id, 'done', now(), 'mistral-large-4-0', 'medium', 'v2', 'mistral', 0, 500000, 20000, 1
      FROM meeting WHERE id = 'm-011'`;
    await writeSnapshot(db.worker, files().snapshotFile, 'replay');
    const u = await usage();
    const small = u.runs.find((r: { profile: string }) => r.profile === DEFAULT_MODEL);
    const large = u.runs.find((r: { profile: string }) => r.profile === LARGE);
    const medium = u.runs.find((r: { profile: string }) => r.profile === MEDIUM);
    expect(u.runs.map((r: { profile: string }) => r.profile)).toEqual([DEFAULT_MODEL, LARGE, MEDIUM]);
    expect(large.label).toBe('Mistral Large 4, raisonnement élevé');
    expect(medium).toMatchObject({ analyses: 1, tokens_out: 500_000, eval: null });
    const price = (id: string) => MODELS.find((m) => m.id === id)!;
    expect(small).toMatchObject({ prompt_version: 'v2', analyses: 2, tokens_in: 2_000_000, tokens_out: 0 });
    expect(small.cost_eur).toBeCloseTo(2 * price(DEFAULT_MODEL).input_eur_per_million, 6);
    // Additionner avant de diviser, comme le rapport de npm run eval
    expect(small.eval).toEqual({ precision: 86, recall: 86, dues_ok: 4, dues_total: 6, meetings: 2 });
    expect(large).toMatchObject({ analyses: 2, tokens_in: 0, tokens_out: 2_000_000 });
    expect(large.cost_eur).toBeCloseTo(2 * price(LARGE).output_eur_per_million, 6);
    expect(large.eval).toEqual({ precision: 100, recall: 100, dues_ok: 6, dues_total: 6, meetings: 2 });
    // La réunion montre sa dernière analyse, celle de Large 4, et sa mesure
    const m003 = u.meetings.find((m: { id: string }) => m.id === 'm-003');
    // La qualité des comptes rendus actuels : leur dernière analyse, mesurée (m-011 ne l'est pas)
    expect(u.current_eval).toEqual({ precision: 100, recall: 100, dues_ok: 6, dues_total: 6, meetings: 2 });
    expect(u.meetings.filter((m: { has_corrige: boolean }) => m.has_corrige).map((m: { id: string }) => m.id))
      .toEqual(['m-003', 'm-010', 'm-011']);
    expect(m003).toMatchObject({ model: 'mistral-large-4-0', profile: LARGE, eval: { precision: 100, recall: 100, dues_ok: 3, dues_total: 3 } });
  });

  test('une réponse reprise garde la durée de l\'appel qui l\'a obtenue', async () => {
    const su = db.superuser;
    // Retour à Small 4 sur m-010 : même entrée, la réponse enregistrée est reprise sans appel
    await su`
      INSERT INTO job (org_id, meeting_id, status, finished_at, model, reasoning_effort, prompt_version, response_source,
                       tokens_in, tokens_out, duration_ms, attempts)
      SELECT org_id, id, 'done', now(), ${DEFAULT_MODEL}, 'none', 'v2', 'stored', 1000000, 0, 40, 1
      FROM meeting WHERE id = 'm-010'`;
    await writeSnapshot(db.worker, files().snapshotFile, 'replay');
    const u = await usage();
    const recorded = JSON.parse(readFileSync(join(recordingsDir, 'm-010.json'), 'utf8')).duration_ms;
    const m010 = u.meetings.find((m: { id: string }) => m.id === 'm-010');
    expect(m010).toMatchObject({ response_source: 'stored', call_ms: recorded });
    const small = u.runs.find((r: { profile: string }) => r.profile === DEFAULT_MODEL);
    expect(small.avg_call_ms).not.toBeNull();
  });
});
