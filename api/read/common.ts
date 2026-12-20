// Outils communs aux routes de lecture : identifiants reçus dans l'URL, 404, noms des personnes.
import { NotFoundException } from '@nestjs/common';
import type { TransactionSql } from '../db.ts';

const MEETING_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ITEM_ID = /^[1-9][0-9]{0,9}$/;
const MAX_INT = 2_147_483_647;

/** Pas d'accès = 404, avec le même corps qu'un identifiant qui n'existe pas (règle 3). */
export const notFound = () => new NotFoundException({ error: 'introuvable' });

/** Un identifiant mal formé ne peut désigner aucune réunion : même réponse qu'une réunion absente. */
export function meetingIdFrom(raw: string): string {
  if (!MEETING_ID.test(raw)) throw notFound();
  return raw;
}

export function itemIdFrom(raw: string): number {
  if (!ITEM_ID.test(raw) || Number(raw) > MAX_INT) throw notFound();
  return Number(raw);
}

/** Une personne telle que l'interface l'affiche. En base, toujours l'identifiant seul (règle 9). */
export type Person = { id: string; name: string | null; title: string | null };

export type People = (id: string | null) => Person | null;

/**
 * Les noms et fonctions des personnes citées, lus sous l'identité de la personne connectée :
 * la règle d'accès ne montre que sa propre organisation, la seule qu'une ligne puisse citer.
 */
export async function loadPeople(tx: TransactionSql, ids: Iterable<string | null>): Promise<People> {
  const unique = [...new Set([...ids].filter((id): id is string => id !== null))];
  const rows = unique.length === 0
    ? []
    : await tx<{ id: string; name: string; title: string }[]>`
        SELECT id, name, title FROM app_user WHERE id IN ${tx(unique)}`;
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id) => (id === null ? null : byId.get(id) ?? { id, name: null, title: null });
}
