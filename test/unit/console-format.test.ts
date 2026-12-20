// Les chiffres de la console de l'opérateur, sans navigateur.
import { expect, test } from 'vitest';
import { costEur } from '../../api/ops/usage.ts';
import { ago, euros, eurosColumn, hoursMinutes, percent, seconds, tokens } from '../../web/src/app/console/console-format.ts';

const plain = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ');

test('un coût de quelques millièmes reste lisible', () => {
  expect(plain(euros(0))).toBe('0 €');
  expect(plain(euros(6.1827))).toBe('6,18 €');
  expect(plain(euros(0.0169))).toBe('0,017 €');
  expect(plain(euros(0.00138))).toBe('0,0014 €');
});

test('dans une colonne, les coûts ont tous cinq décimales, pour s’aligner', () => {
  expect(plain(eurosColumn(0.00099))).toBe('0,00099 €');
  expect(plain(eurosColumn(0.001))).toBe('0,00100 €');
  expect(plain(eurosColumn(0.0169))).toBe('0,01690 €');
});

test('les tokens : en entier, puis en milliers', () => {
  expect(plain(tokens(3640))).toBe('3 640');
  expect(plain(tokens(65738))).toBe('65,7 k');
});

test('les durées', () => {
  expect(plain(seconds(8118))).toBe('8,1 s');
  expect(plain(seconds(65_000))).toBe('1 min 05 s');
  expect(plain(hoursMinutes(164))).toBe('2 h 44');
  expect(plain(hoursMinutes(45))).toBe('45 min');
  expect(plain(ago('2026-12-20T10:00:00Z', Date.parse('2026-12-20T10:00:02Z')))).toBe('il y a 2 s');
  expect(plain(ago('2026-12-20T10:00:00Z', Date.parse('2026-12-20T10:03:00Z')))).toBe('il y a 3 min');
  expect(plain(percent(85))).toBe('85 %');
});

test('le coût d’un appel : prix du modèle, tokens lus et écrits', () => {
  expect(costEur('mistral-small-2603', 1_000_000, 0)).toBeCloseTo(0.1275, 6);
  expect(costEur('mistral-small-2603', 0, 1_000_000)).toBeCloseTo(0.51, 6);
  // Un modèle sans prix connu, ou des tokens inconnus : pas de coût inventé
  expect(costEur('un-autre-modele', 1000, 1000)).toBeNull();
  expect(costEur('mistral-small-2603', null, 1000)).toBeNull();
  expect(costEur(null, 1000, 1000)).toBeNull();
});
