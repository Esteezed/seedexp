# La suite

## Prévu au cadrage, pas fait

1. **Le lien « Modifiée depuis ».** C'est une décision qui en change une autre, prise dans une autre réunion. Le compte rendu d'origine garderait son texte, avec une mention et un lien vers la nouvelle décision. Le cadrage le voulait à la main. Le proposer tout seul demanderait d'analyser les réunions précédentes, avec du RAG ou une analyse croisée, ce qui est hors du brief. Il viendrait avec la liste des personnes à prévenir : celles qui lisent l'ancienne décision mais pas la nouvelle.
2. **L'écran du glossaire.** Le worker injecte déjà le glossaire de l'organisation dans le prompt. Il enregistre aussi les termes que le modèle ne comprend pas. Ce qui manque :
   - la question « PEDAN : qu'est-ce que c'est ? » ;
   - la réponse d'un participant ;
   - la case « Ajouter au glossaire ».

   Les tables et leurs règles d'accès existent déjà. Rien n'entre au glossaire sans un humain.
3. **« J'ai relu ».** Ce bouton serait facultatif, pour chaque participant. Si le compte rendu change ensuite, la mention devient « Relu avant la dernière modification ».
4. **Trois transcriptions de test** dans `test/fixtures/` : des homonymes, un sigle mal transcrit et une réunion créative. Aujourd'hui, seuls des tests unitaires couvrent les homonymes et un terme inconnu.
5. **`npm run demo:reset` et `npm run demo:arrivee m-003`**, pour montrer en direct une réunion qui arrive.

## Ce que la mesure montre

- **Échéances : 9 justes sur 11.** Aujourd'hui, le modèle donne la date, puis le code la vérifie et retire une date fausse. Le code pourrait calculer lui-même la date d'un « vendredi » prononcé, puisqu'il connaît la date de la réunion.
- **Rappel de 71 % sur m-011**, contre 100 % sur m-003 et 86 % sur m-010. Pour le comprendre, il faut d'autres réunions que ces trois-là, qui servent à mesurer et jamais à ajuster le prompt.

## Mesurer, puis choisir le modèle

La console de Seedext mesure déjà, pour chaque modèle et chaque version du prompt, le coût, la durée de l'appel et la qualité sur les réunions qui ont un corrigé. Deux suites logiques.

1. **Un aiguilleur de modèle (« auto-balancer »).** Un outil qui passe au modèle supérieur quand la qualité mesurée tombe sous un seuil, et revient au plus petit quand l'écart ne paie pas son prix.
   - Le prix de l'écart se lit déjà dans la console. Large 4 coûte 4,7 fois plus que Small 4 à la lecture et 3,5 fois plus à l'écriture, sans compter son raisonnement. Il ne se justifie que si le rappel gagne assez de points.
   - La décision pourrait se prendre par organisation, par type de réunion, ou réunion par réunion. Par exemple, relancer sur le grand modèle une réunion dont la validation a retiré beaucoup de lignes sans preuve.
   - En production, presque aucune réunion n'a de corrigé. L'aiguilleur s'appuierait donc aussi sur des signaux indirects : la part des lignes que les personnes corrigent ou écartent, les lignes retirées par la validation, les termes inconnus.
   - Le choix reste mesuré et réversible : la console garde l'historique de chaque modèle, et une relance ne touche pas les lignes d'une personne (règle 8).
2. **Un jeu d'évaluation plus fourni, et par domaine.** Trois réunions corrigées suffisent pour la démo, pas pour décider.
   - Sur une vingtaine d'éléments, un écart de quelques points peut tenir du hasard.
   - En production, il faudrait des dizaines de réunions corrigées, réparties par domaine : juridique, technique, commercial, comité de direction. Un modèle peut bien faire sur l'un et mal sur l'autre. Le seuil de l'aiguilleur se fixerait alors par domaine.
   - C'est beaucoup de travail. Corriger une réunion prend du temps à des personnes qui connaissent le métier. Le jeu doit rester à part : il sert à mesurer, jamais à ajuster le prompt.
   - Les corrections faites dans l'application pourraient l'alimenter, mais seulement avec l'accord des clients : ce sont des données sensibles.

## Avant une vraie mise en service

- **Une vraie authentification** à la place du sélecteur. La session tient déjà dans un cookie signé et `httpOnly`, que seul le serveur lit.
- **L'envoi réel de l'e-mail de partage.**
- **Relancer une analyse après un changement de prompt ou de modèle.** La console de Seedext relance déjà les douze réunions d'un coup, pour la démo. En service, il faudrait choisir quelles réunions relancer, et prévenir les lecteurs quand un compte rendu déjà lu change. La base protège déjà les lignes touchées par une personne.
- **« Prise en compte » depuis « Partagé avec moi ».** Une personne qui reçoit une action partagée la lit, mais ne peut pas la marquer prise en compte : la base ne laisse modifier une ligne qu'aux personnes qui écrivent dans la réunion. Il faudrait une règle de plus dans `db/acces.sql`, qui ne permette que cela, avec son test dans `test/authz/` et de nouvelles empreintes. Reste à décider qui en a le droit : toute personne qui a reçu l'action, ou seulement la personne responsable de l'action.
