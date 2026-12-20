// Écritures sur les lignes du compte rendu, sous l'identité de la personne connectée.
// La base décide : les règles de acces.sql n'ouvrent l'écriture qu'aux personnes présentes,
// et ses déclencheurs signent chaque changement et gardent l'ancienne version. Ici, on ne fait
// que lire le numéro de version, valider ce qui arrive, et répondre 404 sans accès (règle 3).
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { TransactionSql } from '../db.ts';
import { notFound } from '../read/common.ts';
import { itemColumns, loadPageItem, type ItemRow, type PageItem } from '../read/items.ts';
import type { AddItem, Correction } from './schemas.ts';

/** Sujet des lignes ajoutées depuis la transcription ou un écarté (cadrage, point 5). */
export const ADDED_TOPIC = 'Ajouts des participants';

const badRequest = (error: string) => new BadRequestException({ error });

async function reload(tx: TransactionSql, id: number): Promise<PageItem> {
  const item = await loadPageItem(tx, id);
  if (item === undefined) throw notFound();
  return item;
}

/** Rien n'est écrit, et la réponse donne la ligne telle qu'elle est : l'interface montre les deux. */
async function conflict(tx: TransactionSql, error: string, id: number): Promise<never> {
  throw new ConflictException({ error, current: await reload(tx, id) });
}

/**
 * La ligne, verrouillée jusqu'à la fin de la transaction, si la personne peut l'écrire.
 * Sinon 404 : lire sans pouvoir écrire, ou ne rien voir, donne la même réponse.
 */
async function lockWritable(tx: TransactionSql, id: number): Promise<ItemRow> {
  const [row] = await tx<ItemRow[]>`
    SELECT ${itemColumns(tx)} FROM item i
    WHERE i.id = ${id} AND authz.can_write_meeting(i.meeting_id)
    FOR UPDATE OF i`;
  if (row === undefined) throw notFound();
  return row;
}

/** Une personne ne devient responsable que si elle a accès à la réunion (règle 9 : un identifiant). */
async function requireAccess(tx: TransactionSql, meetingId: string, userId: string, error: string): Promise<void> {
  const rows = await tx`SELECT 1 FROM meeting_access WHERE meeting_id = ${meetingId} AND user_id = ${userId}`;
  if (rows.length === 0) throw badRequest(error);
}

/** « Corriger » et « Retirer ». */
export async function correctItem(tx: TransactionSql, id: number, body: Correction): Promise<PageItem> {
  const current = await lockWritable(tx, id);
  if (current.version !== body.version) return conflict(tx, 'version_changee', id);

  const ownerChanged = body.owner_id !== undefined && body.owner_id !== current.owner_id;
  if (ownerChanged && body.owner_id) await requireAccess(tx, current.meeting_id, body.owner_id, 'responsable_invalide');
  const dueChanged = body.due_date !== undefined && body.due_date !== current.due_date;
  const next = {
    title: body.title ?? current.title,
    kind: body.kind ?? current.kind,
    // Désigner une personne répond à « Quel Julien ? » : la question disparaît
    owner_id: ownerChanged ? body.owner_id ?? null : current.owner_id,
    owner_candidates: ownerChanged ? [] : current.owner_candidates,
    owner_label: ownerChanged ? null : current.owner_label,
    state: body.state ?? (ownerChanged && current.state === 'to_clarify' ? 'proposed' : current.state),
    // Une date choisie à la main remplace les mots prononcés, qui ne lui correspondent plus
    due_date: dueChanged ? body.due_date ?? null : current.due_date,
    due_text: dueChanged ? null : current.due_text,
  };
  const unchanged = next.title === current.title && next.kind === current.kind && !ownerChanged
    && next.state === current.state && !dueChanged;
  if (unchanged) return reload(tx, id);

  await tx`
    UPDATE item SET
      title = ${next.title}, kind = ${next.kind}, state = ${next.state},
      owner_id = ${next.owner_id}, owner_candidates = ${next.owner_candidates}, owner_label = ${next.owner_label},
      due_date = ${next.due_date}, due_text = ${next.due_text},
      -- Une décision ne se coche pas : une action devenue décision n'est plus « Faite »
      done_at = CASE WHEN ${next.kind} = 'decision' THEN NULL ELSE done_at END
    WHERE id = ${id}`;
  return reload(tx, id);
}

/**
 * « Annuler », pendant quelques secondes après une correction. Revenir en arrière est une
 * nouvelle correction : l'ancienne version est relue dans l'historique écrit par la base,
 * et seulement si la dernière modification est la sienne et que personne n'est passé depuis.
 */
export async function undoCorrection(tx: TransactionSql, id: number, version: number): Promise<PageItem> {
  const current = await lockWritable(tx, id);
  if (current.version !== version) return conflict(tx, 'version_changee', id);
  const [last] = await tx<{ id: number; mine: boolean }[]>`
    SELECT id, coalesce(changed_by = authz.uid(), false) AS mine FROM revision
    WHERE kind = 'item' AND target_id = ${id}
    ORDER BY id DESC LIMIT 1`;
  if (last === undefined || !last.mine) return conflict(tx, 'rien_a_annuler', id);

  await tx`
    UPDATE item i SET
      title = r.before->>'title', kind = r.before->>'kind', state = r.before->>'state',
      owner_id = r.before->>'owner_id',
      owner_candidates = ARRAY(SELECT jsonb_array_elements_text(r.before->'owner_candidates')),
      owner_label = r.before->>'owner_label',
      due_date = (r.before->>'due_date')::date, due_text = r.before->>'due_text',
      done_at = CASE WHEN r.before->>'kind' = 'decision' THEN NULL ELSE i.done_at END
    FROM revision r
    WHERE r.id = ${last.id} AND i.id = ${id}`;
  return reload(tx, id);
}

/**
 * « Remettre » une ligne retirée, par n'importe quelle personne présente et à tout moment, pas
 * seulement par « Annuler » juste après. C'est une nouvelle correction, signée par la base. La
 * ligne retrouve l'état qu'elle avait avant d'être retirée, lu dans l'historique : une ligne
 * « à clarifier » retrouve sa question, sauf si un responsable a été désigné entre-temps.
 */
export async function restoreItem(tx: TransactionSql, id: number, version: number): Promise<PageItem> {
  const current = await lockWritable(tx, id);
  if (current.version !== version) return conflict(tx, 'version_changee', id);
  if (current.state !== 'rejected') throw badRequest('ligne_non_retiree');
  const [before] = await tx<{ state: string }[]>`
    SELECT before->>'state' AS state FROM revision
    WHERE kind = 'item' AND target_id = ${id} AND before->>'state' <> 'rejected'
    ORDER BY id DESC LIMIT 1`;
  const state = before?.state === 'to_clarify' && current.owner_id === null ? 'to_clarify' : 'proposed';
  await tx`UPDATE item SET state = ${state} WHERE id = ${id}`;
  return reload(tx, id);
}

/**
 * « Prise en compte » : le responsable de l'action dit qu'il l'a notée. Ce n'est ni un avancement
 * (Relevé n'est pas un outil de suivi), ni une correction. Jamais le modèle (règle 5), et personne
 * à la place du responsable : la comparaison se fait avec l'identité de la transaction.
 */
export async function setDone(tx: TransactionSql, id: number, done: boolean): Promise<PageItem> {
  const current = await lockWritable(tx, id);
  if (current.kind !== 'action') throw badRequest('reserve_aux_actions');
  // La base pose la personne et l'heure : seule la présence d'une date compte ici
  const updated = await tx`
    UPDATE item SET done_at = CASE WHEN ${done}::boolean THEN coalesce(done_at, now()) ELSE NULL END
    WHERE id = ${id} AND owner_id = authz.uid()
    RETURNING id`;
  if (updated.length === 0) throw badRequest('reserve_au_responsable');
  return reload(tx, id);
}

/**
 * Le lien ou la note qui manque, pour un contenu cité mais absent de la transcription.
 * Écrite par une personne, elle protège sa ligne d'une nouvelle extraction (règle 8) :
 * la ligne est touchée, donc signée et gardée dans l'historique par la base.
 */
export async function setNote(tx: TransactionSql, id: number, note: string | null): Promise<PageItem> {
  await lockWritable(tx, id);
  const updated = await tx`UPDATE item_note SET note = ${note} WHERE item_id = ${id} RETURNING item_id`;
  if (updated.length === 0) throw notFound();
  await tx`UPDATE item SET version = version WHERE id = ${id}`;
  return reload(tx, id);
}

/** « Ajouts des participants », créé au premier ajout, à la fin des sujets. */
async function addedTopic(tx: TransactionSql, meetingId: string): Promise<number> {
  const [existing] = await tx<{ id: number }[]>`
    SELECT id FROM topic WHERE meeting_id = ${meetingId} AND origin = 'manual' AND title = ${ADDED_TOPIC}
    ORDER BY id LIMIT 1`;
  if (existing !== undefined) return existing.id;
  const [created] = await tx<[{ id: number }]>`
    INSERT INTO topic (meeting_id, title, context, position)
    SELECT ${meetingId}, ${ADDED_TOPIC}, '', coalesce(max(position) + 1, 0) FROM topic WHERE meeting_id = ${meetingId}
    RETURNING id`;
  return created.id;
}

/**
 * Ajouter une ligne : « Compléter », depuis la transcription, ou « Garder » un écarté.
 * La citation est toujours recopiée de la transcription par le serveur (règle 7).
 */
export async function addItem(tx: TransactionSql, meetingId: string, body: AddItem): Promise<PageItem> {
  const [meeting] = await tx<{ org_id: string }[]>`
    SELECT org_id FROM meeting WHERE id = ${meetingId} AND authz.can_write_meeting(id)`;
  if (meeting === undefined) throw notFound();
  if (body.owner_id) await requireAccess(tx, meetingId, body.owner_id, 'responsable_invalide');
  // Deux ajouts simultanés ne créent qu'un sujet « Ajouts des participants » et ne prennent pas
  // la même position
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`releve:meeting:${meetingId}`}))`;

  let topicId: number;
  if (body.topic_id === undefined) {
    topicId = await addedTopic(tx, meetingId);
  } else {
    const [topic] = await tx`SELECT id FROM topic WHERE id = ${body.topic_id} AND meeting_id = ${meetingId}`;
    if (topic === undefined) throw badRequest('sujet_inconnu');
    topicId = body.topic_id;
  }

  let turns = body.turns ?? [];
  if (body.set_aside_id !== undefined) {
    const [setAside] = await tx<{ evidence: number[]; kept_item_id: number | null }[]>`
      SELECT evidence, kept_item_id FROM set_aside
      WHERE id = ${body.set_aside_id} AND meeting_id = ${meetingId}
      FOR UPDATE`;
    if (setAside === undefined) throw notFound();
    if (setAside.kept_item_id !== null) throw new ConflictException({ error: 'deja_garde' });
    turns = setAside.evidence;
  }
  turns = [...new Set(turns)];
  if (turns.length > 0) {
    const found = await tx`SELECT idx FROM turn WHERE meeting_id = ${meetingId} AND idx IN ${tx(turns)}`;
    if (found.length !== turns.length) throw badRequest('ligne_inconnue');
  }

  const [item] = await tx<[{ id: number }]>`
    INSERT INTO item (org_id, meeting_id, topic_id, kind, title, state, position, owner_id, due_date)
    SELECT ${meeting.org_id}, ${meetingId}, ${topicId}, ${body.kind}, ${body.title}, 'proposed',
      coalesce(max(position) + 1, 0), ${body.owner_id ?? null}, ${body.due_date ?? null}
    FROM item WHERE topic_id = ${topicId}
    RETURNING id`;
  if (turns.length > 0) {
    await tx`
      INSERT INTO item_evidence (item_id, turn_idx, quote)
      SELECT ${item.id}, idx, text FROM turn WHERE meeting_id = ${meetingId} AND idx IN ${tx(turns)}
      ORDER BY idx`;
  }
  if (body.set_aside_id !== undefined) {
    await tx`UPDATE set_aside SET kept_item_id = ${item.id} WHERE id = ${body.set_aside_id}`;
  }
  return reload(tx, item.id);
}
