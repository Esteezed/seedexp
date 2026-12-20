// Routes d'écriture de la page Réunion. Toutes passent par withUser : la base décide.
// Une personne présente corrige, complète, associe une voix, relance une
// analyse échouée. Une personne à qui la réunion est partagée lit seulement : pour elle,
// comme pour une autre organisation ou une ligne qui n'existe pas, la réponse est un 404.
// Le responsable d'une action, s'il est présent, la marque « prise en compte ».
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
const SAME_ORG_ABSENT = 'u-105';
const OTHER_ORG = 'u-201';

let db: TestDb;
let app: NestFastifyApplication;
let topicId: number;
const cookies = new Map<string, string>();

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  [{ id: topicId }] = await db.worker<[{ id: number }]>`
    INSERT INTO topic (meeting_id, title, context, origin, position) VALUES (${MEETING}, 'Sujet', 'Contexte', 'ai', 0)
    RETURNING id`;
  app = await createTestApp(db);
  for (const user of [OWNER, INES, THEO, SHARED, OTHER_ORG, 'u-212', 'u-203', 'u-202']) {
    cookies.set(user, await signIn(app, user));
  }
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

const as = (user: string) => ({
  get: (url: string) => call(app, 'GET', url, { cookie: cookies.get(user)! }),
  patch: (url: string, body: unknown) => call(app, 'PATCH', url, { cookie: cookies.get(user)!, body }),
  put: (url: string, body: unknown) => call(app, 'PUT', url, { cookie: cookies.get(user)!, body }),
  post: (url: string, body: unknown = {}) => call(app, 'POST', url, { cookie: cookies.get(user)!, body }),
});

type ItemSeed = {
  kind?: string; state?: string; ownerId?: string | null; ownerCandidates?: string[]; ownerLabel?: string | null; dueText?: string | null;
};

/** Une ligne proposée par l'analyse, avec sa citation. */
async function aiItem(seed: ItemSeed = {}, meetingId = MEETING, org = 'org-tilleul', topic = topicId): Promise<number> {
  const [row] = await db.worker<{ id: number }[]>`
    INSERT INTO item (org_id, meeting_id, topic_id, kind, title, state, owner_id, owner_candidates, owner_label, due_text, due_date, origin)
    VALUES (${org}, ${meetingId}, ${topic}, ${seed.kind ?? 'action'}, 'Texte de l’analyse', ${seed.state ?? 'proposed'},
      ${seed.ownerId ?? null}, ${seed.ownerCandidates ?? []}, ${seed.ownerLabel ?? null}, ${seed.dueText ?? 'jeudi'},
      ${seed.dueText === null ? null : '2026-10-15'}, 'ai')
    RETURNING id`;
  await db.worker`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${row!.id}, 2, 'Citation recopiée')`;
  return row!.id;
}

const turnText = async (meetingId: string, idx: number) =>
  (await db.superuser<{ text: string }[]>`SELECT text FROM turn WHERE meeting_id = ${meetingId} AND idx = ${idx}`)[0]!.text;

describe('corriger une ligne', () => {
  let id: number;
  beforeEach(async () => {
    id = await aiItem();
  });

  test('une personne présente corrige : la ligne est signée, la citation reste', async () => {
    const result = await as(INES).patch(`/api/items/${id}`, { version: 1, title: '  Envoyer le planning  ' });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({
      id, title: 'Envoyer le planning', version: 2, topic_id: topicId,
      corrected: { by: { id: INES, name: 'Inès Benali' } },
      evidence: [{ turn_idx: 2, quote: 'Citation recopiée' }],
    });
  });

  test('deux corrections en même temps : la seconde ne touche à rien et reçoit la première (m-002)', async () => {
    expect((await as(INES).patch(`/api/items/${id}`, { version: 1, title: 'Version d’Inès' })).status).toBe(200);
    const late = await as(THEO).patch(`/api/items/${id}`, { version: 1, title: 'Version de Théo' });
    expect(late.status).toBe(409);
    expect(late.json).toMatchObject({
      error: 'version_changee',
      current: { title: 'Version d’Inès', version: 2, corrected: { by: { id: INES } } },
    });
    // « Votre version remplace celle d'Inès » : Théo renvoie avec le numéro qu'il vient de lire
    const again = await as(THEO).patch(`/api/items/${id}`, { version: 2, title: 'Version de Théo' });
    expect(again.json).toMatchObject({ title: 'Version de Théo', version: 3, corrected: { by: { id: THEO } } });
  });

  test('lecture seule, autre organisation, ligne absente : 404 indiscernable', async () => {
    for (const user of [SHARED, OTHER_ORG]) {
      const result = await as(user).patch(`/api/items/${id}`, { version: 1, title: 'Tentative' });
      expect(result.status, user).toBe(404);
      expect(result.json, user).toEqual(NOT_FOUND);
    }
    for (const url of ['/api/items/999999', '/api/items/abc']) {
      expect((await as(INES).patch(url, { version: 1, title: 'Tentative' })).json).toEqual(NOT_FOUND);
    }
    const [row] = await db.superuser<{ title: string }[]>`SELECT title FROM item WHERE id = ${id}`;
    expect(row!.title).toBe('Texte de l’analyse');
  });

  test('« Quel Julien ? » : choisir une personne la désigne et retire la question', async () => {
    const doubt = await aiItem({ state: 'to_clarify', ownerCandidates: [THEO, INES] });
    const result = await as(INES).patch(`/api/items/${doubt}`, { version: 1, owner_id: THEO });
    expect(result.json).toMatchObject({ state: 'proposed', owner: { id: THEO }, owner_candidates: [], owner_label: null });
  });

  test('le responsable est une personne qui a accès à la réunion, jamais un nom ni un inconnu', async () => {
    for (const owner of [SAME_ORG_ABSENT, OTHER_ORG, 'u-999']) {
      const result = await as(INES).patch(`/api/items/${id}`, { version: 1, owner_id: owner });
      expect(result.status, owner).toBe(400);
      expect(result.json, owner).toEqual({ error: 'responsable_invalide' });
    }
    expect((await as(INES).patch(`/api/items/${id}`, { version: 1, owner_id: 'Théo Marchand' })).json).toEqual(INVALID);
    const shared = await as(INES).patch(`/api/items/${id}`, { version: 1, owner_id: SHARED });
    expect(shared.json).toMatchObject({ owner: { id: SHARED } });
  });

  test('une nouvelle date remplace les mots prononcés', async () => {
    const result = await as(INES).patch(`/api/items/${id}`, { version: 1, due_date: '2026-10-21' });
    expect(result.json).toMatchObject({ due_date: '2026-10-21', due_text: null });
  });

  test('une action prise en compte devenue décision ne l’est plus', async () => {
    const own = await aiItem({ ownerId: INES });
    await as(INES).put(`/api/items/${own}/done`, { done: true });
    const result = await as(INES).patch(`/api/items/${own}`, { version: 2, kind: 'decision' });
    expect(result.json).toMatchObject({ kind: 'decision', done: null });
  });

  test('retirer est un changement d’état : la ligne reste en base', async () => {
    const result = await as(INES).patch(`/api/items/${id}`, { version: 1, state: 'rejected' });
    expect(result.json).toMatchObject({ state: 'rejected' });
    expect(await db.superuser`SELECT 1 FROM item WHERE id = ${id}`).toHaveLength(1);
  });

  test('sans changement réel, rien n’est écrit', async () => {
    const result = await as(INES).patch(`/api/items/${id}`, { version: 1, title: 'Texte de l’analyse' });
    expect(result.json).toMatchObject({ version: 1, corrected: null });
  });

  test('corps refusés : signature, état choisi par le client, texte vide, date fausse, sans version', async () => {
    for (const body of [
      { version: 1, title: 'Texte', corrected_by: INES },
      { version: 1, state: 'to_clarify' },
      { version: 1, state: 'proposed' },
      { version: 1, title: '   ' },
      { version: 1, title: 'x'.repeat(501) },
      { version: 1, due_date: '2026-02-30' },
      { version: 1, due_date: 'jeudi' },
      { title: 'Texte' },
      { version: 1 },
    ]) {
      const result = await as(INES).patch(`/api/items/${id}`, body);
      expect(result.status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe('revenir en arrière', () => {
  test('annuler sa correction est une nouvelle correction, l’historique garde tout', async () => {
    const id = await aiItem({ state: 'to_clarify', ownerCandidates: [THEO, INES] });
    const fixed = await as(INES).patch(`/api/items/${id}`, { version: 1, owner_id: THEO, title: 'Corrigé' });
    const undone = await as(INES).post(`/api/items/${id}/undo`, { version: fixed.json.version });
    expect(undone.status).toBe(200);
    expect(undone.json).toMatchObject({
      title: 'Texte de l’analyse', state: 'to_clarify', owner: null, version: 3,
      owner_candidates: [{ id: THEO }, { id: INES }], corrected: { by: { id: INES } },
    });
    expect(await db.superuser`SELECT 1 FROM revision WHERE kind = 'item' AND target_id = ${id}`).toHaveLength(2);
  });

  test('on n’annule que sa propre dernière correction', async () => {
    const id = await aiItem();
    await as(INES).patch(`/api/items/${id}`, { version: 1, title: 'Par Inès' });
    const result = await as(THEO).post(`/api/items/${id}/undo`, { version: 2 });
    expect(result.status).toBe(409);
    expect(result.json).toMatchObject({ error: 'rien_a_annuler', current: { title: 'Par Inès' } });
  });

  test('si quelqu’un a corrigé entre-temps, rien n’est annulé', async () => {
    const id = await aiItem();
    await as(INES).patch(`/api/items/${id}`, { version: 1, title: 'Par Inès' });
    await as(THEO).patch(`/api/items/${id}`, { version: 2, title: 'Par Théo' });
    const result = await as(INES).post(`/api/items/${id}/undo`, { version: 2 });
    expect(result.json).toMatchObject({ error: 'version_changee', current: { title: 'Par Théo' } });
  });
});

describe('remettre une ligne retirée', () => {
  test('une autre personne présente la remet, plus tard : nouvelle correction, signée', async () => {
    const id = await aiItem();
    await as(INES).patch(`/api/items/${id}`, { version: 1, state: 'rejected' });
    const back = await as(THEO).post(`/api/items/${id}/restore`, { version: 2 });
    expect(back.status).toBe(200);
    expect(back.json).toMatchObject({ state: 'proposed', version: 3, corrected: { by: { id: THEO } } });
  });

  test('une ligne à clarifier retrouve sa question', async () => {
    const id = await aiItem({ state: 'to_clarify', ownerCandidates: [THEO, INES] });
    await as(INES).patch(`/api/items/${id}`, { version: 1, state: 'rejected' });
    const back = await as(INES).post(`/api/items/${id}/restore`, { version: 2 });
    expect(back.json).toMatchObject({ state: 'to_clarify', owner_candidates: [{ id: THEO }, { id: INES }] });
  });

  test('si quelqu’un est passé entre-temps, rien n’est remis', async () => {
    const id = await aiItem();
    await as(INES).patch(`/api/items/${id}`, { version: 1, state: 'rejected' });
    await as(THEO).post(`/api/items/${id}/restore`, { version: 2 });
    const result = await as(INES).post(`/api/items/${id}/restore`, { version: 2 });
    expect(result.status).toBe(409);
    expect(result.json).toMatchObject({ error: 'version_changee', current: { state: 'proposed' } });
  });

  test('une ligne qui n’est pas retirée ne se remet pas', async () => {
    const id = await aiItem();
    const result = await as(INES).post(`/api/items/${id}/restore`, { version: 1 });
    expect(result.status).toBe(400);
    expect(result.json).toEqual({ error: 'ligne_non_retiree' });
  });

  test('lecture seule ou autre organisation : 404', async () => {
    const id = await aiItem();
    await as(INES).patch(`/api/items/${id}`, { version: 1, state: 'rejected' });
    for (const user of [SHARED, OTHER_ORG]) {
      expect((await as(user).post(`/api/items/${id}/restore`, { version: 2 })).json, user).toEqual(NOT_FOUND);
    }
  });
});

describe('« Prise en compte »', () => {
  test('le responsable la marque, ce n’est pas une correction, et il peut revenir en arrière', async () => {
    const id = await aiItem({ ownerId: THEO });
    const taken = await as(THEO).put(`/api/items/${id}/done`, { done: true });
    expect(taken.status).toBe(200);
    expect(taken.json).toMatchObject({ done: { by: { id: THEO } }, corrected: null });
    expect((await as(THEO).put(`/api/items/${id}/done`, { done: false })).json).toMatchObject({ done: null });
  });

  test('une autre personne présente ne la marque pas à la place du responsable', async () => {
    const id = await aiItem({ ownerId: THEO });
    for (const user of [INES, OWNER]) {
      const result = await as(user).put(`/api/items/${id}/done`, { done: true });
      expect(result.status, user).toBe(400);
      expect(result.json, user).toEqual({ error: 'reserve_au_responsable' });
    }
    expect((await as(THEO).get(`/api/items/${id}`)).json).toMatchObject({ done: null });
  });

  test('sans responsable, personne ne la marque', async () => {
    const id = await aiItem();
    expect((await as(THEO).put(`/api/items/${id}/done`, { done: true })).json).toEqual({ error: 'reserve_au_responsable' });
  });

  test('une décision ne se marque pas', async () => {
    const id = await aiItem({ kind: 'decision', ownerId: THEO });
    expect((await as(THEO).put(`/api/items/${id}/done`, { done: true })).json).toEqual({ error: 'reserve_aux_actions' });
  });

  test('lecture seule ou autre organisation : 404, même pour le responsable', async () => {
    for (const user of [SHARED, OTHER_ORG]) {
      const id = await aiItem({ ownerId: user === SHARED ? SHARED : null });
      expect((await as(user).put(`/api/items/${id}/done`, { done: true })).json, user).toEqual(NOT_FOUND);
    }
  });
});

describe('contenu cité, absent de la transcription', () => {
  test('la note collée par une personne protège la ligne d’une nouvelle extraction', async () => {
    const id = await aiItem();
    await db.worker`INSERT INTO item_note (item_id, missing_ref) VALUES (${id}, 'Grille de coûts')`;
    const result = await as(INES).put(`/api/items/${id}/note`, { note: 'https://exemple.test/grille' });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ note: { missing_ref: 'Grille de coûts', note: 'https://exemple.test/grille' } });
    const [free] = await db.worker<{ free: boolean }[]>`SELECT worker.item_is_free(${id}) AS free`;
    expect(free!.free).toBe(false);
  });

  test('sans contenu absent signalé, pas de note ; lecture seule : 404', async () => {
    const id = await aiItem();
    expect((await as(INES).put(`/api/items/${id}/note`, { note: 'Texte' })).json).toEqual(NOT_FOUND);
    await db.worker`INSERT INTO item_note (item_id, missing_ref) VALUES (${id}, 'Fichier')`;
    expect((await as(SHARED).put(`/api/items/${id}/note`, { note: 'Texte' })).json).toEqual(NOT_FOUND);
    expect((await as(INES).put(`/api/items/${id}/note`, { note: 'x'.repeat(2001) })).json).toEqual(INVALID);
  });
});

describe('ajouter une ligne', () => {
  test('depuis la transcription : le serveur recopie la citation, sous « Ajouts des participants »', async () => {
    const result = await as(THEO).post(`/api/meetings/${MEETING}/items`, { kind: 'action', title: 'Relancer le client', turns: [4, 3] });
    expect(result.status).toBe(201);
    expect(result.json).toMatchObject({
      kind: 'action', title: 'Relancer le client', state: 'proposed', origin: 'manual',
      added: { by: { id: THEO } }, corrected: null,
      evidence: [{ turn_idx: 3, quote: await turnText(MEETING, 3) }, { turn_idx: 4, quote: await turnText(MEETING, 4) }],
    });
    const second = await as(INES).post(`/api/meetings/${MEETING}/items`, { kind: 'decision', title: 'Autre', turns: [5] });
    expect(second.json.topic_id).toBe(result.json.topic_id);
    const topics = await db.superuser<{ title: string; origin: string; created_by: string }[]>`
      SELECT title, origin, created_by FROM topic WHERE id = ${result.json.topic_id}`;
    expect(topics).toEqual([{ title: 'Ajouts des participants', origin: 'manual', created_by: THEO }]);
  });

  test('« Compléter » : sous un sujet choisi, sans citation, après les lignes existantes', async () => {
    const before = await aiItem();
    const result = await as(THEO).post(`/api/meetings/${MEETING}/items`, {
      kind: 'decision', title: 'Décidé après la réunion', topic_id: topicId, owner_id: OWNER, due_date: '2026-11-30',
    });
    expect(result.json).toMatchObject({ topic_id: topicId, evidence: [], owner: { id: OWNER }, due_date: '2026-11-30' });
    const [{ position }] = await db.superuser<[{ position: number }]>`SELECT position FROM item WHERE id = ${before}`;
    expect(result.json.position).toBeGreaterThan(position);
  });

  test('une citation envoyée par le client, une ligne inconnue ou un sujet d’ailleurs sont refusés', async () => {
    const url = `/api/meetings/${MEETING}/items`;
    expect((await as(THEO).post(url, { kind: 'action', title: 'A', turns: [3], quote: 'Inventée' })).json).toEqual(INVALID);
    expect((await as(THEO).post(url, { kind: 'action', title: 'A', turns: [99999] })).json).toEqual({ error: 'ligne_inconnue' });
    const [{ id: elsewhere }] = await db.worker<[{ id: number }]>`
      INSERT INTO topic (meeting_id, title, context) VALUES ('m-001', 'Ailleurs', '') RETURNING id`;
    expect((await as(THEO).post(url, { kind: 'action', title: 'A', topic_id: elsewhere })).json).toEqual({ error: 'sujet_inconnu' });
    expect((await as(THEO).post(url, { kind: 'action', title: 'A', owner_id: SAME_ORG_ABSENT })).json)
      .toEqual({ error: 'responsable_invalide' });
  });

  test('lecture seule, autre organisation, réunion absente : 404', async () => {
    for (const [user, meeting] of [[SHARED, MEETING], [OTHER_ORG, MEETING], [THEO, 'm-999'], [THEO, 'm-010']] as const) {
      const result = await as(user).post(`/api/meetings/${meeting}/items`, { kind: 'action', title: 'A' });
      expect(result.json, `${user} ${meeting}`).toEqual(NOT_FOUND);
    }
  });

  test('« Garder » un écarté : ses lignes deviennent la citation, une seule fois', async () => {
    const [{ id: setAside }] = await db.worker<[{ id: number }]>`
      INSERT INTO set_aside (org_id, meeting_id, position, title, reason, evidence)
      VALUES ('org-tilleul', ${MEETING}, 0, 'Peut-être un atelier', 'vague', '{6,7}') RETURNING id`;
    const url = `/api/meetings/${MEETING}/items`;
    const kept = await as(INES).post(url, { kind: 'action', title: 'Organiser un atelier', set_aside_id: setAside });
    expect(kept.status).toBe(201);
    expect(kept.json.evidence.map((e: { turn_idx: number }) => e.turn_idx)).toEqual([6, 7]);
    const [row] = await db.superuser<{ kept_item_id: number }[]>`SELECT kept_item_id FROM set_aside WHERE id = ${setAside}`;
    expect(row!.kept_item_id).toBe(kept.json.id);
    expect((await as(THEO).post(url, { kind: 'action', title: 'Encore', set_aside_id: setAside })).json)
      .toEqual({ error: 'deja_garde' });
    expect((await as(THEO).post(url, { kind: 'action', title: 'A', set_aside_id: setAside, turns: [1] })).json).toEqual(INVALID);
  });
});

describe('associer une voix (m-012 : Fatou Diallo présente, Julien Carpentier par partage)', () => {
  const URL = '/api/meetings/m-012/voices';

  test('une voix associée à une personne met à jour ses lignes, sans appel au modèle', async () => {
    const [{ id: topic }] = await db.worker<[{ id: number }]>`
      INSERT INTO topic (meeting_id, title, context, origin) VALUES ('m-012', 'Appel', '', 'ai') RETURNING id`;
    const owned = await aiItem({ ownerLabel: 'Speaker 2' }, 'm-012', 'org-trois-rivieres', topic);
    const other = await aiItem({ ownerLabel: 'Speaker 3' }, 'm-012', 'org-trois-rivieres', topic);
    const jobs = await db.superuser`SELECT id FROM job WHERE meeting_id = 'm-012'`;

    const result = await as('u-212').post(URL, { label: 'Speaker 2', user_id: 'u-203' });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ label: 'Speaker 2', user_id: 'u-203', external_idx: null, status: 'matched', items_updated: 1 });
    const rows = await db.superuser<{ id: number; owner_id: string | null; owner_label: string | null }[]>`
      SELECT id, owner_id, owner_label FROM item WHERE id IN (${owned}, ${other}) ORDER BY id`;
    expect(rows).toEqual([
      { id: owned, owner_id: 'u-203', owner_label: null },
      { id: other, owner_id: null, owner_label: 'Speaker 3' },
    ]);
    expect(await db.superuser`SELECT id FROM job WHERE meeting_id = 'm-012'`).toHaveLength(jobs.length);
  });

  test('« Une personne externe » : notée sans compte', async () => {
    const result = await as('u-212').post(URL, { label: 'Speaker 3', external: true });
    expect(result.json).toMatchObject({ label: 'Speaker 3', user_id: null, external_idx: null, status: 'external' });
  });

  test('jamais vers une personne sans accès, ni vers un externe absent de la liste', async () => {
    expect((await as('u-212').post(URL, { label: 'Speaker 1', user_id: 'u-202' })).json).toEqual({ error: 'personne_sans_acces' });
    expect((await as('u-212').post(URL, { label: 'Speaker 1', user_id: 'u-102' })).json).toEqual({ error: 'personne_sans_acces' });
    expect((await as('u-212').post(URL, { label: 'Speaker 1', external_idx: 0 })).json).toEqual({ error: 'externe_inconnu' });
  });

  test('une seule réponse à la fois', async () => {
    for (const body of [{ label: 'Speaker 1' }, { label: 'Speaker 1', user_id: 'u-212', external: true }]) {
      expect((await as('u-212').post(URL, body)).json, JSON.stringify(body)).toEqual(INVALID);
    }
  });

  test('lecture seule, autre organisation, voix inconnue : 404', async () => {
    expect((await as('u-203').post(URL, { label: 'Speaker 1', user_id: 'u-212' })).json).toEqual(NOT_FOUND);
    expect((await as(INES).post(URL, { label: 'Speaker 1', user_id: 'u-212' })).json).toEqual(NOT_FOUND);
    expect((await as('u-212').post(URL, { label: 'Voix inconnue', user_id: 'u-212' })).json).toEqual(NOT_FOUND);
  });
});

describe('réessayer une analyse échouée', () => {
  const URL = `/api/meetings/${MEETING}/retry`;

  test('seulement après un échec, une seule fois', async () => {
    // À l'arrivée, l'analyse attend
    expect((await as(INES).post(URL)).json).toEqual({ error: 'analyse_en_cours' });
    await db.superuser`UPDATE job SET status = 'done' WHERE meeting_id = ${MEETING}`;
    expect((await as(INES).post(URL)).json).toEqual({ error: 'rien_a_relancer' });
    await db.superuser`UPDATE job SET status = 'failed', error_code = 'reponse_illisible' WHERE meeting_id = ${MEETING}`;
    const retried = await as(INES).post(URL);
    expect(retried.status).toBe(202);
    expect(retried.json).toEqual({ status: 'pending' });
    expect((await as(THEO).post(URL)).json).toEqual({ error: 'analyse_en_cours' });
    const meeting = await as(INES).get(`/api/meetings/${MEETING}`);
    expect(meeting.json.job).toMatchObject({ status: 'pending', attempts: 0, error_code: null });
  });

  test('lecture seule ou autre organisation : 404', async () => {
    await db.superuser`UPDATE job SET status = 'failed' WHERE meeting_id = 'm-003'`;
    for (const user of [SHARED, OTHER_ORG]) {
      expect((await as(user).post('/api/meetings/m-003/retry')).json, user).toEqual(NOT_FOUND);
    }
  });
});
