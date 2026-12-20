// npm run check : à lancer avant chaque commit. N'appelle jamais Mistral.
// Lance toutes les vérifications, même après un échec, puis donne le bilan.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const bin = (name) => `node_modules/.bin/${name}`;
const steps = [
  ['Types du serveur, des scripts et des tests', bin('tsc'), ['-p', 'tsconfig.json']],
  ["Types de l'interface", bin('ngc'), ['-p', 'web/tsconfig.json', '--noEmit']],
  ['Lint', bin('eslint'), ['.']],
  ['Tests : unitaires, accès sur PostgreSQL Docker, validation du JSON', bin('vitest'), ['run']],
  ['Empreintes des fichiers protégés', process.execPath, ['scripts/verifier-empreintes.mjs']],
];

const results = [];
for (const [name, command, args] of steps) {
  console.log(`\n▶ ${name}`);
  const { status } = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  results.push([name, status === 0]);
}

console.log('\nBilan');
for (const [name, ok] of results) console.log(`  ${ok ? 'OK    ' : 'ÉCHEC '} ${name}`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
