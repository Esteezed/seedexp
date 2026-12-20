// File de jobs : ordre dans une organisation, parallélisme entre organisations,
// nouvelles tentatives espacées, « Échec », reprise d'un job abandonné, bail.
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import {
  claimJob, failJob, finishJob, holdLease, JobError, LeaseLost, MAX_ATTEMPTS, recoverStaleJobs, renewLease,
  type Lease,
} from '../../worker/jobs.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const TIMINGS = { retryDelaysMs: [5_000, 20_000], staleAfterMs: 120_000 };
let db: TestDb;
/** Jobs de chaque organisation, dans l'ordre d'arrivée. */
let queue: Record<string, number[]>;

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  const rows = await db.superuser<{ id: number; org_id: string }[]>`SELECT id, org_id FROM job ORDER BY id`;
  queue = {};
  for (const r of rows) (queue[r.org_id] ??= []).push(r.id);
});
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.superuser`
    UPDATE job SET status = 'pending', attempts = 0, locked_at = NULL, stage = NULL, error_code = NULL,
                   finished_at = NULL, run_after = now() - interval '1 second'`;
});

const ORGS = ['org-tilleul', 'org-trois-rivieres'];
const result = { model: 'm', reasoningEffort: 'none' as const, promptVersion: 'v', responseSource: 'replay' as const, tokensIn: 1, tokensOut: 2, durationMs: 3 };
const finish = (lease: Lease) => db.worker.begin((tx) => finishJob(tx, lease, result));
const job = async (id: number) => {
  const [row] = await db.superuser`SELECT status, attempts, error_code, stage, locked_at IS NOT NULL AS locked,
    run_after > now() AS waiting, finished_at IS NOT NULL AS finished FROM job WHERE id = ${id}`;
  return { ...row };
};

describe('ordre et parallélisme', () => {
  test('une organisation à la fois par job, les deux organisations en parallèle', async () => {
    const first = await claimJob(db.worker);
    const second = await claimJob(db.worker);
    expect(await claimJob(db.worker)).toBeNull();
    expect(new Set([first!.orgId, second!.orgId])).toEqual(new Set(ORGS));
    for (const lease of [first!, second!]) {
      expect(lease.id).toBe(queue[lease.orgId]![0]);
      expect(lease.attempts).toBe(1);
      expect(await job(lease.id)).toMatchObject({ status: 'running', stage: 'analysis', locked: true });
    }
  });

  test('dans une organisation, les réunions passent l’une après l’autre, dans l’ordre d’arrivée', async () => {
    const seen: Record<string, number[]> = {};
    for (;;) {
      const lease = await claimJob(db.worker);
      if (!lease) break;
      (seen[lease.orgId] ??= []).push(lease.id);
      await finish(lease);
    }
    expect(seen).toEqual(queue);
  });

  test('vingt prises simultanées : jamais deux jobs en cours dans une organisation', async () => {
    const pg = inject('pg');
    const url = `postgres://app_worker:${pg.workerPassword}@${pg.host}:${pg.port}/${db.name}`;
    const pools = Array.from({ length: 4 }, () => postgres(url, { max: 5, onnotice: () => {} }));
    try {
      const leases = await Promise.all(Array.from({ length: 20 }, (_, i) => claimJob(pools[i % 4]!)));
      const taken = leases.filter((l) => l !== null);
      expect(taken.map((l) => l.orgId).sort()).toEqual([...ORGS].sort());
      const running = await db.superuser`SELECT org_id FROM job WHERE status = 'running' ORDER BY org_id`;
      expect(running.map((r) => r.org_id)).toEqual([...ORGS].sort());
    } finally {
      await Promise.all(pools.map((p) => p.end()));
    }
  });
});

describe('échecs', () => {
  test('erreur passagère : deux nouvelles tentatives de plus en plus espacées, puis « Échec »', async () => {
    const head = queue['org-tilleul']![0]!;
    const delays: number[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let lease = await claimJob(db.worker);
      if (lease?.orgId !== 'org-tilleul') lease = await claimJob(db.worker);
      expect(lease, `tentative ${attempt}`).toMatchObject({ id: head, attempts: attempt });
      const status = await failJob(db.worker, lease!, new JobError('mistral_503', true), TIMINGS);
      expect(status).toBe(attempt < MAX_ATTEMPTS ? 'pending' : 'failed');
      const [row] = await db.superuser<[{ s: number }]>`
        SELECT extract(epoch FROM run_after - now())::float8 AS s FROM job WHERE id = ${head}`;
      delays.push(Math.round(row.s));
      // Le temps passe : la nouvelle tentative est prête, et l'autre organisation repart à zéro
      await db.superuser`UPDATE job SET run_after = now() - interval '1 second' WHERE id = ${head}`;
      await db.superuser`UPDATE job SET status = 'pending', attempts = 0, locked_at = NULL, stage = NULL
                         WHERE org_id = 'org-trois-rivieres'`;
    }
    expect(delays.slice(0, 2)).toEqual([5, 20]);
    expect(await job(head)).toMatchObject({ status: 'failed', attempts: 3, error_code: 'mistral_503', finished: true });
  });

  test('en attente d’une nouvelle tentative, la réunion suivante de l’organisation attend aussi', async () => {
    // L'autre organisation a fini : seule celle-ci a encore des jobs
    await db.superuser`UPDATE job SET status = 'done' WHERE org_id = 'org-trois-rivieres'`;
    const [head, next] = queue['org-tilleul']!;
    const lease = await claimJob(db.worker);
    expect(lease?.id).toBe(head);
    await failJob(db.worker, lease!, new JobError('mistral_503', true), TIMINGS);
    expect(await job(head!)).toMatchObject({ status: 'pending', waiting: true });
    expect(await claimJob(db.worker)).toBeNull();
    expect(await job(next!)).toMatchObject({ status: 'pending', attempts: 0 });
  });

  test('après « Échec », la réunion suivante de l’organisation passe', async () => {
    const [head, next] = queue['org-tilleul']!;
    let lease = await claimJob(db.worker);
    if (lease?.orgId !== 'org-tilleul') lease = await claimJob(db.worker);
    expect(await failJob(db.worker, lease!, new JobError('reponse_invalide', false), TIMINGS)).toBe('failed');
    expect(await job(head!)).toMatchObject({ status: 'failed', attempts: 1, error_code: 'reponse_invalide' });
    const after = [await claimJob(db.worker), await claimJob(db.worker)];
    expect(after.map((l) => l?.id)).toContain(next);
  });
});

describe('job abandonné et bail', () => {
  test('un job dont le bail n’est plus renouvelé est repris, et compte comme une tentative', async () => {
    const lease = (await claimJob(db.worker))!;
    expect(await recoverStaleJobs(db.worker, TIMINGS)).toBe(0);
    await db.superuser`UPDATE job SET locked_at = now() - interval '10 minutes' WHERE id = ${lease.id}`;
    expect(await recoverStaleJobs(db.worker, TIMINGS)).toBe(1);
    expect(await job(lease.id)).toMatchObject({ status: 'pending', attempts: 1, error_code: 'abandonne', locked: false });

    // L'ancien worker se réveille : plus rien de ce qu'il écrit ne s'applique
    const retaken = await claimJob(db.worker);
    expect(retaken).toMatchObject({ id: lease.id, attempts: 2 });
    expect(await renewLease(db.worker, lease)).toBe(false);
    expect(await failJob(db.worker, lease, new JobError('x', true), TIMINGS)).toBeNull();
    await expect(db.worker.begin((tx) => holdLease(tx, lease))).rejects.toBeInstanceOf(LeaseLost);
    await finish(lease);
    expect(await job(lease.id)).toMatchObject({ status: 'running', attempts: 2 });

    // Le nouveau, lui, termine
    expect(await renewLease(db.worker, retaken!)).toBe(true);
    await finish(retaken!);
    expect(await job(lease.id)).toMatchObject({ status: 'done', locked: false, finished: true });
  });

  test('abandonné à la dernière tentative : « Échec »', async () => {
    const lease = (await claimJob(db.worker))!;
    await db.superuser`UPDATE job SET attempts = ${MAX_ATTEMPTS}, locked_at = now() - interval '10 minutes'
                       WHERE id = ${lease.id}`;
    await recoverStaleJobs(db.worker, TIMINGS);
    expect(await job(lease.id)).toMatchObject({ status: 'failed', error_code: 'abandonne', finished: true });
  });

  test('le bail renouvelé empêche la reprise', async () => {
    const lease = (await claimJob(db.worker))!;
    await db.superuser`UPDATE job SET locked_at = now() - interval '10 minutes' WHERE id = ${lease.id}`;
    expect(await renewLease(db.worker, lease)).toBe(true);
    expect(await recoverStaleJobs(db.worker, TIMINGS)).toBe(0);
  });
});
