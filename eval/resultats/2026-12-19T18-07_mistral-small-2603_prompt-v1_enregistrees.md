# Évaluation du 2026-12-19 à 18:07 (UTC)

- Modèle : mistral-small-2603, prompt v1, température 0, limite de sortie 32000 tokens
- Réponses : enregistrées (fixtures/mistral/)
- Comparaison par type, responsable et lignes communes. Un élément optional ne compte ni comme oubli ni comme erreur.

## Résumé

| Réunion | Trouvés | Oubliés | En trop | Optional trouvés | Précision | Rappel | Échéances justes |
|---|---|---|---|---|---|---|---|
| m-003 | 6 | 0 | 0 | 1 / 2 | 100 % | 100 % | 2 / 4 |
| m-010 | 1 | 6 | 6 | 0 / 1 | 14 % | 14 % | - |
| m-011 | 5 | 2 | 2 | 0 / 0 | 71 % | 71 % | 1 / 3 |
| **Total** | 12 | 8 | 8 | 1 / 3 | 60 % | 60 % | 3 / 7 |

Précision : part des éléments extraits qui sont attendus. Rappel : part des éléments attendus qui sont trouvés.

## m-003 : Point hebdo – mission Albane (semaine 3)

2055 tokens en entrée, 1024 en sortie. Retirés par la validation : 0 élément(s), 1 échéance(s). Note : entrée différente de celle de l’enregistrement (réglages ou glossaire).

**Trouvés (6)**

- Décision : « Abandonner le découpage en deux lots : un seul livrable, le lundi 30 novembre », extrait comme « Un seul livrable complet pour le 30 novembre 2026 » (lignes 2 en commun).
- Décision : « Repousser la visite de Tours en novembre, avant le 15 », extrait comme « Repousser la visite à Tours en novembre » (lignes 18, 19, 20 en commun).
- Action, u-104 : « Envoyer un planning en un seul lot », extrait comme « Refaire le planning en un seul lot » (lignes 6, 7 en commun). Échéance attendue 2026-10-21, trouvée aucune.
- Action, u-102 : « Prévenir Camille Roussel que la facturation de novembre est décalée », extrait comme « Prévenir Camille Roussel du décalage de facturation » (lignes 8 en commun).
- Action, u-107 : « Nettoyer et consolider les données de l'ERP », extrait comme « Consolider les données pour un livrable exploitable » (lignes 11, 12 en commun). Échéance attendue 2026-10-23, trouvée aucune.
- Action, u-102 : « Trouver une date pour la visite de Tours », extrait comme « Trouver une nouvelle date pour la visite à Tours » (lignes 20 en commun).

**Oubliés (0)**

- aucun

**En trop (0)**

- aucun

**Optional (1 trouvé(s) sur 2)**

- trouvé : « Terminer le compte rendu de l'atelier », extrait comme « Finaliser le compte rendu de l'atelier »
- non trouvé : « Visiter l'entrepôt du Mans » (lignes 16, 17)

## m-010 : Point juridique

2194 tokens en entrée, 1196 en sortie. Retirés par la validation : 4 élément(s), 0 échéance(s). Note : entrée différente de celle de l’enregistrement (réglages ou glossaire).

**Trouvés (1)**

- Décision : « Ne pas transiger avec M. Ferrand avant l'expertise du 12 novembre », extrait comme « Ne pas transiger avant l'expertise contradictoire du 12 novembre » (lignes 19 en commun).

**Oubliés (6)**

- Décision : « Position sur le contrat Sinistra : refuser le plafond de responsabilité à 50 %, demander le maintien à 100 % et le déplafonnement en cas de violation de données » (lignes 3). extrait comme action.
- Action, u-207 : « Faire valider la position sur le plafond par la direction générale » (lignes 4). responsable trouvé : Bruno Lacroix.
- Action, u-204 : « Envoyer à Élodie les annexes signées à jour du contrat Sinistra » (lignes 5, 6, 7). responsable trouvé : Nadia Cherif.
- Action, u-206 : « Rédiger l'avenant article 28 et l'envoyer à Sinistra » (lignes 11, 13). responsable trouvé : Élodie Vasseur.
- Action, u-214 : « Ajouter Sinistra comme sous-traitant dans le registre des traitements » (lignes 14). responsable trouvé : Mathilde Renaud.
- Action, u-206 : « Envoyer à l'avocat de M. Ferrand une réponse d'attente, sans chiffre » (lignes 20, 21). responsable trouvé : Élodie Vasseur.

**En trop (6)**

- Action, Bruno Lacroix : « Demander le maintien du plafond à 100% et le déplafonnement en cas de violation de données » (lignes 3).
- Action, Bruno Lacroix : « Faire valider la position par la direction générale » (lignes 4). Erreur probable : Écrire à Sinistra au sujet du plafond : évoqué, mais personne n'est désigné.
- Action, Nadia Cherif : « Envoyer les annexes à jour pour la négociation » (lignes 5, 6, 7).
- Action, Élodie Vasseur : « Rédiger un avenant avec clause RGPD conforme à l'article 28 » (lignes 11, 13).
- Action, Mathilde Renaud : « Mettre à jour le registre des traitements pour inclure Sinistra comme sous-traitant » (lignes 14).
- Action, Élodie Vasseur : « Envoyer une réponse d'attente à l'avocat sans chiffre » (lignes 20, 21).

**Optional (0 trouvé(s) sur 1)**

- non trouvé : « Ne pas diffuser le point RGPD hors de ce groupe tant que l'avenant n'est pas signé » (lignes 15)

## m-011 : Rétrospective – sprint 14

2196 tokens en entrée, 1260 en sortie. Retirés par la validation : 0 élément(s), 0 échéance(s). Note : entrée différente de celle de l’enregistrement (réglages ou glossaire).

**Trouvés (5)**

- Décision : « Limiter à deux tickets en cours par personne », extrait comme « Limiter à deux tickets en cours par personne » (lignes 26, 27, 28, 29 en commun).
- Décision : « Décaler le point quotidien à 9 h 15 à partir du lundi 26 octobre », extrait comme « Déplacer le point quotidien à 9h15 à partir de lundi » (lignes 30, 31, 32 en commun).
- Action, u-203 : « Reprendre les critères d'acceptation des six récits du prochain sprint », extrait comme « Revoir les critères d'acceptation avec les gestionnaires » (lignes 10, 11 en commun). Échéance attendue 2026-10-27, trouvée aucune.
- Action, u-209 : « Automatiser les déploiements en recette », extrait comme « Automatiser les déploiements en recette » (lignes 13, 14, 15 en commun).
- Action, u-202 : « Préparer la démo du parcours complet pour le comité de pilotage », extrait comme « Préparer la démo pour le comité de pilotage » (lignes 18 en commun). Échéance attendue 2026-11-03, trouvée aucune.

**Oubliés (2)**

- Action, u-209 : « Fournir à Julien Petit un jeu de données propre pour la démo » (lignes 18, 19). ses lignes servent déjà à un autre élément.
- Action, à clarifier entre u-202, u-203 : « Relancer l'éditeur pour le deuxième environnement de test » (lignes 20, 21, 22, 23). responsable trouvé : u-203.

**En trop (2)**

- Décision : « Julien présente la démo au comité de pilotage » (lignes 17).
- Action, u-203 : « Relancer l'éditeur pour le deuxième environnement de test » (lignes 21, 23).

