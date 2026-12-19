// Empreintes des fichiers protégés.
// Sans dépendance : tourne juste après un clone, avant même npm install.
//
// Les fichiers protégés sont ceux que .claude/settings.json interdit à l'outil d'édition
// de l'agent (règles « Edit(...) » de la liste « deny »), sauf db/empreintes.txt lui-même.
// Ajouter une règle là, puis relancer npm run empreintes, étend donc la protection.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const FINGERPRINT_FILE = 'db/empreintes.txt';
const SETTINGS_FILE = '.claude/settings.json';
const PATTERN_LINE = '# protege: ';

const toPosix = (p) => p.split(sep).join('/');

/** Motifs protégés, sans la barre initiale, triés : « db/acces.sql », « eval/attendu/** ». */
export function protectedPatterns(root) {
  const settings = JSON.parse(readFileSync(join(root, SETTINGS_FILE), 'utf8'));
  const deny = settings?.permissions?.deny ?? [];
  const patterns = [];
  for (const rule of deny) {
    const match = /^Edit\(\/(.+)\)$/.exec(rule);
    if (!match || match[1] === FINGERPRINT_FILE) continue;
    const pattern = match[1];
    if (pattern.includes('*') && !/^[^*]+\/\*\*$/.test(pattern)) {
      throw new Error(`Motif non géré dans ${SETTINGS_FILE} : ${rule}. Seuls un fichier ou « dossier/** » sont acceptés.`);
    }
    patterns.push(pattern);
  }
  return [...new Set(patterns)].sort();
}

function listFilesRecursively(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursively(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** Fichiers couverts par un motif, en chemins relatifs avec des « / ». */
export function filesForPattern(root, pattern) {
  if (pattern.endsWith('/**')) {
    const dir = join(root, pattern.slice(0, -3));
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
    return listFilesRecursively(dir).map((f) => toPosix(relative(root, f))).sort();
  }
  const file = join(root, pattern);
  return existsSync(file) && statSync(file).isFile() ? [pattern] : [];
}

const sha256 = (root, file) => createHash('sha256').update(readFileSync(join(root, file))).digest('hex');

/** Contenu complet de db/empreintes.txt pour l'état actuel des fichiers. */
export function computeFingerprints(root) {
  const patterns = protectedPatterns(root);
  const lines = [
    '# Empreintes des fichiers protégés. Écrites par « npm run empreintes », jamais à la main.',
    ...patterns.map((p) => PATTERN_LINE + p),
  ];
  for (const pattern of patterns) {
    const files = filesForPattern(root, pattern);
    if (files.length === 0) throw new Error(`Aucun fichier ne correspond au motif protégé « ${pattern} ».`);
    for (const file of files) lines.push(`${sha256(root, file)}  ${file}`);
  }
  return lines.join('\n') + '\n';
}

/** Lit db/empreintes.txt : motifs enregistrés et empreinte de chaque fichier. */
export function parseFingerprints(text) {
  const patterns = [];
  const hashes = new Map();
  for (const line of text.split('\n')) {
    if (line.startsWith(PATTERN_LINE)) patterns.push(line.slice(PATTERN_LINE.length).trim());
    else if (line.startsWith('#') || line.trim() === '') continue;
    else {
      const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
      if (!match) throw new Error(`Ligne illisible dans ${FINGERPRINT_FILE} : ${line}`);
      hashes.set(match[2], match[1]);
    }
  }
  return { patterns: patterns.sort(), hashes };
}

/** Liste des écarts entre les fichiers et db/empreintes.txt. Vide si tout correspond. */
export function verifyFingerprints(root) {
  const path = join(root, FINGERPRINT_FILE);
  if (!existsSync(path)) {
    return [`${FINGERPRINT_FILE} manque. Seule la personne responsable le crée, avec « npm run empreintes ».`];
  }
  const recorded = parseFingerprints(readFileSync(path, 'utf8'));
  const problems = [];

  const current = protectedPatterns(root);
  if (current.join('\n') !== recorded.patterns.join('\n')) {
    problems.push(
      `Les fichiers protégés de ${SETTINGS_FILE} (${current.join(', ')}) ne sont pas ceux de ${FINGERPRINT_FILE} (${recorded.patterns.join(', ')}).`,
    );
  }

  const expected = new Set();
  for (const pattern of recorded.patterns) {
    for (const file of filesForPattern(root, pattern)) expected.add(file);
  }
  for (const [file, hash] of recorded.hashes) {
    if (!expected.has(file)) problems.push(`Fichier protégé disparu : ${file}`);
    else if (sha256(root, file) !== hash) problems.push(`Fichier protégé modifié : ${file}`);
  }
  for (const file of expected) {
    if (!recorded.hashes.has(file)) problems.push(`Fichier ajouté sans empreinte dans une zone protégée : ${file}`);
  }
  return problems;
}
