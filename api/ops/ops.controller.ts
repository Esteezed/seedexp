// Console de l'opérateur, Seedext : ce que coûtent les analyses de tous ses clients.
// Ce n'est pas une personne d'une organisation : sa session a son propre cookie signé, qui
// n'ouvre aucune route des clients. Une session client n'ouvre pas la console : 404 (règle 3).
// Comme le sélecteur, la démo n'a pas de vraie authentification : n'importe qui peut ouvrir la
// session opérateur. En production, la console vivrait hors de l'application des clients.
import type { CookieSerializeOptions } from '@fastify/cookie';
import { Controller, Delete, Get, HttpCode, Inject, NotFoundException, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { OPS } from '../tokens.ts';
import { loadEvalSummary, loadRecordings, loadSnapshot } from './sources.ts';
import { buildUsage, type Usage } from './usage.ts';

export type OpsConfig = {
  /** Instantané écrit par le worker (worker/snapshot.ts). */
  snapshotFile: string;
  /** Rapports de `npm run eval`. */
  evalDir: string;
  /** Réponses enregistrées de Mistral : la durée de l'appel d'origine. */
  recordingsDir: string;
};

export const OPS_COOKIE = 'releve_ops';
const OPERATOR = 'seedext';

const COOKIE_OPTIONS: CookieSerializeOptions = { signed: true, httpOnly: true, sameSite: 'strict', path: '/', secure: 'auto' };

function isOperator(request: FastifyRequest): boolean {
  const raw = request.cookies[OPS_COOKIE];
  if (raw === undefined) return false;
  const { valid, value } = request.unsignCookie(raw);
  return valid && value === OPERATOR;
}

@Controller('ops')
export class OpsController {
  constructor(@Inject(OPS) private readonly config: OpsConfig) {}

  @Post('session')
  @HttpCode(200)
  open(@Res({ passthrough: true }) reply: FastifyReply) {
    void reply.setCookie(OPS_COOKIE, OPERATOR, COOKIE_OPTIONS);
    return { operator: 'Seedext' };
  }

  @Delete('session')
  @HttpCode(204)
  close(@Res({ passthrough: true }) reply: FastifyReply): void {
    void reply.clearCookie(OPS_COOKIE, { path: '/' });
  }

  @Get('usage')
  usage(@Req() request: FastifyRequest): Usage {
    if (!isOperator(request)) throw new NotFoundException({ error: 'introuvable' });
    return buildUsage(
      loadSnapshot(this.config.snapshotFile),
      loadRecordings(this.config.recordingsDir),
      loadEvalSummary(this.config.evalDir),
    );
  }
}
