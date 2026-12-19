// Schéma de la réponse du modèle (point 5 du cadrage), en une seule source :
// - envoyé au modèle comme schéma JSON strict (sortie contrainte) ;
// - relu par Zod à l'arrivée, élément par élément : un élément mal formé est retiré seul.
// Ce schéma ne vérifie que la forme. Les règles (lignes existantes, références connues,
// dates, longueurs) sont vérifiées ensuite par validate.ts.
import { z } from 'zod';

const evidence = z.array(z.number().int());

export const itemOut = z.object({
  kind: z.enum(['action', 'decision']),
  title: z.string(),
  owner_candidates: z.array(z.string()),
  owner_label: z.string().nullable(),
  due_text: z.string().nullable(),
  due_date: z.string().nullable(),
  missing_ref: z.string().nullable(),
  evidence,
  state: z.enum(['proposed', 'to_clarify']),
});

export const topicOut = z.object({
  title: z.string(),
  context: z.string(),
  evidence,
  items: z.array(itemOut),
});

export const alsoDiscussedOut = z.object({ title: z.string(), note: z.string(), evidence });

export const unknownTermOut = z.object({ term: z.string(), spoken_meaning: z.string().nullable(), evidence });

export const setAsideOut = z.object({
  title: z.string(),
  evidence,
  reason: z.enum(['vague', 'conditional', 'withdrawn']),
});

export const speakerOut = z.object({
  label: z.string(),
  person: z.string().nullable(),
  external_name: z.string().nullable(),
  evidence,
});

/** Schéma complet, tel que le modèle doit le respecter. */
export const extractionOut = z.object({
  short_title: z.string(),
  topics: z.array(topicOut),
  also_discussed: z.array(alsoDiscussedOut),
  unknown_terms: z.array(unknownTermOut),
  set_aside: z.array(setAsideOut),
  speakers: z.array(speakerOut),
});

export type ItemOut = z.infer<typeof itemOut>;
export type ExtractionOut = z.infer<typeof extractionOut>;

/**
 * Enveloppe lue à l'arrivée : la forme générale seulement. Si elle manque, tout le JSON est
 * invalide (une seule relance). Les éléments sont relus un par un ensuite.
 */
export const envelopeOut = z.object({
  short_title: z.string().nullable().catch(null),
  topics: z.array(z.unknown()),
  also_discussed: z.array(z.unknown()).catch([]),
  unknown_terms: z.array(z.unknown()).catch([]),
  set_aside: z.array(z.unknown()).catch([]),
  speakers: z.array(z.unknown()).catch([]),
});

type JsonSchema = { [key: string]: unknown };

/** Retire ce que la sortie contrainte n'a pas besoin de connaître : $schema, bornes des entiers. */
function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (typeof node !== 'object' || node === null) return node;
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === '$schema') continue;
    if ((key === 'minimum' || key === 'maximum') && (node as JsonSchema).type === 'integer') continue;
    out[key] = clean(value);
  }
  return out;
}

/** Schéma JSON envoyé au modèle : tous les champs requis, aucun champ en plus. */
export const OUTPUT_JSON_SCHEMA = clean(z.toJSONSchema(extractionOut)) as JsonSchema;
export const OUTPUT_SCHEMA_NAME = 'compte_rendu';
