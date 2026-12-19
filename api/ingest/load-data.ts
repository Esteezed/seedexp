// Chargement des réunions de data/ par le même code que POST /api/ingest/meetings :
// même schéma Zod, même fonction d'arrivée, même transaction sous app_ingest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Sql } from '../db.ts';
import {
  ingestPayloadSchema,
  meetingsFileSchema,
  transcriptFileSchema,
  type IngestPayload,
} from '../../shared/ingest-schema.ts';
import { log } from '../../shared/log.ts';
import { ingestMeeting } from './ingest.ts';

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

/** Les réunions de data/, sous la forme reçue par la porte d'entrée, de la plus ancienne à la plus récente. */
export function readDataPayloads(dataDir: string): IngestPayload[] {
  const meetings = meetingsFileSchema.parse(readJson(join(dataDir, 'meetings.json')));
  return meetings
    .map(({ transcript: transcriptPath, ...meeting }) => {
      const transcript = transcriptFileSchema.parse(readJson(join(dataDir, transcriptPath)));
      if (transcript.meeting_id !== meeting.id) throw new Error(`Transcription mal rattachée : ${meeting.id}`);
      return ingestPayloadSchema.parse({ ...meeting, turns: transcript.turns });
    })
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
}

export async function loadDataDirectory(
  sql: Sql,
  dataDir: string,
  options: { exclude?: string[] } = {},
): Promise<{ created: number; alreadyReceived: number }> {
  let created = 0;
  let alreadyReceived = 0;
  for (const payload of readDataPayloads(dataDir)) {
    if (options.exclude?.includes(payload.id)) continue;
    const result = await ingestMeeting(sql, payload);
    if (result.kind === 'created') created++;
    else if (result.kind === 'duplicate') alreadyReceived++;
    else {
      log.error({ event: 'chargement_refuse', meeting_id: payload.id, code: result.kind });
      throw new Error(`Réunion ${payload.id} refusée au chargement : ${result.kind}`);
    }
  }
  return { created, alreadyReceived };
}
