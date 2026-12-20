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

## Avant une vraie mise en service

- **Une vraie authentification** à la place du sélecteur. La session tient déjà dans un cookie signé et `httpOnly`, que seul le serveur lit.
- **L'envoi réel de l'e-mail de partage.**
- **Relancer une analyse après un changement de prompt ou de modèle.** Aujourd'hui, on ne relance qu'après un échec. La base protège déjà les lignes touchées par une personne.
