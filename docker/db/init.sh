#!/bin/sh
# Création de la base, au premier démarrage seulement (volume vide).
# Seul moment où le superutilisateur sert : ensuite, l'API se connecte en app_login,
# le worker en app_worker. Même ordre que la base de test (test/setup/postgres.ts).
set -eu

run() {
  psql -v ON_ERROR_STOP=1 --single-transaction --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" "$@"
}

run -f /schema/acces.sql
run -f /schema/schema.sql
run -f /schema/referentiel.sql

# Mots de passe des deux connexions, depuis l'environnement
run -v login_password="$APP_LOGIN_PASSWORD" -v worker_password="$APP_WORKER_PASSWORD" <<'SQL'
ALTER ROLE app_login PASSWORD :'login_password';
ALTER ROLE app_worker PASSWORD :'worker_password';
SQL
