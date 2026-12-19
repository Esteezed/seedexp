# Évaluation du 2026-12-19 à 18:22 (UTC)

- Modèle : mistral-small-2603, prompt v2, température 0, limite de sortie 32000 tokens
- Réponses : enregistrées (fixtures/mistral/)
- Comparaison par type, responsable et lignes communes. Un élément optional ne compte ni comme oubli ni comme erreur.

## Résumé

| Réunion | Trouvés | Oubliés | En trop | Optional trouvés | Précision | Rappel | Échéances justes |
|---|---|---|---|---|---|---|---|
| m-003 | 6 | 0 | 1 | 0 / 2 | 86 % | 100 % | 4 / 4 |
| m-010 | 6 | 1 | 1 | 0 / 1 | 86 % | 86 % | 4 / 4 |
| m-011 | 5 | 2 | 1 | 0 / 0 | 83 % | 71 % | 1 / 3 |
| **Total** | 17 | 3 | 3 | 0 / 3 | 85 % | 85 % | 9 / 11 |

Précision : part des éléments extraits qui sont attendus. Rappel : part des éléments attendus qui sont trouvés.

## m-003 : Point hebdo – mission Albane (semaine 3)

3306 tokens en entrée, 1123 en sortie. Retirés par la validation : 4 morceau(x) de réponse invalide(s) (élément, sujet, voix, terme...), 0 échéance(s).

**Trouvés (6)**

- Décision : « Abandonner le découpage en deux lots : un seul livrable, le lundi 30 novembre », extrait comme « Abandonner le découpage en deux lots pour le rapport » (lignes 2 en commun).
- Décision : « Repousser la visite de Tours en novembre, avant le 15 », extrait comme « Repousser la visite à Tours en novembre » (lignes 18, 19, 20 en commun).
- Action, u-104 : « Envoyer un planning en un seul lot », extrait comme « Refaire le planning en un seul lot » (lignes 6, 7 en commun).
- Action, u-102 : « Prévenir Camille Roussel que la facturation de novembre est décalée », extrait comme « Prévenir Camille Roussel du décalage de facturation » (lignes 8 en commun).
- Action, u-107 : « Nettoyer et consolider les données de l'ERP », extrait comme « Consolider les données pour un livrable exploitable » (lignes 11, 12 en commun).
- Action, u-102 : « Trouver une date pour la visite de Tours », extrait comme « Trouver une nouvelle date pour la visite à Tours » (lignes 20 en commun).

**Oubliés (0)**

- aucun

**En trop (1)**

- Action, à clarifier entre u-103 : « Finaliser le compte rendu de l'atelier » (lignes 14, 15).

**Optional (0 trouvé(s) sur 2)**

- non trouvé : « Visiter l'entrepôt du Mans » (lignes 16, 17)
- non trouvé : « Terminer le compte rendu de l'atelier » (lignes 14, 15)

## m-010 : Point juridique

3445 tokens en entrée, 1173 en sortie. Retirés par la validation : 4 morceau(x) de réponse invalide(s) (élément, sujet, voix, terme...), 0 échéance(s).

**Trouvés (6)**

- Décision : « Position sur le contrat Sinistra : refuser le plafond de responsabilité à 50 %, demander le maintien à 100 % et le déplafonnement en cas de violation de données », extrait comme « Maintenir le plafond de responsabilité à 100% pour Sinistra » (lignes 3 en commun).
- Décision : « Ne pas transiger avec M. Ferrand avant l'expertise du 12 novembre », extrait comme « Ne pas transiger avant l'expertise contradictoire du 12 novembre » (lignes 19 en commun).
- Action, u-207 : « Faire valider la position sur le plafond par la direction générale », extrait comme « Demander le déplafonnement en cas de violation de données à Sinistra » (lignes 4 en commun).
- Action, u-206 : « Rédiger l'avenant article 28 et l'envoyer à Sinistra », extrait comme « Rédiger un avenant avec clause RGPD conforme à l'article 28 » (lignes 11, 13 en commun).
- Action, u-214 : « Ajouter Sinistra comme sous-traitant dans le registre des traitements », extrait comme « Mettre à jour le registre des traitements pour inclure Sinistra comme sous-traitant » (lignes 14 en commun).
- Action, u-206 : « Envoyer à l'avocat de M. Ferrand une réponse d'attente, sans chiffre », extrait comme « Envoyer une réponse d'attente à l'avocat de Ferrand sans chiffre » (lignes 20, 21 en commun).

**Oubliés (1)**

- Action, u-204 : « Envoyer à Élodie les annexes signées à jour du contrat Sinistra » (lignes 5, 6, 7). rien d’extrait sur ces lignes.

**En trop (1)**

- Action, u-207 : « Faire valider la position par la direction générale » (lignes 4). Erreur probable : doublon de « Faire valider la position sur le plafond par la direction générale » ; Écrire à Sinistra au sujet du plafond : évoqué, mais personne n'est désigné.

**Optional (0 trouvé(s) sur 1)**

- non trouvé : « Ne pas diffuser le point RGPD hors de ce groupe tant que l'avenant n'est pas signé » (lignes 15)

## m-011 : Rétrospective – sprint 14

3443 tokens en entrée, 1293 en sortie. Retirés par la validation : 5 morceau(x) de réponse invalide(s) (élément, sujet, voix, terme...), 0 échéance(s).

**Trouvés (5)**

- Décision : « Limiter à deux tickets en cours par personne », extrait comme « Limiter à deux tickets en cours par personne » (lignes 26, 27, 28, 29 en commun).
- Décision : « Décaler le point quotidien à 9 h 15 à partir du lundi 26 octobre », extrait comme « Déplacer le point quotidien à 9h15 à partir de lundi » (lignes 32 en commun).
- Action, u-203 : « Reprendre les critères d'acceptation des six récits du prochain sprint », extrait comme « Revoir les critères d'acceptation avec les gestionnaires » (lignes 10, 11 en commun). Échéance attendue 2026-10-27, trouvée aucune.
- Action, u-209 : « Automatiser les déploiements en recette », extrait comme « Automatiser les déploiements en recette » (lignes 13, 14, 15 en commun).
- Action, u-202 : « Préparer la démo du parcours complet pour le comité de pilotage », extrait comme « Préparer la démo pour le comité de pilotage » (lignes 18 en commun). Échéance attendue 2026-11-03, trouvée aucune.

**Oubliés (2)**

- Action, u-209 : « Fournir à Julien Petit un jeu de données propre pour la démo » (lignes 18, 19). ses lignes servent déjà à un autre élément.
- Action, à clarifier entre u-202, u-203 : « Relancer l'éditeur pour le deuxième environnement de test » (lignes 20, 21, 22, 23). responsable trouvé : u-203.

**En trop (1)**

- Action, u-203 : « Relancer l'éditeur pour obtenir l'environnement de test » (lignes 21, 22, 23).

