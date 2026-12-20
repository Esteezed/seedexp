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

// --- Page Réunion -------------------------------------------------------------------

/** Les réunions du jeu de données ont lieu en France : l'heure affichée est celle de Paris. */
const MEETING_TIME_ZONE = 'Europe/Paris';

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);

/** Secondes depuis le début de l'enregistrement → « 1:02 », « 1:02:05 » au-delà d'une heure. */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Échéance d'une ligne : « 2026-10-21 » → « mer. 21 oct. ». Un jour, sans fuseau. */
export function shortDay(isoDay: string): string {
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${isoDay}T00:00:00Z`));
}

/** Signature d'une ligne : « Corrigé par Inès Benali, le 12 octobre ». */
export function dayMonth(at: string | Date): string {
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: MEETING_TIME_ZONE })
    .format(new Date(at));
}

/**
 * La case d'une action, lue à voix haute : « Marquer comme prise en compte », « Prise en compte par
 * Hugo Lemaire le 12 octobre. Retirer la prise en compte ». Le responsable dit qu'il a noté l'action,
 * rien sur son avancement : Relevé n'est pas un outil de suivi.
 */
export function ackLabel(done: { by: { name: string | null } | null; at: string | Date } | null, pressable: boolean): string {
  if (done === null) return pressable ? 'Marquer comme prise en compte' : 'Pas encore prise en compte';
  const who = done.by?.name ? ` par ${done.by.name}` : '';
  return `Prise en compte${who} le ${dayMonth(done.at)}.${pressable ? ' Retirer la prise en compte' : ''}`;
}

/** En-tête de la réunion : « Lundi 19 octobre 2026, 9 h 30, 3 minutes ». */
export function meetingWhen(startedAt: string, minutes: number): string {
  const date = new Date(startedAt);
  const day = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: MEETING_TIME_ZONE,
  }).format(date);
  const parts = new Intl.DateTimeFormat('fr-FR', {
    hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: MEETING_TIME_ZONE,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const time = minute === '00' ? `${hour} h` : `${hour} h ${minute}`;
  return `${capitalize(day)}, ${time}, ${minutes} ${minutes > 1 ? 'minutes' : 'minute'}`;
}

/** Une voix que la transcription n'a pas nommée : « Speaker 2 » → « Voix 2 ». Sinon le nom reçu. */
export function voiceName(label: string): string {
  const number = /^speaker\s*(\d+)$/i.exec(label.trim());
  return number ? `Voix ${number[1]}` : label;
}

/** Titre de la question : « Qui est la voix numéro 2 ? », ou « Qui est « Julien » ? ». */
export function voiceQuestion(label: string): string {
  const number = /^speaker\s*(\d+)$/i.exec(label.trim());
  return number ? `Qui est la voix numéro ${number[1]} ?` : `Qui est « ${label} » ?`;
}

/** « Quel Julien ? » quand toutes les personnes possibles ont le même prénom. */
export function sharedFirstName(names: readonly string[]): string | null {
  const firsts = new Set(names.map((name) => firstName(name)));
  return names.length > 1 && firsts.size === 1 ? [...firsts][0]! : null;
}

const NUMBER_WORDS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq'];

/** « L'analyse n'a pas abouti après trois essais. » */
export function attempts(count: number): string {
  const word = NUMBER_WORDS[count] ?? String(count);
  return `${word} ${count > 1 ? 'essais' : 'essai'}`;
}

/** « Version d’Inès Benali », « Version de Théo Marchand » : élision devant une voyelle ou un h. */
export function ofName(name: string): string {
  return /^[aeiouyhàâäéèêëîïôöùûüœ]/i.test(name.trim()) ? `d’${name.trim()}` : `de ${name.trim()}`;
}

/** Quand une autre personne a corrigé : « à l’instant » si c'est tout récent, sinon le jour. */
export function whenChanged(at: string | Date, now: Date = new Date()): string {
  return now.getTime() - new Date(at).getTime() < 120_000 ? 'à l’instant' : `le ${dayMonth(at)}`;
}

/** Carte d'une réunion : « Lundi 12 octobre, 3 min », « Jeudi 8 octobre, 2 h 05 ». */
export function cardWhen(startedAt: string, minutes: number): string {
  const day = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: MEETING_TIME_ZONE })
    .format(new Date(startedAt));
  const h = Math.floor(minutes / 60);
  const duration = h > 0 ? `${h} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`;
  return `${capitalize(day)}, ${duration}`;
}

/** « 20 oct. » : partagé le, ou date d'une réunion dans un lien. */
export function shortDate(at: string | Date): string {
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: MEETING_TIME_ZONE }).format(new Date(at));
}

/** Lien vers la réunion d'une action : « Atelier client, 8 oct. », le titre avant son tiret. */
export function meetingLink(title: string, startedAt: string): string {
  const head = title.split(/\s[–-]\s/)[0]!.trim();
  return `${head}, ${shortDate(startedAt)}`;
}

/** Pied d'une carte : « 1 décision, 6 actions », « Aucune décision ni action ». */
export function countSummary(decisions: number, actions: number): string {
  if (decisions === 0 && actions === 0) return 'Aucune décision ni action';
  const part = (n: number, word: string) => (n === 0 ? `aucune ${word}` : `${n} ${word}${n > 1 ? 's' : ''}`);
  const text = `${part(decisions, 'décision')}, ${part(actions, 'action')}`;
  return capitalize(text);
}

/**
 * Une ligne en une phrase, telle qu'on la partage : « Publier l'annonce (Antoine Perrin, avant le
 * 30 oct.) » pour une action, le texte seul pour une décision (maquette du partage). Toujours le
 * nom de la personne, jamais « Vous » : c'est aussi ce que lira le collègue.
 */
export function lineText(line: {
  kind: 'action' | 'decision'; title: string; owner: { name: string | null } | null; owner_label: string | null;
  state: string; due_date: string | null; due_text: string | null;
}): string {
  if (line.kind === 'decision') return line.title;
  const who = line.owner?.name ?? line.owner_label ?? (line.state === 'to_clarify' ? 'à clarifier' : 'sans responsable');
  const when = line.due_date ? shortDay(line.due_date) : line.due_text ?? 'sans date';
  return `${line.title} (${who}, ${when})`;
}

/** « Hugo Lemaire », « Hugo Lemaire et Inès Benali », « A, B et C ». */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`;
}

/** « Hugo », « Hugo et Sophie », « Hugo, Sophie et Antoine » : les prénoms des destinataires. */
export function firstNames(names: readonly string[]): string {
  return nameList(names.map(firstName));
}

/** « 1 ligne », « 2 lignes ». */
export function lineCount(n: number): string {
  return n === 1 ? '1 ligne' : `${n} lignes`;
}

const FEMININE = new Set(['mutuelle', 'société', 'banque', 'compagnie', 'association', 'fondation', 'agence', 'entreprise']);

/** « du Cabinet Tilleul », « de la Mutuelle des Trois Rivières », pour « Ajouter un collègue du… ». */
export function ofOrg(name: string): string {
  const first = (name.trim().split(/\s+/)[0] ?? '').toLocaleLowerCase('fr-FR');
  if (FEMININE.has(first)) return `de la ${name}`;
  if (/^[aeiouyéèêàâîôûh]/i.test(first)) return `de l’${name}`;
  return `du ${name}`;
}
