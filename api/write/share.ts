// Partager (cadrage, point 4), sous l'identité de la personne connectée. Les règles de
// acces.sql décident : une personne présente partage et retire un partage de ligne ; seul le
// propriétaire partage tout le compte rendu, en lecture seule, et retire ce partage. Un partage
// est un accès, jamais une copie : le collègue lit la ligne telle qu'elle est, corrections comprises.
// Ici, on vérifie seulement ce qui arrive, et on répond 404 sans droit (règle 3).
import { BadRequestException } from '@nestjs/common';
import type { TransactionSql } from '../db.ts';
import { notFound } from '../read/common.ts';
import type { ShareLines } from './schemas.ts';

const badRequest = (error: string) => new BadRequestException({ error });

/** Les collègues de mon organisation, sauf moi : la règle d'accès ne montre que la mienne. */
export async function listColleagues(tx: TransactionSql) {
  const colleagues = await tx<{ id: string; name: string; title: string; email: string }[]>`
    SELECT id, name, title, email FROM app_user WHERE id <> authz.uid() ORDER BY name, id`;
  return { colleagues };
}

/**
 * Les destinataires, vérifiés : de mon organisation (les autres sont invisibles, donc
 * inconnus), ni moi, ni une personne qui lit déjà la réunion, à qui un partage n'apprend rien.
 */
async function checkRecipients(tx: TransactionSql, meetingId: string, userIds: string[]): Promise<string[]> {
  const unique = [...new Set(userIds)];
  const known = await tx<{ id: string; me: boolean; has_access: boolean }[]>`
    SELECT u.id, u.id = authz.uid() AS me,
      EXISTS (SELECT 1 FROM meeting_access a WHERE a.meeting_id = ${meetingId} AND a.user_id = u.id) AS has_access
    FROM app_user u WHERE u.id IN ${tx(unique)}`;
  if (known.length !== unique.length) throw badRequest('destinataire_inconnu');
  if (known.some((u) => u.me)) throw badRequest('destinataire_invalide');
  if (known.some((u) => u.has_access)) throw badRequest('destinataire_a_deja_acces');
  return unique;
}

/**
 * Partager des lignes d'une réunion. Partager à nouveau avec la case ajoute le sujet, le
 * contexte et la citation ; sans la case, on ne retire jamais en silence ce qu'un autre a ouvert.
 * Renvoie le nombre de partages créés ou élargis.
 */
export async function shareLines(tx: TransactionSql, meetingId: string, body: ShareLines): Promise<{ shared: number }> {
  const [meeting] = await tx`SELECT 1 FROM meeting WHERE id = ${meetingId} AND authz.can_write_meeting(id)`;
  if (meeting === undefined) throw notFound();
  const itemIds = [...new Set(body.item_ids)];
  const items = await tx<{ id: number; org_id: string; state: string }[]>`
    SELECT id, org_id, state FROM item WHERE id IN ${tx(itemIds)} AND meeting_id = ${meetingId}`;
  if (items.length !== itemIds.length) throw notFound();
  if (items.some((i) => i.state === 'rejected')) throw badRequest('ligne_retiree');
  const userIds = await checkRecipients(tx, meetingId, body.user_ids);

  if (body.include_quote) {
    // Pas de droit de modifier un partage : on le remplace, et la base le signe à nouveau
    await tx`
      DELETE FROM item_share
      WHERE item_id IN ${tx(itemIds)} AND user_id IN ${tx(userIds)} AND NOT include_quote`;
  }
  const rows = items.flatMap((item) =>
    userIds.map((userId) => ({ org_id: item.org_id, item_id: item.id, user_id: userId, include_quote: body.include_quote })));
  const created = await tx`
    INSERT INTO item_share ${tx(rows, 'org_id', 'item_id', 'user_id', 'include_quote')}
    ON CONFLICT (item_id, user_id) DO NOTHING`;
  return { shared: created.count };
}

/** Retirer un partage de ligne : effet immédiat, le collègue ne voit plus rien. */
export async function unshareLine(tx: TransactionSql, itemId: number, userId: string): Promise<void> {
  const removed = await tx`DELETE FROM item_share WHERE item_id = ${itemId} AND user_id = ${userId}`;
  if (removed.count === 0) throw notFound();
}

/** Partager tout le compte rendu, transcription comprise, en lecture seule. */
export async function shareMeeting(tx: TransactionSql, meetingId: string, userIds: string[]): Promise<{ shared: number }> {
  const [meeting] = await tx<{ org_id: string }[]>`
    SELECT org_id FROM meeting WHERE id = ${meetingId} AND authz.owns_meeting(id)`;
  if (meeting === undefined) throw notFound();
  const unique = await checkRecipients(tx, meetingId, userIds);
  const rows = unique.map((userId) => ({ org_id: meeting.org_id, meeting_id: meetingId, user_id: userId, level: 'shared' }));
  const created = await tx`INSERT INTO meeting_access ${tx(rows, 'org_id', 'meeting_id', 'user_id', 'level')}`;
  return { shared: created.count };
}

/** Retirer le partage du compte rendu. La règle ne laisse jamais retirer un participant. */
export async function unshareMeeting(tx: TransactionSql, meetingId: string, userId: string): Promise<void> {
  const removed = await tx`
    DELETE FROM meeting_access WHERE meeting_id = ${meetingId} AND user_id = ${userId} AND level = 'shared'`;
  if (removed.count === 0) throw notFound();
}
