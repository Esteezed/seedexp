// Écritures sur la réunion elle-même : associer une voix, réessayer une analyse échouée.
// Toujours sous l'identité de la personne connectée : la base décide (schema.sql, étape 6).
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { TransactionSql } from '../db.ts';
import { notFound } from '../read/common.ts';
import type { Voice } from './schemas.ts';

type External = { name: string; company?: string | null };

/** Même libellé que celui que l'analyse donne à un responsable externe. */
const externalLabel = (person: External) => (person.company ? `${person.name} (${person.company})` : person.name);

/**
 * « Qui est la voix ? ». La réponse vaut pour toutes ses prises de parole, et pour les lignes que
 * l'analyse lui attribuait sous son nom de voix, sans nouvel appel au modèle (cas m-012).
 * Un nom de voix n'ouvre jamais un accès : seule une personne qui a déjà accès peut être choisie.
 */
export async function associateVoice(tx: TransactionSql, meetingId: string, body: Voice) {
  const [meeting] = await tx<{ external_participants: External[] }[]>`
    SELECT external_participants FROM meeting WHERE id = ${meetingId} AND authz.can_write_meeting(id)`;
  if (meeting === undefined) throw notFound();
  const [speaker] = await tx`
    SELECT label FROM meeting_speaker WHERE meeting_id = ${meetingId} AND label = ${body.label} FOR UPDATE`;
  if (speaker === undefined) throw notFound();

  if (body.user_id !== undefined) {
    const rows = await tx`SELECT 1 FROM meeting_access WHERE meeting_id = ${meetingId} AND user_id = ${body.user_id}`;
    if (rows.length === 0) throw new BadRequestException({ error: 'personne_sans_acces' });
  }
  const external = body.external_idx === undefined ? undefined : meeting.external_participants[body.external_idx];
  if (body.external_idx !== undefined && external === undefined) {
    throw new BadRequestException({ error: 'externe_inconnu' });
  }

  const userId = body.user_id ?? null;
  const externalIdx = body.external_idx ?? null;
  const status = userId !== null || externalIdx !== null ? 'matched' : 'external';
  await tx`
    UPDATE meeting_speaker SET user_id = ${userId}, external_idx = ${externalIdx}, status = ${status}
    WHERE meeting_id = ${meetingId} AND label = ${body.label}`;

  // Les lignes encore attribuées au nom de la voix. Une personne externe sans nom n'en change aucune.
  let itemsUpdated = 0;
  if (userId !== null) {
    const updated = await tx`
      UPDATE item SET owner_id = ${userId}, owner_label = NULL, owner_candidates = '{}',
        state = CASE WHEN state = 'to_clarify' THEN 'proposed' ELSE state END
      WHERE meeting_id = ${meetingId} AND owner_id IS NULL AND owner_label = ${body.label} AND state <> 'rejected'`;
    itemsUpdated = updated.count;
  } else if (external !== undefined) {
    const updated = await tx`
      UPDATE item SET owner_label = ${externalLabel(external)}
      WHERE meeting_id = ${meetingId} AND owner_id IS NULL AND owner_label = ${body.label} AND state <> 'rejected'`;
    itemsUpdated = updated.count;
  }
  return { label: body.label, user_id: userId, external_idx: externalIdx, status, items_updated: itemsUpdated };
}

/** « Réessayer », après un échec seulement. La base refuse une seconde analyse active. */
export async function retryAnalysis(tx: TransactionSql, meetingId: string) {
  const [meeting] = await tx<{ org_id: string }[]>`
    SELECT org_id FROM meeting WHERE id = ${meetingId} AND authz.can_write_meeting(id)`;
  if (meeting === undefined) throw notFound();
  const [last] = await tx<{ status: string }[]>`
    SELECT status FROM job WHERE meeting_id = ${meetingId} ORDER BY id DESC LIMIT 1`;
  if (last?.status === 'pending' || last?.status === 'running') throw new ConflictException({ error: 'analyse_en_cours' });
  if (last?.status !== 'failed') throw new ConflictException({ error: 'rien_a_relancer' });
  try {
    await tx`INSERT INTO job (org_id, meeting_id) VALUES (${meeting.org_id}, ${meetingId})`;
  } catch (error) {
    // Un autre « Réessayer » est passé juste avant : l'index unique ou la règle l'a vu
    const code = (error as { code?: string }).code;
    if (code === '23505' || code === '42501') throw new ConflictException({ error: 'analyse_en_cours' });
    throw error;
  }
  return { status: 'pending' as const };
}
