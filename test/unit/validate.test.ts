// Validation de la réponse du modèle, sur une réunion inventée (aucune donnée de data/).
import { describe, expect, test } from 'vitest';
import type { MeetingContext } from '../../worker/context.ts';
import {
  applyGlossary, checkDueDate, checkShortTitle, parseResponse, truncate, validateExtraction, type Envelope,
} from '../../worker/validate.ts';

// Mercredi 4 mars 2026, 10 h à Paris
const context: MeetingContext = {
  meetingId: 'm-test',
  orgId: 'org-test',
  title: 'Réunion inventée',
  startedAt: '2026-03-04T09:00:00.000Z',
  durationMinutes: 30,
  sector: 'Test',
  people: [
    { ref: 'P1', userId: 'u-1', externalIdx: null, name: 'Alix Vernet', title: 'Cheffe de projet', company: null, presence: 'owner' },
    { ref: 'P2', userId: 'u-2', externalIdx: null, name: 'Noé Lambrecht', title: 'Analyste', company: null, presence: 'participant' },
    { ref: 'P3', userId: 'u-3', externalIdx: null, name: 'Sam Oudin', title: 'Juriste', company: null, presence: 'participant' },
    { ref: 'P4', userId: 'u-4', externalIdx: null, name: 'Sam Oudin', title: 'Comptable', company: null, presence: 'participant' },
    { ref: 'P5', userId: null, externalIdx: 0, name: 'Lou Garnier', title: 'Directrice', company: 'Société Exemple', presence: 'external' },
  ],
  voices: [
    { letter: 'A', label: 'Alix Vernet', ref: 'P1', external: false },
    { letter: 'B', label: 'Intervenant 2', ref: null, external: false },
  ],
  glossary: [],
  turns: Array.from({ length: 10 }, (_, idx) => ({ idx, speaker: idx % 2 ? 'Intervenant 2' : 'Alix Vernet', text: `Ligne ${idx}` })),
};

const item = (over: Record<string, unknown> = {}) => ({
  kind: 'action', title: 'Envoyer le document', owner_candidates: ['P2'], owner_label: null, due_text: null,
  due_date: null, missing_ref: null, evidence: [3], state: 'proposed', ...over,
});
const envelope = (over: Partial<Envelope> = {}): Envelope => ({
  short_title: 'Préparation du dossier', topics: [], also_discussed: [], unknown_terms: [], set_aside: [], speakers: [],
  ...over,
});
const oneTopic = (items: unknown[], over: Record<string, unknown> = {}) =>
  envelope({ topics: [{ title: 'Dossier', context: 'Situation.', evidence: [2], items, ...over }] });
const validate = (e: Envelope, glossary = context.glossary) => validateExtraction(e, context, glossary);
const firstItem = (e: Envelope) => validate(e).topics[0]?.items[0];

describe('lecture de la réponse', () => {
  test('JSON illisible ou sans liste de sujets : tout est invalide', () => {
    expect(parseResponse('pas du json')).toBeNull();
    expect(parseResponse('{"topics": "non"}')).toBeNull();
    expect(parseResponse('[]')).toBeNull();
  });

  test('forme générale correcte : acceptée, même entourée d’un bloc de code', () => {
    const parsed = parseResponse('```json\n{"short_title": "x", "topics": []}\n```');
    expect(parsed).toMatchObject({ short_title: 'x', topics: [], also_discussed: [], speakers: [] });
  });

  test('un élément mal formé est retiré seul', () => {
    const result = validate(oneTopic([item(), item({ kind: 'information' }), { title: 'incomplet' }]));
    expect(result.topics[0]!.items).toHaveLength(1);
    expect(result.counts).toMatchObject({ items: 1, dropped: 2 });
  });
});

describe('preuves (règle 7)', () => {
  test('lignes inexistantes retirées, doublons retirés, dans l’ordre', () => {
    expect(firstItem(oneTopic([item({ evidence: [7, 3, 3, 42, -1] })]))?.evidence).toEqual([3, 7]);
  });

  test('sans ligne existante, pas d’élément ; un sujet vidé disparaît', () => {
    const result = validate(oneTopic([item({ evidence: [] }), item({ evidence: [99] })]));
    expect(result.topics).toEqual([]);
    expect(result.counts.dropped).toBe(3);
  });

  test('un sujet sans ligne à lui cite les lignes de ses éléments', () => {
    const result = validate(oneTopic([item({ evidence: [5, 4] }), item({ evidence: [4, 6] })], { evidence: [77] }));
    expect(result.topics[0]!.evidence).toEqual([4, 5, 6]);
  });

  test('« Aussi abordé », terme, écarté et voix sans preuve sont retirés', () => {
    const result = validate(envelope({
      also_discussed: [{ title: 'Parking', note: 'Fermé', evidence: [] }],
      unknown_terms: [{ term: 'XYZ', spoken_meaning: null, evidence: [50] }],
      set_aside: [{ title: 'Vague', evidence: [], reason: 'vague' }],
      speakers: [{ label: 'Intervenant 2', person: 'P2', external_name: null, evidence: [] }],
    }));
    expect(result).toMatchObject({ topics: [], unknownTerms: [], setAside: [], speakers: [] });
    expect(result.counts.dropped).toBe(4);
  });
});

describe('personnes (règle 9)', () => {
  test('une référence connue devient un identifiant, jamais un nom', () => {
    expect(firstItem(oneTopic([item({ owner_candidates: ['p2'] })]))).toMatchObject({
      ownerId: 'u-2', ownerCandidates: [], ownerLabel: null, state: 'proposed',
    });
  });

  test('référence inconnue : personne n’est désigné, le texte du modèle reste un libellé', () => {
    expect(firstItem(oneTopic([item({ owner_candidates: ['P9'], owner_label: 'le prestataire' })]))).toMatchObject({
      ownerId: null, ownerCandidates: [], ownerLabel: 'le prestataire', state: 'proposed',
    });
  });

  test('le nom complet d’une personne de la liste, écrit en clair, devient son identifiant', () => {
    for (const named of [
      { owner_candidates: [], owner_label: 'Noé Lambrecht' },
      { owner_candidates: [], owner_label: '  noe   LAMBRECHT ' },
      { owner_candidates: ['Noé Lambrecht'], owner_label: null },
      { owner_candidates: [], owner_label: 'Noé Lambrecht (analyste)' },
    ]) {
      expect(firstItem(oneTopic([item(named)])), JSON.stringify(named)).toMatchObject({
        ownerId: 'u-2', ownerCandidates: [], ownerLabel: null, state: 'proposed',
      });
    }
  });

  test('un numéro écrit dans le libellé vaut ce numéro', () => {
    expect(firstItem(oneTopic([item({ owner_candidates: [], owner_label: 'P2' })]))).toMatchObject({
      ownerId: 'u-2', ownerLabel: null, state: 'proposed',
    });
  });

  test('un nom partiel ne suffit pas : « à clarifier », la personne proposée', () => {
    for (const named of [{ owner_candidates: [], owner_label: 'Noé' }, { owner_candidates: ['Lambrecht'], owner_label: null }]) {
      expect(firstItem(oneTopic([item(named)])), JSON.stringify(named)).toMatchObject({
        ownerId: null, ownerCandidates: ['u-2'], ownerLabel: null, state: 'to_clarify',
      });
    }
  });

  test('un nom porté par deux personnes : « à clarifier » entre les deux', () => {
    const result = firstItem(oneTopic([item({ owner_candidates: [], owner_label: 'Sam Oudin' })]));
    expect(result).toMatchObject({ ownerId: null, ownerLabel: null, state: 'to_clarify' });
    expect([...result!.ownerCandidates].sort()).toEqual(['u-3', 'u-4']);
  });

  test('un externe de la liste nommé en clair garde le libellé de la liste', () => {
    expect(firstItem(oneTopic([item({ owner_candidates: [], owner_label: 'lou garnier' })]))).toMatchObject({
      ownerId: null, ownerCandidates: [], ownerLabel: 'Lou Garnier (Société Exemple)', state: 'proposed',
    });
  });

  test('une personne hors de la liste garde son libellé, sans « à clarifier »', () => {
    for (const label of ['Camille Martin', 'l’équipe', 'Alix et Noé']) {
      expect(firstItem(oneTopic([item({ owner_candidates: [], owner_label: label })])), label).toMatchObject({
        ownerId: null, ownerCandidates: [], ownerLabel: label, state: 'proposed',
      });
    }
  });

  test('un externe n’a pas de compte : son nom de la liste, avec sa société', () => {
    expect(firstItem(oneTopic([item({ owner_candidates: ['P5'], owner_label: 'autre chose' })]))).toMatchObject({
      ownerId: null, ownerLabel: 'Lou Garnier (Société Exemple)',
    });
  });

  test('plusieurs personnes possibles : « à clarifier », avec les candidates', () => {
    expect(firstItem(oneTopic([item({ owner_candidates: ['P1', 'P2'] })]))).toMatchObject({
      ownerId: null, ownerCandidates: ['u-1', 'u-2'], state: 'to_clarify',
    });
  });

  test('deux personnes du même nom : jamais choisi automatiquement', () => {
    for (const ref of ['P3', 'P4']) {
      const result = firstItem(oneTopic([item({ owner_candidates: [ref] })]));
      expect(result, ref).toMatchObject({ ownerId: null, state: 'to_clarify' });
      expect([...result!.ownerCandidates].sort()).toEqual(['u-3', 'u-4']);
    }
  });

  test('« à clarifier » demandé par le modèle avec une seule personne : la question reste posée', () => {
    expect(firstItem(oneTopic([item({ state: 'to_clarify' })]))).toMatchObject({
      ownerId: null, ownerCandidates: ['u-2'], state: 'to_clarify',
    });
  });
});

describe('échéances', () => {
  const meeting = '2026-03-04'; // un mercredi
  test.each([
    ['date réelle, après la réunion', '2026-03-10', null, '2026-03-10'],
    ['le jour même', '2026-03-04', 'ce soir', '2026-03-04'],
    ['avant la réunion', '2026-03-03', null, null],
    ['date impossible', '2026-02-30', null, null],
    ['mauvais format', '10/03/2026', null, null],
    ['jour prononcé respecté', '2026-03-06', 'vendredi', '2026-03-06'],
    ['jour prononcé contredit', '2026-03-05', 'vendredi prochain', null],
    ['jour et mois respectés', '2026-03-12', 'd’ici le 12 mars', '2026-03-12'],
    ['jour et mois contredits', '2026-03-13', 'le 12 mars', null],
    ['1er du mois', '2026-04-01', 'le 1er avril', '2026-04-01'],
    ['accents et majuscules', '2026-08-03', 'Lundi 3 Août', '2026-08-03'],
    ['deux jours prononcés : pas de contrôle du jour', '2026-03-10', 'lundi ou mardi', '2026-03-10'],
  ])('%s', (_, date, text, expected) => {
    expect(checkDueDate(date, text, meeting)).toBe(expected);
  });

  test('une échéance retirée garde les mots prononcés', () => {
    const result = validate(oneTopic([item({ due_date: '2026-03-05', due_text: 'vendredi' })]));
    expect(result.topics[0]!.items[0]).toMatchObject({ dueDate: null, dueText: 'vendredi' });
    expect(result.counts.datesRemoved).toBe(1);
  });
});

describe('titre court', () => {
  test.each([
    ['Préparation du dossier client', 'Préparation du dossier client'],
    ['Un titre bien trop long qui dépasse les huit mots permis', null],
    ['Augmentation de 3 000 € accordée', null],
    ['Budget de 15k pour le salon', null],
    ['Révision du salaire de l’équipe', null],
    ['Retour après arrêt maladie', null],
    ['Point santé et organisation', null],
    ['   ', null],
  ])('%s', (raw, expected) => {
    expect(checkShortTitle(raw, [])).toBe(expected);
  });
});

describe('glossaire', () => {
  const glossary = [{ term: 'SLA', meaning: 'engagement de service', heardAs: ['est-ce elle a'] }];

  test('une forme mal entendue n’est jamais recopiée : elle devient le terme', () => {
    expect(applyGlossary('Revoir le Est-ce elle a du contrat', glossary)).toBe('Revoir le SLA du contrat');
    expect(applyGlossary('Une forteresse elle a tenu', glossary)).toBe('Une forteresse elle a tenu');
    const result = validate(oneTopic([item({ title: 'Signer le est-ce elle a' })], { title: 'Le est-ce elle a' }), glossary);
    expect(result.topics[0]).toMatchObject({ title: 'Le SLA', items: [{ title: 'Signer le SLA' }] });
  });

  test('un terme déjà connu, ou entendu autrement, n’est pas redemandé', () => {
    const result = validate(envelope({
      unknown_terms: [
        { term: 'sla', spoken_meaning: null, evidence: [1] },
        { term: 'Est-ce elle a', spoken_meaning: null, evidence: [1] },
        { term: 'PEDAN', spoken_meaning: null, evidence: [1] },
        { term: 'pedan', spoken_meaning: 'doublon', evidence: [2] },
      ],
    }), glossary);
    expect(result.unknownTerms).toEqual([{ term: 'PEDAN', spokenMeaning: null }]);
  });
});

describe('sujets, « Aussi abordé », écartés, voix', () => {
  test('sujets avec éléments d’abord, puis « Aussi abordé » en quinze mots au plus', () => {
    const long = Array.from({ length: 20 }, (_, i) => `mot${i}`).join(' ');
    const result = validate(envelope({
      also_discussed: [
        { title: 'Parking', note: long, evidence: [1] },
        { title: 'dossier', note: 'Doublon du sujet', evidence: [1] },
      ],
      topics: [{ title: 'Dossier', context: 'Situation.', evidence: [2], items: [item()] }],
    }));
    expect(result.topics.map((t) => t.title)).toEqual(['Dossier', 'Parking']);
    expect(result.topics[1]!.context.split(' ')).toHaveLength(15);
    expect(result.topics[1]!.items).toEqual([]);
    expect(result.counts).toMatchObject({ topics: 1, alsoDiscussed: 1, items: 1 });
  });

  test('deux sujets du même titre sont réunis', () => {
    const result = validate(envelope({
      topics: [
        { title: 'Dossier', context: 'A.', evidence: [1], items: [item()] },
        { title: 'DOSSIER ', context: 'B.', evidence: [2], items: [item({ kind: 'decision' })] },
      ],
    }));
    expect(result.topics).toHaveLength(1);
    expect(result.topics[0]).toMatchObject({ context: 'A.', evidence: [1, 2] });
    expect(result.topics[0]!.items).toHaveLength(2);
  });

  test('titres coupés à 120 caractères, à la fin d’un mot', () => {
    const title = 'Préparer '.repeat(30);
    const cut = firstItem(oneTopic([item({ title })]))!.title;
    expect(cut.length).toBeLessThanOrEqual(120);
    expect(cut.endsWith('Préparer…')).toBe(true);
    expect(truncate('court', 120)).toBe('court');
  });

  test('cinq écartés au plus', () => {
    const setAside = Array.from({ length: 7 }, (_, i) => ({ title: `Écarté ${i}`, evidence: [i], reason: 'vague' }));
    expect(validate(envelope({ set_aside: setAside })).setAside.map((s) => s.title)).toEqual(
      ['Écarté 0', 'Écarté 1', 'Écarté 2', 'Écarté 3', 'Écarté 4'],
    );
  });

  test('voix : une suggestion seulement pour une voix à associer, vers une personne de la liste', () => {
    const result = validate(envelope({
      speakers: [
        { label: 'Alix Vernet', person: 'P2', external_name: null, evidence: [0] },
        { label: 'B', person: 'P5', external_name: null, evidence: [1] },
        { label: 'Intervenant 2', person: 'P2', external_name: null, evidence: [3] },
        { label: 'Voix inconnue', person: 'P2', external_name: null, evidence: [1] },
        { label: 'Intervenant 2', person: null, external_name: 'Quelqu’un', evidence: [1] },
      ],
    }));
    expect(result.speakers).toEqual([{ label: 'Intervenant 2', userId: null, externalIdx: 0, evidence: [1] }]);
  });
});
