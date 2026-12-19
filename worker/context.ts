// Ce que le modèle reçoit d'une réunion, rassemblé en un objet simple.
// Deux sources produisent exactement le même objet (un test le vérifie) :
// - la base, lue par le worker ;
// - les fichiers de data/, lus par `npm run record` et `npm run eval`, sans base.
// Le glossaire est celui de l'organisation de la réunion, jamais d'une autre.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Sql } from 'postgres';
import { readDataPayloads } from '../api/ingest/load-data.ts';
import { matchSpeakers, type Person } from '../api/ingest/speakers.ts';
import { organizationsFileSchema, usersFileSchema } from '../shared/ingest-schema.ts';

export type Presence = 'owner' | 'participant' | 'shared' | 'external';

export type ContextPerson = {
  /** Référence donnée au modèle : P1, P2... Le modèle ne voit jamais un identifiant. */
  ref: string;
  userId: string | null;
  externalIdx: number | null;
  name: string;
  title: string;
  company: string | null;
  presence: Presence;
};

export type ContextVoice = {
  /** Lettre donnée au modèle dans chaque ligne : A, B... par ordre de première prise de parole. */
  letter: string;
  label: string;
  /** Personne rattachée à l'arrivée (correspondance exacte et unique), sinon voix à associer. */
  ref: string | null;
  /** Notée par un participant comme personne externe sans compte : ni à associer, ni une référence. */
  external: boolean;
};

export type GlossaryEntry = { term: string; meaning: string; heardAs: string[] };

export type ContextTurn = { idx: number; speaker: string; text: string };

export type MeetingContext = {
  meetingId: string;
  orgId: string;
  title: string;
  /** Instant de début, ISO 8601 en UTC. */
  startedAt: string;
  durationMinutes: number;
  sector: string;
  people: ContextPerson[];
  voices: ContextVoice[];
  /** Tout le glossaire de l'organisation, trié. Le choix de ce qui est injecté se fait à la préparation. */
  glossary: GlossaryEntry[];
  turns: ContextTurn[];
};

type UserRow = { userId: string; name: string; title: string; presence: Exclude<Presence, 'external'> };
type ExternalRow = { name: string; company: string; title: string };
type VoiceRow = { label: string; userId: string | null; externalIdx: number | null; external?: boolean };

const PRESENCE_RANK: Record<Presence, number> = { owner: 0, participant: 1, shared: 2, external: 3 };
const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Lettres A..Z, puis AA, AB... */
export function voiceLetter(index: number): string {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Assemble le contexte. Ordre fixe : organisateur, participants, accès partagé, puis externes. */
function assemble(input: {
  meetingId: string;
  orgId: string;
  title: string;
  startedAt: string;
  durationMinutes: number;
  sector: string;
  users: UserRow[];
  externals: ExternalRow[];
  voices: VoiceRow[];
  glossary: GlossaryEntry[];
  turns: ContextTurn[];
}): MeetingContext {
  const users = [...input.users].sort(
    (a, b) => PRESENCE_RANK[a.presence] - PRESENCE_RANK[b.presence] || byString(a.userId, b.userId),
  );
  const people: ContextPerson[] = [
    ...users.map((u) => ({
      ref: '', userId: u.userId, externalIdx: null, name: u.name, title: u.title, company: null, presence: u.presence,
    })),
    ...input.externals.map((e, externalIdx) => ({
      ref: '', userId: null, externalIdx, name: e.name, title: e.title, company: e.company || null,
      presence: 'external' as const,
    })),
  ].map((p, i) => ({ ...p, ref: `P${i + 1}` }));

  const refOf = (v: VoiceRow) =>
    people.find((p) => (v.userId !== null && p.userId === v.userId) || (v.externalIdx !== null && p.externalIdx === v.externalIdx))
      ?.ref ?? null;
  const voiceByLabel = new Map(input.voices.map((v) => [v.label, v]));
  const labels = [...new Set([...input.turns].sort((a, b) => a.idx - b.idx).map((t) => t.speaker))];
  const voices = labels.map((label, i) => {
    const row = voiceByLabel.get(label);
    return { letter: voiceLetter(i), label, ref: row ? refOf(row) : null, external: row?.external ?? false };
  });

  return {
    meetingId: input.meetingId,
    orgId: input.orgId,
    title: input.title,
    startedAt: new Date(input.startedAt).toISOString(),
    durationMinutes: input.durationMinutes,
    sector: input.sector,
    people,
    voices,
    glossary: [...input.glossary]
      .map((g) => ({ term: g.term, meaning: g.meaning, heardAs: [...g.heardAs] }))
      .sort((a, b) => byString(a.term, b.term)),
    turns: [...input.turns].sort((a, b) => a.idx - b.idx),
  };
}

/** Depuis la base, avec la connexion du worker. undefined si la réunion n'existe pas. */
export async function loadContextFromDb(sql: Sql, meetingId: string): Promise<MeetingContext | undefined> {
  const [meeting] = await sql<
    { id: string; org_id: string; title: string; started_at: Date; duration_minutes: number; sector: string;
      external_participants: ExternalRow[] }[]
  >`
    SELECT m.id, m.org_id, m.title, m.started_at, m.duration_minutes, o.sector, m.external_participants
    FROM meeting m JOIN organization o ON o.id = m.org_id
    WHERE m.id = ${meetingId}`;
  if (!meeting) return undefined;

  const users = await sql<{ user_id: string; name: string; title: string; level: UserRow['presence'] }[]>`
    SELECT a.user_id, u.name, u.title, a.level
    FROM meeting_access a JOIN app_user u ON u.org_id = a.org_id AND u.id = a.user_id
    WHERE a.meeting_id = ${meetingId}`;
  const voices = await sql<{ label: string; user_id: string | null; external_idx: number | null; status: string }[]>`
    SELECT label, user_id, external_idx, status FROM meeting_speaker WHERE meeting_id = ${meetingId}`;
  // Le glossaire de l'organisation de la réunion, et d'elle seule
  const glossary = await sql<{ term: string; meaning: string; heard_as: string[] }[]>`
    SELECT term, meaning, heard_as FROM glossary_term WHERE org_id = ${meeting.org_id}`;
  const turns = await sql<ContextTurn[]>`
    SELECT idx, speaker, text FROM turn WHERE meeting_id = ${meetingId} ORDER BY idx`;

  return assemble({
    meetingId: meeting.id,
    orgId: meeting.org_id,
    title: meeting.title,
    startedAt: meeting.started_at.toISOString(),
    durationMinutes: meeting.duration_minutes,
    sector: meeting.sector,
    users: users.map((u) => ({ userId: u.user_id, name: u.name, title: u.title, presence: u.level })),
    externals: meeting.external_participants,
    voices: voices.map((v) => ({
      label: v.label, userId: v.user_id, externalIdx: v.external_idx, external: v.status === 'external',
    })),
    glossary: glossary.map((g) => ({ term: g.term, meaning: g.meaning, heardAs: g.heard_as })),
    turns: turns.map((t) => ({ idx: t.idx, speaker: t.speaker, text: t.text })),
  });
}

/**
 * Depuis les fichiers de data/, sans base : mêmes règles que l'arrivée d'une réunion
 * (accès par identifiant, voix rattachées sur une correspondance exacte et unique).
 * Le glossaire de départ est vide.
 */
export function loadContextsFromData(dataDir: string): MeetingContext[] {
  const readJson = (file: string): unknown => JSON.parse(readFileSync(join(dataDir, file), 'utf8'));
  const orgs = new Map(organizationsFileSchema.parse(readJson('organizations.json')).map((o) => [o.id, o]));
  const users = new Map(usersFileSchema.parse(readJson('users.json')).map((u) => [u.id, u]));

  return readDataPayloads(dataDir).map((p) => {
    const present = [...new Set([p.owner_id, ...p.participant_ids])];
    const rows: UserRow[] = present.map((userId) => ({
      userId, name: users.get(userId)!.name, title: users.get(userId)!.title,
      presence: userId === p.owner_id ? 'owner' : 'participant',
    }));
    for (const userId of new Set(p.shared_with)) {
      const user = users.get(userId)!;
      // Un partage vers une autre organisation est bloqué à l'arrivée : il n'ouvre aucun accès
      if (present.includes(userId) || user.organization_id !== p.organization_id) continue;
      rows.push({ userId, name: user.name, title: user.title, presence: 'shared' });
    }
    const matchable: Person[] = [
      ...present.map((userId) => ({ userId, name: users.get(userId)!.name })),
      ...p.external_participants.map((e, externalIdx) => ({ externalIdx, name: e.name })),
    ];
    const labels = [...new Set(p.turns.map((t) => t.speaker))];
    return assemble({
      meetingId: p.id,
      orgId: p.organization_id,
      title: p.title,
      startedAt: p.started_at,
      durationMinutes: p.duration_minutes,
      sector: orgs.get(p.organization_id)!.sector,
      users: rows,
      externals: p.external_participants,
      voices: matchSpeakers(labels, matchable).map((s) => ({ label: s.label, userId: s.userId, externalIdx: s.externalIdx })),
      glossary: [],
      turns: p.turns.map((t, idx) => ({ idx, speaker: t.speaker, text: t.text })),
    });
  });
}
