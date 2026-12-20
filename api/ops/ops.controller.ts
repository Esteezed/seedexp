// Console de l'opérateur, Seedext : ce que coûtent les analyses de tous ses clients.
// Ce n'est pas une personne d'une organisation : sa session a son propre cookie signé, qui
// n'ouvre aucune route des clients. Une session client n'ouvre pas la console : 404 (règle 3).
// Comme le sélecteur, la démo n'a pas de vraie authentification : n'importe qui peut ouvrir la
// session opérateur. En production, la console vivrait hors de l'application des clients.
import type { CookieSerializeOptions } from '@fastify/cookie';
import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Post, Req, Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DEFAULT_MODEL, MODELS } from '../../shared/models.ts';
import { OPS } from '../tokens.ts';
import {
  loadEvalSummary, loadModelChoice, loadRecordings, loadSnapshot, relaunchPending, writeRequest,
} from './sources.ts';
import { buildUsage, type Usage } from './usage.ts';

export type OpsConfig = {
  /** Instantané écrit par le worker (worker/snapshot.ts). */
  snapshotFile: string;
  /** Rapports de `npm run eval`. */
  evalDir: string;
  /** Réponses enregistrées de Mistral : la durée de l'appel d'origine. */
  recordingsDir: string;
  /** Le modèle choisi, que le worker relit à chaque analyse. */
  modelFile: string;
  /** Une relance demandée, que le worker prend puis efface. */
  relaunchFile: string;
};

const modelIds = MODELS.map((m) => m.id) as [string, ...string[]];
const modelBodySchema = z.strictObject({ model: z.enum(modelIds) });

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
      { currentModel: loadModelChoice(this.config.modelFile), relaunchPending: relaunchPending(this.config.relaunchFile) },
    );
  }

  /**
   * Le modèle des analyses suivantes. Sans clé, le worker relit les réponses enregistrées, qui
   * n'existent que pour le modèle de départ : un autre modèle échouerait, il est refusé.
   */
  @Post('model')
  @HttpCode(200)
  chooseModel(@Req() request: FastifyRequest, @Body() body: unknown) {
    if (!isOperator(request)) throw new NotFoundException({ error: 'introuvable' });
    const parsed = modelBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: 'modele_inconnu' });
    const { model } = parsed.data;
    if (model !== DEFAULT_MODEL && loadSnapshot(this.config.snapshotFile)?.source !== 'mistral') {
      throw new ConflictException({ error: 'cle_absente' });
    }
    writeRequest(this.config.modelFile, { model, chosen_at: new Date().toISOString() });
    return { model };
  }

  /** Relancer l'analyse des réunions avec le modèle choisi. Le worker crée les analyses. */
  @Post('relaunch')
  @HttpCode(202)
  relaunch(@Req() request: FastifyRequest) {
    if (!isOperator(request)) throw new NotFoundException({ error: 'introuvable' });
    writeRequest(this.config.relaunchFile, { requested_at: new Date().toISOString() });
    return { requested: true };
  }
}
