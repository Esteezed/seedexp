// Lecture des réunions sous l'identité de la personne connectée. Les règles de PostgreSQL
// décident de ce qui est visible : une réunion absente du résultat donne un 404 dans la route.
import type { PendingQuery, Row } from 'postgres';
import type { TransactionSql } from '../db.ts';
import { loadPeople, type Person } from './common.ts';
import { itemColumns, loadEvidence, loadNotes, loadShares, personIds, sharePeople, toPageItem, type ItemRow } from './items.ts';
import { meetingMatches } from './search.ts';

export const PAGE_SIZE = 20;

type Level = 'owner' | 'participant' | 'shared';
type Job = { status: string; stage: string | null; attempts: number; error_code: string | null };
type Speaker = {
  label: string; user_id: string | null; external_idx: number | null; status: 'matched' | 'to_associate' | 'external';
  turns: number; first_turn: number | null;
  suggestion: { user_id: string | null; external_idx: number | null; evidence: number[] } | null;
};
/** L'analyse vue de la page Réunion : étape réelle, et ce qu'elle a coûté (tokens visibles). */
type JobDetail = Job & {
  response_source: 'mistral' | 'replay' | 'stored' | null; model: string | null; prompt_version: string | null;
  tokens_in: number | null; tokens_out: number | null; duration_ms: number | null;
};

type MeetingCard = {
  id: string; title: string; short_title: string | null; started_at: Date; duration_minutes: number;
  my_level: Level; topics: string[]; decisions: number; actions: number; job: Job | null;
  /** Le déroulé : [début, fin, reprise dans le compte rendu] pour chaque prise de parole. */
  timeline: [number, number, boolean][];
};

/** Le résumé d'une réunion pour l'Accueil, sous les règles de la personne connectée. */
function meetingCards(tx: TransactionSql, filter: PendingQuery<Row[]>, limit: PendingQuery<Row[]>) {
  return tx<MeetingCard[]>`
    SELECT m.id, m.title, m.short_title, m.started_at, m.duration_minutes, a.level AS my_level,
      -- Les sujets qui portent au moins une ligne ; les autres sont « Aussi abordé »
      coalesce((
        SELECT array_agg(t.title ORDER BY t.position, t.id) FROM topic t
        WHERE t.meeting_id = m.id
          AND EXISTS (SELECT 1 FROM item i WHERE i.topic_id = t.id AND i.state <> 'rejected')
      ), '{}') AS topics,
      (SELECT count(*)::int FROM item i WHERE i.meeting_id = m.id AND i.kind = 'decision' AND i.state <> 'rejected') AS decisions,
      (SELECT count(*)::int FROM item i WHERE i.meeting_id = m.id AND i.kind = 'action' AND i.state <> 'rejected') AS actions,
      (SELECT json_build_object('status', j.status, 'stage', j.stage, 'attempts', j.attempts, 'error_code', j.error_code)
       FROM job j WHERE j.meeting_id = m.id ORDER BY j.id DESC LIMIT 1) AS job,
      -- Une prise de parole est reprise si une ligne visible la cite, ou un sujet qui compte
      coalesce((
        SELECT json_agg(json_build_array(round(tu.start_s::numeric, 1), round(tu.end_s::numeric, 1),
          EXISTS (
            SELECT 1 FROM item_evidence e JOIN item i ON i.id = e.item_id
            WHERE i.meeting_id = m.id AND i.state <> 'rejected' AND e.turn_idx = tu.idx)
          OR EXISTS (
            SELECT 1 FROM topic t
            WHERE t.meeting_id = m.id AND tu.idx = ANY (t.evidence)
              AND (t.context <> '' OR EXISTS (SELECT 1 FROM item i WHERE i.topic_id = t.id AND i.state <> 'rejected')))
        ) ORDER BY tu.idx)
        FROM turn tu WHERE tu.meeting_id = m.id
      ), '[]') AS timeline
    FROM meeting m
    JOIN meeting_access a ON a.meeting_id = m.id AND a.user_id = authz.uid()
    WHERE true ${filter}
    ORDER BY m.started_at DESC, m.id
    ${limit}`;
}

/**
 * Onglet « Réunions » : celles que je peux lire, la plus récente d'abord, 20 par page, filtrées
 * par la recherche. À part, celles dont l'analyse n'est pas finie (« Vient d'arriver »), sans filtre.
 */
export async function listMeetings(tx: TransactionSql, page: number, words: string[] = []) {
  const meetings = await meetingCards(tx, meetingMatches(tx, words), tx`LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`);
  const [{ total }] = await tx<[{ total: number }]>`
    SELECT count(*)::int AS total FROM meeting m WHERE true ${meetingMatches(tx, words)}`;
  const arriving = await meetingCards(tx, tx`
    AND (SELECT j.status FROM job j WHERE j.meeting_id = m.id ORDER BY j.id DESC LIMIT 1) IN ('pending', 'running', 'failed')`, tx``);
  return { page, page_size: PAGE_SIZE, total, meetings, arriving };
}

/** En-tête de la page Réunion : la réunion, mon accès, les personnes, les voix, l'analyse. */
export async function readMeeting(tx: TransactionSql, id: string) {
  const [meeting] = await tx<{
    id: string; title: string; short_title: string | null; started_at: Date; duration_minutes: number;
    language: string; source: string; external_participants: unknown[]; content_version: number;
  }[]>`
    SELECT id, title, short_title, started_at, duration_minutes, language, source, external_participants, content_version
    FROM meeting WHERE id = ${id}`;
  if (meeting === undefined) return undefined;

  const [mine] = await tx<{ level: Level }[]>`
    SELECT level FROM meeting_access WHERE meeting_id = ${id} AND user_id = authz.uid()`;
  // Lire une réunion suppose un accès à son nom : sans lui, rien n'est montré
  if (mine === undefined) return undefined;
  const people = await tx<(Person & { email: string; level: Level })[]>`
    SELECT u.id, u.name, u.title, u.email, a.level
    FROM meeting_access a JOIN app_user u ON u.id = a.user_id
    WHERE a.meeting_id = ${id}
    ORDER BY CASE a.level WHEN 'owner' THEN 0 WHEN 'participant' THEN 1 ELSE 2 END, u.name, u.id`;
  // Chaque voix dans l'ordre où elle prend la parole. « La réponse s'applique à ses 6 prises de
  // parole » : le nombre vient de la transcription. La suggestion de l'analyse n'est montrée que
  // tant qu'une personne n'a pas répondu (ce n'est qu'une suggestion, règle 5).
  const speakers = await tx<Speaker[]>`
    SELECT s.label, s.user_id, s.external_idx, s.status, coalesce(t.turns, 0) AS turns, t.first_turn,
      CASE WHEN s.status = 'to_associate' THEN (
        SELECT json_build_object('user_id', g.user_id, 'external_idx', g.external_idx, 'evidence', g.evidence)
        FROM speaker_suggestion g WHERE g.meeting_id = s.meeting_id AND g.label = s.label
      ) END AS suggestion
    FROM meeting_speaker s
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS turns, min(idx) AS first_turn FROM turn WHERE meeting_id = s.meeting_id AND speaker = s.label
    ) t ON true
    WHERE s.meeting_id = ${id}
    ORDER BY t.first_turn NULLS LAST, s.label`;
  const [job] = await tx<JobDetail[]>`
    SELECT status, stage, attempts, error_code, response_source, model, prompt_version, tokens_in, tokens_out, duration_ms
    FROM job WHERE meeting_id = ${id} ORDER BY id DESC LIMIT 1`;
  // La règle ne montre les partages bloqués qu'au propriétaire. La personne visée appartient à
  // une autre organisation : ni son nom ni son identifiant ne sortent d'ici, seulement le nombre.
  const [{ blocked }] = await tx<[{ blocked: number }]>`
    SELECT count(*)::int AS blocked FROM blocked_share WHERE meeting_id = ${id}`;

  const level = mine.level;
  return {
    ...meeting,
    my_level: level,
    can_edit: level === 'owner' || level === 'participant',
    is_owner: level === 'owner',
    people,
    speakers,
    job: job ?? null,
    blocked_shares: blocked,
  };
}

/** La transcription. Lisible dès l'arrivée, avant l'analyse. */
export async function readTranscript(tx: TransactionSql, id: string) {
  const [meeting] = await tx`SELECT 1 FROM meeting WHERE id = ${id}`;
  if (meeting === undefined) return undefined;
  const turns = await tx<{ idx: number; speaker: string; start: number; end: number; text: string }[]>`
    SELECT idx, speaker, start_s::float8 AS start, end_s::float8 AS "end", text
    FROM turn WHERE meeting_id = ${id} ORDER BY idx`;
  return { turns };
}

/** Le compte rendu : les sujets dans l'ordre, chacun avec ses lignes, leurs citations et notes. */
export async function readReport(tx: TransactionSql, id: string) {
  const [meeting] = await tx`SELECT 1 FROM meeting WHERE id = ${id}`;
  if (meeting === undefined) return undefined;
  const topics = await tx<{
    id: number; title: string; context: string; evidence: number[]; origin: string; position: number;
    version: number; updated_by: string | null; updated_at: Date | null;
  }[]>`
    SELECT id, title, context, evidence, origin, position, version, updated_by, updated_at
    FROM topic WHERE meeting_id = ${id} ORDER BY position, id`;
  const items = await tx<ItemRow[]>`
    SELECT ${itemColumns(tx)} FROM item i WHERE i.meeting_id = ${id} ORDER BY i.position, i.id`;
  const ids = items.map((i) => i.id);
  // Une transaction tient sur une seule connexion : les requêtes se suivent
  const evidence = await loadEvidence(tx, ids);
  const notes = await loadNotes(tx, ids);
  const shares = await loadShares(tx, ids);
  const people = await loadPeople(tx, [...personIds(items), ...topics.map((t) => t.updated_by), ...sharePeople(shares)]);
  // « Écartés » : repliés en bas de la page, cinq au plus. Ceux qu'une personne a gardés sont
  // devenus des lignes et n'y figurent plus.
  const setAside = await tx<{ id: number; title: string; reason: string; evidence: number[] }[]>`
    SELECT id, title, reason, evidence FROM set_aside
    WHERE meeting_id = ${id} AND kept_item_id IS NULL
    ORDER BY position, id`;
  return {
    topics: topics.map(({ updated_by, updated_at, ...topic }) => ({
      ...topic,
      last_changed: updated_by === null ? null : { at: updated_at, by: people(updated_by) },
      items: items
        .filter((item) => item.topic_id === topic.id)
        .map((item) => toPageItem(item, people, evidence, notes, shares)),
    })),
    set_aside: setAside,
  };
}
