# Réponses enregistrées de Mistral

Un fichier par réunion de `data/`, écrit par `npm run record` (appel payant, avec l'accord du responsable du projet).

Sans `MISTRAL_API_KEY`, le worker relit ces fichiers au lieu d'appeler Mistral, après quelques secondes d'attente, puis suit exactement le même code de validation et d'enregistrement. L'interface l'indique par « réponses enregistrées ».

Chaque fichier garde le modèle, la version du prompt et l'empreinte de l'entrée. Une réponse enregistrée avec un autre modèle ou une autre version du prompt n'est pas utilisée : la réunion passe en « Échec ».

Ces réponses contiennent le contenu des réunions de démonstration, comme `data/`.
