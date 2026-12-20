// Données de test pour les droits sur le compte rendu : un sujet et trois éléments dans m-001.
// Écrites par le superutilisateur, car il s'agit de préparer la scène, pas de tester qui écrit.
//
// Ce fichier est volontairement hors de test/authz/ : il suivra les colonnes que les étapes
// suivantes ajouteront à item (type, état, responsable...), sans toucher aux tests verrouillés.
// Il ne peut pas affaiblir ces tests : ils vérifient chacun ce que voit chaque personne.
import type { Sql } from 'postgres';

export type ReportFixture = {
  meetingId: 'm-001';
  topicId: number;
  /** Partagé avec u-105, case « Inclure le contexte et la citation » décochée. */
  sharedWithoutQuote: number;
  /** Partagé avec u-106, case cochée. */
  sharedWithQuote: number;
  /** Partagé avec personne. */
  notShared: number;
};

export async function createReportFixture(superuser: Sql): Promise<ReportFixture> {
  const [topic] = await superuser<{ id: number }[]>`
    INSERT INTO topic (meeting_id, title, context)
    VALUES ('m-001', 'Sujet de test', 'Contexte de test') RETURNING id`;
  const item = async (title: string) => {
    const [row] = await superuser<{ id: number }[]>`
      INSERT INTO item (org_id, meeting_id, topic_id, title)
      VALUES ('org-tilleul', 'm-001', ${topic!.id}, ${title}) RETURNING id`;
    await superuser`INSERT INTO item_evidence (item_id, turn_idx, quote) VALUES (${row!.id}, 5, 'Citation de test')`;
    await superuser`INSERT INTO item_note (item_id, missing_ref, note) VALUES (${row!.id}, 'Grille', 'Note de test')`;
    return row!.id;
  };
  const sharedWithoutQuote = await item('Élément partagé sans citation');
  const sharedWithQuote = await item('Élément partagé avec citation');
  const notShared = await item('Élément non partagé');
  await superuser`
    INSERT INTO item_share (org_id, item_id, user_id, include_quote, shared_by) VALUES
      ('org-tilleul', ${sharedWithoutQuote}, 'u-105', false, 'u-102'),
      ('org-tilleul', ${sharedWithQuote}, 'u-106', true, 'u-102')`;
  return { meetingId: 'm-001', topicId: topic!.id, sharedWithoutQuote, sharedWithQuote, notShared };
}
