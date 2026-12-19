// Schémas Zod de l'arrivée des réunions et des fichiers de data/.
import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const turnSchema = z
  .strictObject({
    speaker: z.string().min(1).max(200),
    start: z.number().min(0),
    end: z.number().min(0),
    text: z.string().max(20_000),
  })
  .refine((turn) => turn.end >= turn.start, { path: ['end'], message: 'end_before_start' });

export const externalParticipantSchema = z.strictObject({
  name: z.string().min(1).max(200),
  company: z.string().max(200),
  title: z.string().max(200),
});

/** Corps de POST /api/ingest/meetings : la réunion, et sa transcription dans « turns ». */
export const ingestPayloadSchema = z.strictObject({
  id,
  organization_id: id,
  title: z.string().min(1).max(500),
  started_at: z.iso.datetime({ offset: true }),
  duration_minutes: z.int().positive().max(24 * 60),
  owner_id: id,
  participant_ids: z.array(id).min(1).max(500),
  external_participants: z.array(externalParticipantSchema).max(200),
  shared_with: z.array(id).max(500),
  language: z.string().min(2).max(50),
  source: z.enum(['assistant', 'import']),
  turns: z.array(turnSchema).min(1).max(20_000),
});
export type IngestPayload = z.infer<typeof ingestPayloadSchema>;

// Fichiers de data/. Dans meetings.json, la transcription est un chemin vers son fichier.
export const meetingsFileSchema = z.array(
  ingestPayloadSchema.omit({ turns: true }).extend({
    transcript: z.string().regex(/^transcripts\/[A-Za-z0-9_-]+\.json$/),
  }),
);
export const transcriptFileSchema = z.strictObject({ meeting_id: id, turns: z.array(turnSchema).min(1) });
export const organizationsFileSchema = z.array(
  z.strictObject({ id, name: z.string().min(1), sector: z.string().min(1) }),
);
export const usersFileSchema = z.array(
  z.strictObject({
    id,
    organization_id: id,
    name: z.string().min(1),
    email: z.email(),
    title: z.string().min(1),
    role: z.enum(['admin', 'member']),
  }),
);
