# Relevé

Relevé fait ressortir les décisions et les actions de transcriptions de réunions. Chaque participant peut les relire, les corriger et retrouver les siennes. Le jeu de données compte 12 transcriptions synthétiques, pour deux organisations fictives. « Relevé » est un nom provisoire.

## Lancer

Il faut Docker avec Compose v2 et le port 8080 libre. Pas de clé, pas de `.env`.

```bash
docker compose up --build
```

Ouvrez ensuite http://localhost:8080 et choisissez une personne dans la liste.

- Le premier lancement télécharge et construit les images : quelques minutes.
- Au démarrage, l'API charge les 12 réunions de `data/` par la porte d'entrée de production (`POST /api/ingest/meetings`). Le worker les analyse ensuite, une à la fois dans chaque organisation : comptez une trentaine de secondes pour l'ensemble. L'application est utilisable pendant ce temps, et l'Accueil montre la réunion en cours d'analyse.
- La date du jour est fixée au 13 novembre 2026 (`DEMO_TODAY`), sinon toutes les actions d'octobre seraient en retard.

Pour arrêter, Ctrl+C. Pour repartir de zéro (base vidée, réunions rechargées et analysées à nouveau) :

```bash
docker compose down -v
```

## Par où commencer

| Personne | Ce qu'elle montre |
|---|---|
| Hugo Lemaire, Cabinet Tilleul | Propriétaire des quatre réunions de la mission Albane. L'Accueil, la recherche, « Mes actions ». Sur une réunion : relire, corriger, ajouter, retirer une ligne, voir sa citation dans la transcription |
| Inès Benali, Cabinet Tilleul | Participante des mêmes réunions. Ne voit pas « Point juridique » (m-010), une réunion de l'autre organisation qui la cite pourtant dans ses partages |
| Bruno Lacroix, Trois Rivières | Propriétaire de m-010 : seul à voir que ce partage n'a pas été appliqué |
| Camille Roussel, Cabinet Tilleul | Administratrice. Lit en lecture seule les réunions qu'on lui a partagées, et ne voit pas l'entretien RH (m-005) : le rôle admin n'ouvre aucun contenu. Propriétaire du « Comité de direction » (m-006), d'où elle partage |
| Fatou Diallo, Trois Rivières | m-012, un enregistrement importé où les voix sont à associer à des personnes |

Le bouton en bas à gauche de la barre ouvre la [console de Seedext](#la-console-de-seedext), sans choisir de personne.

Le choix de la personne est gardé dans un cookie. Pour voir deux personnes à la fois, par exemple deux corrections simultanées de la même ligne, ouvrez la seconde dans une fenêtre de navigation privée.

### Une réunion

- Le compte rendu est rangé par sujet. Chaque décision et chaque action cite les lignes de la transcription qui la justifient : un clic les montre.
- Les barres du haut dessinent la réunion, une barre par prise de parole. Une légende les explique, et le survol d'une barre dit qui parle, quand, et si ce passage est repris dans le compte rendu.
- « Corriger » une ligne, ou « Ajouter une décision ou une action » en bas d'un sujet. Une ligne corrigée ou ajoutée à la main n'est plus jamais touchée par une nouvelle analyse.
- « Retirer » une ligne la range en bas, sous « Retirées du compte rendu ». Toute personne présente peut la « Remettre dans le compte rendu ».
- Le responsable d'une action la marque « prise en compte » : il dit qu'il l'a notée, ce n'est pas un suivi de projet. Le modèle ne coche jamais rien.

### L'Accueil

Trois onglets : « Réunions », « Mes actions » et « Partagé avec moi ». La pastille d'un onglet compte ce qui attend : les actions pas encore prises en compte, les lignes reçues. La recherche porte sur les trois.

### Partager

Connectez-vous comme Camille Roussel et ouvrez le « Comité de direction » (m-006), puis « Partager ».

- Cochez des lignes, ou un sujet entier, et choisissez des collègues de la même organisation. Hugo Lemaire, par exemple : il n'était pas à cette réunion.
- L'aperçu montre exactement ce qu'ils verront. Par défaut, les lignes seules, sans le titre de la réunion ni la transcription. « Inclure le sujet, son contexte et la citation » ajoute les passages qui les justifient.
- « Envoyer par e-mail » partage, puis affiche le message qui partirait : aucun e-mail n'est envoyé. « Copier le lien » donne une adresse `/lignes/…`, qui n'ouvre rien à qui n'y a pas accès.
- Chaque ligne indique ensuite avec qui elle est partagée, et « Ne plus partager avec … » retire l'accès.
- La propriétaire choisit aussi, en haut du panneau, de partager « Tout le compte rendu » : toute la réunion, en lecture seule. Les lecteurs sont listés en bas du panneau et peuvent être retirés.

Connectez-vous ensuite comme Hugo Lemaire : les lignes sont sous « Partagé avec moi », rangées par sujet, avec pour chaque action où en est sa prise en compte.

## Le modèle : réponses enregistrées ou Mistral

**Sans clé (par défaut)**, aucun appel n'est fait. Le worker relit `fixtures/mistral/` : de vraies réponses de `mistral-small-2603`, enregistrées avec `npm run record`. Elles passent ensuite par exactement la même validation et le même enregistrement qu'une réponse en direct. La page d'une réunion l'indique (« réponses enregistrées ») et affiche les tokens consommés par son analyse.

**Avec une clé**, copiez `.env.example` en `.env` (ignoré par Git) et remplissez `MISTRAL_API_KEY`. Chaque appel est payant :

- sur une base vide, le démarrage analyse les 12 réunions, soit 12 appels ;
- ensuite, un appel par réunion qui arrive ;
- dans la [console de Seedext](#changer-de-modèle), « Relancer les 12 analyses » refait 12 appels avec le modèle choisi, sauf pour une réunion déjà analysée par ce modèle ;
- ouvrir une page, corriger ou cocher n'appelle jamais le modèle.

Compose lit `.env` tout seul : une clé laissée dans `.env` sert aussi à `docker compose up`.

## Voir une analyse qui échoue

```bash
docker compose down -v
```

```bash
SIMULATE_FAILURE=m-007 docker compose up --build
```

La première analyse de m-007 échoue, ainsi que ses deux nouvelles tentatives automatiques. La réunion passe alors en « Échec ». Connectez-vous comme Hélène Moreau : la transcription reste lisible, « Réessayer » relance l'analyse, et le compte rendu peut aussi être écrit à la main. Sous Windows, mettez plutôt `SIMULATE_FAILURE=m-007` dans `.env`. La console de Seedext montre aussi l'échec, avec son code et le nombre de tentatives.

## La console de Seedext

Les tokens sont à la charge de Seedext. La console lui montre ce que coûte et ce que vaut l'analyse, pour toutes les organisations clientes. Elle s'ouvre par le bouton en bas à gauche de la barre, puis « Ouvrir la console ».

- Le coût des analyses en euros, et ce qu'il serait pour 1 000 heures de réunion au même prix.
- Le modèle, la version du prompt, l'état de la file : prêtes, en cours, en attente, en échec, tentatives.
- Les tokens lus et écrits, la durée moyenne de l'appel au modèle, la qualité mesurée sur les réunions qui ont un corrigé.
- Le détail par organisation et par réunion. Aucun contenu de réunion : des identifiants, des statuts, des tokens et des durées.

Les prix sont ceux des fiches des modèles chez Mistral, relevés le 20 décembre 2026 (`shared/models.ts`). Avec les réponses enregistrées, le coût affiché est celui de l'appel qui les a produites : ce lancement ne paie rien.

Comment c'est tenu à part :

- Le worker écrit toutes les deux secondes un instantané de ces seules métadonnées dans un volume partagé avec l'API. L'API le sert sur `/api/ops/usage`. Aucune règle d'accès de la base n'a changé.
- Le choix du modèle et la demande de relance passent par deux petits fichiers de ce volume : l'API les écrit, le worker les lit. L'API ne touche pas la base pour la console. Le worker crée lui-même les jobs de la relance, avec le seul droit d'insérer dans la file (`db/schema.sql`).
- « Ouvrir la console » pose un cookie d'opérateur, sans vraie authentification, comme le choix de la personne. Sans lui, l'API répond 404. Une personne cliente, administratrice comprise, n'y a pas accès, et ce cookie n'ouvre aucune réunion.
- En production, la console sortirait de l'application cliente, derrière l'authentification de Seedext.

### Changer de modèle

C'est un outil de démo : mesurer ce que rapporte un modèle plus grand, et ce qu'il coûte.

- « Modèle des analyses » propose cinq réglages, du moins cher au plus cher :
  - Mistral Small 4, le modèle par défaut, sans raisonnement ;
  - Mistral 5 Flash, en préversion publique chez Mistral, avec son raisonnement par défaut ;
  - Mistral Large 4, en raisonnement faible, moyen ou élevé. Plus il raisonne, plus il écrit de tokens : c'est plus cher et plus lent.
- **Sans clé**, seul Small 4 est disponible : aucune réponse des autres n'est enregistrée. « Relancer les 12 analyses » relit les réponses enregistrées et ne paie rien.
- **Avec une clé** dans `.env`, choisissez un autre réglage puis relancez. Chaque réunion part en appel réel, payant. La console affiche une estimation avant, tirée des analyses déjà faites avec ce réglage, ou à défaut des tokens de la dernière analyse.
- La relance remplace les lignes proposées par le modèle. Elle garde celles qu'une personne a corrigées, ajoutées, prises en compte ou partagées (règle 8).
- Une réunion déjà analysée avec le même réglage et le même prompt reprend sa réponse sans nouvel appel. Revenir à un réglage déjà essayé ne coûte rien.

« Comparer les modèles » garde une ligne par réglage et version du prompt : analyses, tokens, coût, durée moyenne de l'appel, part d'éléments en trop, part d'oubliés et échéances justes. Le worker mesure la qualité à la fin de chaque analyse de m-003, m-010 et m-011, contre leurs corrigés de `eval/attendu/`. Les écarts se lisent par rapport à la première ligne, par exemple « × 4,7 » pour le coût ou « −8 pts, mieux » pour les oubliés. Sous le tableau, « Lire ces mesures » définit les éléments en trop, les oubliés et les échéances justes.

## Vérifier

Il faut Node.js 22.22.3 ou plus, et Docker démarré.

```bash
npm ci
```

```bash
npm run check
```

`npm run check` vérifie les types (serveur et interface), le lint, puis lance les tests : unitaires, accès sur un PostgreSQL Docker jetable (dont la matrice des 54 accès et les quatre rôles de la base), validation du JSON. Il compare enfin l'empreinte des fichiers protégés. Il n'appelle jamais Mistral.

```bash
npm run eval -- --enregistrees
```

`npm run eval` mesure la qualité de l'extraction sur m-003, m-010 et m-011, contre les corrigés de `eval/attendu/`. Avec `--enregistrees`, il relit les réponses enregistrées. Sans cette option et avec une clé, il appelle Mistral. Le rapport daté est écrit dans `eval/resultats/`.

## Comment c'est construit

Quatre services Docker :

| Service | Rôle |
|---|---|
| `db` | PostgreSQL 17. C'est la base qui décide des accès, par la sécurité par ligne. L'API s'y connecte avec un rôle qui n'a aucun droit par lui-même, puis prend l'identité de la personne le temps d'une transaction |
| `api` | NestJS sur Fastify. Charge `data/` au premier démarrage |
| `worker` | Processus séparé. Prend les analyses dans une file de jobs PostgreSQL, appelle le modèle, valide la réponse, écrit le compte rendu. Écrit aussi l'instantané de la console |
| `web` | Interface Angular servie par nginx sur le port 8080, qui relaie `/api` vers l'API |

| Dossier | Contenu |
|---|---|
| `api/`, `worker/`, `web/`, `shared/` | Le code des services |
| `db/` | `acces.sql` : tables, rôles et règles d'accès, protégé par empreinte. `schema.sql` : le reste du schéma |
| `data/` | Les transcriptions et les fichiers fournis |
| `fixtures/mistral/` | Les réponses enregistrées du modèle |
| `eval/` | Les corrigés de l'évaluation et ses rapports |
| `test/` | Les tests. `test/authz/` contient la matrice des accès, verrouillée après relecture |
| `docs/` | Le cadrage (`PROMPT_DEPART.md`), les maquettes, le journal des erreurs de l'agent, les idées écartées |
| `CLAUDE.md`, `.claude/settings.json` | Les consignes et les garde-fous donnés à l'agent de code |

## Laissé de côté

- « J'ai relu » et l'écran du glossaire. Ils étaient prévus au cadrage, puis écartés pour finir le reste : voir [NEXT.md](NEXT.md).
- Le lien « Modifiée depuis » entre une décision et celle qu'elle change dans une autre réunion. Prévu au cadrage, il relève du suivi de projet : hors du périmètre.
- « Prise en compte » depuis « Partagé avec moi ». La base ne laisse modifier une ligne qu'aux personnes qui écrivent dans la réunion : il faudrait une règle d'accès de plus, voir [NEXT.md](NEXT.md).
- L'envoi réel d'un e-mail, hors du brief : « Envoyer par e-mail » partage vraiment, puis montre le message qui partirait.

L'onglet « Partagé avec moi » est vide au premier lancement : aucune ligne n'est partagée dans les données fournies.

## Pour en savoir plus

- [DECISIONS.md](DECISIONS.md) : les décisions qui ont compté.
- [AI_USAGE.md](AI_USAGE.md) : l'usage des agents de code.
- [NEXT.md](NEXT.md) : la suite.
