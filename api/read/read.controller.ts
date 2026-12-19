// Routes de lecture. Chacune lit l'utilisateur dans le cookie signé, puis passe par withUser :
// c'est PostgreSQL qui décide de ce qui est visible. Pas d'accès = 404, jamais 403.
import { BadRequestException, Controller, Get, Inject, Param, Query } from '@nestjs/common';
import type { Db } from '../db.ts';
import { CurrentUser } from '../session/session.ts';
import { DB } from '../tokens.ts';
import { itemIdFrom, meetingIdFrom, notFound } from './common.ts';
import { listMyActions, listSharedWithMe, readItem } from './lines.ts';
import { listMeetings, readMeeting, readReport, readTranscript } from './meetings.ts';
import { searchWords } from './search.ts';

const PAGE = /^[1-9][0-9]{0,4}$/;

/** Le résultat, ou 404 s'il est absent : réunion invisible ou inexistante, c'est pareil. */
function found<T>(value: T | undefined): T {
  if (value === undefined) throw notFound();
  return value;
}

@Controller()
export class ReadController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('meetings')
  meetings(@CurrentUser() userId: string, @Query('page') page: string | undefined, @Query('q') q: unknown) {
    if (page !== undefined && !PAGE.test(page)) throw new BadRequestException({ error: 'page_invalide' });
    const words = searchWords(q);
    return this.db.withUser(userId, (tx) => listMeetings(tx, Number(page ?? 1), words));
  }

  @Get('meetings/:id')
  async meeting(@CurrentUser() userId: string, @Param('id') raw: string) {
    const id = meetingIdFrom(raw);
    return found(await this.db.withUser(userId, (tx) => readMeeting(tx, id)));
  }

  @Get('meetings/:id/transcript')
  async transcript(@CurrentUser() userId: string, @Param('id') raw: string) {
    const id = meetingIdFrom(raw);
    return found(await this.db.withUser(userId, (tx) => readTranscript(tx, id)));
  }

  @Get('meetings/:id/report')
  async report(@CurrentUser() userId: string, @Param('id') raw: string) {
    const id = meetingIdFrom(raw);
    return found(await this.db.withUser(userId, (tx) => readReport(tx, id)));
  }

  @Get('items/:id')
  async item(@CurrentUser() userId: string, @Param('id') raw: string) {
    const id = itemIdFrom(raw);
    return found(await this.db.withUser(userId, (tx) => readItem(tx, id)));
  }

  @Get('me/actions')
  myActions(@CurrentUser() userId: string, @Query('q') q: unknown) {
    const words = searchWords(q);
    return this.db.withUser(userId, (tx) => listMyActions(tx, words));
  }

  @Get('shared-with-me')
  sharedWithMe(@CurrentUser() userId: string, @Query('q') q: unknown) {
    const words = searchWords(q);
    return this.db.withUser(userId, (tx) => listSharedWithMe(tx, words));
  }
}
