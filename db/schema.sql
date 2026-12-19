-- Extension de db/acces.sql, appliquée juste après lui.
--
-- Règle : ce fichier n'ajoute aucune POLICY ni aucun GRANT sur une table de acces.sql
-- (test/authz/structure.test.ts le vérifie). Les règles se cumulent : une seule de trop ouvre tout.
-- Une table nouvelle a sa sécurité par ligne, sa règle bâtie sur les fonctions authz,
-- ses droits et son test (test/authz/new-tables.test.ts).

-- ---------------------------------------------------------------------------
-- Colonnes métier sur les tables de acces.sql. Les droits de table déjà accordés
-- par acces.sql s'y appliquent : rien n'est accordé ici.
-- ---------------------------------------------------------------------------

-- Secteur de l'organisation, donné au modèle comme contexte
ALTER TABLE organization ADD COLUMN sector text NOT NULL;

-- Ce qui arrive avec la réunion. Écrit une fois à l'arrivée : app_api ne peut modifier que short_title.
ALTER TABLE meeting
  ADD COLUMN started_at timestamptz NOT NULL,
  ADD COLUMN duration_minutes int NOT NULL CHECK (duration_minutes > 0),
  ADD COLUMN language text NOT NULL,
  ADD COLUMN source text NOT NULL CHECK (source IN ('assistant', 'import')),
  -- Personnes présentes sans compte : [{ "name", "company", "title" }]. Elles n'ont aucun accès.
  ADD COLUMN external_participants jsonb NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(external_participants) = 'array'),
  -- Empreinte du contenu reçu : la même réunion reçue deux fois ne crée rien,
  -- le même identifiant avec un autre contenu est refusé.
  ADD COLUMN ingest_hash text NOT NULL,
  ADD COLUMN received_at timestamptz NOT NULL DEFAULT now();

-- ---------------------------------------------------------------------------
-- Voix : un nom de locuteur de la transcription, rattaché ou non à une personne.
-- Rattachée à l'arrivée seulement si le nom correspond exactement à une seule personne
-- présente (utilisateur ou externe). Sinon, « voix à associer » par un humain.
-- Un nom n'ouvre jamais un accès : les accès viennent de meeting_access seulement.
-- ---------------------------------------------------------------------------
CREATE TABLE meeting_speaker (
  org_id text NOT NULL,
  meeting_id text NOT NULL,
  label text NOT NULL,          -- le nom tel que la transcription le donne
  user_id text,                 -- une personne avec un compte
  external_idx int,             -- ou sa position dans meeting.external_participants
  status text NOT NULL CHECK (status IN ('matched', 'to_associate')),
  PRIMARY KEY (meeting_id, label),
  FOREIGN KEY (org_id, meeting_id) REFERENCES meeting (org_id, id),
  FOREIGN KEY (org_id, user_id) REFERENCES app_user (org_id, id),
  CHECK (user_id IS NULL OR external_idx IS NULL),
  CHECK ((status = 'matched') = (user_id IS NOT NULL OR external_idx IS NOT NULL))
);
ALTER TABLE meeting_speaker ENABLE ROW LEVEL SECURITY;
CREATE POLICY r ON meeting_speaker FOR SELECT USING (authz.can_read_meeting(meeting_id));
GRANT SELECT ON meeting_speaker TO app_api, app_worker;
GRANT INSERT ON meeting_speaker TO app_ingest;

-- ---------------------------------------------------------------------------
-- File de jobs : une analyse demandée par ligne. Le worker la prend avec FOR UPDATE SKIP LOCKED.
-- Aucun contenu de réunion ici : identifiants, état, compteurs et code d'erreur.
-- ---------------------------------------------------------------------------
CREATE TABLE job (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id text NOT NULL,
  meeting_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  run_after timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  FOREIGN KEY (org_id, meeting_id) REFERENCES meeting (org_id, id)
);
CREATE INDEX job_active ON job (org_id, id) WHERE status IN ('pending', 'running');
ALTER TABLE job ENABLE ROW LEVEL SECURITY;
CREATE POLICY r ON job FOR SELECT USING (authz.can_read_meeting(meeting_id));
GRANT SELECT ON job TO app_api;
GRANT SELECT, INSERT ON job TO app_ingest;
GRANT SELECT, UPDATE ON job TO app_worker;

-- ---------------------------------------------------------------------------
-- Réponse brute du modèle, gardée pour ne jamais repayer le même appel.
-- Elle contient du contenu de réunion : seul le worker y a droit, app_api n'a aucun droit.
-- Sécurité par ligne activée sans aucune règle : personne d'autre ne voit une ligne.
-- ---------------------------------------------------------------------------
CREATE TABLE extraction (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id text NOT NULL,
  meeting_id text NOT NULL,
  job_id int NOT NULL REFERENCES job,
  input_hash text NOT NULL,     -- transcription, contexte, glossaire injecté, version du prompt, modèle
  model text NOT NULL,
  prompt_version text NOT NULL,
  raw_response text NOT NULL,
  tokens_in int,
  tokens_out int,
  duration_ms int,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, meeting_id) REFERENCES meeting (org_id, id)
);
ALTER TABLE extraction ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON extraction TO app_worker;
