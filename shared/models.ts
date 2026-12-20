// Les modèles que la console de l'opérateur peut choisir, et leurs prix. Lu par l'API (coûts,
// choix permis), par le worker (réglages de l'appel) et affiché par la console.
// Prix et réglages relevés dans la documentation officielle de Mistral : à revoir quand un
// modèle ou ses prix changent. Prix en dollars convertis en euros à 0,85.

export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high';

/** Un choix de la console : un modèle de Mistral et son réglage de raisonnement. */
export type ModelProfile = {
  id: string;
  /** Le nom passé à l'API de Mistral. */
  model: string;
  label: string;
  /**
   * Chaque modèle a ses niveaux : Large 4 raisonne toujours et refuse « none ».
   * null : le paramètre n'est pas envoyé, le modèle garde son réglage par défaut.
   */
  reasoning_effort: ReasoningEffort | null;
  /** Préversion publique chez Mistral : le modèle peut encore changer. */
  preview: boolean;
  /** Euros par million de tokens. */
  input_eur_per_million: number;
  output_eur_per_million: number;
  card: string;
};

const LARGE_4 = {
  model: 'mistral-large-4-0',
  preview: false,
  input_eur_per_million: 0.595,
  output_eur_per_million: 1.785,
  card: 'https://docs.mistral.ai/models/mistral-large-4-0',
};

/** Du moins cher au plus cher. */
export const MODELS: readonly ModelProfile[] = [
  {
    id: 'mistral-small-2603',
    model: 'mistral-small-2603',
    label: 'Mistral Small 4',
    reasoning_effort: 'none',
    preview: false,
    input_eur_per_million: 0.1275,
    output_eur_per_million: 0.51,
    card: 'https://docs.mistral.ai/models/model-cards/mistral-small-4-0-26-03',
  },
  {
    // Sa fiche ne dit pas quels niveaux de raisonnement il accepte : on ne l'envoie pas
    id: 'mistral-5-flash',
    model: 'mistral-5-flash',
    label: 'Mistral 5 Flash',
    reasoning_effort: null,
    preview: true,
    input_eur_per_million: 0.1785,
    output_eur_per_million: 0.51,
    card: 'https://docs.mistral.ai/models/mistral-5-flash',
  },
  { ...LARGE_4, id: 'mistral-large-4-0:low', label: 'Mistral Large 4, raisonnement faible', reasoning_effort: 'low' },
  { ...LARGE_4, id: 'mistral-large-4-0:medium', label: 'Mistral Large 4, raisonnement moyen', reasoning_effort: 'medium' },
  // Le réglage recommandé par Mistral pour la meilleure qualité, et son réglage par défaut
  { ...LARGE_4, id: 'mistral-large-4-0:high', label: 'Mistral Large 4, raisonnement élevé', reasoning_effort: 'high' },
];

/** Le modèle des réponses enregistrées dans fixtures/mistral/ : le seul disponible sans clé. */
export const DEFAULT_MODEL = 'mistral-small-2603';

export const PRICES_CHECKED_ON = '2026-12-20';

export function modelProfile(id: string | null | undefined): ModelProfile | undefined {
  return MODELS.find((m) => m.id === id);
}

/** Le profil d'une analyse faite : son modèle d'API et le raisonnement envoyé. */
export function profileOf(model: string | null, reasoningEffort: string | null): ModelProfile | undefined {
  return MODELS.find((m) => m.model === model && m.reasoning_effort === reasoningEffort);
}
