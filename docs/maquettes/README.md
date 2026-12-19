# Maquettes

| Fichier | Écran | Vu par |
|---|---|---|
| `reunion` | Page Réunion, m-003 | Hugo Lemaire |
| `accueil` | Accueil, onglet « Réunions » | Hugo Lemaire |
| `accueil-mes-actions` | Accueil, onglet « Mes actions » | Hugo Lemaire |
| `accueil-partage-avec-moi` | Accueil, onglet « Partagé avec moi » | Hugo Lemaire |
| `partage` | Fenêtre de partage, m-006 | Camille Roussel |
| `etats-particuliers` | États particuliers et tableau « Ce qui se clique » | |

Chaque écran existe en `.html` (valeurs exactes), `.png` (1440 px) et `-telephone.png` (390 px). Les fichiers HTML sont figés : les clics n'y font rien.

## Messages affichés après un clic

| Où | Situation | Message | Couleur |
|---|---|---|---|
| Quel Julien ? | Rien de choisi | Choisissez une personne. | `#b3261e` |
| | Choix fait | Action attribuée à Julien Petit. | `#146c38` |
| | Plus tard | La question reste affichée sur la page Réunion. | `#3c3c46` |
| Qui est la voix ? | Choix fait | Voix 2 associée à Julien Carpentier. | `#146c38` |
| | Personne externe | Voix 2 notée comme personne externe. | `#146c38` |
| Terme inconnu | Champ vide | Écrivez d'abord la signification. | `#b3261e` |
| | Enregistré | Enregistré pour cette réunion. | `#146c38` |
| | Case cochée | Enregistré et ajouté au glossaire. | `#146c38` |
| | Ignoré | Terme ignoré pour cette réunion. | `#146c38` |
| Corriger une ligne | Enregistré | Ligne corrigée, signée Hugo Lemaire. | `#146c38` |
| | Annulé | Rien n'a été modifié. | `#3c3c46` |
| Deux corrections | Rien de choisi | Choisissez une version. | `#b3261e` |
| | Version de l'autre | La version d'Inès est conservée. | `#146c38` |
| | Sa version | Votre version remplace celle d'Inès. | `#146c38` |
| Échec de l'analyse | Réessayer | Analyse relancée, vous pouvez continuer à lire. | `#9cffff` sur fond sombre |
