# Jeu de données de l'exercice

Toutes les données sont synthétiques : organisations, personnes et réunions sont fictives.

## Fichiers

- `organizations.json` : les deux organisations.
- `users.json` : les utilisateurs, avec leur organisation et leur rôle (`admin` ou `member`).
- `meetings.json` : les 12 réunions.
- `transcripts/` : une transcription par réunion, nommée d'après l'identifiant de la réunion.

## Champs de `meetings.json`

- `id`, `organization_id`, `title`
- `started_at` : début de la réunion, au format ISO 8601.
- `duration_minutes` : durée de l'enregistrement.
- `owner_id` : l'utilisateur propriétaire de la réunion.
- `participant_ids` : les utilisateurs présents.
- `external_participants` : les personnes présentes qui n'ont pas de compte.
- `shared_with` : les utilisateurs avec qui la réunion a été partagée.
- `language` : langue ou langues parlées.
- `source` : `assistant` pour une réunion enregistrée par l'assistant, `import` pour un fichier audio importé.
- `transcript` : chemin de la transcription.

## Format d'une transcription

```json
{
  "meeting_id": "m-001",
  "turns": [
    {"speaker": "Hugo Lemaire", "start": 0.0, "end": 14.2, "text": "..."}
  ]
}
```

`start` et `end` sont en secondes depuis le début de l'enregistrement.
