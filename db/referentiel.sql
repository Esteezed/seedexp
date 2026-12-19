-- Référentiel de la démo : organisations et utilisateurs, lus dans data/ à la création de la base.
-- Aucun rôle de l'application ne peut écrire ces tables : seul le superutilisateur le fait, ici,
-- au moment de créer la base. Les réunions, elles, arrivent toutes par POST /api/ingest/meetings.
-- Le dossier data/ est monté en lecture seule sur /seed/data dans le conteneur de la base.

INSERT INTO organization (id, name, sector)
SELECT o ->> 'id', o ->> 'name', o ->> 'sector'
FROM json_array_elements(pg_read_file('/seed/data/organizations.json')::json) AS o;

INSERT INTO app_user (id, org_id, name, title, email, role)
SELECT u ->> 'id', u ->> 'organization_id', u ->> 'name', u ->> 'title', u ->> 'email', u ->> 'role'
FROM json_array_elements(pg_read_file('/seed/data/users.json')::json) AS u;
