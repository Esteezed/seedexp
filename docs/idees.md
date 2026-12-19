# Idées hors périmètre

Notées pour plus tard. Rien ici n'est prévu dans les étapes en cours.

- **Échéance calculée par le code à partir du jour prononcé.** Aujourd'hui, le modèle donne la date et le code la vérifie. Quand le modèle se trompe d'un jour (« vendredi » placé un samedi), la date est retirée. Elle est aussi perdue quand le modèle donne le jour sans la date. Le code connaît la date de la réunion : il pourrait calculer la date d'un « vendredi » ou d'un « mercredi » seul. Premier résultat de `npm run eval` : 3 échéances justes sur 7.
