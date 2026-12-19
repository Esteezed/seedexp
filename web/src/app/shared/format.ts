// Mise en forme pour l'affichage. Fonctions pures, sans Angular : testées par Vitest
// (test/unit/web-format.test.ts). Une personne reste un identifiant en base ;
// son nom ne sert qu'à l'afficher.

/** « Hugo Lemaire » → « HL ». */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return '?';
  const first = words[0]!;
  const last = words.length > 1 ? words[words.length - 1]! : '';
  return (first.charAt(0) + last.charAt(0)).toLocaleUpperCase('fr-FR');
}

/** « Hugo Lemaire » → « Hugo », pour « Bonjour Hugo ». */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** « 2026-11-13 » → « Vendredi 13 novembre 2026 ». La date est un jour, sans fuseau. */
export function longDate(isoDay: string): string {
  const text = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${isoDay}T00:00:00Z`));
  return text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);
}

/** Regroupe en gardant l'ordre d'arrivée des groupes et des éléments. */
export function groupBy<T>(items: readonly T[], key: (item: T) => string): { key: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return [...groups].map(([k, list]) => ({ key: k, items: list }));
}
