// Partie de npm run check : échoue si un fichier protégé a changé ou si db/empreintes.txt manque.
import { fileURLToPath } from 'node:url';
import { verifyFingerprints } from './fingerprints.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const problems = verifyFingerprints(root);
if (problems.length > 0) {
  for (const p of problems) console.error(`Empreintes : ${p}`);
  process.exit(1);
}
console.log('Empreintes : fichiers protégés inchangés.');
