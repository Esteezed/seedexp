// Toutes les erreurs passent ici. Règle 10 : aucune réponse ni aucun log ne recopie
// le contenu reçu ou un message d'erreur, qui peut contenir des données (PostgreSQL, JSON.parse).
import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { errorCode, log } from '../shared/log.ts';

const DEFAULT_CODES: Record<number, string> = {
  400: 'requete_invalide',
  401: 'non_authentifie',
  404: 'introuvable',
  413: 'trop_volumineux',
  415: 'type_non_gere',
};
const defaultCode = (status: number) => DEFAULT_CODES[status] ?? (status < 500 ? 'requete_invalide' : 'erreur_interne');

/** Nos corps d'erreur ont un code « error » et jamais « statusCode », contrairement à ceux de NestJS. */
function isOwnBody(body: unknown): body is { error: string } {
  return typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string'
    && !('statusCode' in body);
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      void reply.status(status).send(isOwnBody(body) ? body : { error: defaultCode(status) });
      return;
    }
    // Erreurs de Fastify avant nos routes : JSON illisible, corps trop gros...
    const status = (exception as { statusCode?: unknown } | null)?.statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      void reply.status(status).send({ error: defaultCode(status) });
      return;
    }
    log.error({ event: 'erreur_interne', code: errorCode(exception) });
    void reply.status(500).send({ error: 'erreur_interne' });
  }
}
