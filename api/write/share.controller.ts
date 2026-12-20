// Routes du partage. Chacune lit l'utilisateur dans le cookie signé et passe par withUser :
// PostgreSQL décide qui partage. Sans droit, la réponse est un 404 (règle 3).
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { USER_ID, type Db } from '../db.ts';
import { itemIdFrom, meetingIdFrom, notFound } from '../read/common.ts';
import { CurrentUser } from '../session/session.ts';
import { DB } from '../tokens.ts';
import { parseBody, shareLinesSchema, shareMeetingSchema } from './schemas.ts';
import { listColleagues, shareLines, shareMeeting, unshareLine, unshareMeeting } from './share.ts';

function userIdFrom(raw: string): string {
  if (!USER_ID.test(raw)) throw notFound();
  return raw;
}

@Controller()
export class ShareController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('colleagues')
  colleagues(@CurrentUser() userId: string) {
    return this.db.withUser(userId, (tx) => listColleagues(tx));
  }

  @Post('meetings/:id/shares')
  @HttpCode(200)
  shareLines(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = meetingIdFrom(raw);
    const share = parseBody(shareLinesSchema, body);
    return this.db.withUser(userId, (tx) => shareLines(tx, id, share));
  }

  @Delete('items/:id/shares/:userId')
  @HttpCode(204)
  async unshareLine(@CurrentUser() userId: string, @Param('id') raw: string, @Param('userId') rawUser: string) {
    const id = itemIdFrom(raw);
    const target = userIdFrom(rawUser);
    await this.db.withUser(userId, (tx) => unshareLine(tx, id, target));
  }

  @Post('meetings/:id/access')
  @HttpCode(200)
  shareMeeting(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = meetingIdFrom(raw);
    const { user_ids } = parseBody(shareMeetingSchema, body);
    return this.db.withUser(userId, (tx) => shareMeeting(tx, id, user_ids));
  }

  @Delete('meetings/:id/access/:userId')
  @HttpCode(204)
  async unshareMeeting(@CurrentUser() userId: string, @Param('id') raw: string, @Param('userId') rawUser: string) {
    const id = meetingIdFrom(raw);
    const target = userIdFrom(rawUser);
    await this.db.withUser(userId, (tx) => unshareMeeting(tx, id, target));
  }
}
