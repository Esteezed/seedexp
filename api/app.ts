// Construction de l'application NestJS sur Fastify. Utilisée par api/main.ts et par les tests.
import 'reflect-metadata';
import fastifyCookie from '@fastify/cookie';
import { Module, type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Db } from './db.ts';
import { ErrorFilter } from './errors.filter.ts';
import { IngestController } from './ingest/ingest.controller.ts';
import { OpsController, type OpsConfig } from './ops/ops.controller.ts';
import { ReadController } from './read/read.controller.ts';
import { SessionController } from './session/session.controller.ts';
import { DB, DEMO_TODAY, INGEST_KEY, OPS } from './tokens.ts';
import { ShareController } from './write/share.controller.ts';
import { WriteController } from './write/write.controller.ts';

export type AppDeps = {
  db: Db;
  ingestKey: string;
  /** Signe le cookie de session : sans lui, le navigateur pourrait choisir son identité. */
  sessionSecret: string;
  /** Date de référence fixe de la démo, affichée dans l'en-tête (AAAA-MM-JJ). */
  demoToday?: string;
  /** Console de l'opérateur : où lire l'instantané du worker, les rapports d'évaluation et les réponses enregistrées. */
  ops?: OpsConfig;
};

export const DEFAULT_OPS: OpsConfig = {
  snapshotFile: '/var/lib/releve/ops/instantane.json',
  modelFile: '/var/lib/releve/ops/modele.json',
  relaunchFile: '/var/lib/releve/ops/relance.json',
  evalDir: 'eval/resultats',
  recordingsDir: 'fixtures/mistral',
};

export const DEFAULT_DEMO_TODAY = '2026-11-13';

@Module({})
class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [IngestController, SessionController, ReadController, WriteController, ShareController, OpsController],
      providers: [
        { provide: DB, useValue: deps.db },
        { provide: INGEST_KEY, useValue: deps.ingestKey },
        { provide: DEMO_TODAY, useValue: deps.demoToday ?? DEFAULT_DEMO_TODAY },
        { provide: OPS, useValue: deps.ops ?? DEFAULT_OPS },
      ],
    };
  }
}

export async function createApp(deps: AppDeps): Promise<NestFastifyApplication> {
  // m-004 pèse 200 Ko ; on laisse de la marge pour les longs ateliers
  const adapter = new FastifyAdapter({ bodyLimit: 10 * 1024 * 1024, logger: false });
  // Pas de logger NestJS : ses messages ne passent pas par notre format sans contenu
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.register(deps), adapter, {
    logger: false,
    abortOnError: false,
    // Pas les lecteurs de NestJS, qui acceptent aussi les formulaires : un autre site pourrait
    // alors poster vers l'API avec un simple <form>. Seul le JSON de Fastify reste.
    bodyParser: false,
  });
  // Un <form enctype="text/plain"> part aussi sans contrôle du navigateur : refusé (415)
  app.getHttpAdapter().getInstance().removeContentTypeParser('text/plain');
  await app.register(fastifyCookie, { secret: deps.sessionSecret });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ErrorFilter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
