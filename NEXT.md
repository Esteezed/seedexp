# La suite

## Prévu au cadrage, pas fait

- **L'écran du glossaire** : un participant explique un terme que le modèle n'a pas compris, puis l'ajoute au glossaire. Le worker relève déjà ces termes.
- **« J'ai relu »**, **trois transcriptions de test** (homonymes, sigle mal transcrit, réunion créative) et **`npm run demo:reset`**.

## Ce que la mesure montre

- **Échéances : 9 justes sur 11.** Les deux fausses, dans m-011, étaient dites par un jour ou un rendez-vous à venir, et le modèle ne les a pas converties. Le code, qui connaît la date de la réunion, pourrait faire ce calcul.
- **29 % d'oubliés sur m-011.** Deux actions dites dans les mêmes phrases ont été fondues en une. Une autre, au responsable incertain, a été attribuée au lieu d'être marquée « à clarifier ».
- **Large 4 contre Small 4**, un essai en direct. En raisonnement élevé, Large 4 trouve tout, pour 16 fois le coût et 11 fois l'attente. Relancé, Small 4 passe de 15 % à 23 % d'éléments en trop : un passage ne suffit pas pour conclure.
- **Small 4 décroche sur une réunion longue.** Sur m-004, deux heures sans corrigé, la réponse enregistrée tire ses deux seuls éléments des sept premières minutes, puis survole. Le cadrage en attend une trentaine. Piste : découper en tranches qui se chevauchent, puis fusionner, en gardant la dernière version d'une décision revue en cours de réunion.

## Choisir le modèle par client

- **Un aiguilleur de modèle.** Seedext attribuerait à chaque client un modèle selon ses habitudes (réunions longues, techniques, juridiques) et ses retours : les lignes que ses équipes corrigent, écartent ou ajoutent. Beaucoup de corrections : modèle supérieur. Presque aucune : on essaie moins cher. La console mesure déjà coût, attente et qualité par réglage.
- **Le prompt compte autant que le modèle.** Le plus gros gain mesuré vient de la validation, pas du modèle. Avant de payer un modèle 16 fois plus cher, essayer un autre prompt ou du code avec Small 4, réglés sur d'autres réunions que les trois de mesure. L'aiguilleur choisirait un modèle et son prompt, pas un modèle seul.
- **Un jeu d'évaluation plus fourni, par domaine.** Trois réunions suffisent pour la démo, pas pour décider. Il en faudrait des dizaines, corrigées par des gens du métier : beaucoup de travail, et l'accord des clients.

## Avant une vraie mise en service

- Une vraie authentification et l'envoi réel de l'e-mail de partage.
- « Prise en compte » depuis « Partagé avec moi » : une règle de plus dans `db/acces.sql`, avec son test.
