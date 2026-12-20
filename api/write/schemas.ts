// Corps acceptés par les routes d'écriture de la page Réunion. Tout champ inconnu est refusé :
// une signature (corrected_by, done_by, created_by), une origine ou une citation envoyée par le
// client ne peut donc jamais arriver jusqu'à la base.
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { USER_ID } from '../db.ts';

const MAX_INT = 2_147_483_647;

/** Une date du calendrier, qui existe vraiment (pas de 30 février). */
function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const title = z.string().trim().min(1).max(500);
const kind = z.enum(['action', 'decision']);
const dueDate = z.string().regex(/^(19|20|21)\d{2}-\d{2}-\d{2}$/).refine(isRealDate);
const userId = z.string().regex(USER_ID);
const id = z.number().int().min(1).max(MAX_INT);
const version = id;

/**
 * « Corriger » et « Retirer ». Le numéro de version lu est obligatoire : s'il a changé, rien n'est
 * écrasé. L'état « à clarifier » n'est jamais choisi par le client : il disparaît quand une
 * personne est désignée. Remettre une ligne retirée a sa propre route, qui relit l'état d'avant.
 */
export const correctionSchema = z
  .strictObject({
    version,
    title: title.optional(),
    kind: kind.optional(),
    owner_id: userId.nullable().optional(),
    due_date: dueDate.nullable().optional(),
    state: z.literal('rejected').optional(),
  })
  .refine((body) => Object.keys(body).length > 1);
export type Correction = z.infer<typeof correctionSchema>;

/** « Annuler » et « Remettre » : seulement le numéro de version lu. */
export const undoSchema = z.strictObject({ version });

export const doneSchema = z.strictObject({ done: z.boolean() });

/** Le lien ou la note qui manque, pour un contenu cité mais absent de la transcription. */
export const noteSchema = z.strictObject({
  note: z.string().trim().max(2000).nullable().transform((note) => (note === '' ? null : note)),
});

/**
 * Ajouter une ligne. Avec turns, depuis la transcription : le serveur recopie le texte des
 * lignes. Avec set_aside_id, « Garder » un écarté : ses lignes deviennent la citation. Sans
 * l'un ni l'autre, « Compléter » : la ligne n'a pas de citation, et c'est affiché.
 * Sans sujet, elle va dans « Ajouts des participants ».
 */
export const addItemSchema = z
  .strictObject({
    kind,
    title,
    topic_id: id.optional(),
    owner_id: userId.nullable().optional(),
    due_date: dueDate.nullable().optional(),
    turns: z.array(z.number().int().min(0).max(MAX_INT)).min(1).max(10).optional(),
    set_aside_id: id.optional(),
  })
  .refine((body) => body.turns === undefined || body.set_aside_id === undefined);
export type AddItem = z.infer<typeof addItemSchema>;

/** « Qui est la voix ? » : une personne qui a accès, un externe de la liste, ou un externe sans nom. */
export const voiceSchema = z
  .strictObject({
    label: z.string().min(1).max(200),
    user_id: userId.optional(),
    external_idx: z.number().int().min(0).max(1000).optional(),
    external: z.literal(true).optional(),
  })
  .refine((body) => [body.user_id, body.external_idx, body.external].filter((v) => v !== undefined).length === 1);
export type Voice = z.infer<typeof voiceSchema>;

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BadRequestException({ error: 'donnees_invalides' });
  return parsed.data;
}

const recipients = z.array(userId).min(1).max(20);

/**
 * Partager des lignes avec des collègues. L'auteur du partage n'est jamais envoyé par le
 * client : la base le signe avec la personne connectée. La case est décochée par défaut.
 */
export const shareLinesSchema = z.strictObject({
  item_ids: z.array(id).min(1).max(100),
  user_ids: recipients,
  include_quote: z.boolean(),
});
export type ShareLines = z.infer<typeof shareLinesSchema>;

/** Partager tout le compte rendu : toujours en lecture seule, le niveau n'est pas un choix du client. */
export const shareMeetingSchema = z.strictObject({ user_ids: recipients });
