// Enregistrement du compte rendu, dans une seule transaction (règle 8) :
// une nouvelle extraction remplace seulement les lignes libres de la précédente. Elle ne touche
// jamais une ligne ajoutée, corrigée, cochée, partagée ou reliée, ni un sujet créé ou corrigé
// par une personne. La base le refuse de toute façon (worker_guard), ce code ne l'essaie pas.
import type { Sql } from 'postgres';
import type { MeetingContext } from './context.ts';
import { finishJob, holdLease, type JobResult, type Lease } from './jobs.ts';
import { normalizeText } from './prepare.ts';
import type { ValidExtraction, ValidItem } from './validate.ts';

export type SaveCounts = {
  /** Lignes de l'extraction précédente remplacées. */
  replaced: number;
  /** Lignes protégées gardées telles quelles. */
  kept: number;
  inserted: number;
  /** Nouvelles lignes non ajoutées : déjà présentes parmi les lignes protégées. */
  skipped: number;
};

const overlaps = (a: number[], b: number[]) => a.some((n) => b.includes(n));

export async function saveExtraction(
  sql: Sql,
  lease: Lease,
  context: MeetingContext,
  extraction: ValidExtraction,
  result: JobResult,
): Promise<SaveCounts> {
  const meetingId = context.meetingId;
  return sql.begin(async (tx) => {
    await holdLease(tx, lease);

    // 1. Verrouiller les lignes de la réunion avant de décider lesquelles sont protégées :
    //    une correction ou un partage en cours attend la fin de cette transaction, ou la précède.
    await tx`SELECT id FROM item WHERE meeting_id = ${meetingId} ORDER BY id FOR UPDATE`;

    // 2. Retirer les lignes libres de l'extraction précédente, puis ses sujets restés vides
    const free = (await tx<{ id: number }[]>`
      SELECT id FROM item WHERE meeting_id = ${meetingId} AND origin = 'ai' AND worker.item_is_free(id)`).map((r) => r.id);
    if (free.length > 0) {
      await tx`DELETE FROM item_evidence WHERE item_id IN ${tx(free)}`;
      await tx`DELETE FROM item_note WHERE item_id IN ${tx(free)}`;
      await tx`DELETE FROM item WHERE id IN ${tx(free)}`;
    }
    await tx`
      DELETE FROM topic t
      WHERE t.meeting_id = ${meetingId} AND t.origin = 'ai' AND t.created_by IS NULL AND t.updated_by IS NULL
        AND NOT EXISTS (SELECT 1 FROM item i WHERE i.topic_id = t.id)`;

    // 3. Ce qui reste est protégé : on ne le modifie pas, et on n'en crée pas de double
    const kept = await tx<{ kind: string; evidence: number[] }[]>`
      SELECT i.kind, coalesce(array_agg(e.turn_idx) FILTER (WHERE e.turn_idx IS NOT NULL), '{}') AS evidence
      FROM item i LEFT JOIN item_evidence e ON e.item_id = i.id
      WHERE i.meeting_id = ${meetingId}
      GROUP BY i.id`;
    const keptTopics = await tx<{ id: number; title: string; next_position: number }[]>`
      SELECT t.id, t.title, coalesce(max(i.position) + 1, 0)::int AS next_position
      FROM topic t LEFT JOIN item i ON i.topic_id = t.id
      WHERE t.meeting_id = ${meetingId}
      GROUP BY t.id`;
    const topicByTitle = new Map(keptTopics.map((t) => [normalizeText(t.title), t]));
    const isDuplicate = (item: ValidItem) => kept.some((k) => k.kind === item.kind && overlaps(k.evidence, item.evidence));

    // 4. Les nouveaux sujets et leurs lignes
    let inserted = 0;
    let skipped = 0;
    for (const [position, topic] of extraction.topics.entries()) {
      const items = topic.items.filter((item) => !isDuplicate(item));
      skipped += topic.items.length - items.length;
      const existing = topicByTitle.get(normalizeText(topic.title));
      // Un sujet dont toutes les lignes existent déjà, ou un « Aussi abordé » déjà présent : rien à ajouter
      if ((topic.items.length > 0 && items.length === 0) || (topic.items.length === 0 && existing)) continue;

      let topicId: number;
      let nextPosition = 0;
      if (existing) {
        topicId = existing.id;
        nextPosition = existing.next_position;
      } else {
        const [row] = await tx<[{ id: number }]>`
          INSERT INTO topic (meeting_id, title, context, evidence, position, origin)
          VALUES (${meetingId}, ${topic.title}, ${topic.context}, ${topic.evidence}, ${position}, 'ai')
          RETURNING id`;
        topicId = row.id;
      }

      for (const [i, item] of items.entries()) {
        const [row] = await tx<[{ id: number }]>`
          INSERT INTO item ${tx({
            org_id: context.orgId,
            meeting_id: meetingId,
            topic_id: topicId,
            kind: item.kind,
            title: item.title,
            state: item.state,
            position: nextPosition + i,
            owner_id: item.ownerId,
            owner_candidates: item.ownerCandidates,
            owner_label: item.ownerLabel,
            due_text: item.dueText,
            due_date: item.dueDate,
            origin: 'ai',
          })}
          RETURNING id`;
        // La citation est recopiée de la transcription par le serveur, jamais écrite par le modèle
        await tx`
          INSERT INTO item_evidence (item_id, turn_idx, quote)
          SELECT ${row.id}, idx, text FROM turn
          WHERE meeting_id = ${meetingId} AND idx IN ${tx(item.evidence)}
          ORDER BY idx`;
        if (item.missingRef) {
          await tx`INSERT INTO item_note (item_id, missing_ref) VALUES (${row.id}, ${item.missingRef})`;
        }
        inserted++;
      }
    }

    // 5. Termes non compris, « Écartés », suggestions de voix : remplacés en entier
    await tx`DELETE FROM unknown_term WHERE meeting_id = ${meetingId}`;
    if (extraction.unknownTerms.length > 0) {
      await tx`INSERT INTO unknown_term ${tx(
        extraction.unknownTerms.map((t) => ({ meeting_id: meetingId, term: t.term, spoken_meaning: t.spokenMeaning })),
        'meeting_id', 'term', 'spoken_meaning',
      )}`;
    }
    await tx`DELETE FROM set_aside WHERE meeting_id = ${meetingId}`;
    if (extraction.setAside.length > 0) {
      await tx`INSERT INTO set_aside ${tx(
        extraction.setAside.map((s, position) => ({
          org_id: context.orgId, meeting_id: meetingId, position, title: s.title, reason: s.reason, evidence: s.evidence,
        })),
        'org_id', 'meeting_id', 'position', 'title', 'reason', 'evidence',
      )}`;
    }
    await tx`DELETE FROM speaker_suggestion WHERE meeting_id = ${meetingId}`;
    for (const s of extraction.speakers) {
      // Seulement si la voix est toujours à associer : une personne a pu trancher entre-temps
      await tx`
        INSERT INTO speaker_suggestion (org_id, meeting_id, label, user_id, external_idx, evidence)
        SELECT ${context.orgId}, ${meetingId}, ${s.label}, ${s.userId}, ${s.externalIdx}, ${s.evidence}
        WHERE EXISTS (SELECT 1 FROM meeting_speaker
                      WHERE meeting_id = ${meetingId} AND label = ${s.label} AND status = 'to_associate')`;
    }

    // 6. Le titre court, seulement s'il n'y en a pas encore : il a pu être écrit à la main
    if (extraction.shortTitle) {
      await tx`UPDATE meeting SET short_title = ${extraction.shortTitle} WHERE id = ${meetingId} AND short_title IS NULL`;
    }

    await finishJob(tx, lease, result);
    return { replaced: free.length, kept: kept.length, inserted, skipped };
  });
}
