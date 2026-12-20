# Décisions

Les choix qui ont compté, et ce qu'ils coûtent. Le cadrage complet est dans [docs/PROMPT_DEPART.md](docs/PROMPT_DEPART.md).

## L'accès est décidé par PostgreSQL

La sécurité par ligne de PostgreSQL décide qui lit quoi. L'API se connecte avec un rôle qui n'a aucun droit, et prend l'identité de la personne le temps d'une transaction (`SET LOCAL`). Une requête oubliée échoue au lieu de tout montrer. Pas d'ORM : peu de requêtes, écrites à la main et paramétrées. Un ORM ajouterait une dépendance sans rien protéger de plus. Sans accès, l'API répond 404, jamais 403. Une réunion peut être confidentielle jusque dans sa propre organisation, et un 403 dirait qu'elle existe. Interdite ou inexistante, elle donne donc la même page, qui ne peut pas dire lequel des deux cas s'applique. Le rôle admin n'ouvre aucun contenu. Le partage de m-010 vers une personne de l'autre organisation est bloqué à l'arrivée : seul le propriétaire le voit. Le coût : chaque table nouvelle demande sa règle et son test. La matrice des 54 accès est testée sur le PostgreSQL de Docker.

## Le modèle propose, le code décide

Un appel au modèle par réunion, sortie contrainte par un schéma JSON strict. Par défaut `mistral-small-2603`, sans raisonnement. Depuis la console, Seedext peut choisir un autre réglage parmi cinq (Small 4, Mistral 5 Flash, Large 4 en trois niveaux de raisonnement) et relancer l'analyse. Quel que soit le modèle, le code valide la réponse avec Zod. Chaque élément doit citer des lignes qui existent, et le serveur recopie la citation lui-même. Les personnes arrivent en références P1, P2, traduites en identifiants. Un doute entre deux personnes passe « à clarifier ». Une échéance antérieure à la réunion, ou contraire au jour prononcé, est retirée. Le modèle ne marque rien « pris en compte » et ne signe au nom de personne : la base le refuse.

Une relance remplace les lignes du modèle restées intactes. Celles qu'une personne a corrigées, ajoutées, prises en compte ou partagées survivent : la base interdit au worker d'y toucher.

## Un nom de locuteur n'est pas une preuve

La transcription donne un nom par tour, sans identifiant ni indice de confiance. Un nom n'est rattaché à une personne que s'il correspond exactement à une seule personne de la réunion. Sinon, la voix est « à associer » par un humain, comme dans m-012. Un nom n'ouvre jamais un accès : les accès viennent seulement de `meetings.json`. Limite connue : si la transcription attribue une phrase à un autre participant, sous son nom exact, l'application suit ce nom sans pouvoir voir l'erreur. Une action peut alors avoir le mauvais responsable : seule la relecture le rattrape.

## Lent et faillible, donc en arrière-plan

L'arrivée d'une réunion répond 202 tout de suite. Une file de jobs dans PostgreSQL (`FOR UPDATE SKIP LOCKED`) alimente un worker séparé : une réunion à la fois par organisation, les deux organisations en parallèle. Après deux nouvelles tentatives : « Échec » et « Réessayer ». La transcription reste lisible, et le compte rendu peut s'écrire à la main. Pas de Redis : PostgreSQL suffit à ce volume.

## Les tokens

Le worker calcule une empreinte (SHA-256) de tout ce qu'il enverrait au modèle : prompt, transcription préparée, glossaire, modèle, réglages et schéma de sortie. Si la base a déjà une réponse pour cette empreinte, elle est reprise sans appel, donc sans frais. Sans clé, le worker relit de vraies réponses de Mistral enregistrées dans `fixtures/mistral/`. En direct ou enregistrée, une réponse passe par la même validation. Les tokens sont affichés sur la page de chaque réunion, et leur coût dans la console. En v1, la réponse de m-004 (1 142 prises de parole) citait 3 254 numéros de ligne rien que pour les voix. Le prompt v2 borne ces preuves à trois lignes : la réponse fait maintenant 3 776 tokens.

## Un compte rendu, pas un outil de suivi

Une synthèse par sujet : le contexte, puis les décisions et les actions. Les sujets sans décision ni action tiennent en une ligne sous « Aussi abordé », et leur titre ouvre la transcription. Ce n'est pas un « Divers » : aucune décision ni action n'y est rangée, donc aucune ne s'y perd. Pas de type « Information » non plus : une information utile va dans le contexte du sujet qu'elle explique. Le responsable marque une action « prise en compte », pas « faite » : l'avancement appartient aux outils en aval. Partager donne un accès, pas une copie : une correction se voit chez tous, et un partage se retire. La citation ne part que si la case est cochée, et c'est la base qui le garantit.

## Une tranche étroite

Pour finir le reste, deux points du cadrage sont écartés : « J'ai relu » et l'écran du glossaire. Voir [NEXT.md](NEXT.md). Le lien « Modifiée depuis » entre deux réunions est retiré : c'est du suivi de projet, hors du périmètre.

## Mesurer sans ajuster

`npm run eval` compare l'extraction à des corrigés fixés avant (m-003, m-010, m-011), par type, responsable et lignes citées, pas par titre. Le prompt n'est jamais ajusté sur ces trois réunions. Premier résultat : 40 % d'éléments en trop et 40 % d'oubliés. L'écart venait surtout de la validation : le modèle écrivait des noms en clair au lieu de P1, P2. Une fois la validation corrigée, sur les mêmes réponses : 15 % de chaque. Le prompt v2 garde 15 % et donne 9 échéances justes sur 11.
