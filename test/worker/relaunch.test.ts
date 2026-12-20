// Console de l'opérateur, côté worker : le modèle choisi, la relance des analyses, et la qualité
// mesurée sur les réunions qui ont un corrigé. Le worker lit des fichiers écrits par l'API ; il
// ne crée que des jobs, et la règle 8 protège toujours les lignes des personnes à la relance.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { DEFAULT_MODEL, MODELS } from '../../shared/models.ts';
import { loadContextsFromData } from '../../worker/context.ts';
import { MISTRAL_SETTINGS, recordedResponseSchema } from '../../worker/extractor.ts';
import { createScorer, readModelChoice, relaunchIfRequested, settingsFor } from '../../worker/operator.ts';
import { prepare } from '../../worker/prepare.ts';
import { parseResponse, validateExtraction } from '../../worker/validate.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const attenduDir = fileURLToPath(new URL('../../eval/attendu', import.meta.url));
const recordingsDir = fileURLToPath(new URL('../../fixtures/mistral', import.meta.url));
const LARGE = MODELS.find((m) => m.id !== DEFAULT_MODEL)!.id;

let db: TestDb;
beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
});
afterAll(async () => {
  await db?.close();
});

const activeJobs = async () =>
  (await db.superuser<{ n: number }[]>`SELECT count(*)::int AS n FROM job WHERE status IN ('pending', 'running')`)[0]!.n;

describe('le modèle choisi', () => {
  test('sans choix, ou un choix illisible ou hors du catalogue : le modèle de départ, réglages inchangés', () => {
    const dir = mkdtempSync(join(tmpdir(), 'releve-choix-'));
    const file = join(dir, 'modele.json');
    expect(readModelChoice(file)).toEqual(MISTRAL_SETTINGS);
    writeFileSync(file, '{ pas du json');
    expect(readModelChoice(file)).toEqual(MISTRAL_SETTINGS);
    writeFileSync(file, JSON.stringify({ model: 'gpt-x' }));
    expect(readModelChoice(file)).toEqual(MISTRAL_SETTINGS);
    expect(readModelChoice('')).toEqual(MISTRAL_SETTINGS);
  });

  test('un modèle du catalogue : ses réglages, avec le raisonnement qu’il accepte', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'releve-choix-')), 'modele.json');
    writeFileSync(file, JSON.stringify({ model: LARGE, chosen_at: new Date().toISOString() }));
    const settings = readModelChoice(file);
    expect(settings).toEqual(settingsFor(LARGE));
    expect(settings.model).toBe(LARGE);
    // Large 4 n'accepte pas « none » : le réglage vient du catalogue
    expect(settings.reasoningEffort).toBe(MODELS.find((m) => m.id === LARGE)!.reasoning_effort);
    expect(settingsFor(DEFAULT_MODEL)).toEqual(MISTRAL_SETTINGS);
  });
});

describe('relancer', () => {
  test('sans demande : rien', async () => {
    const before = await activeJobs();
    expect(await relaunchIfRequested(db.worker, join(tmpdir(), 'absent', 'relance.json'))).toBe(0);
    expect(await activeJobs()).toBe(before);
  });

  test('une demande : un job par réunion sans analyse active, puis la demande est effacée', async () => {
    // Les 12 réunions arrivées ont chacune un job en attente : on en termine dix
    await db.superuser`UPDATE job SET status = 'done', finished_at = now() WHERE meeting_id NOT IN ('m-001', 'm-002')`;
    const file = join(mkdtempSync(join(tmpdir(), 'releve-relance-')), 'relance.json');
    writeFileSync(file, JSON.stringify({ requested_at: new Date().toISOString() }));
    expect(await relaunchIfRequested(db.worker, file)).toBe(10);
    expect(existsSync(file)).toBe(false);
    expect(await activeJobs()).toBe(12);
    // Une seconde demande tout de suite : aucune réunion n'a deux analyses actives
    writeFileSync(file, JSON.stringify({ requested_at: new Date().toISOString() }));
    expect(await relaunchIfRequested(db.worker, file)).toBe(0);
    expect(await activeJobs()).toBe(12);
  });
});

describe('la qualité mesurée par le worker', () => {
  test('une réunion sans corrigé : rien ; m-003 : trouvés, manqués, en trop et échéances', async () => {
    const score = createScorer(attenduDir);
    const context = loadContextsFromData(dataDir).find((c) => c.meetingId === 'm-003')!;
    const input = prepare(context, MISTRAL_SETTINGS);
    const recorded = recordedResponseSchema.parse(
      JSON.parse(readFileSync(join(recordingsDir, 'm-003.json'), 'utf8')),
    );
    const extraction = validateExtraction(parseResponse(recorded.raw_response)!, context, input.glossary);
    expect(score('m-001', extraction)).toBeNull();
    const counts = score('m-003', extraction)!;
    expect(counts.found).toBeGreaterThan(0);
    expect(counts).toEqual({
      found: expect.any(Number), missed: expect.any(Number), extra: expect.any(Number),
      dues_ok: expect.any(Number), dues_total: expect.any(Number),
    });
    expect(counts.dues_ok).toBeLessThanOrEqual(counts.dues_total);
  });
});
