// L'appel à Mistral, vérifié sans Mistral : un petit serveur local répond à sa place.
// On regarde la requête envoyée (modèle, température 0, limite de tokens, schéma strict)
// et la traduction des réponses et des erreurs en codes fixes, sans aucun contenu.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { MISTRAL_SETTINGS, MistralExtractor, mistralError, responseText, TruncatedResponse } from '../../worker/extractor.ts';
import { JobError } from '../../worker/jobs.ts';
import { OUTPUT_JSON_SCHEMA } from '../../worker/output-schema.ts';
import type { PreparedInput } from '../../worker/prepare.ts';

type Reply = { status: number; body: unknown };
let server: Server;
let url: string;
let requests: { path: string; auth: string | undefined; body: Record<string, unknown> }[];
let next: Reply;

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = '';
    req.on('data', (chunk: Buffer) => (data += chunk.toString()));
    req.on('end', () => resolve(data));
  });

beforeAll(async () => {
  server = createServer((req, res) => {
    void readBody(req).then((body) => {
      requests.push({ path: req.url ?? '', auth: req.headers.authorization, body: JSON.parse(body) as Record<string, unknown> });
      res.writeHead(next.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  requests = [];
});

const input: PreparedInput = {
  system: 'consignes', user: 'données', promptVersion: 'v-test', settings: MISTRAL_SETTINGS,
  inputHash: 'a'.repeat(64), glossary: [],
};
const completion = (content: unknown, finish = 'stop') => ({
  id: 'x', object: 'chat.completion', model: MISTRAL_SETTINGS.model, created: 1,
  choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }],
  usage: { prompt_tokens: 1234, completion_tokens: 56, total_tokens: 1290 },
});
const extractor = () => new MistralExtractor('cle-de-test', { serverURL: url, timeoutMs: 5_000 });

describe('requête', () => {
  test('un seul appel : modèle, température 0, limite de sortie, schéma JSON strict', async () => {
    next = { status: 200, body: completion('{"topics": []}') };
    const result = await extractor().extract('m-test', input);
    expect(result).toEqual({ raw: '{"topics": []}', tokensIn: 1234, tokensOut: 56 });
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request!.path).toBe('/v1/chat/completions');
    expect(request!.auth).toBe('Bearer cle-de-test');
    expect(request!.body).toMatchObject({
      model: 'mistral-small-2603',
      temperature: 0,
      max_tokens: MISTRAL_SETTINGS.maxTokens,
      reasoning_effort: 'none',
      messages: [{ role: 'system', content: 'consignes' }, { role: 'user', content: 'données' }],
      response_format: { type: 'json_schema', json_schema: { name: 'compte_rendu', strict: true, schema: OUTPUT_JSON_SCHEMA } },
    });
  });

  test('sans réglage de raisonnement : le paramètre n’est pas envoyé, le modèle garde le sien', async () => {
    next = { status: 200, body: completion('{"topics": []}') };
    const settings = { ...MISTRAL_SETTINGS, model: 'mistral-5-flash', reasoningEffort: null };
    await extractor().extract('m-test', { ...input, settings });
    expect(requests[0]!.body).toMatchObject({ model: 'mistral-5-flash' });
    expect(requests[0]!.body).not.toHaveProperty('reasoning_effort');
  });

  test('schéma strict : tout objet ferme ses champs et les exige tous', () => {
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (typeof node !== 'object' || node === null) return;
      const n = node as Record<string, unknown>;
      expect(n).not.toHaveProperty('$schema');
      if (n.type === 'object') {
        expect(n.additionalProperties).toBe(false);
        expect([...(n.required as string[])].sort()).toEqual(Object.keys(n.properties as object).sort());
      }
      if (n.type === 'integer') expect(n).not.toHaveProperty('minimum');
      Object.values(n).forEach(visit);
    };
    visit(OUTPUT_JSON_SCHEMA);
  });
});

describe('réponses et erreurs', () => {
  test('blocs de raisonnement ignorés, texte gardé', async () => {
    next = { status: 200, body: completion([{ type: 'thinking', thinking: [{ type: 'text', text: 'secret' }] }, { type: 'text', text: '{"a":1}' }]) };
    expect((await extractor().extract('m-test', input)).raw).toBe('{"a":1}');
    expect(responseText(null)).toBe('');
  });

  test('réponse coupée par la limite : échec durable, inutile de repayer', async () => {
    next = { status: 200, body: completion('{"topics": [', 'length') };
    const error = await extractor().extract('m-test', input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TruncatedResponse);
    // Le texte reçu et les tokens payés restent disponibles pour npm run record, le code reste fixe
    expect(error).toMatchObject({ code: 'reponse_tronquee', transient: false, raw: '{"topics": [', tokensIn: 1234, tokensOut: 56 });
    expect((error as Error).message).toBe('reponse_tronquee');
  });

  test.each([
    [429, 'mistral_429', true],
    [503, 'mistral_503', true],
    [401, 'mistral_401', false],
    [400, 'mistral_400', false],
  ])('HTTP %i : %s', async (status, code, transient) => {
    next = { status, body: { message: 'Phrase de la réunion recopiée par erreur' } };
    const error = await extractor().extract('m-test', input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobError);
    expect(error).toMatchObject({ code, transient });
    // Le code ne recopie jamais le corps de la réponse
    expect((error as JobError).message).toBe(code);
  });

  test('délai dépassé et connexion impossible : nouvelle tentative possible', () => {
    expect(mistralError({ name: 'RequestTimeoutError' })).toMatchObject({ code: 'mistral_delai', transient: true });
    expect(mistralError({ name: 'ConnectionError' })).toMatchObject({ code: 'mistral_connexion', transient: true });
    expect(mistralError(new Error('détail'))).toMatchObject({ code: 'mistral_erreur' });
  });
});
