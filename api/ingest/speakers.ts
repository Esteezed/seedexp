// Rattachement des voix à l'arrivée d'une réunion.
// La transcription ne donne qu'un nom par tour, sans identifiant : un nom n'est pas une preuve.
// On rattache seulement si le nom correspond exactement à une seule personne présente.
// Zéro ou plusieurs correspondances : « voix à associer », un humain décidera.

export type Person = { name: string; userId?: string; externalIdx?: number };

export type SpeakerMatch = {
  label: string;
  userId: string | null;
  externalIdx: number | null;
  status: 'matched' | 'to_associate';
};

export function matchSpeakers(labels: string[], people: Person[]): SpeakerMatch[] {
  return labels.map((label) => {
    const matches = people.filter((person) => person.name === label);
    const only = matches.length === 1 ? matches[0] : undefined;
    if (!only) return { label, userId: null, externalIdx: null, status: 'to_associate' };
    return { label, userId: only.userId ?? null, externalIdx: only.externalIdx ?? null, status: 'matched' };
  });
}
