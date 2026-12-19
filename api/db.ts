// Accès à la base depuis l'API. Connexion en app_login, qui n'a aucun droit par lui-même :
// chaque requête passe par une des deux portes de Db, qui prend un rôle pour une transaction.
// Toujours SET LOCAL et set_config(..., true) : sinon le rôle et l'identité resteraient sur la
// connexion et serviraient à la personne suivante. La troisième porte est le worker, ailleurs.
import postgres, { type Sql, type TransactionSql } from 'postgres';

export type { Sql, TransactionSql };

const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function connect(url: string, applicationName: string): Sql {
  return postgres(url, {
    max: 10,
    onnotice: () => {},
    connection: { application_name: applicationName },
  });
}

export class Db {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
  }

  /** Toute route appelée par une personne. L'identité vient du cookie signé, jamais de la requête. */
  withUser<T>(userId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
    if (!USER_ID.test(userId)) {
      return Promise.reject(Object.assign(new Error('identifiant_invalide'), { code: 'identifiant_invalide' }));
    }
    return this.#sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_api`;
      await tx`SELECT set_config('app.user_id', ${userId}, true)`;
      return fn(tx);
    }) as Promise<T>;
  }

  /** Arrivée des réunions, et seulement là. */
  withIngest<T>(fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
    return this.#sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_ingest`;
      return fn(tx);
    }) as Promise<T>;
  }

  end(): Promise<void> {
    return this.#sql.end();
  }
}
