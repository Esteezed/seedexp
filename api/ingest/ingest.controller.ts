// POST /api/ingest/meetings : la seule porte d'entrée des réunions.
// Protégée par une clé de service. Répond 202 dès que la réunion est enregistrée : l'analyse suit.
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Sql } from '../db.ts';
import { ingestPayloadSchema } from '../../shared/ingest-schema.ts';
import { log } from '../../shared/log.ts';
import { isValidServiceKey } from '../service-key.ts';
import { INGEST_KEY, SQL } from '../tokens.ts';
import { ingestMeeting } from './ingest.ts';

@Controller('ingest')
export class IngestController {
  constructor(
    @Inject(SQL) private readonly sql: Sql,
    @Inject(INGEST_KEY) private readonly ingestKey: string,
  ) {}

  @Post('meetings')
  @HttpCode(202)
  async receive(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    if (!isValidServiceKey(authorization, this.ingestKey)) {
      throw new UnauthorizedException({ error: 'cle_invalide' });
    }
    const parsed = ingestPayloadSchema.safeParse(body);
    if (!parsed.success) {
      // Le chemin et le code de chaque erreur, jamais la valeur reçue
      const issues = parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code }));
      throw new BadRequestException({ error: 'donnees_invalides', issues });
    }

    const started = performance.now();
    const result = await ingestMeeting(this.sql, parsed.data);
    const duration_ms = Math.round(performance.now() - started);
    switch (result.kind) {
      case 'created':
        log.info({
          event: 'reunion_recue', meeting_id: result.meetingId, job_id: result.jobId,
          turns: parsed.data.turns.length, duration_ms,
        });
        return { meeting_id: result.meetingId, job_id: result.jobId, already_received: false };
      case 'duplicate':
        log.info({ event: 'reunion_deja_recue', meeting_id: result.meetingId, duration_ms });
        return { meeting_id: result.meetingId, job_id: result.jobId, already_received: true };
      case 'conflict':
        log.warn({ event: 'reunion_contenu_different', meeting_id: result.meetingId });
        throw new ConflictException({ error: 'contenu_different', meeting_id: result.meetingId });
      case 'invalid_reference':
        log.warn({ event: 'reunion_reference_invalide', meeting_id: parsed.data.id, code: result.code });
        throw new UnprocessableEntityException({ error: result.code, ids: result.ids });
    }
  }
}
