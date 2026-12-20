// L'appel au modèle, derrière une interface : Mistral (payant) ou réponses enregistrées.
// Les deux suivent ensuite exactement le même code de validation et d'enregistrement.
// Aucune erreur ne recopie un message ou un corps de réponse : seulement un code fixe (règle 10).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Mistral } from '@mistralai/mistralai';
import { z } from 'zod';
import { log } from '../shared/log.ts';
import { JobError } from './jobs.ts';
import { OUTPUT_JSON_SCHEMA, OUTPUT_SCHEMA_NAME } from './output-schema.ts';
import type { ModelSettings, PreparedInput } from './prepare.ts';

/**
 * Modèle et réglages de l'appel. Ils entrent dans l'empreinte de l'entrée : les changer
 * provoque un nouvel appel au lieu de reprendre la réponse gardée.
 * reasoningEffort « none » : pas de raisonnement visible, réponse directe, moins de tokens.
 */
export const MISTRAL_SETTINGS: ModelSettings = {
  model: 'mistral-small-2603',
  temperature: 0,
  // 16 000 coupait la réponse de la réunion la plus longue (1 142 prises de parole)
  maxTokens: 32_000,
  reasoningEffort: 'none',
};

/**
 * Réponse coupée par la limite de sortie. Elle garde le texte reçu et les tokens payés, pour que
 * `npm run record` puisse les montrer sans repayer. Le worker n'en garde que le code.
 */
export class TruncatedResponse extends JobError {
  readonly raw: string;
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  constructor(raw: string, tokensIn: number | null, tokensOut: number | null) {
    super('reponse_tronquee', false);
    this.name = 'TruncatedResponse';
    this.raw = raw;
    this.tokensIn = tokensIn;
    this.tokensOut = tokensOut;
  }
}

export type ModelResponse = {
  raw: string;
  tokensIn: number | null;
  tokensOut: number | null;
};

export interface Extractor {
  /** Ce qui sera écrit dans job.response_source. */
  readonly source: 'mistral' | 'replay';
  readonly settings: ModelSettings;
  extract(meetingId: string, input: PreparedInput, signal?: AbortSignal): Promise<ModelResponse>;
}

/** Code d'une erreur de l'appel à Mistral, et si une nouvelle tentative peut réussir. */
export function mistralError(error: unknown): JobError {
  if (error instanceof JobError) return error;
  const e = error as { name?: unknown; statusCode?: unknown };
  if (typeof e.statusCode === 'number') {
    const transient = e.statusCode === 408 || e.statusCode === 429 || e.statusCode >= 500;
    return new JobError(`mistral_${e.statusCode}`, transient);
  }
  switch (e.name) {
    case 'RequestTimeoutError':
    case 'TimeoutError':
      return new JobError('mistral_delai', true);
    case 'ConnectionError':
      return new JobError('mistral_connexion', true);
    case 'RequestAbortedError':
    case 'AbortError':
      return new JobError('interrompu', true);
    default:
      return new JobError('mistral_erreur', true);
  }
}

type Content = string | { type: string; text?: string }[] | null | undefined;

/** Le texte de la réponse. Les blocs de raisonnement éventuels sont ignorés. */
export function responseText(content: Content): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((chunk) => (chunk.type === 'text' && typeof chunk.text === 'string' ? chunk.text : '')).join('');
}

export class MistralExtractor implements Extractor {
  readonly source = 'mistral' as const;
  readonly settings = MISTRAL_SETTINGS;
  readonly #client: Mistral;

  /** serverURL : seulement pour les tests, qui répondent à la place de Mistral sur la machine. */
  constructor(apiKey: string, options: { timeoutMs?: number; serverURL?: string } = {}) {
    // Pas de nouvelle tentative dans le SDK : la file de jobs s'en charge, de façon visible
    this.#client = new Mistral({
      apiKey,
      timeoutMs: options.timeoutMs ?? 300_000,
      retryConfig: { strategy: 'none' },
      ...(options.serverURL ? { serverURL: options.serverURL } : {}),
    });
  }

  async extract(_meetingId: string, input: PreparedInput, signal?: AbortSignal): Promise<ModelResponse> {
    let response;
    try {
      response = await this.#client.chat.complete(
        {
          model: input.settings.model,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
          temperature: input.settings.temperature,
          maxTokens: input.settings.maxTokens,
          ...(input.settings.reasoningEffort === null ? {} : { reasoningEffort: input.settings.reasoningEffort }),
          responseFormat: {
            type: 'json_schema',
            jsonSchema: { name: OUTPUT_SCHEMA_NAME, schemaDefinition: OUTPUT_JSON_SCHEMA, strict: true },
          },
        },
        signal ? { signal } : undefined,
      );
    } catch (error) {
      throw mistralError(error);
    }
    const choice = response.choices[0];
    const raw = responseText(choice?.message?.content as Content);
    // Réponse coupée : la même entrée serait coupée de nouveau, inutile de repayer
    if (choice?.finishReason === 'length' || choice?.finishReason === 'model_length') {
      throw new TruncatedResponse(raw, response.usage?.promptTokens ?? null, response.usage?.completionTokens ?? null);
    }
    if (!raw.trim()) throw new JobError('reponse_vide', true);
    return {
      raw,
      tokensIn: response.usage?.promptTokens ?? null,
      tokensOut: response.usage?.completionTokens ?? null,
    };
  }
}

/** Réponse enregistrée par `npm run record`, une par réunion, dans fixtures/mistral/. */
export const recordedResponseSchema = z.strictObject({
  meeting_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  model: z.string(),
  prompt_version: z.string(),
  input_hash: z.string().regex(/^[0-9a-f]{64}$/),
  recorded_at: z.iso.datetime(),
  tokens_in: z.number().int().nullable(),
  tokens_out: z.number().int().nullable(),
  duration_ms: z.number().int(),
  raw_response: z.string(),
});
export type RecordedResponse = z.infer<typeof recordedResponseSchema>;

export const RECORDINGS_DIR = 'fixtures/mistral';

/**
 * Sans clé : relit la réponse enregistrée de la réunion, après quelques secondes d'attente
 * pour que l'interface montre l'analyse en cours. Elle doit venir du même modèle et de la
 * même version du prompt, sinon la réunion échoue au lieu de montrer une réponse périmée.
 */
export class ReplayExtractor implements Extractor {
  readonly source = 'replay' as const;
  readonly settings = MISTRAL_SETTINGS;
  readonly #dir: string;
  readonly #delayMs: number;

  constructor(dir: string, delayMs = 3_000) {
    this.#dir = dir;
    this.#delayMs = delayMs;
  }

  async extract(meetingId: string, input: PreparedInput, signal?: AbortSignal): Promise<ModelResponse> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(meetingId)) throw new JobError('reponse_enregistree_absente', false);
    let recorded: RecordedResponse;
    try {
      const text = await readFile(join(this.#dir, `${meetingId}.json`), 'utf8');
      recorded = recordedResponseSchema.parse(JSON.parse(text));
    } catch {
      throw new JobError('reponse_enregistree_absente', false);
    }
    if (recorded.meeting_id !== meetingId || recorded.model !== input.settings.model
      || recorded.prompt_version !== input.promptVersion) {
      throw new JobError('reponse_enregistree_perimee', false);
    }
    // Le glossaire a pu changer depuis l'enregistrement : on le signale, sans contenu
    if (recorded.input_hash !== input.inputHash) log.warn({ event: 'replay_entree_differente', meeting_id: meetingId });
    if (this.#delayMs > 0) await sleep(this.#delayMs, undefined, { signal });
    return { raw: recorded.raw_response, tokensIn: recorded.tokens_in, tokensOut: recorded.tokens_out };
  }
}
