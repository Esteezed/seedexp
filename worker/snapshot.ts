// L'instantané de la console de l'opérateur. Le worker voit déjà les deux organisations : il
// écrit ce que la console affiche, sans contenu (shared/ops-snapshot.ts), dans un fichier que
// l'API sert à la seule session opérateur. Aucune nouvelle porte vers la base (règle 1).
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Sql } from 'postgres';
import { opsSnapshotSchema, type OpsSnapshot } from '../shared/ops-snapshot.ts';

export async function readSnapshot(sql: Sql, source: OpsSnapshot['source']): Promise<OpsSnapshot> {
  // Les colonnes sont nommées une à une : un champ de contenu ajouté plus tard n'entre pas ici
  const orgs = await sql`SELECT id, name FROM organization ORDER BY id`;
  const meetings = await sql`
    SELECT m.id, m.org_id, m.duration_minutes,
           (SELECT count(*) FROM turn t WHERE t.meeting_id = m.id)::int AS turns
    FROM meeting m ORDER BY m.id`;
  const jobs = await sql`
    SELECT j.id, j.meeting_id, j.status, j.stage, j.attempts, j.error_code, j.model, j.reasoning_effort, j.prompt_version,
           j.response_source, j.tokens_in, j.tokens_out, j.duration_ms,
           (SELECT e.duration_ms FROM extraction e WHERE e.job_id = j.id ORDER BY e.id DESC LIMIT 1) AS call_ms,
           j.eval_found, j.eval_missed, j.eval_extra, j.eval_dues_ok, j.eval_dues_total
    FROM job j ORDER BY j.id`;
  // Le schéma strict refuse toute colonne en trop
  return opsSnapshotSchema.parse({
    version: 1,
    written_at: new Date().toISOString(),
    source,
    orgs: [...orgs],
    meetings: [...meetings],
    jobs: [...jobs],
  });
}

/** Écrit l'instantané d'un coup : la console ne lit jamais un fichier à moitié écrit. */
export async function writeSnapshot(sql: Sql, file: string, source: OpsSnapshot['source']): Promise<void> {
  const snapshot = await readSnapshot(sql, source);
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}.tmp`;
  writeFileSync(partial, JSON.stringify(snapshot));
  renameSync(partial, file);
}
