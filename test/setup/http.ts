// Appels HTTP sur l'application montée en mémoire (inject de Fastify), sans réseau.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApp } from '../../api/app.ts';
import { Db } from '../../api/db.ts';
import type { TestDb } from './database.ts';

export const INGEST_KEY = 'cle-de-service-pour-les-tests';
export const SESSION_SECRET = 'secret-de-session-pour-les-tests-0123456789';

export function createTestApp(db: TestDb, sessionSecret = SESSION_SECRET): Promise<NestFastifyApplication> {
  return createApp({ db: new Db(db.login), ingestKey: INGEST_KEY, sessionSecret });
}

export type HttpResult = {
  status: number;
  body: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- réponse lue dans les tests
  json: any;
  setCookie: string[];
};

export async function call(
  app: NestFastifyApplication,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  options: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<HttpResult> {
  const response = await app.getHttpAdapter().getInstance().inject({
    method,
    url,
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { payload: JSON.stringify(options.body) }),
  });
  const header = response.headers['set-cookie'];
  const setCookie = header === undefined ? [] : Array.isArray(header) ? header : [String(header)];
  let json: unknown = null;
  try {
    json = response.json();
  } catch {
    json = null;
  }
  return { status: response.statusCode, body: response.body, json, setCookie };
}

/** Choisit une personne dans le sélecteur et renvoie l'en-tête Cookie à présenter ensuite. */
export async function signIn(app: NestFastifyApplication, userId: string): Promise<string> {
  const result = await call(app, 'POST', '/api/session', { body: { user_id: userId } });
  if (result.status !== 200) throw new Error(`connexion refusée pour ${userId} : ${result.status}`);
  const cookie = result.setCookie.find((c) => c.startsWith('releve_session='));
  if (!cookie) throw new Error('aucun cookie de session');
  return cookie.split(';')[0]!;
}
