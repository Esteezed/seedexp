// npm run empreintes : réservé à la personne responsable du projet.
// Écrit db/empreintes.txt à partir de l'état actuel des fichiers protégés.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeFingerprints, FINGERPRINT_FILE } from './fingerprints.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const content = computeFingerprints(root);
writeFileSync(join(root, FINGERPRINT_FILE), content);
const count = content.split('\n').filter((l) => /^[0-9a-f]{64} /.test(l)).length;
console.log(`${FINGERPRINT_FILE} écrit : ${count} fichiers protégés.`);
