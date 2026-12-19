// Porte d'entrée des réunions, au niveau de la base : ce qui est écrit, et ce qui ne l'est pas.
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { ingestMeeting } from '../../api/ingest/ingest.ts';
import { loadDataDirectory, readDataPayloads } from '../../api/ingest/load-data.ts';
import type { IngestPayload } from '../../shared/ingest-schema.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
let db: TestDb;
let app: Db;
let payloads: IngestPayload[];

const payload = (id: string) => structuredClone(payloads.find((p) => p.id === id)!);
const count = async (table: string, where = 'true') =>
  (await db.superuser.unsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0]!.n;

beforeAll(async () => {
  db = await createTestDatabase();
  app = new Db(db.login);
  payloads = readDataPayloads(dataDir);
});
afterAll(async () => {
  await db?.close();
});

describe('chargement des 12 réunions', () => {
  test('12 réunions, 54 accès, un job par réunion', async () => {
    expect(await loadDataDirectory(app, dataDir)).toEqual({ created: 12, alreadyReceived: 0 });
    expect(await count('meeting')).toBe(12);
    expect(await count('meeting_access')).toBe(54);
    expect(await count('job', `status = 'pending'`)).toBe(12);
    expect(await count('turn')).toBe(payloads.reduce((n, p) => n + p.turns.length, 0));
  });

  test('le propriétaire, les participants et les partages ont chacun leur niveau', async () => {
    const rows = await db.superuser`
      SELECT user_id, level FROM meeting_access WHERE meeting_id = 'm-007' ORDER BY user_id`;
    expect(rows.map((r) => `${r.user_id}:${r.level}`)).toEqual([
      'u-201:owner',
      'u-202:participant',
      'u-205:participant',
      'u-208:participant',
      'u-209:shared',
      'u-210:shared',
      'u-211:participant',
      'u-213:participant',
    ]);
  });

  test('le partage vers une autre organisation est noté, jamais appliqué', async () => {
    const blocked = await db.superuser`SELECT meeting_id, target_name, target_org FROM blocked_share`;
    expect(blocked.map((r) => ({ ...r }))).toEqual([
      { meeting_id: 'm-010', target_name: 'u-103', target_org: 'org-tilleul' },
    ]);
    expect(await count('meeting_access', `user_id = 'u-103' AND meeting_id = 'm-010'`)).toBe(0);
  });

  test('chaque prise de parole est gardée telle quelle, numérotée à partir de 0', async () => {
    const rows = await db.superuser<{ idx: number; speaker: string; start_s: string; end_s: string; text: string }[]>`
      SELECT idx, speaker, start_s, end_s, text FROM turn WHERE meeting_id = 'm-001' ORDER BY idx`;
    const expected = payload('m-001').turns;
    expect(rows).toHaveLength(expected.length);
    rows.forEach((row, i) => {
      expect(row.idx).toBe(i);
      expect(row.speaker).toBe(expected[i]!.speaker);
      expect(Number(row.start_s)).toBe(expected[i]!.start);
      expect(Number(row.end_s)).toBe(expected[i]!.end);
      expect(row.text).toBe(expected[i]!.text);
    });
  });

  test('la réunion garde ses informations d’origine, sans titre court', async () => {
    const [m] = await db.superuser`
      SELECT org_id, title, owner_id, short_title, started_at, duration_minutes, language, source,
             external_participants
      FROM meeting WHERE id = 'm-004'`;
    expect(m).toMatchObject({
      org_id: 'org-tilleul',
      owner_id: 'u-102',
      short_title: null,
      duration_minutes: 125,
      language: 'fr',
      source: 'assistant',
    });
    expect(m!.title).toBe(payload('m-004').title);
    expect(new Date(m!.started_at).toISOString()).toBe('2026-10-08T07:00:00.000Z');
    expect(m!.external_participants).toEqual(payload('m-004').external_participants);
  });

  test('voix : rattachées seulement si le nom correspond à une seule personne présente', async () => {
    const rows = await db.superuser`
      SELECT meeting_id, label, user_id, external_idx, status FROM meeting_speaker
      WHERE meeting_id IN ('m-004', 'm-012') ORDER BY meeting_id, label`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { meeting_id: 'm-004', label: 'Bernard Collin', user_id: null, external_idx: 0, status: 'matched' },
      { meeting_id: 'm-004', label: 'Claire Besnard', user_id: null, external_idx: 2, status: 'matched' },
      { meeting_id: 'm-004', label: 'Hugo Lemaire', user_id: 'u-102', external_idx: null, status: 'matched' },
      { meeting_id: 'm-004', label: 'Inès Benali', user_id: 'u-103', external_idx: null, status: 'matched' },
      { meeting_id: 'm-004', label: 'Sylvie Mercier', user_id: null, external_idx: 1, status: 'matched' },
      { meeting_id: 'm-004', label: 'Théo Marchand', user_id: 'u-104', external_idx: null, status: 'matched' },
      { meeting_id: 'm-012', label: 'Speaker 1', user_id: null, external_idx: null, status: 'to_associate' },
      { meeting_id: 'm-012', label: 'Speaker 2', user_id: null, external_idx: null, status: 'to_associate' },
      { meeting_id: 'm-012', label: 'Speaker 3', user_id: null, external_idx: null, status: 'to_associate' },
    ]);
  });
});

describe('arrivées répétées ou refusées', () => {
  test('recevoir deux fois les mêmes réunions ne crée rien de plus', async () => {
    const before = { meetings: await count('meeting'), jobs: await count('job'), turns: await count('turn') };
    expect(await loadDataDirectory(app, dataDir)).toEqual({ created: 0, alreadyReceived: 12 });
    expect({ meetings: await count('meeting'), jobs: await count('job'), turns: await count('turn') }).toEqual(before);

    const [job] = await db.superuser`SELECT id FROM job WHERE meeting_id = 'm-001'`;
    expect(await ingestMeeting(app, payload('m-001'))).toEqual({
      kind: 'duplicate',
      meetingId: 'm-001',
      jobId: job!.id,
    });
  });

  test('même identifiant, contenu différent : refusé, rien ne change', async () => {
    const changed = payload('m-001');
    changed.title = 'Autre titre';
    expect(await ingestMeeting(app, changed)).toEqual({ kind: 'conflict', meetingId: 'm-001' });
    const [m] = await db.superuser`SELECT title FROM meeting WHERE id = 'm-001'`;
    expect(m!.title).toBe(payload('m-001').title);
  });

  test('deux arrivées simultanées : une seule réunion, un seul job', async () => {
    const twin = { ...payload('m-008'), id: 't-simultane' };
    const results = await Promise.all([ingestMeeting(app, twin), ingestMeeting(app, twin)]);
    expect(results.map((r) => r.kind).sort()).toEqual(['created', 'duplicate']);
    expect(await count('job', `meeting_id = 't-simultane'`)).toBe(1);
  });

  test.each([
    ['utilisateur inconnu', { participant_ids: ['u-210', 'u-999'] }, 'utilisateur_inconnu'],
    ['participant d’une autre organisation', { participant_ids: ['u-210', 'u-101'] }, 'hors_organisation'],
    ['propriétaire d’une autre organisation', { owner_id: 'u-101' }, 'hors_organisation'],
    ['organisation inconnue', { organization_id: 'org-inconnue' }, 'organisation_inconnue'],
  ])('%s : refusé, rien n’est écrit', async (_name, change, code) => {
    const id = `t-refus-${code}-${Math.random().toString(36).slice(2, 8)}`;
    const result = await ingestMeeting(app, { ...payload('m-008'), ...change, id });
    expect(result).toMatchObject({ kind: 'invalid_reference', code });
    expect(await count('meeting', `id = '${id}'`)).toBe(0);
  });
});
