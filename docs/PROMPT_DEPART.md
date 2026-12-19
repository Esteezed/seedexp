# Prompt de départ

Tu vas construire cette application avec moi. Lis ce document, `CLAUDE.md`, `db/acces.sql`, puis dans `data/` le README, les trois fichiers JSON et la transcription m-001, qui suffit pour comprendre le format. Ne lis pas m-004 en entier (1 142 prises de parole), passe par un script. Ensuite, pose-moi tes questions bloquantes, propose le plan de l'étape 1, et attends mon accord avant de coder.

## 1. Le but

**Après une réunion, n'importe quel participant retrouve en moins d'une minute ce qui a été tranché, qui doit faire quoi, et pourquoi, même trois semaines plus tard.**

Ce que l'application fait : elle lit la transcription, propose une synthèse par sujet avec les décisions et les actions sous chaque contexte, laisse les participants corriger, puis partager avec un collègue.

**Où est le curseur.** L'application produit le compte rendu (CR) d'une réunion et le garde juste. Une information a sa place ici si elle dit ce que cette réunion a produit. Si elle dit où en est le projet, sa place est dans un outil en aval.

- **La transcription** dit ce qui a été prononcé. Personne ne la modifie.
- **Le CR** dit ce que les participants en retiennent. Ils ont toujours le dernier mot sur l'IA.
- **Une mention** signale ce qui a changé depuis. Elle s'ajoute à côté, elle ne réécrit jamais le CR.

Ce qu'elle n'est pas : un outil de gestion de projet, un CRM, ni un assistant à qui l'on pose des questions sur l'historique.

## 2. Le périmètre

Deux pages et une fenêtre :

1. **Réunion** : la synthèse par sujet. Pour chaque sujet, le contexte, puis en dessous les décisions et les actions. Un clic sur un élément montre la citation et la situe dans la transcription. On corrige, rejette ou ajoute à la main. Rien n'est à valider : la page est utilisable dès la fin de l'analyse.
2. **Accueil**, avec trois onglets et une recherche par mots commune :
   - « Réunions » : celles auxquelles j'ai accès, la plus récente d'abord, 20 par page. Chacune montre son titre d'origine, son titre court et ses sujets.
   - « Mes actions » : toutes réunions confondues. Chaque ligne affiche toujours son sujet et son contexte, jamais une action seule. Une case « Fait », cochée à la main, rien de plus.
   - « Partagé avec moi » : les lignes reçues d'un collègue, avec son nom et la date. C'est une ligne, pas une réunion : ni titre de réunion, ni transcription.
3. **Partage** : une fenêtre ouverte depuis la page Réunion, après avoir coché une ou plusieurs lignes (détail au point 4).

**Tout se rattache à une réunion.** La relier à un projet, un client ou une opportunité est le rôle des outils en aval (Salesforce, Azure DevOps). Nous leur devons seulement des identifiants stables pour la réunion et pour chaque élément.

**Un seul lien entre réunions** : une décision qui en modifie une autre. Le CR d'origine garde son texte, non barré, avec une mention « Modifiée depuis, le 19 octobre » et un lien vers la nouvelle ligne. Un participant fait le lien à la main.

Hors périmètre : regroupement par projet ou dossier, suivi d'avancement, upload audio, notifications, envoi réel d'e-mails (l'option est visible, l'envoi simulé), partage avec des personnes externes, connecteurs (Salesforce, Azure DevOps, Slack), RAG et recherche vectorielle, chat, fine-tuning, partage entre organisations, vraie authentification, déploiement en ligne.

## 3. La stack

- TypeScript partout. API NestJS avec l'adaptateur Fastify. Interface Angular (standalone, signals).
- PostgreSQL, SQL écrit à la main avec la bibliothèque `postgres` (Postgres.js). Pas d'ORM : la sécurité par ligne s'écrit en SQL, une couche de plus la masquerait.
- File de jobs dans une table PostgreSQL (`FOR UPDATE SKIP LOCKED`), worker dans un processus séparé.
- Mistral, modèle `mistral-small-2603`, derrière une interface `Extractor`. Vérifie le nom du modèle et les options dans la documentation officielle avant de coder.
- Dépendances prévues en plus : Angular CDK, Zod, la gestion des cookies de Fastify, le client officiel de Mistral, un lanceur de tests et un linter. La liste exacte fait partie du plan de l'étape 1. Ensuite, rien ne s'ajoute sans mon accord.
- Lancement : `docker compose up --build`, avec quatre services (base, API, worker, web) et chargement automatique des données.

## 4. Les accès

`db/acces.sql` contient les tables et les règles. Elles ont été testées avec le jeu de données (PGlite) ; rejoue les tests sur le PostgreSQL de Docker. Tu étends ce schéma dans `db/schema.sql` : colonnes métier, voix associées, jobs, extractions. Tu ne changes pas ses règles, et tu n'ajoutes ni règle ni droit sur ses tables : les règles se cumulent, une seule de trop ouvrirait tout. Deux tests le vérifient : toutes les tables de `public` ont la sécurité par ligne activée, et la liste des règles et des droits sur les tables de `acces.sql` est exactement celle du fichier. La réponse brute du modèle contient du contenu de réunion : `app_api` n'a pas le droit de la lire.

Une réunion contient des sujets (`topic`), un sujet contient des éléments (`item`), un élément a des citations (`item_evidence`).

| Droit | Propriétaire | Participant | Partage de la réunion | Partage d'un élément |
|---|---|---|---|---|
| Lire la réunion et la transcription | oui | oui | oui | non |
| Lire l'élément | oui | oui | oui | oui |
| Lire la citation, le sujet et son contexte | oui | oui | oui | seulement si la case est cochée au partage |
| Corriger, ajouter, rejeter, partager des lignes | oui | oui | non | non |
| Partager tout le CR, en lecture seule | oui | non | non | non |

- Un élément partagé seul n'affiche jamais le titre de la réunion d'origine. « Entretien RH » suivi d'un nom est déjà une fuite.
- **Qui suis-je ?** Le sélecteur envoie le choix au serveur une seule fois. Le serveur le garde dans un cookie signé (le navigateur ne peut pas le falsifier) et `httpOnly` (le JavaScript de la page ne peut pas le lire). Ensuite, l'API lit l'utilisateur dans ce cookie, jamais dans une URL, un en-tête ou un corps de requête.
- **Le propriétaire** est le champ `owner_id` de la réunion. Il arrive avec la réunion, l'application ne le choisit pas et ne le change pas. Dans les données, c'est toujours un participant. Il a deux droits de plus : partager tout le CR et voir un partage bloqué.
- **Quatre rôles, créés dans `acces.sql`.** Le mot de passe des deux connexions est posé au démarrage, depuis l'environnement.

| Rôle | Utilisé par | Ce qu'il peut faire |
|---|---|---|
| `app_login` | Connexion de l'API | Rien par lui-même. Il prend un des deux rôles suivants pour la durée d'une transaction, donc une requête oubliée échoue au lieu de tout montrer |
| `app_api` | Routes des utilisateurs, par `withUser` | Ce que les règles autorisent à la personne |
| `app_ingest` | Arrivée des réunions, par `withIngest` | Ajouter une réunion, ses accès et sa transcription. Rien modifier, ni relire une transcription |
| `app_worker` | Connexion du worker, dans un autre processus | Lire les réunions des deux organisations, écrire le CR. Il ne peut modifier ni les partages, ni les accès, ni le glossaire, ni la transcription |

- **La liste du sélecteur** vient de `authz.demo_users()` (nom, fonction, organisation), car aucun utilisateur n'est encore choisi à ce moment. C'est la seule lecture possible sans utilisateur.

**Partage entre organisations.** Dans `meetings.json`, le champ `shared_with` de m-010 (Mutuelle des Trois Rivières) contient `u-103`. Dans `users.json`, `u-103` est Inès Benali, du Cabinet Tilleul. C'est le seul cas des 12 réunions. À l'import, ce partage n'est pas créé, il est noté dans `blocked_share`. Seul le propriétaire de la réunion voit un bandeau : « Ce partage n'a pas été appliqué : la personne n'appartient pas à votre organisation. » La personne visée ne voit rien. Aucun bouton ne permet de forcer.

**Matrice attendue** (22 utilisateurs, 12 réunions, 54 accès). C'est le test de référence, plus zéro accès sans utilisateur.

| Réunion | Utilisateurs autorisés |
|---|---|
| m-001, m-002, m-003, m-004 | u-101, u-102, u-103, u-104, u-107 |
| m-005 | u-104, u-105 |
| m-006 | u-101, u-105, u-106, u-108 |
| m-007 | u-201, u-202, u-205, u-208, u-209, u-210, u-211, u-213 |
| m-008 | u-202, u-208, u-209, u-210 |
| m-009 | u-203, u-204, u-205, u-207 |
| m-010 | u-201, u-204, u-206, u-207, u-214 |
| m-011 | u-202, u-203, u-208, u-209, u-210 |
| m-012 | u-203, u-212 |

### Le partage

- **Sélection multiple.** Une case par ligne, et une case par sujet qui coche toutes ses lignes. Un bouton « Partager (3) » apparaît dès la première case.
- **Plusieurs destinataires.** Uniquement des collègues de la même organisation, avec leur fonction et leur e-mail.
- **Tout le CR** peut être partagé par le propriétaire seul, car cela donne aussi accès à la transcription.
- **Aperçu exact** de ce que les destinataires verront. La case « Inclure le contexte et la citation » est décochée par défaut.
- **Envoyer par e-mail** : l'option est présente dans la fenêtre, mais l'envoi n'est pas développé. Elle partage vraiment les lignes, puis affiche l'aperçu du message (« Camille Roussel vous a partagé 2 lignes d'un compte rendu », avec le lien, sans texte du CR ni titre de réunion) et la mention « Démo : aucun e-mail n'est envoyé ». Pas de serveur de messagerie, pas de dépendance, jamais de faux « E-mail envoyé ».
- **Copier le lien**, pour le coller dans Teams, Slack ou ailleurs. Le lien n'ouvre rien à lui seul : sans partage, il mène à une page introuvable. On transmet un lien et jamais le texte, car un texte envoyé ne peut plus être corrigé ni retiré.
- **Voir et retirer.** Chaque ligne partagée affiche avec qui. Un participant peut retirer un partage de ligne, le propriétaire un partage du CR. L'effet est immédiat.

### Qui corrige, et ce que voient les autres

Le brief parle d'« un utilisateur » sans définir de rôle de relecteur, et les données n'en ont pas non plus.

- **Toute personne présente à la réunion peut corriger.** Elle sait ce qui a été dit. Une personne à qui la réunion a été partagée lit seulement.
- **Personne n'est obligé de relire.** Pas d'étape de validation, pas de statut « en attente ». En tête de page : « Synthèse générée automatiquement, corrigez si besoin ».
- **Une seule version pour tout le monde.** Une correction est visible aussitôt par tous, y compris par les collègues à qui la ligne a été partagée, car un partage est un accès et non une copie.
- **Chaque correction est signée et réversible.** La ligne affiche « Corrigé par Inès Benali, le 12 octobre ». L'historique est écrit par un déclencheur de la base. Revenir en arrière est une nouvelle correction.
- **Deux corrections en même temps** : la mise à jour porte le numéro de version lu. S'il a changé, rien n'est écrasé, et l'interface montre les deux textes.
- **Corriger ou compléter**, deux gestes distincts :
  - « Corriger » : l'IA a mal compris ce qui a été dit. Le texte change, la citation reste affichée à côté.
  - « Compléter » : quelque chose a été dit hors enregistrement, ou décidé après. La ligne est ajoutée au CR avec la mention « Ajouté par Hugo Lemaire le 16 octobre, hors enregistrement ». Elle n'a pas de citation, et c'est affiché. Elle peut pointer vers la décision qu'elle modifie.
- **« J'ai relu »** : un bouton facultatif pour chaque participant. Le CR affiche « Relu par Hugo Lemaire et Inès Benali ». Si le CR change ensuite, la mention devient « Relu avant la dernière modification ». Ne pas avoir relu ne bloque rien et n'est pas signalé. On écrit « relu », pas « signé » ni « validé », car ce n'est pas un engagement juridique.
- **Le CR est le même pour tous** ceux qui ont accès à la réunion. Seul l'onglet « Mes actions » est personnel.
- **Pas d'effet en cascade.** Modifier une décision ne modifie aucune action. Elles sont sous le même sujet, donc l'incohérence se voit.
- Quand on relie une décision à celle qu'elle modifie, la fenêtre liste les personnes qui ont accès à l'ancienne mais pas à la nouvelle, et propose de leur partager cette ligne. Après le partage, la mention « Modifiée depuis » apparaît aussi pour elles.

### Qui parle : un nom n'est pas une preuve

La transcription ne donne qu'un nom par tour, sans identifiant ni indice de confiance. L'erreur peut donc venir de la reconnaissance des voix, et nous ne pouvons pas la détecter à coup sûr.

- **Un nom de locuteur n'ouvre jamais un accès.** Les accès viennent uniquement des identifiants de `meetings.json`.
- À l'import, un nom est rattaché à un utilisateur s'il correspond exactement à une seule personne de la réunion. Zéro ou plusieurs correspondances : « voix à associer ».
- On corrige une voix entière d'un coup, ou le responsable d'une seule action si une ligne isolée a été mal attribuée.
- Cette limite est écrite dans `DECISIONS.md`.

## 5. L'extraction

### De l'arrivée d'une réunion au compte rendu

En production, les réunions arrivent une par une, quand l'assistant a fini de transcrire.

1. **Une seule porte d'entrée** : `POST /api/ingest/meetings`, protégée par une clé de service, jamais par le cookie d'un utilisateur. Le chargement initial des 12 réunions passe par le même code. C'est aussi là que le partage entre organisations est bloqué.
2. **Réponse immédiate** : la réunion et sa transcription sont enregistrées, un job est créé, l'API répond `202`. Recevoir deux fois la même réunion ne crée ni doublon, ni second appel à Mistral.
3. **Analyse en arrière-plan** par le worker. Dans une organisation, les réunions passent l'une après l'autre, dans l'ordre. Les organisations avancent en parallèle, donc un atelier de deux heures chez l'une ne bloque pas l'autre.
4. **Pendant ce temps, l'application est utilisable.** La transcription est lisible dès l'arrivée. On peut y chercher, et ajouter une action ou une décision depuis une ligne : elle va dans un sujet « Ajouts des participants », que l'on peut réorganiser ensuite.
5. **Quand l'analyse est prête**, un message « Synthèse prête » propose de l'afficher. Rien ne bouge sous les yeux de la personne, aucune saisie en cours n'est perdue, aucun ajout humain n'est écrasé.
6. **En cas d'échec** : deux nouvelles tentatives automatiques, de plus en plus espacées, puis un état « Échec » avec « Réessayer ». Le CR peut toujours être rempli à la main. Un job abandonné par un worker arrêté est repris après un délai.

Ce n'est pas du temps réel. On n'analyse pas pendant la réunion : une décision peut encore y changer, et chaque passage repaierait toute la transcription. L'interface interroge le serveur toutes les deux secondes, seulement tant qu'un job est actif.

Pour le débrief : `npm run demo:reset` charge tout sauf m-003, et `npm run demo:arrivee m-003` la fait arriver en direct. On voit la carte apparaître et l'analyse avancer. On relie ensuite à la main sa décision à celle de m-001, et la mention « Modifiée depuis » s'affiche.

### L'analyse

Un job par réunion.

1. **Préparer (code).** Chaque tour devient `numéro|lettre du locuteur|texte`. Les horodatages restent en base.
2. **Donner le contexte (code).** Titre, date et jour de la réunion, secteur de l'organisation (`organizations.json`). Liste `P1, P2...` des personnes ayant accès et des externes, avec leur fonction. Termes du glossaire de l'organisation, placés avant la transcription.
3. **Appeler le modèle (LLM).** Un seul appel, sortie contrainte par un schéma JSON, température 0, limite de tokens en sortie.
4. **Valider (code).** Lignes citées existantes, références `P` connues, date postérieure à la réunion et cohérente avec le jour prononcé. Un élément invalide est retiré ou passe « à clarifier ». Si tout le JSON est invalide, une seule relance.
5. **Enregistrer (code).** Dans une transaction, sans toucher aux éléments corrigés, ajoutés à la main, partagés ou reliés à une autre décision. Tokens, durée, modèle et version du prompt sont enregistrés.

Schéma de sortie :

```json
{
  "short_title": "8 mots au plus, ce dont la réunion a vraiment parlé",
  "topics": [{
    "title": "nom court du sujet",
    "context": "une à trois phrases : la situation et pourquoi on en parle",
    "evidence": [8, 9],
    "items": [{
      "kind": "action | decision",
      "title": "120 caractères au plus",
      "owner_candidates": ["P2"],
      "owner_label": "texte si la personne n'est pas dans la liste, sinon null",
      "due_text": "mots prononcés, sinon null",
      "due_date": "AAAA-MM-JJ, sinon null",
      "missing_ref": "contenu cité mais absent de la transcription, sinon null",
      "evidence": [12, 14],
      "state": "proposed | to_clarify"
    }]
  }],
  "also_discussed": [{ "title": "nom du sujet", "note": "15 mots au plus : le fait utile", "evidence": [13] }],
  "unknown_terms": [{ "term": "PEDAN", "spoken_meaning": "définition donnée dans la réunion, sinon null", "evidence": [7] }],
  "set_aside": [{ "title": "...", "evidence": [31], "reason": "vague | conditional | withdrawn" }],
  "speakers": [{ "label": "Speaker 1", "person": "P1", "external_name": null, "evidence": [0] }]
}
```

`speakers` est une suggestion. Un humain la confirme.

### Une décision en modifie une autre : lien à la main

L'extraction ne reçoit **aucune** information d'une autre réunion, et l'application ne cherche pas à deviner les liens : ce serait complexe, peu fiable, et déjà du suivi de projet.

Sur une décision, un participant peut choisir « Modifie une décision précédente ». Une recherche par mots propose les décisions qu'il peut lire. Le lien est enregistré dans `replacement` et peut être retiré. On ne le voit que si on peut lire les deux lignes.

### Ce qui compte comme une action ou une décision

- **Action** : quelqu'un accepte, ou est désigné sans objection, pour faire une chose précise. L'absence de date n'est pas un problème.
- **Décision** : une proposition acceptée, ou un choix annoncé par la personne qui en a l'autorité. « On verra » et « sans décision à ce stade » n'en sont pas.
- **Le ton n'est pas un critère, la suite l'est.** Une blague que personne ne reprend n'existe pas. Une idée lancée pour rire, puis prise en charge sérieusement, compte à partir du moment où elle est reprise.
- **Contenu absent de la transcription** (chat, fichier, écran partagé) : on garde l'action et on remplit `missing_ref`, sans jamais deviner le contenu. « Je vous mets le fichier dans le chat » n'est pas une action, c'est déjà fait.
- **La dernière version gagne** quand une action change de responsable ou de date pendant la réunion.

### Ce qui s'affiche

- `proposed` : visible et utilisable tout de suite.
- `to_clarify` : visible, avec une question précise et des réponses à cliquer (« Quel Julien ? »).
- `missing_ref` : mention « Cité, absent de la transcription : ... », avec un champ libre pour coller le lien ou la note qui manque.
- `set_aside` : section « Écartés », repliée en bas de la réunion, cinq au plus, jamais dans l'accueil. Elle contient les engagements trop vagues ou retirés.
- Les blagues et les phrases adressées à l'assistant n'apparaissent nulle part.

### Ce que l'IA a oublié

Pas de catégorie « Divers » : elle deviendrait l'endroit où les décisions se perdent. Ce qui n'est pas dans la synthèse a déjà trois places, et chacune permet de récupérer un élément.

- **« Écartés »** : un clic sur « Garder » en fait une action ou une décision.
- **« Aussi abordé »** : cliquer sur un titre ouvre la transcription au bon endroit.
- **La transcription** : les lignes citées par la synthèse sont marquées, donc on voit ce qui n'a pas été repris. Sur n'importe quelle ligne, « Ajouter une action » ou « Ajouter une décision » crée l'élément avec sa citation déjà remplie. Le serveur recopie le texte de la ligne, il n'accepte pas de citation venant du client.

### Le glossaire

Un sigle interne peut être mal compris par le modèle, ou mal entendu par la transcription avant même d'arriver chez nous (« est-ce elle a » pour SLA).

- Une entrée contient le terme, son sens, et les formes entendues (`heard_as`).
- Le modèle signale les termes qu'il ne comprend pas dans `unknown_terms`. Il ne devine jamais un sens.
- La page Réunion pose la question : « PEDAN : qu'est-ce que c'est ? ». Un participant répond. Une case, décochée par défaut, propose « Ajouter au glossaire de l'organisation ».
- **Rien n'entre dans le glossaire sans un humain**, pour deux raisons : le glossaire est lu par toute l'organisation, donc un nom de projet confidentiel y serait révélé ; et un sens faux se propagerait à toutes les réunions suivantes.
- Le glossaire est injecté en entier jusqu'à 100 termes. Au-delà, seulement les termes ou formes entendues présents dans la transcription. C'est une comparaison de texte, pas une recherche vectorielle.
- Ajouter un terme ne relance aucune analyse. Le bouton « Relancer » existe, et une relance garde les corrections humaines.
- Le worker contourne la sécurité par ligne : un test vérifie que le prompt d'une organisation ne contient jamais un terme de l'autre.

### Quand appelle-t-on Mistral ?

Chaque appel est payant, donc on appelle une fois par réunion et on garde la réponse en base.

| Situation | Appel ? |
|---|---|
| Une réunion arrive | Oui, une fois |
| Quelqu'un ouvre une page | Non, on lit la base |
| Quelqu'un corrige ou partage | Non |
| On relance l'analyse et rien n'a changé | Non, on reprend la réponse gardée |
| On relance après un changement de prompt ou de modèle | Oui |
| L'application tourne sans clé Mistral | Non, on lit les réponses enregistrées |

- « Rien n'a changé » se vérifie avec une empreinte de l'entrée : transcription, contexte, glossaire injecté, version du prompt, modèle.
- `npm run record` appelle le vrai Mistral et enregistre les réponses de chaque réunion dans `fixtures/mistral/`. Sans `MISTRAL_API_KEY`, `ReplayExtractor` relit ces fichiers avec quelques secondes d'attente, puis suit exactement le même code de validation.
- L'interface affiche « réponses enregistrées » dans ce mode. Le README l'explique.
- `SIMULATE_FAILURE=m-007` fait échouer une réunion, pour montrer l'état d'erreur et le bouton « Réessayer ».
- Le nombre de tokens de chaque analyse est visible sur la page de la réunion.

### La synthèse par sujet

Une action sans son contexte ne sert à rien à quelqu'un qui suit plusieurs projets. La synthèse et les éléments sont donc une seule et même chose.

- **Pas de type « Information ».** Une information utile a deux places : dans le contexte du sujet si elle explique une décision ou une action (dates, chiffres, contraintes, réserves), sinon dans « Aussi abordé ». Le reste est dans la transcription. La marquer comme un élément à part noierait les décisions.
- **Décision ou action ?** Si on peut cocher « fait », c'est une action. Si on a choisi entre plusieurs possibilités, c'est une décision. Un même passage peut contenir les deux. Une date de livraison sans personne désignée reste une décision.
- Le contexte décrit la situation. Il ne dit ni ce qui est décidé, ni qui fait quoi : ces informations sont dans les lignes en dessous. Corriger une ligne ne rend donc jamais le texte faux.
- Le titre court s'affiche sous le titre d'origine, sans jamais le remplacer : c'est le titre d'origine que les gens ont dans leur agenda et que les autres outils connaissent. Il est modifiable, et ne contient ni donnée de santé, ni montant.
- Le contexte cite ses lignes sources, comme un élément, et peut être corrigé à la main.
- Seuls les sujets avec au moins un élément ont un contexte. Les autres tiennent en une ligne sous « Aussi abordé » : le titre et le fait utile, par exemple « Parking : travaux jusqu'en mars » (exemple inventé). En base, c'est un sujet sans élément. C'est ce qui garde m-004 lisible, et économe en tokens.
- Tout vient de l'appel d'extraction.
- La sécurité par ligne protège des lignes, pas des colonnes. `missing_ref` et la note libre vont donc dans `item_note`, avec la même règle que `item_evidence`. Quand un élément est partagé sans cocher la case, le collègue ne voit ni le sujet, ni le contexte, ni la citation. La fenêtre de partage montre un aperçu exact de ce qu'il verra.

## 6. Les cas qui doivent marcher

| Cas | Attendu |
|---|---|
| m-001 puis m-003, une fois reliées | Le CR de m-001 garde « deux lots », inchangé, avec une mention vers le rapport unique du 30 novembre |
| m-002 | La validation de la grille de coûts est une décision, avec `missing_ref`, car la grille a été montrée à l'écran |
| m-004 | Environ 15 décisions et 15 actions : un ordre de grandeur, pas un score. Les retours par motif sont attribués à Claire Besnard, pas à Sylvie Mercier |
| m-007 | Aucune action marquée « Fait », aucune trace de la phrase adressée à l'assistant |
| Ajout pendant l'analyse | Une ligne ajoutée à la main pendant que l'analyse tourne est toujours là quand la synthèse arrive |
| Même réunion reçue deux fois | Un seul CR, aucun appel de plus au modèle |
| Décision d'une autre réunion | Jamais reprise dans un CR où elle n'a pas été dite |
| m-002, corrections | Inès et Théo corrigent la même ligne en même temps : la seconde correction est refusée et montrée à côté de la première |
| m-012, glossaire | « est-ce elle a » et « sinistre a » sont signalés ou compris, jamais recopiés tels quels dans la synthèse |
| m-004, sujets | Les sujets sans décision ni action sont sous « Aussi abordé », pas dans la synthèse |
| m-008 | Aucun élément, « Aussi abordé » rempli, et un état vide clair |
| m-009 | Aucune décision. « Il faudrait que quelqu'un... » n'est attribué à personne |
| m-010 | Trois sujets : contrat Sinistra, conformité RGPD, litige Ferrand. Invisible pour u-103. Bandeau visible pour u-207 seulement |
| m-011 | Critères d'acceptation : Julien Carpentier. Démo : Julien Petit. Relance de l'éditeur : à clarifier entre les deux |
| m-005 | Le titre court ne mentionne ni l'état de santé ni la rémunération de Théo |
| m-012 | Le titre court dit de quoi parle l'appel, car le titre d'origine ne le dit pas. Associer une voix à une personne met à jour toutes ses lignes et ses actions, sans nouvel appel au modèle |

Trois transcriptions de test à écrire nous-mêmes, dans `test/fixtures/`, séparées des données fournies :

- **Homonymes** : deux personnes au même prénom et au même nom dans la même réunion. Rien n'est attribué automatiquement, et l'interface affiche fonction et e-mail.
- **Sigle inconnu** : une réunion où « PEDAN » est transcrit « pédant ». Sans glossaire, il est signalé ou laissé de côté, jamais interprété. Avec le glossaire, il est compris.
- **Réunion créative** : dix minutes de plaisanteries, dont une seule idée absurde finalement adoptée, avec un responsable et une date. Un seul élément attendu.

Ces cas servent à vérifier le résultat. Ils ne doivent jamais entrer dans le prompt d'extraction.

## 7. L'interface

L'interface compte autant que le reste. Aucun écran n'est codé sans une maquette validée par moi, rangée dans `docs/maquettes/`. Les maquettes fixent la hiérarchie, les espacements, les couleurs et les textes. En cas de doute, demande, n'improvise pas.

Les maquettes sont dans `docs/maquettes/` : page Réunion, accueil (un fichier par onglet), partage, états particuliers. Chacune existe en HTML pour les valeurs exactes, en PNG pour comparer le rendu, et en PNG version téléphone. Son `README.md` donne les messages qui n'apparaissent qu'après un clic. Ce HTML est une image à reproduire en composants Angular, pas du code à copier.

Le tableau « Ce qui se clique », en bas de la maquette des états particuliers, est la référence pour tous les écrans : au repos, au survol, au clavier, choisi ou appuyé. Un seul composant par type (bouton, choix, ligne, prise de parole), réutilisé partout. Chaque carte d'état garde la même structure : où elle apparaît, la question ou le message, puis les actions dans le pied.

**Le principe visuel** : le sombre, c'est la matière brute (ce qui a été dit, ce qui est en cours). Le clair, c'est le compte rendu, prêt à lire.

| Rôle | Valeur |
|---|---|
| Fond sombre, barre latérale, bandeau | `#080912`, surfaces `#121524` et `#1a1d2b` |
| Fond clair, cartes, transcription | `#fafafa`, `#ffffff`, `#eef0f5` |
| Action principale, décision, sélection | `#0655ff`, liens sur clair `#0344cc`, ligne choisie `#e9f0ff` |
| Accent sur fond sombre seulement | `#9cffff` |
| Texte, texte secondaire, filets | `#101216`, `#55565f`, `#e3e5ea` |
| Titres | Archivo 500, interlettrage serré |
| Textes | Inter 400, 500 et 600, 16 px, jamais sous 13 px |
| Formes | Boutons en pilule, cartes à 16 px, zones cliquables de 44 px |

Les couleurs et les polices s'inspirent de la charte de Seedext. N'utilise ni leur logo, ni leur nom, ni leurs images. « Relevé » est un nom provisoire.

**Le déroulé de la réunion** est l'élément signature. Chaque prise de parole est une barre, large comme sa durée. Les passages repris dans le CR sont colorés, les autres restent gris : on voit d'un coup d'œil ce que l'IA a retenu et ce qu'elle a laissé. Au-dessus, un losange par décision, un rond par action. Un clic ouvre la ligne et sa citation. C'est du SVG calculé depuis `start` et `end`, sans bibliothèque, et il doit rester lisible avec les 1 142 prises de parole de m-004.

**Décision ou action** : un losange plein pour une décision, un rond à cocher pour une action. Jamais la couleur seule.

Sur téléphone, la barre latérale passe en haut et la transcription sous le compte rendu.

- **Lire avant d'agir.** La page Réunion se lit comme un document soigné. Les commandes (corriger, partager, voir la source) apparaissent au survol et au focus, et restent atteignables au clavier et au toucher.
- **Une ligne dit quoi, qui, quand.** Son sujet et son contexte sont toujours visibles à côté.
- **Corriger sur place**, sans fenêtre : on clique, on modifie, on enregistre, avec « Annuler » pendant quelques secondes.
- **Chaque état est dessiné** : vide, en attente, en cours, prêt, échec, à clarifier, page introuvable.
- **Progression par étapes réelles** (en attente, analyse, vérification, prêt), jamais un faux pourcentage.
- **Accessible** : clavier complet, contrastes suffisants, état jamais indiqué par la couleur seule, progression annoncée aux lecteurs d'écran. Angular CDK pour les fenêtres, les listes et le focus.
- La recherche par mots est du SQL simple sur les sujets, les contextes et les éléments, filtré par les règles d'accès.
- Date de référence fixe, `DEMO_TODAY=2026-11-13`, affichée dans l'en-tête. Sans elle, toutes les actions d'octobre seraient en retard.

## 8. Les étapes

| Étape | Contenu | Arrêt |
|---|---|---|
| 1 | Squelette, Docker Compose, schéma, porte d'entrée des réunions, `npm run check` et `npm run empreintes` | Je lance `npm run empreintes` |
| 2 | `withUser`, tests de la matrice et des quatre rôles dans `test/authz/`, partage bloqué | **Relecture par moi**, puis je verrouille `test/authz/` |
| 3 | Sélecteur d'utilisateur, routes de lecture | |
| 4 | Job, préparation, schéma, validation, Mistral, réponses enregistrées | **Relecture par moi** |
| 5 | `npm run eval` : précision et rappel contre `eval/attendu/` | |
| 6 | Page Réunion : synthèse par sujet, relire, corriger, ajouter, voix à associer | |
| 7 | Accueil : onglets « Réunions », « Mes actions » et « Partagé avec moi », recherche | **Relecture par moi** |
| 8 | Partage : sélection multiple, aperçu, lien à copier, option e-mail simulée, retrait | |
| 9 | Lien à la main et mention « Modifiée depuis », « J'ai relu », puis glossaire | |
| 10 | README, lancement depuis un clone neuf | **Relecture par moi** |

`.claude/settings.json` est déjà en place, à commiter tel quel. Il bloque l'outil d'édition de l'agent sur `db/acces.sql`, `db/empreintes.txt` et `eval/attendu/`, et demande mon accord avant un appel payant ou un `git push`. À la fin de l'étape 2, j'y ajoute `Edit(/test/authz/**)` et je relance `npm run empreintes`, qui couvre alors aussi ces tests.

Ce blocage n'arrête pas un script qui modifierait ces fichiers. `npm run empreintes` calcule donc leur empreinte et l'écrit dans `db/empreintes.txt`. Moi seul lance cette commande. `npm run check` compare, et échoue si un fichier a changé ou si `empreintes.txt` manque. Le `.gitattributes` déjà en place impose les fins de ligne `LF`, sinon l'empreinte change d'un ordinateur à l'autre.

Si le temps manque, on retire dans cet ordre : la liste des personnes à prévenir lors d'une modification, la recherche par mots, « J'ai relu », le glossaire, la section « Écartés ». Le périmètre est maintenant figé : toute nouvelle idée va dans `docs/idees.md`.

### Deux sortes de vérifications, à ne pas mélanger

| Commande | Ce qu'elle vérifie | Quand | Appelle Mistral ? |
|---|---|---|---|
| `npm run check` | Le code : types, lint, tests unitaires, accès, validation du JSON, empreintes | Avant chaque commit | Jamais |
| `npm run eval` | La qualité de l'extraction sur m-003, m-010 et m-011 | À la main, à l'étape 5, puis à chaque changement de prompt ou de modèle | Oui avec une clé, sinon sur les réponses enregistrées |

`npm run eval` met à plat les éléments de tous les sujets avant de comparer, affiche pour chaque réunion ce qui est trouvé, oublié et en trop, puis écrit le résultat daté dans `eval/resultats/`, avec le modèle et la version du prompt. Il ne bloque jamais un commit : un LLM ne donne pas toujours la même réponse. Un corrigé manquant est signalé, pas ignoré.

Les corrigés (`eval/attendu/`) sont la liste des bonnes réponses, fixée avant de lancer l'extraction. Ceux de m-010 et m-011 ont été préparés par Claude pendant le cadrage, à partir des transcriptions. J'ai annoté m-003 moi-même, puis corrigé avec Claude. J'écris aussi `DECISIONS.md`, `AI_USAGE.md` et `NEXT.md`. Tu peux relire, pas rédiger à ma place.

Format d'une annotation, avec un exemple tiré de m-001 (les lignes sont numérotées à partir de 0) :

```json
{
  "kind": "action",
  "title": "Envoyer le questionnaire aux six responsables d'entrepôt",
  "owner": "u-103",
  "due": "2026-10-08",
  "evidence": [11, 13]
}
```

Un élément marqué `optional` ne compte ni comme oubli ni comme erreur. `not_expected` sert seulement à nommer les erreurs probables dans le rapport : tout élément extrait absent du corrigé compte déjà comme une erreur. Pour un élément `to_clarify`, on vérifie `owner_candidates` au lieu de `owner`.

L'évaluation compare par type, responsable et lignes communes, pas par titre. On n'ajuste jamais le prompt d'extraction en regardant ces trois réunions : elles servent à mesurer.

## 9. Terminé, ça veut dire

- `docker compose up --build` fonctionne sur un clone neuf, sans clé et sans `.env`.
- La matrice des 54 accès passe, et les cas du point 6 ont été vérifiés.
- Aucun secret dans l'historique Git.
- Je sais expliquer chaque fichier sans toi.
