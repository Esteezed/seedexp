import { expect, test } from 'vitest';
import { matchSpeakers } from '../../api/ingest/speakers.ts';

const people = [
  { userId: 'u-1', name: 'Hugo Lemaire' },
  { userId: 'u-2', name: 'Inès Benali' },
  { externalIdx: 0, name: 'Bernard Collin' },
];

test('un nom présent une seule fois est rattaché, à un utilisateur ou à un externe', () => {
  expect(matchSpeakers(['Hugo Lemaire', 'Bernard Collin'], people)).toEqual([
    { label: 'Hugo Lemaire', userId: 'u-1', externalIdx: null, status: 'matched' },
    { label: 'Bernard Collin', userId: null, externalIdx: 0, status: 'matched' },
  ]);
});

test('aucune correspondance exacte : voix à associer', () => {
  const result = matchSpeakers(['Speaker 1', 'hugo lemaire', 'Hugo', 'Inès  Benali'], people);
  expect(result.map((r) => r.status)).toEqual(['to_associate', 'to_associate', 'to_associate', 'to_associate']);
  expect(result.every((r) => r.userId === null && r.externalIdx === null)).toBe(true);
});

test('homonymes : plusieurs correspondances, rien n’est attribué', () => {
  const twins = [...people, { userId: 'u-3', name: 'Hugo Lemaire' }];
  expect(matchSpeakers(['Hugo Lemaire'], twins)).toEqual([
    { label: 'Hugo Lemaire', userId: null, externalIdx: null, status: 'to_associate' },
  ]);
});

test('un externe qui porte le nom d’un utilisateur : rien n’est attribué', () => {
  const clash = [...people, { externalIdx: 1, name: 'Inès Benali' }];
  expect(matchSpeakers(['Inès Benali'], clash)[0]?.status).toBe('to_associate');
});
