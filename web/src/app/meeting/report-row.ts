import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { dayMonth, ofName, shortDay, whenChanged } from '../shared/format';
import { Button } from '../ui/button';
import { Choice } from '../ui/choice';
import type { MessageTone } from '../ui/state-card';
import { ItemForm } from './item-form';
import type { Correction, Item } from './meeting-api';
import { MeetingStore } from './meeting-store';
import { OwnerQuestion } from './owner-question';

type Conflict = { current: Item; changes: Omit<Correction, 'version'> };

/** Un lien n'est cliquable que s'il est web : jamais javascript:, data: ou autre. */
const WEB_LINK = /^https?:\/\/\S+$/i;

/**
 * Une ligne du compte rendu : quoi, qui, quand (cadrage, point 7). Un clic l'ouvre et montre
 * sa citation dans la transcription. Les commandes n'apparaissent qu'une fois la ligne
 * ouverte, et seulement pour une personne présente : la lecture d'abord.
 */
@Component({
  selector: 'app-report-row',
  imports: [NgTemplateOutlet, Button, Choice, ItemForm, OwnerQuestion],
  template: `
    <div class="row" [id]="'item-' + item().id" [class.open]="open()">
      <div class="head">
        @if (item().kind === 'decision') {
          <span class="mark" role="img" aria-label="Décision">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1l7 7-7 7-7-7z" fill="#0655ff" /></svg>
          </span>
        } @else if (store.canEdit()) {
          <button type="button" class="mark tick" [attr.aria-pressed]="done()" [attr.aria-label]="doneLabel()" (click)="toggleDone()">
            <ng-container *ngTemplateOutlet="circle" />
          </button>
        } @else {
          <span class="mark" role="img" [attr.aria-label]="doneLabel()"><ng-container *ngTemplateOutlet="circle" /></span>
        }
        <ng-template #circle>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="8" [attr.fill]="done() ? '#101216' : '#ffffff'" stroke="#101216" stroke-width="1.6" />
            <path d="M6 10.3l2.7 2.7L14 7.6" fill="none" [attr.stroke]="done() ? '#ffffff' : 'transparent'" stroke-width="2"
              stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </ng-template>
        <button type="button" class="line" [attr.aria-expanded]="open()" (click)="store.selectItem(item().id)">
          <span class="title" [class.decision]="item().kind === 'decision'" [class.done]="done()">{{ item().title }}</span>
          <span class="meta">{{ meta() }}</span>
        </button>
      </div>

      @if (signature(); as text) {
        <p class="aside-line">{{ text }}</p>
      }
      @if (item().note?.missing_ref; as ref) {
        <p class="aside-line">Cité, absent de la transcription : {{ ref }}</p>
        @if (item().note?.note; as note) {
          <p class="aside-line">
            Lien ou note :
            @if (isLink(note)) {
              <a [href]="note" target="_blank" rel="noopener noreferrer">{{ note }}</a>
            } @else {
              {{ note }}
            }
          </p>
        }
      }

      @if (item().state === 'to_clarify' && store.canEdit() && !deferred()) {
        <app-owner-question [item]="item()" (deferred)="defer()" />
      }

      @if (open()) {
        @if (conflict(); as c) {
          <form class="conflict" (submit)="$event.preventDefault(); keep(c)" [attr.aria-labelledby]="uid + '-conflict'">
            <p class="conflict-title" [id]="uid + '-conflict'">{{ conflictTitle(c.current) }}</p>
            <p class="conflict-sub">Rien n’est perdu. Choisissez la version à garder.</p>
            <app-choice [name]="uid + '-version'" value="theirs" [label]="versionText(c.current)"
              [detail]="'Version ' + otherName(c.current, true) + ', ' + changedWhen(c.current)"
              [checked]="version() === 'theirs'" (picked)="version.set('theirs')" />
            <app-choice [name]="uid + '-version'" value="mine" [label]="mineText(c)" detail="Votre version"
              [checked]="version() === 'mine'" (picked)="version.set('mine')" />
            <div class="foot">
              <p class="message" [class]="tone()" role="status">{{ message() }}</p>
              <button appButton="primary" type="submit">Garder ce choix</button>
            </div>
          </form>
        } @else if (editing()) {
          <app-item-form mode="correct" [item]="item()" (closed)="corrected($event)" />
        } @else if (completing()) {
          <app-item-form mode="add" [topicId]="item().topic_id" [defaultKind]="item().kind" (closed)="completed($event.saved)" />
        } @else if (store.canEdit()) {
          <div class="commands">
            <button appButton="discreet" type="button" (click)="editing.set(true)">Corriger</button>
            <button appButton="discreet" type="button" (click)="completing.set(true)">Compléter</button>
            <button appButton="discreet" type="button" class="quiet" (click)="reject()">Retirer</button>
          </div>
        }
      }
    </div>
  `,
  styles: `
    .row {
      border-top: 1px solid var(--rule);
      margin: 0 -16px;
      padding: 4px 16px;
      transition: background-color 0.15s;
    }
    .row:hover {
      background: var(--hover);
    }
    .row.open {
      background: var(--selected);
      border-radius: 12px;
    }
    .head {
      display: flex;
      gap: 14px;
      align-items: flex-start;
    }
    .mark {
      flex: 0 0 24px;
      height: 48px;
      padding: 0;
      border: 0;
      border-radius: 8px;
      background: none;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .tick {
      flex-basis: 44px;
      margin: 0 -10px;
    }
    .tick:hover path {
      stroke: #b9bcc8;
    }
    .tick[aria-pressed='true']:hover path {
      stroke: #ffffff;
    }
    .line {
      flex: 1 1 0%;
      min-width: 0;
      min-height: 48px;
      padding: 11px 0;
      border: 0;
      border-radius: 8px;
      background: none;
      text-align: left;
      color: var(--text);
      display: flex;
      flex-wrap: wrap;
      gap: 2px 20px;
      justify-content: space-between;
    }
    .title {
      flex: 1 1 320px;
      font-size: 17px;
      line-height: 1.5;
      font-weight: 400;
    }
    .title.decision {
      font-weight: 600;
    }
    .title.done {
      text-decoration: line-through;
      color: var(--text-2);
    }
    .meta {
      font-size: 14px;
      line-height: 26px;
      color: var(--text-2);
      white-space: nowrap;
    }
    .aside-line {
      margin: -4px 0 10px 38px;
      font-size: 14px;
      color: var(--text-2);
      overflow-wrap: anywhere;
    }
    .commands {
      margin: 0 0 8px 26px;
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .commands .btn {
      padding: 0 12px;
      font-size: 14px;
    }
    .commands .quiet {
      color: var(--text-2);
    }
    app-item-form {
      display: block;
      margin-left: 38px;
    }
    .conflict {
      margin: 4px 0 12px 38px;
      padding: 18px;
      border: 1px solid var(--border);
      border-radius: 16px;
      background: var(--card);
    }
    .conflict-title {
      margin: 0;
      font-family: Archivo, sans-serif;
      font-size: 20px;
      line-height: 1.25;
    }
    .conflict-sub {
      margin: 6px 0 6px;
      font-size: 15px;
      color: var(--text-2);
    }
    .foot {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      margin-top: 14px;
    }
    .message {
      margin: 0;
      flex: 1 1 100%;
      font-size: 14px;
    }
    .message:empty {
      display: none;
    }
    .error {
      color: var(--error);
    }
    @media (max-width: 700px) {
      .row {
        margin: 0 -20px;
        padding: 4px 20px;
      }
      .line {
        flex-direction: column;
      }
      /* En colonne, la base de 320 px deviendrait une hauteur */
      .title {
        flex: 0 0 auto;
      }
      .meta {
        white-space: normal;
      }
      app-item-form,
      .conflict {
        margin-left: 0;
      }
      .commands {
        margin-left: 26px;
      }
    }
  `,
})
export class ReportRow {
  protected readonly store = inject(MeetingStore);
  protected readonly uid = `row-${Math.random().toString(36).slice(2, 8)}`;

  readonly item = input.required<Item>();

  protected readonly editing = signal(false);
  protected readonly completing = signal(false);
  protected readonly deferred = signal(false);
  protected readonly conflict = signal<Conflict | null>(null);
  protected readonly version = signal<'theirs' | 'mine' | null>(null);
  protected readonly message = signal('');
  protected readonly tone = signal<MessageTone>('neutral');

  protected readonly open = computed(() => this.store.selectedItemId() === this.item().id);
  protected readonly done = computed(() => this.item().done !== null);

  protected readonly doneLabel = computed(() => {
    const done = this.item().done;
    if (done === null) return this.store.canEdit() ? 'Marquer comme fait' : 'Action à faire';
    const who = done.by?.name ? ` par ${done.by.name}` : '';
    return `Fait${who} le ${dayMonth(done.at)}.${this.store.canEdit() ? ' Marquer comme à faire' : ''}`;
  });

  /** Qui, quand. Une décision dit qui l'a prise ; une action dit aussi pour quand. */
  protected readonly meta = computed(() => {
    const item = this.item();
    const who = this.store.personName(item.owner) ?? item.owner_label ?? (item.state === 'to_clarify' ? 'À clarifier' : null);
    const when = item.due_date ? shortDay(item.due_date) : item.due_text;
    if (item.kind === 'decision') return [who, when].filter((part) => part).join(', ');
    return `${who ?? 'Sans responsable'}, ${when ?? 'sans date'}`;
  });

  /** « Ajouté par Hugo Lemaire le 16 octobre, hors enregistrement », « Corrigé par Inès Benali, le 12 octobre ». */
  protected readonly signature = computed(() => {
    const item = this.item();
    const parts: string[] = [];
    if (item.added) {
      const offRecord = item.evidence.length === 0 ? ', hors enregistrement' : '';
      parts.push(`Ajouté par ${item.added.by?.name ?? 'une personne'} le ${dayMonth(item.added.at)}${offRecord}`);
    }
    if (item.corrected) parts.push(`Corrigé par ${item.corrected.by?.name ?? 'une personne'}, le ${dayMonth(item.corrected.at)}`);
    return parts.length === 0 ? null : `${parts.join('. ')}.`;
  });

  protected isLink(text: string): boolean {
    return WEB_LINK.test(text);
  }

  protected defer(): void {
    this.deferred.set(true);
    this.store.showToast({ text: 'La question reste affichée sur la page Réunion.' });
  }

  protected async toggleDone(): Promise<void> {
    try {
      const saved = await this.store.setDone(this.item(), !this.done());
      this.store.showToast({
        text: saved.done ? 'Action marquée comme faite.' : 'Action remise à faire.',
        undo: () => this.store.setDone(saved, saved.done === null).then(() => undefined),
      });
    } catch {
      this.store.showToast({ text: 'L’enregistrement n’a pas abouti. Réessayez.' });
    }
  }

  protected async reject(): Promise<void> {
    try {
      const result = await this.store.correct(this.item(), { state: 'rejected' });
      if ('conflict' in result) {
        this.conflict.set({ current: result.conflict, changes: { state: 'rejected' } });
        return;
      }
      this.store.selectItem(null);
      this.store.showToast({ text: 'Ligne retirée.', undo: () => this.#undo(result.saved) });
    } catch {
      this.store.showToast({ text: 'L’enregistrement n’a pas abouti. Réessayez.' });
    }
  }

  protected corrected(event: { saved: Item | null; conflict?: Conflict }): void {
    this.editing.set(false);
    if (event.conflict) {
      this.version.set(null);
      this.message.set('');
      this.conflict.set(event.conflict);
      return;
    }
    if (event.saved === null) {
      this.store.showToast({ text: 'Rien n’a été modifié.' });
      return;
    }
    const saved = event.saved;
    this.store.showToast({ text: `Ligne corrigée, signée ${saved.corrected?.by?.name ?? ''}.`, undo: () => this.#undo(saved) });
  }

  protected completed(saved: Item | null): void {
    this.completing.set(false);
    if (saved !== null) this.store.showToast({ text: 'Ligne ajoutée au compte rendu.' });
  }

  async #undo(saved: Item): Promise<void> {
    const ok = await this.store.undo(saved);
    this.store.showToast({ text: ok ? 'Correction annulée.' : 'Quelqu’un a modifié la ligne entre-temps : rien n’a été annulé.' });
  }

  // --- Deux corrections en même temps ----------------------------------------------------

  protected otherName(current: Item, withOf = false): string {
    const name = current.corrected?.by?.name ?? null;
    if (name === null) return withOf ? 'actuelle' : 'Quelqu’un';
    return withOf ? ofName(name) : name;
  }

  protected conflictTitle(current: Item): string {
    const name = current.corrected?.by?.name;
    return name ? `${name.split(' ')[0]} a modifié cette ligne avant vous` : 'Cette ligne a été modifiée avant vous';
  }

  protected changedWhen(current: Item): string {
    return current.corrected ? whenChanged(current.corrected.at) : 'à l’instant';
  }

  protected versionText(item: Pick<Item, 'title' | 'due_date'>): string {
    return item.due_date ? `${item.title}, ${shortDay(item.due_date)}` : item.title;
  }

  protected mineText(c: Conflict): string {
    if (c.changes.state === 'rejected') return 'Retirer la ligne';
    const title = c.changes.title ?? c.current.title;
    const due = c.changes.due_date === undefined ? c.current.due_date : c.changes.due_date;
    return this.versionText({ title, due_date: due });
  }

  protected async keep(c: Conflict): Promise<void> {
    const choice = this.version();
    const first = (c.current.corrected?.by?.name ?? 'l’autre personne').split(' ')[0];
    if (choice === null) {
      this.message.set('Choisissez une version.');
      this.tone.set('error');
      return;
    }
    if (choice === 'theirs') {
      this.conflict.set(null);
      this.store.showToast({ text: `La version ${ofName(first!)} est conservée.` });
      return;
    }
    try {
      const result = await this.store.correct(c.current, c.changes);
      if ('conflict' in result) {
        this.conflict.set({ current: result.conflict, changes: c.changes });
        this.message.set('La ligne vient encore de changer. Choisissez à nouveau.');
        this.tone.set('error');
        return;
      }
      this.conflict.set(null);
      this.store.showToast({ text: `Votre version remplace celle ${ofName(first!)}.`, undo: () => this.#undo(result.saved) });
    } catch {
      this.message.set('L’enregistrement n’a pas abouti. Réessayez.');
      this.tone.set('error');
    }
  }
}
