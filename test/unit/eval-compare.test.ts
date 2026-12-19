// Comparaison de l'évaluation, sur des corrigés inventés (aucune donnée de data/ ni d'eval/attendu/).
// Règles du cadrage : on compare par type, responsable et lignes communes, pas par titre ;
// un élément optional ne compte ni comme oubli ni comme erreur ; pour un élément to_clarify,
// on vérifie owner_candidates au lieu de owner ; not_expected nomme seulement les erreurs.
import { describe, expect, test } from 'vitest';
import {
  compareMeeting, corrigeSchema, flattenItems, summarize, type Corrige, type ExtractedItem,
} from '../../scripts/eval-compare.ts';
import type { ValidExtraction } from '../../worker/validate.ts';

const corrige = (items: unknown[], notExpected: unknown[] = []): Corrige =>
  corrigeSchema.parse({ meeting_id: 'm-essai', title: 'Réunion inventée', items, not_expected: notExpected });

const action = (over: Record<string, unknown> = {}) => ({
  kind: 'action', title: 'Envoyer le devis', owner: 'u-1', due: null, evidence: [4], state: 'proposed', ...over,
});
const decision = (over: Record<string, unknown> = {}) => ({
  kind: 'decision', title: 'Garder le fournisseur', evidence: [2], state: 'proposed', ...over,
});

const extracted = (over: Partial<ExtractedItem> = {}): ExtractedItem => ({
  kind: 'action', title: 'Un autre titre', state: 'proposed', ownerId: 'u-1', ownerCandidates: [],
  ownerLabel: null, dueDate: null, evidence: [4], ...over,
});

describe('appariement', () => {
  test('même type, même responsable, une ligne commune : trouvé, quel que soit le titre', () => {
    const result = compareMeeting(corrige([action({ evidence: [4, 5] })]), [extracted({ evidence: [5, 6] })]);
    expect(result.found).toHaveLength(1);
    expect(result.found[0]?.commonLines).toEqual([5]);
    expect(result.missed).toEqual([]);
    expect(result.extra).toEqual([]);
  });

  test('aucune ligne commune : oublié, et l’élément extrait compte en trop', () => {
    const result = compareMeeting(corrige([action({ evidence: [4] })]), [extracted({ evidence: [7] })]);
    expect(result.found).toEqual([]);
    expect(result.missed[0]?.reason).toBe('rien d’extrait sur ces lignes');
    expect(result.extra).toHaveLength(1);
  });

  test('autre responsable : oublié, avec la raison', () => {
    const result = compareMeeting(corrige([action()]), [extracted({ ownerId: 'u-2' })]);
    expect(result.found).toEqual([]);
    expect(result.missed[0]?.reason).toBe('responsable trouvé : u-2');
    expect(result.extra).toHaveLength(1);
  });

  test('autre type : oublié, avec la raison', () => {
    const result = compareMeeting(corrige([action()]), [extracted({ kind: 'decision', ownerId: null })]);
    expect(result.found).toEqual([]);
    expect(result.missed[0]?.reason).toBe('extrait comme décision');
  });

  test('une action sans responsable attendu se compare à une action sans responsable', () => {
    const expected = corrige([action({ owner: null })]);
    expect(compareMeeting(expected, [extracted({ ownerId: null })]).found).toHaveLength(1);
    expect(compareMeeting(expected, [extracted({ ownerId: 'u-1' })]).found).toEqual([]);
  });

  test('un externe se compare par son libellé', () => {
    const expected = corrige([action({ owner: 'Lou Garnier (Société Exemple)' })]);
    const result = compareMeeting(expected, [extracted({ ownerId: null, ownerLabel: 'Lou Garnier (Société Exemple)' })]);
    expect(result.found).toHaveLength(1);
  });

  test('une décision n’a pas de responsable à vérifier', () => {
    const result = compareMeeting(corrige([decision()]), [extracted({ kind: 'decision', ownerId: 'u-9', evidence: [2] })]);
    expect(result.found).toHaveLength(1);
    expect(result.found[0]?.dueOk).toBeNull();
  });

  test('un élément à clarifier se vérifie par ses candidats, dans n’importe quel ordre', () => {
    const expected = corrige([action({ owner: null, state: 'to_clarify', owner_candidates: ['u-1', 'u-2'] })]);
    const asked = extracted({ state: 'to_clarify', ownerId: null, ownerCandidates: ['u-2', 'u-1'] });
    expect(compareMeeting(expected, [asked]).found).toHaveLength(1);

    const otherPair = extracted({ state: 'to_clarify', ownerId: null, ownerCandidates: ['u-1', 'u-3'] });
    expect(compareMeeting(expected, [otherPair]).missed[0]?.reason).toBe('responsable trouvé : à clarifier entre u-1, u-3');

    const chose = extracted({ ownerId: 'u-1' });
    const result = compareMeeting(expected, [chose]);
    expect(result.found).toEqual([]);
    expect(result.missed[0]?.reason).toBe('responsable trouvé : u-1');
  });

  test('un responsable attendu n’est pas trouvé par une demande de clarification', () => {
    const result = compareMeeting(corrige([action()]), [
      extracted({ state: 'to_clarify', ownerId: null, ownerCandidates: ['u-1', 'u-2'] }),
    ]);
    expect(result.found).toEqual([]);
  });

  test('un élément extrait ne sert qu’une fois : le second compte en trop, comme doublon', () => {
    const result = compareMeeting(corrige([action()]), [extracted(), extracted({ title: 'Encore' })]);
    expect(result.found).toHaveLength(1);
    expect(result.extra).toHaveLength(1);
    expect(result.extra[0]?.probable).toEqual(['doublon de « Envoyer le devis »']);
  });

  test('l’appariement trouve le plus d’éléments possible, même quand le plus proche est pris', () => {
    // Le premier attendu recouvre davantage x1, mais x1 est le seul possible pour le second
    const expected = corrige([action({ title: 'Premier', evidence: [1, 2, 3] }), action({ title: 'Second', evidence: [3] })]);
    const result = compareMeeting(expected, [
      extracted({ title: 'x1', evidence: [2, 3] }),
      extracted({ title: 'x2', evidence: [1] }),
    ]);
    expect(result.found.map((f) => [f.expected.title, f.extracted.title])).toEqual([['Premier', 'x2'], ['Second', 'x1']]);
    expect(result.missed).toEqual([]);
  });

  test('à nombre égal, on préfère l’élément qui partage le plus de lignes', () => {
    const result = compareMeeting(corrige([action({ evidence: [4, 5, 6] })]), [
      extracted({ title: 'Peu', evidence: [4] }),
      extracted({ title: 'Beaucoup', evidence: [4, 5, 6] }),
    ]);
    expect(result.found[0]?.extracted.title).toBe('Beaucoup');
  });

  test('une ligne commune mais prise par un autre élément attendu : la raison le dit', () => {
    const expected = corrige([action({ title: 'A', evidence: [4] }), action({ title: 'B', evidence: [4] })]);
    const result = compareMeeting(expected, [extracted({ evidence: [4] })]);
    expect(result.found).toHaveLength(1);
    expect(result.missed[0]?.reason).toBe('ses lignes servent déjà à un autre élément');
  });

  test('la raison d’un oubli ne cite pas un élément déjà apparié à un autre attendu', () => {
    const expected = corrige([action({ title: 'A', evidence: [4] }), action({ title: 'B', owner: 'u-2', evidence: [4, 5] })]);
    const result = compareMeeting(expected, [extracted({ evidence: [4] })]);
    expect(result.found[0]?.expected.title).toBe('A');
    expect(result.missed[0]?.reason).toBe('ses lignes servent déjà à un autre élément');
  });
});

describe('éléments optional', () => {
  test('non trouvé : ce n’est pas un oubli', () => {
    const result = compareMeeting(corrige([action({ optional: true })]), []);
    expect(result.missed).toEqual([]);
    expect(result.optionalMissed).toHaveLength(1);
    expect(result.counts.recall).toBeNull();
  });

  test('trouvé : ni trouvé ni en trop', () => {
    const result = compareMeeting(corrige([action({ optional: true })]), [extracted()]);
    expect(result.found).toEqual([]);
    expect(result.extra).toEqual([]);
    expect(result.optionalFound).toHaveLength(1);
    expect(result.counts.precision).toBeNull();
  });

  test('un élément optional ne prend pas l’élément dont un attendu a besoin', () => {
    const expected = corrige([action({ title: 'Facultatif', optional: true, evidence: [4, 5] }), action({ title: 'Requis', evidence: [4] })]);
    const result = compareMeeting(expected, [extracted({ evidence: [4] })]);
    expect(result.found[0]?.expected.title).toBe('Requis');
    expect(result.optionalMissed).toHaveLength(1);
  });
});

describe('erreurs nommées et échéances', () => {
  test('not_expected nomme une erreur probable quand les lignes se recoupent', () => {
    const expected = corrige([action()], [
      { what: 'Une information, pas une action', evidence: [9] },
      { what: 'Sans rapport', evidence: [20] },
    ]);
    const result = compareMeeting(expected, [extracted(), extracted({ evidence: [8, 9] })]);
    expect(result.extra).toHaveLength(1);
    expect(result.extra[0]?.probable).toEqual(['Une information, pas une action']);
  });

  test('un élément en trop sans correspondance n’a pas de nom', () => {
    const result = compareMeeting(corrige([]), [extracted({ evidence: [30] })]);
    expect(result.extra[0]?.probable).toEqual([]);
    expect(result.counts).toMatchObject({ found: 0, missed: 0, extra: 1, precision: 0, recall: null });
  });

  test('l’échéance est vérifiée à part, sans empêcher l’appariement', () => {
    const expected = corrige([action({ due: '2026-03-06' })]);
    expect(compareMeeting(expected, [extracted({ dueDate: '2026-03-06' })]).found[0]?.dueOk).toBe(true);
    const late = compareMeeting(expected, [extracted({ dueDate: '2026-03-13' })]);
    expect(late.found).toHaveLength(1);
    expect(late.found[0]?.dueOk).toBe(false);
  });
});

describe('compteurs', () => {
  test('précision et rappel par réunion', () => {
    const expected = corrige([
      action({ title: 'A', evidence: [1] }),
      action({ title: 'B', evidence: [2] }),
      action({ title: 'C', evidence: [3] }),
      action({ title: 'D', evidence: [4] }),
    ]);
    const result = compareMeeting(expected, [
      extracted({ evidence: [1] }), extracted({ evidence: [2] }), extracted({ evidence: [3] }), extracted({ evidence: [40] }),
    ]);
    expect(result.counts).toEqual({ found: 3, missed: 1, extra: 1, precision: 0.75, recall: 0.75 });
  });

  test('le total additionne les réunions avant de diviser', () => {
    const one = compareMeeting(corrige([action()]), [extracted()]);
    const two = compareMeeting(corrige([action({ evidence: [1] }), action({ evidence: [2] })]), [extracted({ evidence: [9] })]);
    expect(summarize([one, two])).toEqual({ found: 1, missed: 2, extra: 1, precision: 0.5, recall: 1 / 3 });
  });
});

describe('lecture', () => {
  test('les éléments de tous les sujets sont mis à plat, dans l’ordre', () => {
    const item = (title: string) => ({ ...extracted({ title }), missingRef: null, dueText: null });
    const extraction = {
      topics: [
        { title: 'S1', context: '', evidence: [1], items: [item('a'), item('b')] },
        { title: 'Aussi abordé', context: '', evidence: [2], items: [] },
        { title: 'S2', context: '', evidence: [3], items: [item('c')] },
      ],
    } as unknown as ValidExtraction;
    expect(flattenItems(extraction).map((i) => i.title)).toEqual(['a', 'b', 'c']);
  });

  test('un corrigé garde ses champs utiles et refuse un élément sans preuve', () => {
    const parsed = corrige([action({ note: 'libre', quotes: ['…'], due_text: 'vendredi' })]);
    expect(parsed.items[0]).toMatchObject({ kind: 'action', owner: 'u-1', optional: false });
    expect(() => corrige([action({ evidence: [] })])).toThrow();
    expect(corrige([decision()]).not_expected).toEqual([]);
  });
});
