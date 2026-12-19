// Validation de la réponse du modèle (code, pas LLM). Le modèle propose : ici, on garde
// seulement ce qui est prouvé et cohérent, et on transforme ses références en identifiants.
// - Pas de preuve, pas d'élément (règle 7) : chaque élément cite des lignes qui existent.
// - Une personne est un identifiant (règle 9) : P1, P2... deviennent des identifiants ;
//   un doute entre deux personnes, même nom compris, passe « à clarifier ».
// - Une échéance antérieure à la réunion, ou contraire au jour prononcé, est retirée.
// Un élément invalide est retiré seul ; le reste de la réponse est gardé.
import { z } from 'zod';
import type { ContextPerson, GlossaryEntry, MeetingContext } from './context.ts';
import {
  alsoDiscussedOut, envelopeOut, itemOut, setAsideOut, speakerOut, unknownTermOut, type ItemOut,
} from './output-schema.ts';
import { meetingLocalDate, normalizeText } from './prepare.ts';

export const LIMITS = {
  title: 120,
  context: 800,
  noteWords: 15,
  missingRef: 300,
  label: 120,
  dueText: 120,
  term: 60,
  spokenMeaning: 300,
  evidence: 30,
  setAside: 5,
  shortTitleWords: 8,
} as const;

export type ValidItem = {
  kind: 'action' | 'decision';
  title: string;
  state: 'proposed' | 'to_clarify';
  ownerId: string | null;
  ownerCandidates: string[];
  ownerLabel: string | null;
  dueText: string | null;
  dueDate: string | null;
  missingRef: string | null;
  evidence: number[];
};

/** Un sujet sans élément est une ligne de « Aussi abordé » : son contexte est le fait utile. */
export type ValidTopic = { title: string; context: string; evidence: number[]; items: ValidItem[] };

export type ValidExtraction = {
  shortTitle: string | null;
  topics: ValidTopic[];
  unknownTerms: { term: string; spokenMeaning: string | null }[];
  setAside: { title: string; reason: 'vague' | 'conditional' | 'withdrawn'; evidence: number[] }[];
  speakers: { label: string; userId: string | null; externalIdx: number | null; evidence: number[] }[];
  counts: {
    topics: number;
    items: number;
    alsoDiscussed: number;
    /** Éléments retirés : mal formés, sans preuve, sans titre. */
    dropped: number;
    datesRemoved: number;
    toClarify: number;
  };
};

export type Envelope = z.infer<typeof envelopeOut>;

/** Lit la réponse brute. null : tout le JSON est invalide (une seule relance). */
export function parseResponse(raw: string): Envelope | null {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const result = envelopeOut.safeParse(json);
  return result.success ? result.data : null;
}

// --- Texte -------------------------------------------------------------------

/** Une ligne propre : sans caractère de contrôle, espaces simples. */
export function cleanText(text: string | null | undefined): string {
  return (text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Coupe à la fin d'un mot, avec « … ». */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

function truncateWords(text: string, max: number): string {
  const words = text.split(' ');
  return words.length <= max ? text : `${words.slice(0, max).join(' ').replace(/[,;:.]+$/, '')}…`;
}

const optionalText = (text: string | null, max: number) => {
  const cleaned = cleanText(text);
  return cleaned ? truncate(cleaned, max) : null;
};

const wordPattern = (form: string, flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, flags);

/** Une forme mal entendue (glossaire) n'est jamais recopiée : elle est remplacée par le terme. */
export function applyGlossary(text: string, glossary: GlossaryEntry[]): string {
  let out = text;
  for (const entry of glossary) {
    for (const form of entry.heardAs) {
      const cleaned = cleanText(form);
      if (cleaned) out = out.replace(wordPattern(cleaned, 'giu'), entry.term);
    }
  }
  return out;
}

// --- Titre court ----------------------------------------------------------------

const AMOUNT = /(\d[\d\s.,]*\s*(€|k€|m€|keur|meur|eur\b|euros?\b|k\b|m\b|\$))|€|\$|\beuros?\b|\bsalair|\bremunerat|\bprime\b|\bbonus\b/;
const HEALTH = /\b(sante|malad|medic|medecin|hopita|hospitali|burn.?out|depress|cancer|enceinte|grossesse|handicap|therap|chirurg|convalescen|psy|arret de travail|deuil)/;

/** Le titre court ne contient ni donnée de santé ni montant : sinon, pas de titre court. */
export function checkShortTitle(raw: string | null, glossary: GlossaryEntry[]): string | null {
  const title = applyGlossary(cleanText(raw), glossary);
  if (!title) return null;
  if (title.split(' ').length > LIMITS.shortTitleWords) return null;
  const normalized = normalizeText(title);
  if (AMOUNT.test(normalized) || HEALTH.test(normalized)) return null;
  return truncate(title, LIMITS.title);
}

// --- Échéances ------------------------------------------------------------------

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre',
  'novembre', 'decembre'];
const DAY_MONTH = new RegExp(`(?<![\\p{N}])(1er|\\d{1,2})\\s+(${MONTHS.join('|')})(?![\\p{L}])`, 'u');

/**
 * L'échéance est gardée si elle est une vraie date, pas avant le jour de la réunion, et
 * cohérente avec les mots prononcés (jour de la semaine, ou jour et mois).
 */
export function checkDueDate(dueDate: string | null, dueText: string | null, meetingDate: string): string | null {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
  const date = new Date(`${dueDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dueDate) return null;
  if (dueDate < meetingDate) return null;
  if (dueText) {
    const text = normalizeText(dueText);
    const spoken = WEEKDAYS.filter((day) => wordPattern(day, 'u').test(text));
    if (spoken.length === 1 && WEEKDAYS[date.getUTCDay()] !== spoken[0]) return null;
    const dayMonth = DAY_MONTH.exec(text);
    if (dayMonth) {
      const day = dayMonth[1] === '1er' ? 1 : Number(dayMonth[1]);
      if (day !== date.getUTCDate() || MONTHS.indexOf(dayMonth[2]!) !== date.getUTCMonth()) return null;
    }
  }
  return dueDate;
}

// --- Validation -------------------------------------------------------------------

const topicShell = z.object({
  title: z.string(),
  context: z.string(),
  evidence: z.array(z.number().int()),
  items: z.array(z.unknown()),
});

export function validateExtraction(
  envelope: Envelope,
  context: MeetingContext,
  glossary: GlossaryEntry[],
): ValidExtraction {
  const turnIdx = new Set(context.turns.map((t) => t.idx));
  const meetingDate = meetingLocalDate(context);
  const byRef = new Map(context.people.map((p) => [p.ref, p]));
  const nameKey = (p: ContextPerson) => normalizeText(p.name);
  const counts = { topics: 0, items: 0, alsoDiscussed: 0, dropped: 0, datesRemoved: 0, toClarify: 0 };
  const text = (value: string | null, max: number) => {
    const cleaned = optionalText(value, max);
    return cleaned === null ? null : truncate(applyGlossary(cleaned, glossary), max);
  };

  /** Lignes citées qui existent, sans doublon, dans l'ordre. */
  const evidenceOf = (list: number[]) =>
    [...new Set(list.filter((n) => Number.isInteger(n) && turnIdx.has(n)))].sort((a, b) => a - b).slice(0, LIMITS.evidence);

  /**
   * Personnes de la liste que désigne un texte du modèle. Il doit donner un numéro P ; s'il écrit
   * un nom en clair, on retrouve la personne plutôt que de garder un nom (règle 9) :
   * un nom complet vaut le numéro (sure), un nom partiel pose seulement la question.
   */
  function peopleNamed(value: string): { people: ContextPerson[]; sure: boolean } {
    const key = normalizeText(value.replace(/\([^)]*\)/g, ' '));
    if (!key) return { people: [], sure: false };
    const byNumber = byRef.get(key.toUpperCase());
    if (byNumber) return { people: [byNumber], sure: true };
    const full = context.people.filter((p) => nameKey(p) === key);
    if (full.length > 0) return { people: full, sure: true };
    const words = key.split(' ');
    return { people: context.people.filter((p) => words.every((w) => nameKey(p).split(' ').includes(w))), sure: false };
  }

  function resolveOwner(item: ItemOut) {
    // Le libellé ne sert que si aucune personne de la liste n'est désignée par owner_candidates
    let named = item.owner_candidates.map(peopleNamed);
    if (!named.some((n) => n.people.length > 0) && item.owner_label) named = [peopleNamed(item.owner_label)];
    const unsure = named.some((n) => n.people.length > 0 && !n.sure);
    let people = [...new Set(named.flatMap((n) => n.people))];
    // Même nom pour deux personnes : on ne choisit jamais, on demande
    const homonyms = context.people.filter((p) => people.some((c) => c !== p && nameKey(c) === nameKey(p)));
    people = [...new Set([...people, ...homonyms])];
    const users = people.filter((p) => p.userId !== null);
    const externals = people.filter((p) => p.externalIdx !== null);
    const externalLabel = (p: ContextPerson) => (p.company ? `${p.name} (${p.company})` : p.name);

    if (people.length === 0) {
      return { ownerId: null, ownerCandidates: [], ownerLabel: text(item.owner_label, LIMITS.label), doubt: false };
    }
    if (people.length === 1) {
      const only = people[0]!;
      if (only.userId === null) return { ownerId: null, ownerCandidates: [], ownerLabel: externalLabel(only), doubt: unsure };
      return item.state === 'to_clarify' || unsure
        ? { ownerId: null, ownerCandidates: [only.userId], ownerLabel: null, doubt: true }
        : { ownerId: only.userId, ownerCandidates: [], ownerLabel: null, doubt: false };
    }
    return {
      ownerId: null,
      ownerCandidates: users.map((p) => p.userId!),
      ownerLabel: users.length === 0 ? externals.map(externalLabel).join(' ou ') : null,
      doubt: true,
    };
  }

  function validateItem(raw: unknown): ValidItem | null {
    const parsed = itemOut.safeParse(raw);
    if (!parsed.success) return null;
    const item = parsed.data;
    const title = text(item.title, LIMITS.title);
    const evidence = evidenceOf(item.evidence);
    if (!title || evidence.length === 0) return null;
    const owner = resolveOwner(item);
    const dueText = text(item.due_text, LIMITS.dueText);
    const dueDate = checkDueDate(item.due_date, dueText, meetingDate);
    if (item.due_date !== null && dueDate === null) counts.datesRemoved++;
    const state = owner.doubt || item.state === 'to_clarify' ? 'to_clarify' : 'proposed';
    if (state === 'to_clarify') counts.toClarify++;
    return {
      kind: item.kind,
      title,
      state,
      ownerId: owner.ownerId,
      ownerCandidates: owner.ownerCandidates,
      ownerLabel: owner.ownerLabel,
      dueText,
      dueDate,
      missingRef: text(item.missing_ref, LIMITS.missingRef),
      evidence,
    };
  }

  // Sujets avec éléments. Deux sujets de même titre sont fusionnés.
  const topics: ValidTopic[] = [];
  const topicByKey = new Map<string, ValidTopic>();
  for (const raw of envelope.topics) {
    const shell = topicShell.safeParse(raw);
    if (!shell.success) {
      counts.dropped++;
      continue;
    }
    const items: ValidItem[] = [];
    for (const rawItem of shell.data.items) {
      const item = validateItem(rawItem);
      if (item) items.push(item);
      else counts.dropped++;
    }
    // Tous ses éléments retirés faute de preuve : le sujet n'a plus rien à dire
    if (items.length === 0) {
      counts.dropped++;
      continue;
    }
    const title = text(shell.data.title, LIMITS.title) ?? items[0]!.title;
    const own = evidenceOf(shell.data.evidence);
    const evidence = own.length > 0 ? own : evidenceOf(items.flatMap((i) => i.evidence));
    const key = normalizeText(title);
    const existing = topicByKey.get(key);
    if (existing) {
      existing.items.push(...items);
      existing.evidence = evidenceOf([...existing.evidence, ...evidence]);
      continue;
    }
    const topic = { title, context: text(shell.data.context, LIMITS.context) ?? '', evidence, items };
    topicByKey.set(key, topic);
    topics.push(topic);
  }

  // « Aussi abordé » : un sujet sans élément, son fait utile en une ligne
  for (const raw of envelope.also_discussed) {
    const parsed = alsoDiscussedOut.safeParse(raw);
    const title = parsed.success ? text(parsed.data.title, LIMITS.title) : null;
    const evidence = parsed.success ? evidenceOf(parsed.data.evidence) : [];
    if (!parsed.success || !title || evidence.length === 0 || topicByKey.has(normalizeText(title))) {
      counts.dropped++;
      continue;
    }
    const note = text(parsed.data.note, LIMITS.context);
    const topic = { title, context: note ? truncateWords(note, LIMITS.noteWords) : '', evidence, items: [] };
    topicByKey.set(normalizeText(title), topic);
    topics.push(topic);
  }

  // Termes non compris : ni deviné, ni déjà dans le glossaire
  const known = new Set(glossary.flatMap((g) => [g.term, ...g.heardAs]).map(normalizeText));
  const unknownTerms: ValidExtraction['unknownTerms'] = [];
  const seenTerms = new Set<string>();
  for (const raw of envelope.unknown_terms) {
    const parsed = unknownTermOut.safeParse(raw);
    const term = parsed.success ? cleanText(parsed.data.term) : '';
    const key = normalizeText(term);
    if (!parsed.success || !term || term.length > LIMITS.term || evidenceOf(parsed.data.evidence).length === 0
      || known.has(key) || seenTerms.has(key)) {
      counts.dropped++;
      continue;
    }
    seenTerms.add(key);
    unknownTerms.push({ term, spokenMeaning: optionalText(parsed.data.spoken_meaning, LIMITS.spokenMeaning) });
  }

  // « Écartés » : cinq au plus
  const setAside: ValidExtraction['setAside'] = [];
  for (const raw of envelope.set_aside) {
    const parsed = setAsideOut.safeParse(raw);
    const title = parsed.success ? text(parsed.data.title, LIMITS.title) : null;
    const evidence = parsed.success ? evidenceOf(parsed.data.evidence) : [];
    if (!parsed.success || !title || evidence.length === 0 || setAside.length >= LIMITS.setAside) {
      counts.dropped++;
      continue;
    }
    setAside.push({ title, reason: parsed.data.reason, evidence });
  }

  // Voix : une suggestion pour une voix à associer, vers une personne de la liste
  const speakers: ValidExtraction['speakers'] = [];
  for (const raw of envelope.speakers) {
    const parsed = speakerOut.safeParse(raw);
    if (!parsed.success) {
      counts.dropped++;
      continue;
    }
    const label = cleanText(parsed.data.label);
    const voice = context.voices.find((v) => v.label === label || v.letter === label.toUpperCase());
    const person = byRef.get(cleanText(parsed.data.person).toUpperCase());
    const evidence = evidenceOf(parsed.data.evidence);
    if (!voice || voice.ref !== null || !person || evidence.length === 0
      || speakers.some((s) => s.label === voice.label)) {
      counts.dropped++;
      continue;
    }
    speakers.push({ label: voice.label, userId: person.userId, externalIdx: person.externalIdx, evidence });
  }

  // Les sujets avec éléments d'abord, dans l'ordre du modèle, puis « Aussi abordé »
  const ordered = [...topics.filter((t) => t.items.length > 0), ...topics.filter((t) => t.items.length === 0)];
  counts.topics = ordered.filter((t) => t.items.length > 0).length;
  counts.alsoDiscussed = ordered.length - counts.topics;
  counts.items = ordered.reduce((n, t) => n + t.items.length, 0);

  return {
    shortTitle: checkShortTitle(envelope.short_title, glossary),
    topics: ordered,
    unknownTerms,
    setAside,
    speakers,
    counts,
  };
}
