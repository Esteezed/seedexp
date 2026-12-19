// Mise en forme de l'interface, sans navigateur.
import { expect, test } from 'vitest';
import { firstName, groupBy, initials, longDate } from '../../web/src/app/shared/format.ts';

test('initiales du bouton « Changer d’utilisateur »', () => {
  expect(initials('Hugo Lemaire')).toBe('HL');
  expect(initials('Marie-Claire de la Tour')).toBe('MT');
  expect(initials('  Inès  ')).toBe('I');
  expect(initials('élodie roux')).toBe('ÉR');
  expect(initials('')).toBe('?');
});

test('prénom de « Bonjour Hugo »', () => {
  expect(firstName('Hugo Lemaire')).toBe('Hugo');
  expect(firstName(' Inès Benali ')).toBe('Inès');
});

test('date de démo de l’en-tête, sans décalage de fuseau', () => {
  expect(longDate('2026-11-13')).toBe('Vendredi 13 novembre 2026');
  expect(longDate('2026-01-01')).toBe('Jeudi 1 janvier 2026');
});

test('regroupement par organisation, dans l’ordre reçu', () => {
  const people = [
    { name: 'B', org: 'Cabinet' },
    { name: 'A', org: 'Cabinet' },
    { name: 'C', org: 'Mutuelle' },
  ];
  expect(groupBy(people, (p) => p.org)).toEqual([
    { key: 'Cabinet', items: [people[0], people[1]] },
    { key: 'Mutuelle', items: [people[2]] },
  ]);
});
