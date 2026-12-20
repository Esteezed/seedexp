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

-- Sujet. Un sujet sans élément est une ligne de « Aussi abordé » : son contexte est le fait utile.
-- Origine par défaut « manual » : une ligne non marquée est protégée de toute nouvelle
-- extraction (règle 8). Le worker écrit lui-même « ai » sur ce qu'il produit.
ALTER TABLE topic
  ADD COLUMN position int NOT NULL DEFAULT 0,
  ADD COLUMN origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('ai', 'manual')),
  -- Lignes de la transcription citées par le contexte. Le texte est relu dans turn, jamais stocké.
  ADD COLUMN evidence int[] NOT NULL DEFAULT '{}',
  -- La personne qui a créé le sujet (« Ajouts des participants »), posée par la base
  ADD COLUMN created_by text REFERENCES app_user (id);

-- Élément : une action ou une décision. Les personnes sont des identifiants de la même
-- organisation (clés composites), jamais des noms (règle 9).
ALTER TABLE item
  -- La valeur par défaut ne sert qu'aux insertions qui ne la précisent pas ; l'API et le worker la donnent toujours
  ADD COLUMN kind text NOT NULL DEFAULT 'action' CHECK (kind IN ('action', 'decision')),
  -- Rejeter est un changement d'état, jamais un DELETE
  ADD COLUMN state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed', 'to_clarify', 'rejected')),
  ADD COLUMN position int NOT NULL DEFAULT 0,
  ADD COLUMN owner_id text,
  -- « À clarifier » : les personnes possibles, à départager par un humain
  ADD COLUMN owner_candidates text[] NOT NULL DEFAULT '{}',
  -- Responsable qui n'a pas de compte (externe, ou nom non reconnu)
  ADD COLUMN owner_label text,
  ADD COLUMN due_text text,     -- les mots prononcés
  ADD COLUMN due_date date,
  -- « Fait » : coché à la main, jamais par le modèle (règle 5)
  ADD COLUMN done_at timestamptz,
  ADD COLUMN done_by text,
  ADD COLUMN origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('ai', 'manual')),
  ADD COLUMN created_by text,   -- la personne qui a ajouté la ligne à la main
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT item_owner_fk FOREIGN KEY (org_id, owner_id) REFERENCES app_user (org_id, id),
  ADD CONSTRAINT item_done_by_fk FOREIGN KEY (org_id, done_by) REFERENCES app_user (org_id, id),
  ADD CONSTRAINT item_created_by_fk FOREIGN KEY (org_id, created_by) REFERENCES app_user (org_id, id),
  ADD CONSTRAINT item_done_check CHECK ((done_at IS NULL) = (done_by IS NULL)),
  ADD CONSTRAINT item_done_action CHECK (done_at IS NULL OR kind = 'action');

-- Partage d'une ligne : qui l'a partagée et quand, pour l'onglet « Partagé avec moi ».
ALTER TABLE item_share
  ADD COLUMN shared_by text NOT NULL,
  ADD COLUMN shared_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT item_share_by_fk FOREIGN KEY (org_id, shared_by) REFERENCES app_user (org_id, id);

-- L'auteur d'un partage est la personne connectée, quoi que dise la requête.
-- Sans identité (préparation de la base), la valeur fournie est gardée.
CREATE FUNCTION authz.stamp_share() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.shared_by := coalesce(authz.uid(), NEW.shared_by);
  NEW.shared_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER stamp BEFORE INSERT ON item_share FOR EACH ROW EXECUTE FUNCTION authz.stamp_share();

-- Une ligne ou un sujet ajouté par une personne est signé par la base : son auteur est la
-- personne connectée et son origine « manual », quoi que dise la requête. C'est ce qui le
-- protège ensuite de toute nouvelle extraction (règle 8). Sans identité (worker, préparation
-- de la base), les valeurs fournies sont gardées et contrôlées plus bas.
CREATE FUNCTION authz.stamp_creator() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF authz.uid() IS NOT NULL THEN
    NEW.created_by := authz.uid();
    NEW.origin := 'manual';
    -- Une ligne ajoutée n'arrive ni corrigée ni cochée « Fait »
    IF TG_TABLE_NAME = 'item' THEN
      NEW.corrected_by := NULL;
      NEW.corrected_at := NULL;
      NEW.done_at := NULL;
      NEW.done_by := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- « Corrigé par Inès Benali, le 12 octobre » : la dernière personne qui a changé le contenu
-- d'une ligne (texte, type, état, responsable, échéance). Cocher « Fait » n'est pas une
-- correction. Posé par la base, comme l'auteur et la personne qui coche « Fait » : une
-- signature envoyée dans la requête est ignorée.
ALTER TABLE item
  ADD COLUMN corrected_by text,
  ADD COLUMN corrected_at timestamptz,
  ADD CONSTRAINT item_corrected_by_fk FOREIGN KEY (org_id, corrected_by) REFERENCES app_user (org_id, id);

CREATE FUNCTION authz.stamp_update() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF authz.uid() IS NULL THEN RETURN NEW; END IF;
  NEW.created_by := OLD.created_by;
  NEW.created_at := OLD.created_at;
  NEW.origin := OLD.origin;
  NEW.done_at := CASE WHEN NEW.done_at IS NULL THEN NULL WHEN OLD.done_at IS NULL THEN now() ELSE OLD.done_at END;
  NEW.done_by := CASE WHEN NEW.done_at IS NULL THEN NULL WHEN OLD.done_at IS NULL THEN authz.uid() ELSE OLD.done_by END;
  IF (NEW.title, NEW.kind, NEW.state, NEW.owner_id, NEW.owner_candidates, NEW.owner_label, NEW.due_text, NEW.due_date)
     IS DISTINCT FROM
     (OLD.title, OLD.kind, OLD.state, OLD.owner_id, OLD.owner_candidates, OLD.owner_label, OLD.due_text, OLD.due_date) THEN
    NEW.corrected_by := authz.uid();
    NEW.corrected_at := now();
  ELSE
    NEW.corrected_by := OLD.corrected_by;
    NEW.corrected_at := OLD.corrected_at;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stamp BEFORE INSERT ON item FOR EACH ROW EXECUTE FUNCTION authz.stamp_creator();
CREATE TRIGGER stamp BEFORE INSERT ON topic FOR EACH ROW EXECUTE FUNCTION authz.stamp_creator();
CREATE TRIGGER stamp_update BEFORE UPDATE ON item FOR EACH ROW EXECUTE FUNCTION authz.stamp_update();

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
  -- external : une personne externe sans compte, notée par un participant
  status text NOT NULL CHECK (status IN ('matched', 'to_associate', 'external')),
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

-- Une personne présente associe une voix (étape 6), et seulement à une personne qui a déjà accès
-- à la réunion, partage compris (m-012 : la voix 2 peut être Julien Carpentier, à qui l'appel
-- est partagé). Un nom de locuteur n'ouvre jamais un accès, il dit seulement qui parle.
-- Comme les autres fonctions de règle, elle ne renseigne que sur une réunion que l'on lit déjà.
CREATE FUNCTION authz.user_has_access(m text, u text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT authz.can_read_meeting(m) AND EXISTS (SELECT 1 FROM meeting_access WHERE meeting_id = m AND user_id = u)
$$;
CREATE POLICY w ON meeting_speaker FOR UPDATE USING (authz.can_write_meeting(meeting_id))
  WITH CHECK (authz.can_write_meeting(meeting_id) AND (user_id IS NULL OR authz.user_has_access(meeting_id, user_id)));
GRANT UPDATE (user_id, external_idx, status) ON meeting_speaker TO app_api;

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
  -- Étape réelle affichée par l'interface : analyse (appel au modèle), puis vérification
  stage text CHECK (stage IN ('analysis', 'validation')),
  -- Ce qui a servi : modèle, version du prompt, et d'où vient la réponse
  -- (mistral : appel payant ; replay : réponse enregistrée ; stored : réponse déjà gardée en base)
  model text,
  -- Le raisonnement envoyé avec l'appel (NULL : le modèle garde son réglage par défaut)
  reasoning_effort text CHECK (reasoning_effort IN ('none', 'low', 'medium', 'high')),
  prompt_version text,
  response_source text CHECK (response_source IN ('mistral', 'replay', 'stored')),
  tokens_in int,
  tokens_out int,
  duration_ms int,
  -- Qualité mesurée par le worker, pour les réunions qui ont un corrigé (eval/attendu/) :
  -- des compteurs seulement, lus par la console de l'opérateur pour comparer les modèles
  eval_found int,
  eval_missed int,
  eval_extra int,
  eval_dues_ok int,
  eval_dues_total int,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  FOREIGN KEY (org_id, meeting_id) REFERENCES meeting (org_id, id),
  CHECK ((status = 'running') = (locked_at IS NOT NULL))
);
CREATE INDEX job_active ON job (org_id, id) WHERE status IN ('pending', 'running');
-- Pour une réunion, une seule analyse demandée ou en cours : deux « Réessayer » simultanés
-- n'en créent qu'une
CREATE UNIQUE INDEX job_one_active_per_meeting ON job (meeting_id) WHERE status IN ('pending', 'running');
-- Dans une organisation, une seule analyse à la fois, dans l'ordre d'arrivée
CREATE UNIQUE INDEX job_one_running ON job (org_id) WHERE status = 'running';
ALTER TABLE job ENABLE ROW LEVEL SECURITY;
CREATE POLICY r ON job FOR SELECT USING (authz.can_read_meeting(meeting_id));
GRANT SELECT ON job TO app_api;
-- « Réessayer » (étape 6) : une personne présente demande une analyse si aucune ne tourne.
-- Seulement la réunion et son organisation : l'état et les compteurs sont ceux de la base.
CREATE FUNCTION authz.analysis_active(m text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT authz.can_read_meeting(m) AND EXISTS (SELECT 1 FROM job WHERE meeting_id = m AND status IN ('pending', 'running'))
$$;
CREATE POLICY c ON job FOR INSERT
  WITH CHECK (authz.can_write_meeting(meeting_id) AND NOT authz.analysis_active(meeting_id));
GRANT INSERT (org_id, meeting_id) ON job TO app_api;
GRANT SELECT, INSERT ON job TO app_ingest;
GRANT SELECT, UPDATE ON job TO app_worker;
-- « Relancer l'analyse » de la console de l'opérateur (démo) : le worker demande une nouvelle
-- analyse de chaque réunion. Seulement la réunion et son organisation, comme « Réessayer ».
GRANT INSERT (org_id, meeting_id) ON job TO app_worker;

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

-- ---------------------------------------------------------------------------
-- « Écartés » : engagements trop vagues, conditionnels ou retirés, cinq au plus par réunion.
-- Proposés par l'extraction, remplacés à chaque nouvelle extraction. Jamais dans l'accueil.
-- ---------------------------------------------------------------------------
CREATE TABLE set_aside (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id text NOT NULL,
  meeting_id text NOT NULL,
  position int NOT NULL,
  title text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('vague', 'conditional', 'withdrawn')),
  evidence int[] NOT NULL CHECK (cardinality(evidence) > 0),  -- pas de preuve, pas d'élément (règle 7)
  -- « Garder » : la ligne créée par un participant à partir de cet engagement
  kept_item_id int,
  FOREIGN KEY (org_id, meeting_id) REFERENCES meeting (org_id, id),
  FOREIGN KEY (org_id, kept_item_id) REFERENCES item (org_id, id)
);
ALTER TABLE set_aside ENABLE ROW LEVEL SECURITY;
CREATE POLICY r ON set_aside FOR SELECT USING (authz.can_read_meeting(meeting_id));
GRANT SELECT ON set_aside TO app_api;
-- Une personne présente le garde, vers une ligne de la même réunion ; le reste ne change pas
CREATE POLICY w ON set_aside FOR UPDATE USING (authz.can_write_meeting(meeting_id))
  WITH CHECK (authz.can_write_meeting(meeting_id) AND (kept_item_id IS NULL OR authz.item_meeting(kept_item_id) = meeting_id));
GRANT UPDATE (kept_item_id) ON set_aside TO app_api;
GRANT SELECT, INSERT, DELETE ON set_aside TO app_worker;

-- ---------------------------------------------------------------------------
-- Suggestion du modèle pour une voix à associer. Ce n'est qu'une suggestion : un humain
-- la confirme, et seule la confirmation change meeting_speaker. Le worker ne touche pas aux voix.
-- ---------------------------------------------------------------------------
CREATE TABLE speaker_suggestion (
  org_id text NOT NULL,
  meeting_id text NOT NULL,
  label text NOT NULL,
  user_id text,
  external_idx int,
  evidence int[] NOT NULL CHECK (cardinality(evidence) > 0),
  PRIMARY KEY (meeting_id, label),
  FOREIGN KEY (meeting_id, label) REFERENCES meeting_speaker (meeting_id, label),
  FOREIGN KEY (org_id, meeting_id) REFERENCES meeting (org_id, id),
  FOREIGN KEY (org_id, user_id) REFERENCES app_user (org_id, id),
  CHECK ((user_id IS NULL) <> (external_idx IS NULL))
);
ALTER TABLE speaker_suggestion ENABLE ROW LEVEL SECURITY;
CREATE POLICY r ON speaker_suggestion FOR SELECT USING (authz.can_read_meeting(meeting_id));
GRANT SELECT ON speaker_suggestion TO app_api;
GRANT SELECT, INSERT, DELETE ON speaker_suggestion TO app_worker;

-- ---------------------------------------------------------------------------
-- Règles 5 et 8 tenues par la base : ce que le worker ne peut pas faire, même par erreur.
-- Le schéma worker n'est ouvert qu'à app_worker (le schéma authz, lui, lui reste fermé).
-- ---------------------------------------------------------------------------
CREATE SCHEMA worker;
GRANT USAGE ON SCHEMA worker TO app_worker;

-- Une ligne est libre si aucune personne ne l'a ajoutée, corrigée ou cochée, et si elle n'est
-- ni partagée ni reliée à une autre. Seule une ligne libre peut être remplacée par une nouvelle
-- extraction. Le worker ne lit pas les partages : cette fonction ne lui en dit que cela.
-- Réservée au worker : pour app_api, elle révélerait qu'une ligne est partagée.
CREATE FUNCTION worker.item_is_free(i int) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM item WHERE id = i AND created_by IS NULL AND updated_by IS NULL AND done_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM item_share WHERE item_id = i)
     AND NOT EXISTS (SELECT 1 FROM replacement WHERE old_item_id = i OR new_item_id = i) $$;
REVOKE EXECUTE ON FUNCTION worker.item_is_free(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION worker.item_is_free(int) TO app_worker;

-- Garde-fous, déclenchés pour app_worker seulement (les droits des personnes ne changent pas).
-- Ils s'exécutent après la signature (« stamp ») et l'historique (« track ») : ordre alphabétique.
CREATE FUNCTION worker.guard_item() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user <> 'app_worker' THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP <> 'INSERT' AND NOT worker.item_is_free(OLD.id) THEN
    RAISE EXCEPTION 'ligne protegee' USING ERRCODE = '42501';
  END IF;
  -- Le modèle propose : il ne coche pas « Fait » et ne signe au nom de personne (règle 5)
  IF TG_OP <> 'DELETE' AND (NEW.done_at IS NOT NULL OR NEW.done_by IS NOT NULL OR NEW.created_by IS NOT NULL
      OR NEW.corrected_by IS NOT NULL OR NEW.corrected_at IS NOT NULL) THEN
    RAISE EXCEPTION 'decision humaine' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER worker_guard BEFORE INSERT OR UPDATE OR DELETE ON item
  FOR EACH ROW EXECUTE FUNCTION worker.guard_item();

-- Citation et note suivent leur ligne
CREATE FUNCTION worker.guard_item_part() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user <> 'app_worker' THEN RETURN coalesce(NEW, OLD); END IF;
  IF (TG_OP <> 'INSERT' AND NOT worker.item_is_free(OLD.item_id))
     OR (TG_OP <> 'DELETE' AND NOT worker.item_is_free(NEW.item_id)) THEN
    RAISE EXCEPTION 'ligne protegee' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER worker_guard BEFORE INSERT OR UPDATE OR DELETE ON item_evidence
  FOR EACH ROW EXECUTE FUNCTION worker.guard_item_part();
CREATE TRIGGER worker_guard BEFORE INSERT OR UPDATE OR DELETE ON item_note
  FOR EACH ROW EXECUTE FUNCTION worker.guard_item_part();

-- Un sujet créé ou corrigé par une personne reste tel quel
CREATE FUNCTION worker.guard_topic() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user <> 'app_worker' THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP <> 'INSERT' AND (OLD.created_by IS NOT NULL OR OLD.updated_by IS NOT NULL) THEN
    RAISE EXCEPTION 'sujet protege' USING ERRCODE = '42501';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.created_by IS NOT NULL THEN
    RAISE EXCEPTION 'decision humaine' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER worker_guard BEFORE INSERT OR UPDATE OR DELETE ON topic
  FOR EACH ROW EXECUTE FUNCTION worker.guard_topic();

-- Recherche par mots de l'Accueil : sans majuscules ni accents, et l'apostrophe typographique
-- vaut l'apostrophe droite, pour que « theo » trouve « Théo » et « l'atelier » « l’atelier ».
-- Aucune table lue : ce qui est cherché reste filtré par les règles de la requête qui l'appelle.
CREATE FUNCTION search_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(lower(t), 'àâäáãçéèêëîïíôöóùûüúÿœæ’', 'aaaaaceeeeiiiooouuuuyoa''') $$;
