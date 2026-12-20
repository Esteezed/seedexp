// Instantané de la file d'analyses, écrit par le worker et lu par la console de l'opérateur.
// Les champs sont fixés ici, comme ceux des logs (règle 10) : identifiants, statuts, codes,
// compteurs et durées. Jamais un titre, un nom ou un texte de réunion.
import { z } from 'zod';

const jobStatus = z.enum(['pending', 'running', 'done', 'failed']);

export const snapshotMeetingSchema = z.strictObject({
  id: z.string(),
  org_id: z.string(),
  /** Durée de la réunion, en minutes : sert au coût par heure de réunion. */
  duration_minutes: z.number().int(),
  /** Nombre de prises de parole. */
  turns: z.number().int(),
});

export const snapshotJobSchema = z.strictObject({
  id: z.number().int(),
  meeting_id: z.string(),
  status: jobStatus,
  stage: z.enum(['analysis', 'validation']).nullable(),
  attempts: z.number().int(),
  error_code: z.string().nullable(),
  model: z.string().nullable(),
  reasoning_effort: z.enum(['none', 'low', 'medium', 'high']).nullable(),
  prompt_version: z.string().nullable(),
  response_source: z.enum(['mistral', 'replay', 'stored']).nullable(),
  tokens_in: z.number().int().nullable(),
  tokens_out: z.number().int().nullable(),
  /** Toute l'analyse : appel au modèle, validation et enregistrement. */
  duration_ms: z.number().int().nullable(),
  /** L'appel au modèle seul, quand il a eu lieu pour ce job. */
  call_ms: z.number().int().nullable(),
  /** Qualité contre le corrigé : des compteurs, pour les seules réunions qui en ont un. */
  eval_found: z.number().int().nullable(),
  eval_missed: z.number().int().nullable(),
  eval_extra: z.number().int().nullable(),
  eval_dues_ok: z.number().int().nullable(),
  eval_dues_total: z.number().int().nullable(),
});

export const snapshotOrgSchema = z.strictObject({ id: z.string(), name: z.string() });

export const opsSnapshotSchema = z.strictObject({
  version: z.literal(1),
  written_at: z.string(),
  /** D'où le worker tire ses réponses : Mistral en direct, ou les réponses enregistrées. */
  source: z.enum(['mistral', 'replay']),
  orgs: z.array(snapshotOrgSchema),
  meetings: z.array(snapshotMeetingSchema),
  jobs: z.array(snapshotJobSchema),
});

export type OpsSnapshot = z.infer<typeof opsSnapshotSchema>;
export type SnapshotJob = z.infer<typeof snapshotJobSchema>;
