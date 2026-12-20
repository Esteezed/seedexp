// Routes d'écriture de la page Réunion. Chacune lit l'utilisateur dans le cookie signé et passe
// par withUser : PostgreSQL décide qui écrit. Sans droit d'écriture, la réponse est un 404,
// identique à celle d'une ligne ou d'une réunion qui n'existe pas (règle 3).
import { Body, Controller, HttpCode, Inject, Param, Patch, Post, Put } from '@nestjs/common';
import type { Db } from '../db.ts';
import { itemIdFrom, meetingIdFrom } from '../read/common.ts';
import { CurrentUser } from '../session/session.ts';
import { DB } from '../tokens.ts';
import { addItem, correctItem, restoreItem, setDone, setNote, undoCorrection } from './items.ts';
import { associateVoice, retryAnalysis } from './meeting.ts';
import { addItemSchema, correctionSchema, doneSchema, noteSchema, parseBody, undoSchema, voiceSchema } from './schemas.ts';

@Controller()
export class WriteController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Patch('items/:id')
  correct(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = itemIdFrom(raw);
    const correction = parseBody(correctionSchema, body);
    return this.db.withUser(userId, (tx) => correctItem(tx, id, correction));
  }

  @Post('items/:id/restore')
  @HttpCode(200)
  restore(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = itemIdFrom(raw);
    const { version } = parseBody(undoSchema, body);
    return this.db.withUser(userId, (tx) => restoreItem(tx, id, version));
  }

  @Post('items/:id/undo')
  @HttpCode(200)
  undo(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = itemIdFrom(raw);
    const { version } = parseBody(undoSchema, body);
    return this.db.withUser(userId, (tx) => undoCorrection(tx, id, version));
  }

  @Put('items/:id/done')
  done(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = itemIdFrom(raw);
    const { done } = parseBody(doneSchema, body);
    return this.db.withUser(userId, (tx) => setDone(tx, id, done));
  }

  @Put('items/:id/note')
  note(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = itemIdFrom(raw);
    const { note } = parseBody(noteSchema, body);
    return this.db.withUser(userId, (tx) => setNote(tx, id, note));
  }

  @Post('meetings/:id/items')
  add(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = meetingIdFrom(raw);
    const item = parseBody(addItemSchema, body);
    return this.db.withUser(userId, (tx) => addItem(tx, id, item));
  }

  @Post('meetings/:id/voices')
  @HttpCode(200)
  voice(@CurrentUser() userId: string, @Param('id') raw: string, @Body() body: unknown) {
    const id = meetingIdFrom(raw);
    const voice = parseBody(voiceSchema, body);
    return this.db.withUser(userId, (tx) => associateVoice(tx, id, voice));
  }

  @Post('meetings/:id/retry')
  @HttpCode(202)
  retry(@CurrentUser() userId: string, @Param('id') raw: string) {
    const id = meetingIdFrom(raw);
    return this.db.withUser(userId, (tx) => retryAnalysis(tx, id));
  }
}
