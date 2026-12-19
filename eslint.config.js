import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['dist/', '.angular/', 'node_modules/', 'docs/'] },
  tseslint.configs.recommended,
  {
    // Règle 10 : aucun contenu de réunion dans les logs. Tout passe par shared/log.ts.
    files: ['api/**/*.ts', 'worker/**/*.ts', 'shared/**/*.ts', 'web/**/*.ts'],
    rules: { 'no-console': 'error' },
  },
);
