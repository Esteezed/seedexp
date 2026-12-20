// Bibliothèque des empreintes, sur une copie temporaire : jamais sur db/empreintes.txt.
import { cpSync, mkdtempSync, rmSync, writeFileSync, appendFileSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { computeFingerprints, protectedPatterns, verifyFingerprints } from '../../scripts/fingerprints.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
let dir: string;

const verify = () => verifyFingerprints(dir);
const seal = () => writeFileSync(join(dir, 'db/empreintes.txt'), computeFingerprints(dir));

// La copie suit settings.json : chaque zone protégée du dépôt y est recopiée
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'empreintes-'));
  cpSync(join(repo, '.claude/settings.json'), join(dir, '.claude/settings.json'));
  for (const pattern of protectedPatterns(repo)) {
    const path = pattern.endsWith('/**') ? pattern.slice(0, -3) : pattern;
    cpSync(join(repo, path), join(dir, path), { recursive: true });
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('sans db/empreintes.txt, la vérification échoue', () => {
  expect(verify()).toEqual([expect.stringContaining('db/empreintes.txt manque')]);
});

test('juste après « npm run empreintes », tout correspond', () => {
  seal();
  expect(verify()).toEqual([]);
});

test('un fichier protégé modifié, ajouté ou supprimé est signalé', () => {
  seal();
  appendFileSync(join(dir, 'db/acces.sql'), '\nGRANT ALL ON ALL TABLES IN SCHEMA public TO app_api;\n');
  writeFileSync(join(dir, 'eval/attendu/m-999.json'), '[]');
  unlinkSync(join(dir, 'eval/attendu/m-010.json'));
  expect(verify().sort()).toEqual([
    'Fichier ajouté sans empreinte dans une zone protégée : eval/attendu/m-999.json',
    'Fichier protégé disparu : eval/attendu/m-010.json',
    'Fichier protégé modifié : db/acces.sql',
  ]);
});

test('une protection ajoutée ou retirée dans settings.json demande de relancer les empreintes', () => {
  seal();
  const settingsPath = join(dir, '.claude/settings.json');
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
  settings.permissions.deny = settings.permissions.deny.filter((r: string) => r !== 'Edit(/eval/attendu/**)');
  writeFileSync(settingsPath, JSON.stringify(settings));
  expect(verify()).toEqual([expect.stringContaining('ne sont pas ceux de db/empreintes.txt')]);
});

test('test/authz est couvert dès que settings.json le protège', () => {
  const settingsPath = join(dir, '.claude/settings.json');
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
  if (!settings.permissions.deny.includes('Edit(/test/authz/**)')) settings.permissions.deny.push('Edit(/test/authz/**)');
  writeFileSync(settingsPath, JSON.stringify(settings));
  cpSync(join(repo, 'test/authz'), join(dir, 'test/authz'), { recursive: true });
  seal();
  expect(readFileSync(join(dir, 'db/empreintes.txt'), 'utf8')).toContain('test/authz/structure.test.ts');
  appendFileSync(join(dir, 'test/authz/structure.test.ts'), '\n// test.skip\n');
  expect(verify()).toEqual(['Fichier protégé modifié : test/authz/structure.test.ts']);
});
