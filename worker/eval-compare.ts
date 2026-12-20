// Comparaison de npm run eval : éléments extraits contre le corrigé d'une réunion (eval/attendu/).
// Règles du cadrage :
// - on compare par type, responsable et lignes communes, jamais par titre ;
// - un élément optional ne compte ni comme oubli ni comme erreur ;
// - pour un élément to_clarify, on vérifie owner_candidates au lieu de owner ;
// - tout élément extrait absent du corrigé est une erreur ; not_expected sert seulement à la nommer.
// Code pur, sans accès aux fichiers : testé sur des corrigés inventés.
import { z } from 'zod';
import type { ValidExtraction, ValidItem } from './validate.ts';

const lines = z.array(z.number().int().min(0));

const expectedItemSchema = z.object({
  kind: z.enum(['action', 'decision']),
  title: z.string(),
  evidence: lines.min(1),
  state: z.enum(['proposed', 'to_clarify']).default('proposed'),
  owner: z.string().nullable().optional(),
  owner_candidates: z.array(z.string()).optional(),
  due: z.string().nullable().optional(),
  optional: z.boolean().default(false),
});

/** Un corrigé. Les champs libres (note, quotes, due_text...) ne servent pas à comparer. */
export const corrigeSchema = z.object({
  meeting_id: z.string(),
  title: z.string().optional(),
  status: z.string().optional(),
  items: z.array(expectedItemSchema),
  not_expected: z.array(z.object({ what: z.string(), evidence: lines })).default([]),
});

export type Corrige = z.infer<typeof corrigeSchema>;
export type ExpectedItem = z.infer<typeof expectedItemSchema>;
export type ExtractedItem = Pick<
  ValidItem, 'kind' | 'title' | 'state' | 'ownerId' | 'ownerCandidates' | 'ownerLabel' | 'dueDate' | 'evidence'
>;

export type Counts = {
  found: number;
  missed: number;
  extra: number;
  /** Trouvés parmi les éléments extraits qui comptent. Vide quand rien ne compte. */
  precision: number | null;
  /** Trouvés parmi les éléments attendus qui comptent. Vide quand rien n'est attendu. */
  recall: number | null;
};

export type MeetingComparison = {
  found: { expected: ExpectedItem; extracted: ExtractedItem; commonLines: number[]; dueOk: boolean | null }[];
  missed: { expected: ExpectedItem; reason: string }[];
  extra: { extracted: ExtractedItem; probable: string[] }[];
  optionalFound: { expected: ExpectedItem; extracted: ExtractedItem }[];
  optionalMissed: ExpectedItem[];
  counts: Counts;
};

/** Le compte rendu met ses éléments par sujet : on les met à plat avant de comparer. */
export function flattenItems(extraction: ValidExtraction): ValidItem[] {
  return extraction.topics.flatMap((topic) => topic.items);
}

function common(a: number[], b: number[]): number[] {
  const set = new Set(b);
  return [...new Set(a.filter((n) => set.has(n)))].sort((x, y) => x - y);
}

function sameSet(a: string[], b: string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((v) => right.has(v));
}

/** Responsable d'un élément extrait, tel qu'il s'affiche dans le rapport. */
export function ownerText(item: ExtractedItem): string {
  if (item.state === 'to_clarify') return `à clarifier entre ${[...item.ownerCandidates].sort().join(', ')}`;
  return item.ownerId ?? item.ownerLabel ?? 'personne';
}

function ownerMatches(expected: ExpectedItem, item: ExtractedItem): boolean {
  // Une décision n'a pas de responsable dans le corrigé
  if (expected.kind === 'decision') return true;
  if (expected.state === 'to_clarify') {
    return item.state === 'to_clarify' && sameSet(item.ownerCandidates, expected.owner_candidates ?? []);
  }
  if (expected.owner === undefined) return true;
  return item.state === 'proposed' && (item.ownerId ?? item.ownerLabel ?? null) === expected.owner;
}

function matches(expected: ExpectedItem, item: ExtractedItem): boolean {
  return expected.kind === item.kind && ownerMatches(expected, item) && common(expected.evidence, item.evidence).length > 0;
}

/**
 * Appariement un pour un qui trouve le plus d'éléments possible (chemins augmentants).
 * Chaque attendu essaie d'abord les éléments qui partagent le plus de lignes avec lui.
 */
function match(expected: ExpectedItem[], items: ExtractedItem[], available: Set<number>): Map<number, number> {
  const options = expected.map((e) =>
    items
      .map((item, j) => ({ j, shared: common(e.evidence, item.evidence).length }))
      .filter(({ j }) => available.has(j) && matches(e, items[j] as ExtractedItem))
      .sort((a, b) => b.shared - a.shared || a.j - b.j)
      .map(({ j }) => j),
  );
  const owner = new Map<number, number>(); // élément extrait -> attendu
  const assign = (i: number, seen: Set<number>): boolean => {
    for (const j of options[i] ?? []) {
      if (seen.has(j)) continue;
      seen.add(j);
      const current = owner.get(j);
      if (current === undefined || assign(current, seen)) {
        owner.set(j, i);
        return true;
      }
    }
    return false;
  };
  expected.forEach((_, i) => assign(i, new Set()));
  return new Map([...owner].map(([j, i]) => [i, j]));
}

const kindLabel = { action: 'action', decision: 'décision' } as const;

/**
 * Pourquoi un élément attendu n'a pas été trouvé : un élément extrait libre sur les mêmes lignes
 * dit l'écart. Un élément déjà apparié à un autre attendu ne le dit pas : il est juste ailleurs.
 */
function missReason(expected: ExpectedItem, items: ExtractedItem[], used: Set<number>): string {
  const near = items.map((item, j) => ({ item, j })).filter(({ item }) => common(expected.evidence, item.evidence).length > 0);
  const free = near.filter(({ j }) => !used.has(j)).map(({ item }) => item);
  const sameKind = free.find((item) => item.kind === expected.kind);
  if (sameKind) return `responsable trouvé : ${ownerText(sameKind)}`;
  const other = free[0];
  if (other) return `extrait comme ${kindLabel[other.kind]}`;
  if (near.length > 0) return 'ses lignes servent déjà à un autre élément';
  return 'rien d’extrait sur ces lignes';
}

function ratio(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}

function counts(found: number, missed: number, extra: number): Counts {
  return { found, missed, extra, precision: ratio(found, found + extra), recall: ratio(found, found + missed) };
}

export function compareMeeting(corrige: Corrige, items: ExtractedItem[]): MeetingComparison {
  const required = corrige.items.filter((e) => !e.optional);
  const optional = corrige.items.filter((e) => e.optional);
  const all = new Set(items.map((_, j) => j));

  // Les éléments attendus d'abord : un élément optional ne prend jamais la place d'un attendu
  const requiredMatch = match(required, items, all);
  const left = new Set([...all].filter((j) => ![...requiredMatch.values()].includes(j)));
  const optionalMatch = match(optional, items, left);
  const used = new Set([...requiredMatch.values(), ...optionalMatch.values()]);

  const found: MeetingComparison['found'] = [];
  const missed: MeetingComparison['missed'] = [];
  required.forEach((expected, i) => {
    const j = requiredMatch.get(i);
    const item = j === undefined ? undefined : items[j];
    if (item === undefined) {
      missed.push({ expected, reason: missReason(expected, items, used) });
      return;
    }
    const dueOk = expected.kind === 'decision' || expected.due === undefined
      ? null
      : (item.dueDate ?? null) === expected.due;
    found.push({ expected, extracted: item, commonLines: common(expected.evidence, item.evidence), dueOk });
  });

  const optionalFound: MeetingComparison['optionalFound'] = [];
  const optionalMissed: ExpectedItem[] = [];
  optional.forEach((expected, i) => {
    const j = optionalMatch.get(i);
    const item = j === undefined ? undefined : items[j];
    if (item === undefined) optionalMissed.push(expected);
    else optionalFound.push({ expected, extracted: item });
  });

  const extra = items
    .filter((_, j) => !used.has(j))
    .map((item) => ({
      extracted: item,
      probable: [
        ...found
          .filter((f) => f.expected.kind === item.kind && common(f.expected.evidence, item.evidence).length > 0)
          .map((f) => `doublon de « ${f.expected.title} »`),
        ...corrige.not_expected.filter((n) => common(n.evidence, item.evidence).length > 0).map((n) => n.what),
      ],
    }));

  return { found, missed, extra, optionalFound, optionalMissed, counts: counts(found.length, missed.length, extra.length) };
}

/** Total de plusieurs réunions : on additionne les éléments avant de diviser. */
export function summarize(comparisons: MeetingComparison[]): Counts {
  const sum = (key: 'found' | 'missed' | 'extra') => comparisons.reduce((n, c) => n + c.counts[key], 0);
  return counts(sum('found'), sum('missed'), sum('extra'));
}

/** Échéances justes parmi les éléments trouvés qui en ont une à vérifier. */
export function dueStats(comparison: MeetingComparison): { ok: number; total: number } {
  const checked = comparison.found.filter((f) => f.dueOk !== null);
  return { ok: checked.filter((f) => f.dueOk).length, total: checked.length };
}

/** Ce que le worker garde d'une mesure sur le job : des compteurs, aucun titre (règle 10). */
export type EvalCounts = { found: number; missed: number; extra: number; dues_ok: number; dues_total: number };

export function evalCounts(corrige: Corrige, extraction: ValidExtraction): EvalCounts {
  const comparison = compareMeeting(corrige, flattenItems(extraction));
  const due = dueStats(comparison);
  const { found, missed, extra } = comparison.counts;
  return { found, missed, extra, dues_ok: due.ok, dues_total: due.total };
}
