// Construction de l'application NestJS sur Fastify. Utilisée par api/main.ts et par les tests.
import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Sql } from './db.ts';
import { ErrorFilter } from './errors.filter.ts';
import { IngestController } from './ingest/ingest.controller.ts';
import { INGEST_KEY, SQL } from './tokens.ts';

export type AppDeps = { sql: Sql; ingestKey: string };

@Module({})
class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [IngestController],
      providers: [
        { provide: SQL, useValue: deps.sql },
        { provide: INGEST_KEY, useValue: deps.ingestKey },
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
  });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ErrorFilter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
