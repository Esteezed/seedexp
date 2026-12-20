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
| Hugo Lemaire, Cabinet Tilleul | Propriétaire des quatre réunions de la mission Albane. Accueil, « Mes actions » où il marque ses actions « prises en compte », recherche. Sur une réunion : corriger une ligne, en ajouter une, voir la citation dans la transcription |
| Inès Benali, Cabinet Tilleul | Participante des mêmes réunions. Ne voit pas « Point juridique » (m-010), une réunion de l'autre organisation qui la cite pourtant dans ses partages |
| Bruno Lacroix, Trois Rivières | Propriétaire de m-010 : seul à voir que ce partage n'a pas été appliqué |
| Camille Roussel, Cabinet Tilleul | Administratrice. Lit en lecture seule les réunions qu'on lui a partagées, et ne voit pas l'entretien RH (m-005) : le rôle admin n'ouvre aucun contenu. Propriétaire du « Comité de direction » (m-006) : « Partager » des lignes à Hugo, avec l'aperçu exact de ce qu'il verra, puis les retrouver chez lui sous « Partagé avec moi » |
| Fatou Diallo, Trois Rivières | m-012, un enregistrement importé où les voix sont à associer à des personnes |

Le choix de la personne est gardé dans un cookie. Pour voir deux personnes à la fois, par exemple deux corrections simultanées de la même ligne, ouvrez la seconde dans une fenêtre de navigation privée.

## Le modèle : réponses enregistrées ou Mistral

**Sans clé (par défaut)**, aucun appel n'est fait. Le worker relit `fixtures/mistral/` : de vraies réponses de `mistral-small-2603`, enregistrées avec `npm run record`. Elles passent ensuite par exactement la même validation et le même enregistrement qu'une réponse en direct. La page d'une réunion l'indique (« réponses enregistrées ») et affiche les tokens consommés par son analyse.

**Avec une clé**, copiez `.env.example` en `.env` (ignoré par Git) et remplissez `MISTRAL_API_KEY`. Chaque appel est payant :

- sur une base vide, le démarrage analyse les 12 réunions, soit 12 appels ;
- ensuite, un appel par réunion qui arrive ;
- ouvrir une page, corriger ou cocher n'appelle jamais le modèle.

Compose lit `.env` tout seul : une clé laissée dans `.env` sert aussi à `docker compose up`.

## Voir une analyse qui échoue

```bash
docker compose down -v
```

```bash
SIMULATE_FAILURE=m-007 docker compose up --build
```

La première analyse de m-007 échoue, ainsi que ses deux nouvelles tentatives automatiques. La réunion passe alors en « Échec ». Connectez-vous comme Hélène Moreau : la transcription reste lisible, « Réessayer » relance l'analyse, et le compte rendu peut aussi être écrit à la main. Sous Windows, mettez plutôt `SIMULATE_FAILURE=m-007` dans `.env`.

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
| `worker` | Processus séparé. Prend les analyses dans une file de jobs PostgreSQL, appelle le modèle, valide la réponse, écrit le compte rendu |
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

## Pas encore fait

- Le lien « Modifiée depuis » entre deux décisions, « J'ai relu » et le glossaire.
- L'envoi réel d'un e-mail : « Envoyer par e-mail » partage vraiment, puis montre le message qui partirait (hors périmètre du brief).

L'onglet « Partagé avec moi » est vide au premier lancement : aucune ligne n'est partagée dans les données fournies.

## Pour en savoir plus

- [DECISIONS.md](DECISIONS.md) : les décisions qui ont compté.
- [AI_USAGE.md](AI_USAGE.md) : l'usage des agents de code.
- [NEXT.md](NEXT.md) : la suite.
