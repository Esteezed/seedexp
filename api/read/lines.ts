// Une ligne lue hors de sa réunion : par son lien, dans « Mes actions », dans « Partagé avec moi ».
// Ce qu'une personne voit autour de la ligne dépend seulement des règles de PostgreSQL :
// - la réunion (titre compris) n'apparaît que si elle peut lire la réunion ;
// - le sujet, le contexte et la citation, que si elle lit la réunion ou si la case
//   « Inclure le contexte et la citation » a été cochée au partage.
import type { TransactionSql } from '../db.ts';
import { loadPeople, type Person } from './common.ts';
import { itemColumns, loadEvidence, loadNotes, personIds, toItemView, type ItemRow } from './items.ts';
import { itemMatches } from './search.ts';

type TopicView = { id: number; title: string; context: string };
type MeetingView = { id: string; title: string; short_title: string | null; started_at: Date };
type Share = { include_quote: boolean; shared_by: string; shared_at: Date };

type Joined = ItemRow & {
  t_id: number | null; t_title: string | null; t_context: string | null;
};

const topicOf = (row: Joined): TopicView | null =>
  row.t_id === null ? null : { id: row.t_id, title: row.t_title!, context: row.t_context! };

const shareView = (share: Share, by: Person | null) => ({ by, at: share.shared_at, include_quote: share.include_quote });

/** Une ligne par son lien. undefined si elle n'est pas visible : la route répond 404. */
export async function readItem(tx: TransactionSql, id: number) {
  const [row] = await tx<ItemRow[]>`SELECT ${itemColumns(tx)} FROM item i WHERE i.id = ${id}`;
  if (row === undefined) return undefined;
  const [topic] = await tx<TopicView[]>`SELECT id, title, context FROM topic WHERE id = ${row.topic_id}`;
  const [meeting] = await tx<MeetingView[]>`
    SELECT id, title, short_title, started_at FROM meeting WHERE id = ${row.meeting_id}`;
  const [share] = await tx<Share[]>`
    SELECT include_quote, shared_by, shared_at FROM item_share WHERE item_id = ${id} AND user_id = authz.uid()`;
  const evidence = await loadEvidence(tx, [id]);
  const notes = await loadNotes(tx, [id]);
  const people = await loadPeople(tx, [...personIds([row]), share?.shared_by ?? null]);
  return {
    ...toItemView(row, people),
    meeting: meeting ?? null,
    topic: topic ?? null,
    evidence: evidence.get(id) ?? [],
    note: notes.get(id) ?? null,
    shared: share === undefined ? null : shareView(share, people(share.shared_by)),
  };
}

/** « Mes actions » : toutes réunions confondues, chacune avec son sujet et son contexte. */
export async function listMyActions(tx: TransactionSql, words: string[] = []) {
  const rows = await tx<(Joined & {
    m_id: string | null; m_title: string | null; m_short_title: string | null; m_started_at: Date | null; can_ack: boolean;
  })[]>`
    SELECT ${itemColumns(tx)}, authz.can_write_meeting(i.meeting_id) AS can_ack,
      t.id AS t_id, t.title AS t_title, t.context AS t_context,
      m.id AS m_id, m.title AS m_title, m.short_title AS m_short_title, m.started_at AS m_started_at
    FROM item i
    LEFT JOIN topic t ON t.id = i.topic_id
    LEFT JOIN meeting m ON m.id = i.meeting_id
    WHERE i.kind = 'action' AND i.state <> 'rejected' AND i.owner_id = authz.uid() ${itemMatches(tx, words)}
    ORDER BY m.started_at DESC NULLS LAST, t.position, i.position, i.id`;
  const people = await loadPeople(tx, personIds(rows));
  return {
    items: rows.map((row) => ({
      ...toItemView(row, people),
      topic: topicOf(row),
      // Je suis responsable de toutes ces actions, mais je ne les marque que là où je peux écrire
      can_ack: row.can_ack,
      meeting: row.m_id === null
        ? null
        : { id: row.m_id, title: row.m_title!, short_title: row.m_short_title, started_at: row.m_started_at! },
    })),
  };
}

/**
 * « Partagé avec moi » : des lignes, pas des réunions. Jamais le titre de la réunion. Une ligne
 * retirée du compte rendu n'y figure plus : un partage est un accès à la ligne telle qu'elle est.
 */
export async function listSharedWithMe(tx: TransactionSql, words: string[] = []) {
  const rows = await tx<(Joined & Share)[]>`
    SELECT ${itemColumns(tx)},
      t.id AS t_id, t.title AS t_title, t.context AS t_context,
      s.include_quote, s.shared_by, s.shared_at
    FROM item_share s
    JOIN item i ON i.id = s.item_id
    LEFT JOIN topic t ON t.id = i.topic_id
    WHERE s.user_id = authz.uid() AND i.state <> 'rejected' ${itemMatches(tx, words)}
    ORDER BY s.shared_at DESC, i.id`;
  const people = await loadPeople(tx, [...personIds(rows), ...rows.map((r) => r.shared_by)]);
  // La citation, seulement si la case a été cochée (la règle de item_evidence en décide)
  const evidence = await loadEvidence(tx, rows.map((r) => r.id));
  return {
    items: rows.map((row) => ({
      ...toItemView(row, people),
      topic: topicOf(row),
      evidence: evidence.get(row.id) ?? [],
      shared: shareView(row, people(row.shared_by)),
    })),
  };
}
