// Recherche par mots de l'Accueil : un filtre sur les trois onglets, jamais une porte dérobée.
// Ce qu'une personne ne peut pas lire (une autre organisation, le sujet d'une ligne partagée
// sans la case « Inclure le contexte et la citation ») ne peut pas non plus la faire trouver.
import { fileURLToPath } from 'node:url';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Db } from '../../api/db.ts';
import { loadDataDirectory } from '../../api/ingest/load-data.ts';
import { createTestDatabase, type TestDb } from '../setup/database.ts';
import { createReportFixture, type ReportFixture } from '../setup/fixtures.ts';
import { call, createTestApp, signIn } from '../setup/http.ts';

const dataDir = fileURLToPath(new URL('../../data', import.meta.url));

let db: TestDb;
let app: NestFastifyApplication;
let f: ReportFixture;
const cookies = new Map<string, string>();

beforeAll(async () => {
  db = await createTestDatabase();
  await loadDataDirectory(new Db(db.login), dataDir);
  f = await createReportFixture(db.superuser);
  // Chacun est responsable de la ligne qu'il a reçue : elle entre aussi dans « Mes actions »
  await db.superuser`UPDATE item SET kind = 'action', owner_id = 'u-105' WHERE id = ${f.sharedWithoutQuote}`;
  await db.superuser`UPDATE item SET kind = 'action', owner_id = 'u-106' WHERE id = ${f.sharedWithQuote}`;
  await db.superuser`UPDATE item SET kind = 'action', owner_id = 'u-103' WHERE id = ${f.notShared}`;
  app = await createTestApp(db);
  for (const user of ['u-102', 'u-103', 'u-105', 'u-106', 'u-201']) cookies.set(user, await signIn(app, user));
});
afterAll(async () => {
  await app?.close();
  await db?.close();
});

const get = (user: string, url: string) => call(app, 'GET', url, { cookie: cookies.get(user)! });
const meetingIds = async (user: string, q: string) =>
  (await get(user, `/api/meetings?q=${encodeURIComponent(q)}`)).json.meetings.map((m: { id: string }) => m.id);
const itemIds = async (user: string, url: string, q: string) =>
  (await get(user, `${url}?q=${encodeURIComponent(q)}`)).json.items.map((i: { id: number }) => i.id);

describe('Réunions', () => {
  test('un mot du sujet, du contexte ou d’une ligne trouve la réunion', async () => {
    expect(await meetingIds('u-102', 'Sujet de test')).toEqual(['m-001']);
    expect(await meetingIds('u-102', 'contexte')).toEqual(['m-001']);
    expect(await meetingIds('u-102', 'non partagé')).toEqual(['m-001']);
  });

  test('tous les mots doivent être présents, sans tenir compte des majuscules ni des accents', async () => {
    expect(await meetingIds('u-102', 'ELEMENT partage')).toEqual(['m-001']);
    expect(await meetingIds('u-102', 'élément introuvable')).toEqual([]);
  });

  test('le titre de la réunion compte, et le total suit le filtre', async () => {
    const { json } = await get('u-102', `/api/meetings?q=${encodeURIComponent('semaine 2')}`);
    expect(json.meetings.map((m: { id: string }) => m.id)).toEqual(['m-002']);
    expect(json.total).toBe(1);
  });

  test('une personne : le nom du responsable d’une ligne', async () => {
    expect(await meetingIds('u-102', 'ines')).toEqual(['m-001']);
  });

  test('rien d’une réunion sans accès, ni d’une autre organisation', async () => {
    expect(await meetingIds('u-201', 'Sujet de test')).toEqual([]);
    expect(await meetingIds('u-201', 'ines')).toEqual([]);
    // u-105 a reçu une ligne de m-001, pas la réunion
    expect(await meetingIds('u-105', 'Sujet de test')).toEqual([]);
    expect(await meetingIds('u-105', 'partagé')).toEqual([]);
  });

  test('% et _ sont des caractères comme les autres', async () => {
    expect(await meetingIds('u-102', '%')).toEqual([]);
    expect(await meetingIds('u-102', '_')).toEqual([]);
  });
});

describe('Partagé avec moi', () => {
  test('la ligne se trouve par son texte', async () => {
    expect(await itemIds('u-105', '/api/shared-with-me', 'partagé sans')).toEqual([f.sharedWithoutQuote]);
  });

  test('sans la case cochée, ni le sujet ni le contexte ne la font trouver', async () => {
    expect(await itemIds('u-105', '/api/shared-with-me', 'Sujet de test')).toEqual([]);
    expect(await itemIds('u-105', '/api/shared-with-me', 'contexte')).toEqual([]);
  });

  test('avec la case cochée, le contexte la fait trouver', async () => {
    expect(await itemIds('u-106', '/api/shared-with-me', 'contexte')).toEqual([f.sharedWithQuote]);
  });
});

describe('Mes actions', () => {
  test('par le texte, le sujet ou le contexte que la personne peut lire', async () => {
    expect(await itemIds('u-103', '/api/me/actions', 'contexte')).toEqual([f.notShared]);
    expect(await itemIds('u-103', '/api/me/actions', 'autre chose')).toEqual([]);
    expect(await itemIds('u-105', '/api/me/actions', 'partagé')).toEqual([f.sharedWithoutQuote]);
    expect(await itemIds('u-105', '/api/me/actions', 'contexte')).toEqual([]);
  });
});

test('une recherche trop longue est refusée', async () => {
  const result = await get('u-102', `/api/meetings?q=${'a'.repeat(101)}`);
  expect(result.status).toBe(400);
  expect(result.json).toEqual({ error: 'donnees_invalides' });
});

test('une recherche vide ne filtre rien', async () => {
  const all = (await get('u-102', '/api/meetings')).json.meetings.length;
  expect((await meetingIds('u-102', '   ')).length).toBe(all);
});
