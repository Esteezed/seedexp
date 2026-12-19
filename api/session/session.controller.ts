// Sélecteur d'utilisateur de la démo : la liste, le choix, et « qui suis-je ? ».
// Il n'y a pas de vraie authentification (hors périmètre) : n'importe qui choisit n'importe qui.
// Ce qui compte est que l'identité, une fois choisie, ne vienne que du cookie signé.
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { USER_ID, type Db } from '../db.ts';
import { DB, DEMO_TODAY } from '../tokens.ts';
import { clearSession, CurrentUser, setSession } from './session.ts';

const chooseSchema = z.strictObject({ user_id: z.string().regex(USER_ID) });

export type Me = { id: string; name: string; title: string; email: string; org_id: string; org_name: string };

/** La personne et son organisation, lues sous son identité : les règles d'accès s'appliquent. */
function readMe(db: Db, userId: string): Promise<Me | undefined> {
  return db.withUser(userId, async (tx) => {
    const [me] = await tx<Me[]>`
      SELECT u.id, u.name, u.title, u.email, o.id AS org_id, o.name AS org_name
      FROM app_user u JOIN organization o ON o.id = u.org_id
      WHERE u.id = authz.uid()`;
    return me;
  });
}

@Controller()
export class SessionController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(DEMO_TODAY) private readonly demoToday: string,
  ) {}

  /** Ce que l'en-tête affiche avant toute personne choisie. Aucune donnée de la base. */
  @Get('demo')
  demo() {
    return { today: this.demoToday };
  }

  @Get('demo-users')
  async demoUsers() {
    return { users: await this.db.listDemoUsers() };
  }

  @Post('session')
  @HttpCode(200)
  async choose(@Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply): Promise<Me> {
    const parsed = chooseSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ error: 'donnees_invalides' });
    const me = await readMe(this.db, parsed.data.user_id);
    if (me === undefined) throw new NotFoundException({ error: 'introuvable' });
    setSession(reply, me.id);
    return me;
  }

  @Delete('session')
  @HttpCode(204)
  end(@Res({ passthrough: true }) reply: FastifyReply): void {
    clearSession(reply);
  }

  @Get('me')
  async me(@CurrentUser() userId: string, @Res({ passthrough: true }) reply: FastifyReply): Promise<Me> {
    const me = await readMe(this.db, userId);
    if (me === undefined) {
      // Cookie bien signé, mais la personne n'existe plus (base rechargée) : on l'efface
      clearSession(reply);
      throw new UnauthorizedException({ error: 'non_authentifie' });
    }
    return me;
  }
}
