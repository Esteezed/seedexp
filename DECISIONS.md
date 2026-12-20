# Décisions

Les choix qui ont compté, et ce qu'ils coûtent. Le cadrage complet est dans [docs/PROMPT_DEPART.md](docs/PROMPT_DEPART.md).

## L'accès est décidé par PostgreSQL

La sécurité par ligne de PostgreSQL décide qui lit quoi. L'API se connecte avec un rôle qui n'a aucun droit, et prend l'identité de la personne le temps d'une transaction (`SET LOCAL`). Une requête oubliée échoue au lieu de tout montrer. Pas d'ORM : il cacherait ces règles. Sans accès, l'API répond 404 et jamais 403, pour ne pas révéler qu'une réunion existe. Le rôle admin n'ouvre aucun contenu. Le partage de m-010 vers une personne de l'autre organisation est bloqué à l'arrivée : seul le propriétaire le voit. Le coût : chaque table nouvelle demande sa règle et son test. La matrice des 54 accès est testée sur le PostgreSQL de Docker.

## Le modèle propose, le code décide

Un appel à `mistral-small-2603` par réunion, sortie contrainte par un schéma JSON. Le code valide la réponse avec Zod. Chaque élément doit citer des lignes qui existent, et le serveur recopie la citation lui-même. Les personnes arrivent en références P1, P2, traduites en identifiants. Une échéance contraire au jour prononcé est retirée. Ce qui ne passe pas est retiré ou mis « à clarifier ». La base empêche le worker de toucher une ligne corrigée, ajoutée à la main ou partagée.

## Un nom de locuteur n'est pas une preuve

La transcription donne un nom par tour, sans identifiant ni indice de confiance. Un nom n'est rattaché à une personne que s'il correspond exactement à une seule personne de la réunion. Sinon, la voix est « à associer » par un humain, comme dans m-012. Un nom n'ouvre jamais un accès : les accès viennent seulement de `meetings.json`. Limite connue : une voix mal reconnue mais bien nommée passe inaperçue, et on ne peut pas la détecter.

## Lent et faillible, donc en arrière-plan

L'arrivée d'une réunion répond 202 tout de suite. Une file de jobs dans PostgreSQL (`FOR UPDATE SKIP LOCKED`) alimente un worker séparé : une réunion à la fois par organisation, les deux organisations en parallèle. Après deux nouvelles tentatives : « Échec » et « Réessayer ». La transcription reste lisible, et le compte rendu peut s'écrire à la main. Pas de Redis : PostgreSQL suffit à ce volume.

## Les tokens

La réponse est gardée en base, et une empreinte de l'entrée évite de payer deux fois la même analyse. Sans clé, l'application relit de vraies réponses enregistrées, par le même code de validation. Les tokens de chaque analyse sont affichés sur sa page. En v1, la réponse de m-004 (1 142 prises de parole) citait 3 254 numéros de ligne rien que pour les voix. Le prompt v2 borne ces preuves à trois lignes : la réponse fait maintenant 3 776 tokens.

## Un compte rendu, pas un outil de suivi

Une synthèse par sujet : le contexte, puis les décisions et les actions. Pas de type « Information », pas de « Divers ». Le responsable marque une action « prise en compte », pas « faite » : l'avancement appartient aux outils en aval. Partager donne un accès, pas une copie : une correction se voit chez tous, et un partage se retire. La citation ne part que si la case est cochée, et c'est la base qui le garantit.

## Une tranche étroite

Pour finir le reste, deux points du cadrage sont écartés : « J'ai relu » et l'écran du glossaire. Voir [NEXT.md](NEXT.md). Le lien « Modifiée depuis » entre deux réunions est retiré : c'est du suivi de projet, hors du périmètre.

## Mesurer sans ajuster

`npm run eval` compare l'extraction à des corrigés fixés avant (m-003, m-010, m-011), par type, responsable et lignes citées, pas par titre. Le prompt n'est jamais ajusté sur ces trois réunions. Premier résultat : 40 % d'éléments en trop et 40 % d'oubliés. L'écart venait surtout de la validation : le modèle écrivait des noms en clair au lieu de P1, P2. Une fois la validation corrigée, sur les mêmes réponses : 15 % de chaque. Le prompt v2 garde 15 % et donne 9 échéances justes sur 11.
