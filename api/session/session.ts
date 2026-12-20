// Qui suis-je ? Le choix du sélecteur est gardé dans un cookie signé (le navigateur ne peut pas
// le falsifier) et httpOnly (le JavaScript de la page ne peut pas le lire). L'API lit
// l'utilisateur dans ce cookie, et jamais dans une URL, un en-tête ou un corps de requête.
import type { CookieSerializeOptions } from '@fastify/cookie';
import { createParamDecorator, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { USER_ID } from '../db.ts';

export const SESSION_COOKIE = 'releve_session';

const COOKIE_OPTIONS: CookieSerializeOptions = {
  signed: true,
  httpOnly: true,
  // Jamais envoyé par une requête partie d'un autre site. L'interface et l'API ont la même origine.
  sameSite: 'strict',
  path: '/',
  // Secure dès que la requête arrive en HTTPS. La démo tourne en HTTP, sur la machine locale.
  secure: 'auto',
};

export function setSession(reply: FastifyReply, userId: string): void {
  void reply.setCookie(SESSION_COOKIE, userId, COOKIE_OPTIONS);
}

export function clearSession(reply: FastifyReply): void {
  void reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** L'identifiant lu dans le cookie, s'il est bien signé et bien formé. Sinon null. */
export function sessionUserId(request: FastifyRequest): string | null {
  const raw = request.cookies[SESSION_COOKIE];
  if (raw === undefined) return null;
  const { valid, value } = request.unsignCookie(raw);
  if (!valid || value === null || !USER_ID.test(value)) return null;
  return value;
}

/** Paramètre de route : la personne choisie. Sans cookie valable, 401 avant d'entrer dans la route. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const userId = sessionUserId(context.switchToHttp().getRequest<FastifyRequest>());
  if (userId === null) throw new UnauthorizedException({ error: 'non_authentifie' });
  return userId;
});
