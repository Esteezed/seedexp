// Lecture de la configuration depuis l'environnement, validée par Zod.
// En cas d'erreur, le log ne donne que le nom des variables en cause, jamais leur valeur.
import type { z } from 'zod';
import { log } from './log.ts';

export function readEnv<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))].join(',');
    log.error({ event: 'configuration_invalide', code: names });
    process.exit(1);
  }
  return result.data;
}
