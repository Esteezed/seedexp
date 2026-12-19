// Validation du JSON : le jeu de données respecte les schémas utilisés par l'application.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  meetingsFileSchema,
  organizationsFileSchema,
  transcriptFileSchema,
  usersFileSchema,
} from '../../shared/ingest-schema.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));
const read = (file: string): unknown => JSON.parse(readFileSync(join(dataDir, file), 'utf8'));

test('organizations.json et users.json', () => {
  const orgs = organizationsFileSchema.parse(read('organizations.json'));
  const users = usersFileSchema.parse(read('users.json'));
  expect(orgs).toHaveLength(2);
  expect(users).toHaveLength(22);
  const orgIds = new Set(orgs.map((o) => o.id));
  for (const user of users) expect(orgIds.has(user.organization_id), user.id).toBe(true);
});

test('meetings.json et chaque transcription', () => {
  const meetings = meetingsFileSchema.parse(read('meetings.json'));
  expect(meetings).toHaveLength(12);
  for (const meeting of meetings) {
    const transcript = transcriptFileSchema.parse(read(meeting.transcript));
    expect(transcript.meeting_id).toBe(meeting.id);
  }
});
