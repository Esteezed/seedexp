// Les modèles que la console de l'opérateur peut choisir, et leurs prix. Lu par l'API (coûts,
// choix permis), par le worker (réglages de l'appel) et affiché par la console.
// Prix et réglages relevés dans la documentation officielle de Mistral : à revoir quand un
// modèle ou ses prix changent.

export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high';

export type ModelProfile = {
  /** Le nom passé à l'API de Mistral. */
  id: string;
  label: string;
  /** Large 4 raisonne toujours et refuse « none » : chaque modèle a son réglage. */
  reasoning_effort: ReasoningEffort;
  /** Euros par million de tokens. */
  input_eur_per_million: number;
  output_eur_per_million: number;
  card: string;
};

export const MODELS: readonly ModelProfile[] = [
  {
    id: 'mistral-small-2603',
    label: 'Mistral Small 4',
    reasoning_effort: 'none',
    input_eur_per_million: 0.1275,
    output_eur_per_million: 0.51,
    card: 'https://docs.mistral.ai/models/model-cards/mistral-small-4-0-26-03',
  },
  {
    // Le réglage recommandé par Mistral pour la meilleure qualité
    id: 'mistral-large-4-0',
    label: 'Mistral Large 4',
    reasoning_effort: 'high',
    input_eur_per_million: 0.595,
    output_eur_per_million: 1.785,
    card: 'https://docs.mistral.ai/models/mistral-large-4-0',
  },
];

/** Le modèle des réponses enregistrées dans fixtures/mistral/ : le seul disponible sans clé. */
export const DEFAULT_MODEL = 'mistral-small-2603';

export const PRICES_CHECKED_ON = '2026-12-20';

export function modelProfile(id: string | null | undefined): ModelProfile | undefined {
  return MODELS.find((m) => m.id === id);
}
