// Lecture des éléments (actions et décisions), commune au compte rendu, à une ligne seule,
// à « Mes actions » et à « Partagé avec moi ». Toutes ces requêtes passent par withUser :
// ce que la personne ne peut pas lire n'arrive jamais ici.
import type { TransactionSql } from '../db.ts';
import { loadPeople, type People, type Person } from './common.ts';

export type ItemRow = {
  id: number;
  meeting_id: string;
  topic_id: number;
  kind: 'action' | 'decision';
  title: string;
  state: 'proposed' | 'to_clarify' | 'rejected';
  position: number;
  owner_id: string | null;
  owner_candidates: string[];
  owner_label: string | null;
  due_text: string | null;
  due_date: string | null;
  done_at: Date | null;
  done_by: string | null;
  origin: 'ai' | 'manual';
  created_by: string | null;
  created_at: Date;
  version: number;
  corrected_by: string | null;
  corrected_at: Date | null;
};

/** Colonnes d'un élément, préfixées par l'alias « i ». */
export const itemColumns = (tx: TransactionSql) => tx`
  i.id, i.meeting_id, i.topic_id, i.kind, i.title, i.state, i.position,
  i.owner_id, i.owner_candidates, i.owner_label, i.due_text, i.due_date::text AS due_date,
  i.done_at, i.done_by, i.origin, i.created_by, i.created_at, i.version, i.corrected_by, i.corrected_at`;

export function personIds(rows: ItemRow[]): (string | null)[] {
  return rows.flatMap((r) => [r.owner_id, r.done_by, r.created_by, r.corrected_by, ...r.owner_candidates]);
}

export type ItemView = {
  id: number;
  kind: ItemRow['kind'];
  title: string;
  state: ItemRow['state'];
  position: number;
  owner: Person | null;
  owner_candidates: Person[];
  owner_label: string | null;
  due_text: string | null;
  due_date: string | null;
  done: { at: Date; by: Person | null } | null;
  origin: ItemRow['origin'];
  /** Ligne ajoutée à la main : par qui et quand. */
  added: { at: Date; by: Person | null } | null;
  /** Numéro de version lu : une correction le renvoie, pour ne jamais écraser celle d'un autre. */
  version: number;
  /** « Corrigé par » : dernier changement du contenu par une personne. « Fait » n'en est pas un. */
  corrected: { at: Date; by: Person | null } | null;
};

/** La vue d'un élément. Ni la réunion ni le sujet : chaque route décide de ce qu'elle y ajoute. */
export function toItemView(row: ItemRow, people: People): ItemView {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    state: row.state,
    position: row.position,
    owner: people(row.owner_id),
    owner_candidates: row.owner_candidates.map((id) => people(id)!),
    owner_label: row.owner_label,
    due_text: row.due_text,
    due_date: row.due_date,
    done: row.done_at === null ? null : { at: row.done_at, by: people(row.done_by) },
    origin: row.origin,
    added: row.origin === 'manual' ? { at: row.created_at, by: people(row.created_by) } : null,
    version: row.version,
    corrected: row.corrected_by === null || row.corrected_at === null
      ? null
      : { at: row.corrected_at, by: people(row.corrected_by) },
  };
}

export type Evidence = { turn_idx: number | null; quote: string; speaker: string | null; start: number | null };
export type Note = { missing_ref: string | null; note: string | null };

/**
 * Citations des éléments. Le texte vient de item_evidence, recopié de la transcription par le
 * serveur. Locuteur et horodatage viennent de turn : absents pour qui ne lit pas la réunion.
 */
export async function loadEvidence(tx: TransactionSql, itemIds: number[]): Promise<Map<number, Evidence[]>> {
  const byItem = new Map<number, Evidence[]>();
  if (itemIds.length === 0) return byItem;
  const rows = await tx<(Evidence & { item_id: number })[]>`
    SELECT e.item_id, e.turn_idx, e.quote, t.speaker, t.start_s::float8 AS start
    FROM item_evidence e
    JOIN item i ON i.id = e.item_id
    LEFT JOIN turn t ON t.meeting_id = i.meeting_id AND t.idx = e.turn_idx
    WHERE e.item_id IN ${tx(itemIds)}
    ORDER BY e.item_id, e.turn_idx NULLS LAST`;
  for (const { item_id, ...evidence } of rows) {
    byItem.set(item_id, [...(byItem.get(item_id) ?? []), evidence]);
  }
  return byItem;
}

export async function loadNotes(tx: TransactionSql, itemIds: number[]): Promise<Map<number, Note>> {
  if (itemIds.length === 0) return new Map();
  const rows = await tx<(Note & { item_id: number })[]>`
    SELECT item_id, missing_ref, note FROM item_note WHERE item_id IN ${tx(itemIds)}`;
  return new Map(rows.map(({ item_id, ...note }) => [item_id, note]));
}

export type ShareRow = { item_id: number; user_id: string; include_quote: boolean; shared_by: string; shared_at: Date };
export type Share = { user: Person; include_quote: boolean; by: Person | null; at: Date };

/**
 * Avec qui chaque ligne est partagée. La règle ne montre les partages qu'aux personnes
 * présentes (et à chacun le sien) : une personne qui lit seulement n'en voit aucun.
 */
export async function loadShares(tx: TransactionSql, itemIds: number[]): Promise<ShareRow[]> {
  if (itemIds.length === 0) return [];
  return tx<ShareRow[]>`
    SELECT s.item_id, s.user_id, s.include_quote, s.shared_by, s.shared_at
    FROM item_share s JOIN app_user u ON u.id = s.user_id
    WHERE s.item_id IN ${tx(itemIds)} AND s.user_id <> authz.uid()
    ORDER BY s.item_id, u.name, s.user_id`;
}

export const sharePeople = (shares: ShareRow[]) => shares.flatMap((s) => [s.user_id, s.shared_by]);

/** Une ligne telle que la page Réunion l'affiche : sa vue, son sujet, sa citation, sa note, ses partages. */
export type PageItem = ItemView & { topic_id: number; evidence: Evidence[]; note: Note | null; shares: Share[] };

export function toPageItem(
  row: ItemRow,
  people: People,
  evidence: Map<number, Evidence[]>,
  notes: Map<number, Note>,
  shares: ShareRow[],
): PageItem {
  return {
    ...toItemView(row, people),
    topic_id: row.topic_id,
    evidence: evidence.get(row.id) ?? [],
    note: notes.get(row.id) ?? null,
    shares: shares
      .filter((s) => s.item_id === row.id)
      .map((s) => ({ user: people(s.user_id)!, include_quote: s.include_quote, by: people(s.shared_by), at: s.shared_at })),
  };
}

/** Une ligne de la page Réunion, relue après une écriture. undefined si elle n'est pas visible. */
export async function loadPageItem(tx: TransactionSql, id: number): Promise<PageItem | undefined> {
  const [row] = await tx<ItemRow[]>`SELECT ${itemColumns(tx)} FROM item i WHERE i.id = ${id}`;
  if (row === undefined) return undefined;
  const evidence = await loadEvidence(tx, [id]);
  const notes = await loadNotes(tx, [id]);
  const shares = await loadShares(tx, [id]);
  return toPageItem(row, await loadPeople(tx, [...personIds([row]), ...sharePeople(shares)]), evidence, notes, shares);
}
