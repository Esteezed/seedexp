// Recherche par mots de l'Accueil (cadrage, point 7) : du SQL simple sur les sujets, les
// contextes et les lignes, dans des requêtes déjà soumises aux règles d'accès. Une jointure
// que la règle masque (le sujet d'une ligne partagée sans la case cochée, une personne d'une
// autre organisation) vaut NULL : elle ne peut donc rien faire trouver.
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import type { TransactionSql } from '../db.ts';

const MAX_WORDS = 10;
const querySchema = z.string().max(100).optional();

/** Les mots cherchés, sans caractère joker : « % » et « _ » se cherchent tels quels. */
export function searchWords(raw: unknown): string[] {
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) throw new BadRequestException({ error: 'donnees_invalides' });
  return (parsed.data ?? '')
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, MAX_WORDS)
    .map((word) => word.replace(/[\\%_]/g, '\\$&'));
}

/** Chaque mot doit se trouver dans le texte de la réunion : titre, sujets, lignes, responsables. */
export function meetingMatches(tx: TransactionSql, words: string[]) {
  if (words.length === 0) return tx``;
  return tx`
    AND NOT EXISTS (
      SELECT 1 FROM unnest(${words}::text[]) AS w(word)
      WHERE NOT (
        search_fold(m.title || ' ' || coalesce(m.short_title, '')) LIKE '%' || search_fold(w.word) || '%'
        OR EXISTS (
          SELECT 1 FROM topic t WHERE t.meeting_id = m.id
            AND search_fold(t.title || ' ' || t.context) LIKE '%' || search_fold(w.word) || '%')
        OR EXISTS (
          SELECT 1 FROM item i LEFT JOIN app_user u ON u.id = i.owner_id
          WHERE i.meeting_id = m.id AND i.state <> 'rejected'
            AND search_fold(i.title || ' ' || coalesce(u.name, '')) LIKE '%' || search_fold(w.word) || '%')))`;
}

/** Chaque mot doit se trouver dans la ligne (alias i), son sujet visible (alias t) ou son responsable. */
export function itemMatches(tx: TransactionSql, words: string[]) {
  if (words.length === 0) return tx``;
  return tx`
    AND NOT EXISTS (
      SELECT 1 FROM unnest(${words}::text[]) AS w(word)
      WHERE NOT search_fold(
        i.title || ' ' || coalesce(t.title, '') || ' ' || coalesce(t.context, '') || ' '
        || coalesce((SELECT u.name FROM app_user u WHERE u.id = i.owner_id), '')
      ) LIKE '%' || search_fold(w.word) || '%')`;
}
