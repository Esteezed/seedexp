// Une analyse complète, sans appeler Mistral : un faux modèle renvoie des réponses écrites ici,
// sur une réunion inventée qui arrive par la porte normale. On vérifie ce que le worker
// enregistre, ce qu'il ne touche jamais (règle 8), la réponse gardée, les échecs et les logs.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { ingestMeeting } from '../../api/ingest/ingest.ts';
import type { IngestPayload } from '../../shared/ingest-schema.ts';
import { setLogSink } from '../../shared/log.ts';
import { loadContextFromDb } from '../../worker/context.ts';
import { MISTRAL_SETTINGS, ReplayExtractor, type Extractor, type ModelResponse } from '../../worker/extractor.ts';
import { claimJob, JobError } from '../../worker/jobs.ts';
import { prepare, type ModelSettings, type PreparedInput } from '../../worker/prepare.ts';
import { PROMPT_VERSION } from '../../worker/prompt.ts';
import { runJob, workOnce, type WorkerDeps } from '../../worker/process.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';

let db: TestDb;
let api: Db;
let ownerName: string;
const MEETING = 'm-essai';
const ORG = 'org-tilleul';
const OWNER = 'u-102';
const PARTICIPANT = 'u-103';

type Reply = string | JobError | ((input: PreparedInput) => Promise<string> | string);

class FakeExtractor implements Extractor {
  readonly source = 'mistral' as const;
  readonly settings: ModelSettings;
  readonly replies: Reply[];
  calls = 0;
  constructor(replies: Reply[], settings: Partial<ModelSettings> = {}) {
    this.replies = replies;
    this.settings = { model: 'faux-modele', temperature: 0, maxTokens: 1000, reasoningEffort: 'none', ...settings };
  }
  async extract(_meetingId: string, input: PreparedInput): Promise<ModelResponse> {
    const reply = this.replies[Math.min(this.calls, this.replies.length - 1)]!;
    this.calls++;
    if (reply instanceof JobError) throw reply;
    const raw = typeof reply === 'function' ? await reply(input) : reply;
    return { raw, tokensIn: 1000, tokensOut: 200 };
  }
}

const deps = (extractor: Extractor, over: Partial<WorkerDeps> = {}): WorkerDeps => ({
  sql: db.worker, extractor, simulateFailure: new Set(), heartbeatMs: 60_000,
  timings: { retryDelaysMs: [5_000, 20_000], staleAfterMs: 120_000 }, ...over,
});

// Réponse du faux modèle. Lignes 0 à 11 ; P1 = organisateur, P2 = participante, P3 = externe.
const item = (over: Record<string, unknown> = {}) => ({
  kind: 'action', title: 'Rédiger la note de cadrage', owner_candidates: ['P2'], owner_label: null,
  due_text: 'vendredi', due_date: '2026-03-06', missing_ref: null, evidence: [2, 3], state: 'proposed', ...over,
});
const reply = (over: Record<string, unknown> = {}) => JSON.stringify({
  short_title: 'Cadrage de la mission',
  topics: [{
    title: 'Cadrage', context: 'La mission démarre.', evidence: [1, 2],
    items: [
      item(),
      item({ kind: 'decision', title: 'Démarrer en avril', owner_candidates: [], due_text: null, due_date: null, evidence: [5] }),
      item({ title: 'Envoyer la grille', owner_candidates: ['P3'], missing_ref: 'La grille montrée à l’écran', evidence: [7] }),
    ],
  }],
  also_discussed: [{ title: 'Locaux', note: 'Travaux prévus au printemps', evidence: [9] }],
  unknown_terms: [{ term: 'QZT', spoken_meaning: null, evidence: [10] }],
  set_aside: [{ title: 'Voir plus tard pour le salon', evidence: [11], reason: 'vague' }],
  speakers: [{ label: 'Intervenant 1', person: 'P2', external_name: null, evidence: [4] }],
  ...over,
});

async function jobRow(id: number) {
  const [row] = await db.superuser`SELECT * FROM job WHERE id = ${id}`;
  return row!;
}
async function newJob(): Promise<number> {
  const [row] = await db.superuser<[{ id: number }]>`INSERT INTO job (org_id, meeting_id) VALUES (${ORG}, ${MEETING}) RETURNING id`;
  return row.id;
}
const items = () => db.superuser<{ id: number; title: string; kind: string; origin: string; version: number; owner_id: string | null }[]>`
  SELECT id, title, kind, origin, version, owner_id FROM item WHERE meeting_id = ${MEETING} ORDER BY id`;

beforeAll(async () => {
  db = await createTestDatabase();
  api = new Db(db.login);
  [{ name: ownerName }] = await db.superuser<[{ name: string }]>`SELECT name FROM app_user WHERE id = ${OWNER}`;
});
afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  // Chaque test fait arriver la réunion d'essai dans une base qui n'en a pas d'autre
  const payload: IngestPayload = {
    id: MEETING, organization_id: ORG, title: 'Lancement de mission (essai)',
    started_at: '2026-03-04T10:00:00+01:00', duration_minutes: 20, owner_id: OWNER,
    participant_ids: [OWNER, PARTICIPANT],
    external_participants: [{ name: 'Lou Garnier', company: 'Société Exemple', title: 'Directrice' }],
    shared_with: [], language: 'fr', source: 'assistant',
    turns: Array.from({ length: 12 }, (_, i) => ({
      speaker: i % 3 === 1 ? 'Intervenant 1' : ownerName, start: i * 10, end: i * 10 + 9, text: `Phrase inventée numéro ${i}.`,
    })),
  };
  const result = await ingestMeeting(api, payload);
  expect(result.kind).toBe('created');
});
afterEach(async () => {
  const su = db.superuser;
  await su`DELETE FROM item_share WHERE item_id IN (SELECT id FROM item WHERE meeting_id = ${MEETING})`;
  await su`DELETE FROM replacement WHERE old_item_id IN (SELECT id FROM item WHERE meeting_id = ${MEETING})
                                     OR new_item_id IN (SELECT id FROM item WHERE meeting_id = ${MEETING})`;
  await su`DELETE FROM item_evidence WHERE item_id IN (SELECT id FROM item WHERE meeting_id = ${MEETING})`;
  await su`DELETE FROM item_note WHERE item_id IN (SELECT id FROM item WHERE meeting_id = ${MEETING})`;
  await su`DELETE FROM revision WHERE meeting_id = ${MEETING}`;
  await su`DELETE FROM item WHERE meeting_id = ${MEETING}`;
  await su`DELETE FROM topic WHERE meeting_id = ${MEETING}`;
  for (const table of ['unknown_term', 'set_aside', 'speaker_suggestion', 'extraction', 'job', 'meeting_speaker', 'turn', 'meeting_access']) {
    await su.unsafe(`DELETE FROM ${table} WHERE meeting_id = $1`, [MEETING]);
  }
  await su`DELETE FROM meeting WHERE id = ${MEETING}`;
  setLogSink(null);
});

describe('une analyse réussie', () => {
  test('sujets, lignes, citations recopiées, personnes en identifiants, job terminé', async () => {
    const fake = new FakeExtractor([reply()]);
    expect(await workOnce(deps(fake))).toBe('done');

    const [job] = await db.superuser`SELECT * FROM job WHERE meeting_id = ${MEETING}`;
    expect(job).toMatchObject({
      status: 'done', stage: null, attempts: 1, model: 'faux-modele', prompt_version: PROMPT_VERSION,
      response_source: 'mistral', tokens_in: 1000, tokens_out: 200, error_code: null,
    });
    expect(job!.duration_ms).toBeGreaterThanOrEqual(0);

    const topics = await db.superuser`SELECT title, context, evidence, origin, position FROM topic WHERE meeting_id = ${MEETING} ORDER BY position`;
    expect(topics.map((t) => ({ ...t }))).toEqual([
      { title: 'Cadrage', context: 'La mission démarre.', evidence: [1, 2], origin: 'ai', position: 0 },
      { title: 'Locaux', context: 'Travaux prévus au printemps', evidence: [9], origin: 'ai', position: 1 },
    ]);

    const rows = await db.superuser`
      SELECT title, kind, state, owner_id, owner_label, due_date::text, origin, created_by, done_at FROM item
      WHERE meeting_id = ${MEETING} ORDER BY position`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { title: 'Rédiger la note de cadrage', kind: 'action', state: 'proposed', owner_id: PARTICIPANT, owner_label: null,
        due_date: '2026-03-06', origin: 'ai', created_by: null, done_at: null },
      { title: 'Démarrer en avril', kind: 'decision', state: 'proposed', owner_id: null, owner_label: null,
        due_date: null, origin: 'ai', created_by: null, done_at: null },
      { title: 'Envoyer la grille', kind: 'action', state: 'proposed', owner_id: null,
        owner_label: 'Lou Garnier (Société Exemple)', due_date: '2026-03-06', origin: 'ai', created_by: null, done_at: null },
    ]);

    // La citation est le texte de la ligne, recopié par le serveur
    const evidence = await db.superuser`
      SELECT e.turn_idx, e.quote = t.text AS copied FROM item_evidence e
      JOIN item i ON i.id = e.item_id JOIN turn t ON t.meeting_id = i.meeting_id AND t.idx = e.turn_idx
      WHERE i.meeting_id = ${MEETING} ORDER BY e.turn_idx`;
    expect(evidence.map((e) => [e.turn_idx, e.copied])).toEqual([[2, true], [3, true], [5, true], [7, true]]);
    const [note] = await db.superuser`
      SELECT n.missing_ref FROM item_note n JOIN item i ON i.id = n.item_id WHERE i.meeting_id = ${MEETING}`;
    expect(note!.missing_ref).toBe('La grille montrée à l’écran');

    const [meeting] = await db.superuser`SELECT short_title FROM meeting WHERE id = ${MEETING}`;
    expect(meeting!.short_title).toBe('Cadrage de la mission');
    expect((await db.superuser`SELECT term FROM unknown_term WHERE meeting_id = ${MEETING}`).map((r) => r.term)).toEqual(['QZT']);
    expect((await db.superuser`SELECT title, reason, evidence FROM set_aside WHERE meeting_id = ${MEETING}`).map((r) => ({ ...r })))
      .toEqual([{ title: 'Voir plus tard pour le salon', reason: 'vague', evidence: [11] }]);
    // Une suggestion pour la voix à associer ; la voix elle-même n'est pas touchée
    expect((await db.superuser`SELECT label, user_id FROM speaker_suggestion WHERE meeting_id = ${MEETING}`).map((r) => ({ ...r })))
      .toEqual([{ label: 'Intervenant 1', user_id: PARTICIPANT }]);
    const [voice] = await db.superuser`SELECT status, user_id FROM meeting_speaker WHERE meeting_id = ${MEETING} AND label = 'Intervenant 1'`;
    expect({ ...voice }).toEqual({ status: 'to_associate', user_id: null });

    // La réponse brute est gardée pour ne jamais repayer le même appel
    const kept = await db.superuser`SELECT model, prompt_version, tokens_in, raw_response FROM extraction WHERE meeting_id = ${MEETING}`;
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ model: 'faux-modele', prompt_version: PROMPT_VERSION, tokens_in: 1000, raw_response: reply() });
  });

  test('les personnes lisent le compte rendu par les règles habituelles', async () => {
    await workOnce(deps(new FakeExtractor([reply()])));
    const visible = await api.withUser(PARTICIPANT, (tx) => tx`SELECT count(*)::int AS n FROM item WHERE meeting_id = ${MEETING}`);
    const hidden = await api.withUser('u-108', (tx) => tx`SELECT count(*)::int AS n FROM item WHERE meeting_id = ${MEETING}`);
    expect([visible[0]!.n, hidden[0]!.n]).toEqual([3, 0]);
  });

  test('le titre court déjà écrit n’est pas remplacé', async () => {
    await api.withUser(OWNER, (tx) => tx`UPDATE meeting SET short_title = 'Écrit à la main' WHERE id = ${MEETING}`);
    await workOnce(deps(new FakeExtractor([reply()])));
    const [meeting] = await db.superuser`SELECT short_title FROM meeting WHERE id = ${MEETING}`;
    expect(meeting!.short_title).toBe('Écrit à la main');
  });

  test('le modèle et son raisonnement viennent du choix de l’opérateur, la qualité mesurée est gardée sur le job', async () => {
    const fake = new FakeExtractor([reply()]);
    const scored: string[] = [];
    const id = (await db.superuser<[{ id: number }]>`SELECT id FROM job WHERE meeting_id = ${MEETING}`)[0].id;
    expect(await workOnce(deps(fake, {
      settings: () => ({ ...fake.settings, model: 'modele-choisi', reasoningEffort: 'medium' }),
      scoreMeeting: (meetingId, extraction) => {
        expect(extraction.topics.length).toBeGreaterThan(0);
        scored.push(meetingId);
        return meetingId === MEETING ? { found: 2, missed: 1, extra: 0, dues_ok: 1, dues_total: 1 } : null;
      },
    }))).toBe('done');
    expect(scored).toEqual([MEETING]);
    expect(await jobRow(id)).toMatchObject({
      model: 'modele-choisi', reasoning_effort: 'medium', eval_found: 2, eval_missed: 1, eval_extra: 0, eval_dues_ok: 1, eval_dues_total: 1,
    });
  });

  test('sans corrigé, aucune mesure : les colonnes restent vides', async () => {
    const id = (await db.superuser<[{ id: number }]>`SELECT id FROM job WHERE meeting_id = ${MEETING}`)[0].id;
    await workOnce(deps(new FakeExtractor([reply()])));
    expect(await jobRow(id)).toMatchObject({ eval_found: null, eval_dues_total: null });
  });
});

describe('quand appelle-t-on le modèle ?', () => {
  test('relancer sans rien changer : aucun nouvel appel, la réponse gardée est reprise', async () => {
    const fake = new FakeExtractor([reply()]);
    await workOnce(deps(fake));
    const before = await items();
    const again = await newJob();
    expect(await workOnce(deps(fake))).toBe('done');
    expect(fake.calls).toBe(1);
    expect(await jobRow(again)).toMatchObject({ status: 'done', response_source: 'stored', tokens_in: 1000 });
    expect((await items()).map((i) => i.title)).toEqual(before.map((i) => i.title));
    expect(await db.superuser`SELECT id FROM extraction WHERE meeting_id = ${MEETING}`).toHaveLength(1);
  });

  test('après un changement de modèle ou de glossaire : nouvel appel', async () => {
    const fake = new FakeExtractor([reply()]);
    await workOnce(deps(fake));
    await newJob();
    await workOnce(deps(new FakeExtractor([reply()], { model: 'autre-modele' })));
    await db.superuser`INSERT INTO glossary_term (org_id, term, meaning, added_by) VALUES (${ORG}, 'QZT', 'Un terme', ${OWNER})`;
    try {
      await newJob();
      await workOnce(deps(fake));
      expect(fake.calls).toBe(2);
      expect(await db.superuser`SELECT id FROM extraction WHERE meeting_id = ${MEETING}`).toHaveLength(3);
      // Le terme est maintenant connu : il n'est plus demandé
      expect(await db.superuser`SELECT term FROM unknown_term WHERE meeting_id = ${MEETING}`).toEqual([]);
    } finally {
      await db.superuser`DELETE FROM glossary_term`;
    }
  });

  test('JSON illisible une fois : une seule relance, tokens des deux appels comptés', async () => {
    const fake = new FakeExtractor(['{"oups"', reply()]);
    expect(await workOnce(deps(fake))).toBe('done');
    expect(fake.calls).toBe(2);
    const [job] = await db.superuser`SELECT tokens_in, tokens_out FROM job WHERE meeting_id = ${MEETING}`;
    expect({ ...job }).toEqual({ tokens_in: 2000, tokens_out: 400 });
  });

  test('JSON illisible deux fois : « Échec » sans troisième appel, rien de gardé', async () => {
    const fake = new FakeExtractor(['pas du json']);
    expect(await workOnce(deps(fake))).toBe('failed');
    expect(fake.calls).toBe(2);
    const [job] = await db.superuser`SELECT status, error_code, attempts FROM job WHERE meeting_id = ${MEETING}`;
    expect({ ...job }).toEqual({ status: 'failed', error_code: 'reponse_invalide', attempts: 1 });
    expect(await db.superuser`SELECT id FROM extraction WHERE meeting_id = ${MEETING}`).toEqual([]);
  });
});

describe('règle 8 : une nouvelle extraction ne touche jamais une ligne humaine', () => {
  test('corrigée, cochée, partagée ou ajoutée : intacte ; les autres sont remplacées', async () => {
    const decision = item({ kind: 'decision', title: 'Démarrer en avril', owner_candidates: [], due_text: null, due_date: null, evidence: [5] });
    const firstReply = reply({
      topics: [{
        title: 'Cadrage', context: 'La mission démarre.', evidence: [1, 2],
        items: [item(), decision, item({ title: 'Cocher ensuite', evidence: [7] }), item({ title: 'À partager', evidence: [6] })],
      }],
    });
    await workOnce(deps(new FakeExtractor([firstReply])));
    const [corrected, free, toTick, toShare] = await items();
    expect(free!.title).toBe('Démarrer en avril');

    await api.withUser(PARTICIPANT, (tx) => tx`UPDATE item SET title = 'Corrigé par une personne' WHERE id = ${corrected!.id}`);
    await api.withUser(PARTICIPANT, (tx) => tx`UPDATE item SET done_at = now(), done_by = ${PARTICIPANT} WHERE id = ${toTick!.id}`);
    await api.withUser(OWNER, (tx) => tx`
      INSERT INTO item_share (org_id, item_id, user_id, shared_by) VALUES (${ORG}, ${toShare!.id}, 'u-108', ${OWNER})`);
    const manualId = await api.withUser(OWNER, async (tx) => {
      const [topic] = await tx<[{ id: number }]>`
        INSERT INTO topic (meeting_id, title, context) VALUES (${MEETING}, 'Ajouts des participants', '') RETURNING id`;
      const [row] = await tx<[{ id: number }]>`
        INSERT INTO item (org_id, meeting_id, topic_id, kind, title) VALUES (${ORG}, ${MEETING}, ${topic.id}, 'action', 'Ajout à la main')
        RETURNING id`;
      return row.id;
    });
    const protectedIds = [corrected!.id, toTick!.id, toShare!.id, manualId];
    const protectedBefore = (await items()).filter((i) => protectedIds.includes(i.id));
    expect(protectedBefore).toHaveLength(4);

    // Nouvelle extraction (autre modèle) : les mêmes lignes citées pour la ligne corrigée, et une nouvelle décision
    const second = reply({
      topics: [{
        title: 'Cadrage', context: 'Nouveau contexte.', evidence: [1],
        items: [
          item({ title: 'Doublon de la ligne corrigée' }),
          item({ kind: 'decision', title: 'Nouvelle décision', owner_candidates: [], due_text: null, due_date: null, evidence: [8] }),
        ],
      }],
    });
    await newJob();
    expect(await workOnce(deps(new FakeExtractor([second], { model: 'modele-2' })))).toBe('done');

    const after = await items();
    expect(after.filter((i) => protectedIds.includes(i.id))).toEqual(protectedBefore);
    expect(after.find((i) => i.id === manualId)).toMatchObject({ origin: 'manual', title: 'Ajout à la main' });
    // La décision libre de la première extraction est remplacée ; le doublon n'est pas ajouté
    const titles = after.map((i) => i.title);
    expect(titles).not.toContain('Démarrer en avril');
    expect(titles).not.toContain('Doublon de la ligne corrigée');
    expect(titles).toContain('Nouvelle décision');
    // La nouvelle ligne rejoint le sujet gardé, sans en changer le contexte
    const topics = await db.superuser`SELECT title, context FROM topic WHERE meeting_id = ${MEETING} ORDER BY id`;
    expect(topics.map((t) => t.title)).toEqual(['Cadrage', 'Ajouts des participants', 'Locaux']);
    expect(topics[0]!.context).toBe('La mission démarre.');
  });

  test('ligne reliée à une autre décision : intacte', async () => {
    await workOnce(deps(new FakeExtractor([reply()])));
    const [, decision] = await items();
    const otherId = await api.withUser(OWNER, async (tx) => {
      const [topic] = await tx<[{ id: number }]>`
        INSERT INTO topic (meeting_id, title, context) VALUES (${MEETING}, 'Ajouts des participants', '') RETURNING id`;
      const [row] = await tx<[{ id: number }]>`
        INSERT INTO item (org_id, meeting_id, topic_id, kind, title) VALUES (${ORG}, ${MEETING}, ${topic.id}, 'decision', 'Autre')
        RETURNING id`;
      await tx`INSERT INTO replacement (old_item_id, new_item_id, linked_by) VALUES (${row.id}, ${decision!.id}, ${OWNER})`;
      return row.id;
    });
    await newJob();
    expect(await workOnce(deps(new FakeExtractor([reply({ topics: [] })], { model: 'modele-2' })))).toBe('done');
    const ids = (await items()).map((i) => i.id);
    expect(ids).toContain(decision!.id);
    expect(ids).toContain(otherId);
  });

  test('une ligne ajoutée pendant que l’analyse tourne est toujours là quand la synthèse arrive', async () => {
    let addedId = 0;
    const fake = new FakeExtractor([async () => {
      addedId = await api.withUser(PARTICIPANT, async (tx) => {
        const [topic] = await tx<[{ id: number }]>`
          INSERT INTO topic (meeting_id, title, context) VALUES (${MEETING}, 'Ajouts des participants', '') RETURNING id`;
        const [row] = await tx<[{ id: number }]>`
          INSERT INTO item (org_id, meeting_id, topic_id, kind, title)
          VALUES (${ORG}, ${MEETING}, ${topic.id}, 'action', 'Ajoutée pendant l’analyse') RETURNING id`;
        await tx`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${row.id}, 2, 'copie')`;
        return row.id;
      });
      return reply();
    }]);
    expect(await workOnce(deps(fake))).toBe('done');
    const after = await items();
    expect(after.find((i) => i.id === addedId)).toMatchObject({ title: 'Ajoutée pendant l’analyse', origin: 'manual' });
    // Elle cite déjà la ligne 2 : la ligne proposée par le modèle sur la même ligne n'est pas doublée
    expect(after.map((i) => i.title)).not.toContain('Rédiger la note de cadrage');
  });
});

describe('échecs', () => {
  test('erreur passagère : nouvelle tentative plus tard', async () => {
    expect(await workOnce(deps(new FakeExtractor([new JobError('mistral_503', true)])))).toBe('pending');
    const [job] = await db.superuser`SELECT status, attempts, error_code, run_after > now() AS waiting FROM job WHERE meeting_id = ${MEETING}`;
    expect({ ...job }).toEqual({ status: 'pending', attempts: 1, error_code: 'mistral_503', waiting: true });
  });

  test('SIMULATE_FAILURE : la première analyse échoue, « Réessayer » réussit', async () => {
    const simulate = new Set([MEETING]);
    const fake = new FakeExtractor([reply()]);
    const timings = { retryDelaysMs: [0, 0], staleAfterMs: 120_000 };
    const outcomes = [];
    for (let i = 0; i < 3; i++) outcomes.push(await workOnce(deps(fake, { simulateFailure: simulate, timings })));
    expect(outcomes).toEqual(['pending', 'pending', 'failed']);
    expect(fake.calls).toBe(0);
    const [failed] = await db.superuser`SELECT status, error_code, attempts FROM job WHERE meeting_id = ${MEETING}`;
    expect({ ...failed }).toEqual({ status: 'failed', error_code: 'echec_simule', attempts: 3 });
    await newJob();
    expect(await workOnce(deps(fake, { simulateFailure: simulate }))).toBe('done');
  });

  test('job repris par un autre worker pendant l’appel : rien n’est écrit', async () => {
    const lease = (await claimJob(db.worker))!;
    expect(lease.meetingId).toBe(MEETING);
    const fake = new FakeExtractor([async () => {
      // Le bail expire et un autre worker reprend le job
      await db.superuser`UPDATE job SET status = 'pending', locked_at = NULL WHERE id = ${lease.id}`;
      await claimJob(db.worker);
      return reply();
    }]);
    expect(await runJob(deps(fake), lease)).toBe('lost');
    expect(await items()).toEqual([]);
    expect(await jobRow(lease.id)).toMatchObject({ status: 'running', attempts: 2 });
  });
});

describe('réponses enregistrées (sans clé)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'releve-replay-'));
  const record = async (over: Record<string, unknown> = {}) => {
    const context = (await loadContextFromDb(db.worker, MEETING))!;
    const input = prepare(context, MISTRAL_SETTINGS);
    writeFileSync(join(dir, `${MEETING}.json`), JSON.stringify({
      meeting_id: MEETING, model: MISTRAL_SETTINGS.model, prompt_version: PROMPT_VERSION, input_hash: input.inputHash,
      recorded_at: '2026-03-04T12:00:00.000Z', tokens_in: 900, tokens_out: 150, duration_ms: 4200, raw_response: reply(),
      ...over,
    }));
  };

  test('même validation, même enregistrement, marqué « réponses enregistrées »', async () => {
    await record();
    expect(await workOnce(deps(new ReplayExtractor(dir, 0)))).toBe('done');
    const [job] = await db.superuser`SELECT status, response_source, tokens_in, model FROM job WHERE meeting_id = ${MEETING}`;
    expect({ ...job }).toEqual({ status: 'done', response_source: 'replay', tokens_in: 900, model: MISTRAL_SETTINGS.model });
    expect((await items()).map((i) => i.title)).toEqual(['Rédiger la note de cadrage', 'Démarrer en avril', 'Envoyer la grille']);
  });

  test('réponse absente ou d’une autre version du prompt : « Échec », sans nouvelle tentative', async () => {
    await record({ prompt_version: 'ancienne' });
    expect(await workOnce(deps(new ReplayExtractor(dir, 0)))).toBe('failed');
    const [job] = await db.superuser`SELECT error_code FROM job WHERE meeting_id = ${MEETING}`;
    expect(job!.error_code).toBe('reponse_enregistree_perimee');
    await newJob();
    expect(await workOnce(deps(new ReplayExtractor(join(dir, 'absent'), 0)))).toBe('failed');
    const codes = await db.superuser`SELECT error_code FROM job WHERE meeting_id = ${MEETING} ORDER BY id`;
    expect(codes.map((r) => r.error_code)).toEqual(['reponse_enregistree_perimee', 'reponse_enregistree_absente']);
  });
});

test('règle 10 : aucun contenu de réunion dans les logs, même en cas d’échec', async () => {
  const lines: string[] = [];
  setLogSink((line) => lines.push(line));
  await workOnce(deps(new FakeExtractor(['{"oups"', reply()])));
  await newJob();
  await workOnce(deps(new FakeExtractor([new JobError('mistral_503', true)], { model: 'autre' })));
  setLogSink(null);
  expect(lines.length).toBeGreaterThan(3);
  const allowed = new Set(['time', 'level', 'event', 'meeting_id', 'job_id', 'org_id', 'duration_ms', 'count',
    'tokens_in', 'tokens_out', 'code']);
  const forbidden = ['Phrase inventée', 'Cadrage', 'Rédiger', 'Lou Garnier', ownerName, 'QZT', 'Lancement de mission'];
  for (const line of lines) {
    for (const key of Object.keys(JSON.parse(line) as object)) expect(allowed, key).toContain(key);
    for (const word of forbidden) expect(line).not.toContain(word);
  }
});
