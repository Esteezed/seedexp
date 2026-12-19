// Accès à la base depuis l'API. Connexion en app_login, qui n'a aucun droit par lui-même :
// chaque requête passe par une porte qui prend un rôle pour la durée d'une transaction.
// Toujours SET LOCAL : sinon le rôle resterait sur la connexion et servirait à la requête suivante.
import postgres, { type Sql, type TransactionSql } from 'postgres';

export type { Sql, TransactionSql };

export function connect(url: string, applicationName: string): Sql {
  return postgres(url, {
    max: 10,
    onnotice: () => {},
    connection: { application_name: applicationName },
  });
}

/** Arrivée des réunions, et seulement là. Rôle app_ingest. */
export function withIngest<T>(sql: Sql, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`SET LOCAL ROLE app_ingest`;
    return fn(tx);
  }) as Promise<T>;
}
