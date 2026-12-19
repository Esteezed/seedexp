// Arrivée d'une réunion : la réunion, ses accès, sa transcription, ses voix et son job,
// dans une seule transaction sous le rôle app_ingest. Aucun appel au modèle ici : le worker s'en charge.
import { createHash } from 'node:crypto';
import { withIngest, type Sql, type TransactionSql } from '../db.ts';
import type { IngestPayload } from '../../shared/ingest-schema.ts';
import { matchSpeakers, type Person } from './speakers.ts';

export type IngestResult =
  | { kind: 'created'; meetingId: string; jobId: number }
  | { kind: 'duplicate'; meetingId: string; jobId: number | null }
  | { kind: 'conflict'; meetingId: string }
  | {
      kind: 'invalid_reference';
      code: 'organisation_inconnue' | 'utilisateur_inconnu' | 'hors_organisation';
      ids: string[];
    };

const TURN_BATCH = 1000;

/** Empreinte du contenu validé : l'ordre des clés suit le schéma Zod, donc il est stable. */
export function payloadHash(payload: IngestPayload): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

const unique = (values: string[]) => [...new Set(values)];

export function ingestMeeting(sql: Sql, payload: IngestPayload): Promise<IngestResult> {
  return withIngest(sql, (tx) => ingestInTransaction(tx, payload));
}

async function ingestInTransaction(tx: TransactionSql, p: IngestPayload): Promise<IngestResult> {
  // 1. Références : l'organisation, et chaque personne citée
  const [org] = await tx`SELECT id FROM organization WHERE id = ${p.organization_id}`;
  if (!org) return { kind: 'invalid_reference', code: 'organisation_inconnue', ids: [p.organization_id] };

  const present = unique([p.owner_id, ...p.participant_ids]);
  const cited = unique([...present, ...p.shared_with]);
  const users = await tx<{ id: string; org_id: string; name: string }[]>`
    SELECT id, org_id, name FROM app_user WHERE id IN ${tx(cited)}`;
  const byId = new Map(users.map((u) => [u.id, u]));
  const unknown = cited.filter((userId) => !byId.has(userId));
  if (unknown.length > 0) return { kind: 'invalid_reference', code: 'utilisateur_inconnu', ids: unknown };
  const outside = present.filter((userId) => byId.get(userId)!.org_id !== p.organization_id);
  if (outside.length > 0) return { kind: 'invalid_reference', code: 'hors_organisation', ids: outside };

  // 2. La réunion. Déjà reçue : rien de plus, ni doublon ni nouveau job.
  const hash = payloadHash(p);
  const inserted = await tx`
    INSERT INTO meeting (id, org_id, title, owner_id, started_at, duration_minutes, language, source,
                         external_participants, ingest_hash)
    VALUES (${p.id}, ${p.organization_id}, ${p.title}, ${p.owner_id}, ${p.started_at}, ${p.duration_minutes},
            ${p.language}, ${p.source}, ${tx.json(p.external_participants)}, ${hash})
    ON CONFLICT (id) DO NOTHING
    RETURNING id`;
  if (inserted.length === 0) {
    const [existing] = await tx<{ ingest_hash: string }[]>`SELECT ingest_hash FROM meeting WHERE id = ${p.id}`;
    if (existing?.ingest_hash !== hash) return { kind: 'conflict', meetingId: p.id };
    const [job] = await tx<{ id: number }[]>`SELECT id FROM job WHERE meeting_id = ${p.id} ORDER BY id LIMIT 1`;
    return { kind: 'duplicate', meetingId: p.id, jobId: job?.id ?? null };
  }

  // 3. Les accès. Seuls les identifiants de la réunion en ouvrent, jamais un nom.
  //    Un partage vers une autre organisation est noté dans blocked_share, jamais appliqué.
  const access = [{ user_id: p.owner_id, level: 'owner' }];
  for (const userId of present) if (userId !== p.owner_id) access.push({ user_id: userId, level: 'participant' });
  const blocked: { target_name: string; target_org: string }[] = [];
  for (const userId of unique(p.shared_with)) {
    if (present.includes(userId)) continue;
    const user = byId.get(userId)!;
    if (user.org_id === p.organization_id) access.push({ user_id: userId, level: 'shared' });
    else blocked.push({ target_name: userId, target_org: user.org_id });
  }
  await tx`INSERT INTO meeting_access ${tx(
    access.map((a) => ({ org_id: p.organization_id, meeting_id: p.id, ...a })),
    'org_id', 'meeting_id', 'user_id', 'level',
  )}`;
  if (blocked.length > 0) {
    await tx`INSERT INTO blocked_share ${tx(
      blocked.map((b) => ({ meeting_id: p.id, ...b })),
      'meeting_id', 'target_name', 'target_org',
    )}`;
  }

  // 4. La transcription, numérotée à partir de 0. Plus personne ne la modifie ensuite.
  const turns = p.turns.map((t, idx) => ({
    meeting_id: p.id, idx, speaker: t.speaker, start_s: t.start, end_s: t.end, text: t.text,
  }));
  for (let i = 0; i < turns.length; i += TURN_BATCH) {
    await tx`INSERT INTO turn ${tx(
      turns.slice(i, i + TURN_BATCH),
      'meeting_id', 'idx', 'speaker', 'start_s', 'end_s', 'text',
    )}`;
  }

  // 5. Les voix : rattachées seulement sur une correspondance exacte et unique.
  const people: Person[] = [
    ...present.map((userId) => ({ userId, name: byId.get(userId)!.name })),
    ...p.external_participants.map((e, externalIdx) => ({ externalIdx, name: e.name })),
  ];
  const labels = unique(p.turns.map((t) => t.speaker));
  const speakers = matchSpeakers(labels, people).map((s) => ({
    org_id: p.organization_id, meeting_id: p.id, label: s.label,
    user_id: s.userId, external_idx: s.externalIdx, status: s.status,
  }));
  await tx`INSERT INTO meeting_speaker ${tx(
    speakers, 'org_id', 'meeting_id', 'label', 'user_id', 'external_idx', 'status',
  )}`;

  // 6. Le job d'analyse, pris ensuite par le worker
  const [job] = await tx<{ id: number }[]>`
    INSERT INTO job (org_id, meeting_id) VALUES (${p.organization_id}, ${p.id}) RETURNING id`;
  return { kind: 'created', meetingId: p.id, jobId: job!.id };
}
