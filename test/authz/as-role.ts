// Exécute une fonction sous un rôle, dans une transaction annulée à la fin.
// Volontairement indépendant du code de l'application : les tests d'accès vérifient la base,
// pas la façon dont l'API s'en sert.
import type { Sql, TransactionSql } from 'postgres';

/** Les deux rôles que app_login peut prendre. */
type LoginRole = 'app_api' | 'app_ingest';

class Rollback extends Error {}

async function inRolledBackTransaction<T>(sql: Sql, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  try {
    await sql.begin(async (tx) => {
      result = await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return result as T;
}

/** Depuis la connexion app_login : prend le rôle, et l'identité si elle est donnée. */
export function asRole<T>(
  login: Sql,
  role: LoginRole,
  userId: string | null,
  fn: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  return inRolledBackTransaction(login, async (tx) => {
    await tx.unsafe(`SET LOCAL ROLE ${role}`);
    if (userId !== null) await tx`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  });
}

/** Depuis une connexion déjà ouverte sous son propre rôle (le worker). */
export function asConnected<T>(sql: Sql, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return inRolledBackTransaction(sql, fn);
}

/** Code SQLSTATE de l'erreur levée par fn, ou null si elle réussit. */
export async function sqlErrorCode(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'sans_code';
  }
}
