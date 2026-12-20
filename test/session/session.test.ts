// Sélecteur d'utilisateur : la liste se lit sans utilisateur, le choix est gardé dans un cookie
// signé et httpOnly, et l'API ne lit l'identité nulle part ailleurs (cadrage, point 4).
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { call, createTestApp, signIn } from '../setup/http.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));

let db: TestDb;
let app: NestFastifyApplication;
let otherApp: NestFastifyApplication;

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  app = await createTestApp(db);
  otherApp = await createTestApp(db, 'un-autre-secret-de-session-0123456789');
});
afterAll(async () => {
  await app?.close();
  await otherApp?.close();
  await db?.close();
});

test('la date de démo de l’en-tête se lit sans utilisateur', async () => {
  const result = await call(app, 'GET', '/api/demo');
  expect(result.status).toBe(200);
  expect(result.json).toEqual({ today: '2026-11-13' });
});

describe('liste du sélecteur', () => {
  test('se lit sans utilisateur : les 22 personnes, nom, fonction et organisation, sans e-mail', async () => {
    const result = await call(app, 'GET', '/api/demo-users');
    expect(result.status).toBe(200);
    expect(result.json.users).toHaveLength(22);
    for (const user of result.json.users) {
      expect(Object.keys(user).sort()).toEqual(['id', 'name', 'org_name', 'title']);
    }
    expect(result.body).not.toContain('@');
  });

  test('laisse la connexion en app_login, sans rôle ni identité', async () => {
    const single = postgres(db.loginUrl, { max: 1, onnotice: () => {} });
    try {
      const users = await new Db(single).listDemoUsers();
      expect(users).toHaveLength(22);
      const [state] = await single<{ role: string; uid: string | null }[]>`
        SELECT current_user AS role, nullif(current_setting('app.user_id', true), '') AS uid`;
      expect(state).toEqual({ role: 'app_login', uid: null });
    } finally {
      await single.end();
    }
  });

  test('ne donne aucun autre droit que cette lecture', async () => {
    const single = postgres(db.loginUrl, { max: 1, onnotice: () => {} });
    try {
      // Même chemin que listDemoUsers, sans identité : les règles ne laissent rien voir
      const rows = await single.begin(async (tx) => {
        await tx`SET LOCAL ROLE app_api`;
        return tx`SELECT id FROM meeting UNION ALL SELECT id FROM app_user`;
      });
      expect(rows).toHaveLength(0);
    } finally {
      await single.end();
    }
  });
});

describe('choisir une personne', () => {
  test('pose un cookie signé, httpOnly, SameSite=Strict, et renvoie la personne', async () => {
    const result = await call(app, 'POST', '/api/session', { body: { user_id: 'u-102' } });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ id: 'u-102', name: 'Hugo Lemaire', org_id: 'org-tilleul' });
    const cookie = result.setCookie.find((c) => c.startsWith('releve_session='));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Strict/);
    expect(cookie).toMatch(/; Path=\//);
    // Signé : la valeur n'est pas l'identifiant seul
    expect(cookie!.split(';')[0]).not.toBe('releve_session=u-102');
  });

  test('personne inconnue : 404, aucun cookie', async () => {
    const result = await call(app, 'POST', '/api/session', { body: { user_id: 'u-999' } });
    expect(result.status).toBe(404);
    expect(result.json).toEqual({ error: 'introuvable' });
    expect(result.setCookie).toEqual([]);
  });

  test('corps invalide : 400, aucun cookie', async () => {
    for (const body of [{}, { user_id: 42 }, { user_id: 'u-102', role: 'admin' }, { user_id: "u-102'; --" }]) {
      const result = await call(app, 'POST', '/api/session', { body });
      expect(result.status).toBe(400);
      expect(result.setCookie).toEqual([]);
    }
  });

  test('sans JSON (formulaire d’un autre site) : 415, aucun cookie', async () => {
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
      const response = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: '/api/session',
        headers: { 'content-type': type },
        payload: 'user_id=u-102',
      });
      expect(response.statusCode, type).toBe(415);
      expect(response.headers['set-cookie']).toBeUndefined();
    }
  });
});

describe('qui suis-je ?', () => {
  test('sans cookie : 401', async () => {
    const result = await call(app, 'GET', '/api/me');
    expect(result.status).toBe(401);
    expect(result.json).toEqual({ error: 'non_authentifie' });
  });

  test('avec le cookie : la personne choisie, avec son e-mail et son organisation', async () => {
    const cookie = await signIn(app, 'u-207');
    const result = await call(app, 'GET', '/api/me', { cookie });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({
      id: 'u-207',
      name: expect.any(String),
      title: expect.any(String),
      email: expect.stringContaining('@'),
      org_id: 'org-trois-rivieres',
      org_name: expect.any(String),
    });
  });

  test('un cookie non signé, modifié ou signé avec un autre secret : 401', async () => {
    const valid = await signIn(app, 'u-102');
    const signature = valid.slice(valid.indexOf('.'));
    const forged = [
      'releve_session=u-101',
      `releve_session=u-101${signature}`,
      valid.slice(0, -2) + 'xx',
      await signIn(otherApp, 'u-101'),
    ];
    for (const cookie of forged) {
      const result = await call(app, 'GET', '/api/me', { cookie });
      expect(result.status, cookie).toBe(401);
    }
  });

  test('un cookie bien signé pour une personne inconnue : 401', async () => {
    const signed = app.getHttpAdapter().getInstance().signCookie('u-999');
    const result = await call(app, 'GET', '/api/me', { cookie: `releve_session=${signed}` });
    expect(result.status).toBe(401);
  });

  test('l’identité ne vient jamais de l’URL, d’un en-tête ou d’un autre cookie', async () => {
    const cookie = await signIn(app, 'u-102');
    const attempts = [
      call(app, 'GET', '/api/me?user_id=u-101', { cookie }),
      call(app, 'GET', '/api/me', { cookie, headers: { 'x-user-id': 'u-101', 'x-forwarded-user': 'u-101' } }),
      call(app, 'GET', '/api/me', { cookie: `${cookie}; user_id=u-101; app.user_id=u-101` }),
    ];
    for (const result of await Promise.all(attempts)) {
      expect(result.status).toBe(200);
      expect(result.json.id).toBe('u-102');
    }
    const withoutCookie = await call(app, 'GET', '/api/me?user_id=u-101', { headers: { 'x-user-id': 'u-101' } });
    expect(withoutCookie.status).toBe(401);
  });
});

test('changer de personne : le cookie est effacé', async () => {
  const result = await call(app, 'DELETE', '/api/session');
  expect(result.status).toBe(204);
  const cookie = result.setCookie.find((c) => c.startsWith('releve_session='));
  expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/);
});
