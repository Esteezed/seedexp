import { Component, computed, inject, input, output, signal } from '@angular/core';
import { clock, sharedFirstName } from '../shared/format';
import { Button } from '../ui/button';
import { Choice } from '../ui/choice';
import { Quote } from '../ui/quote';
import { StateCard, type MessageTone } from '../ui/state-card';
import type { Item } from './meeting-api';
import { MeetingStore } from './meeting-store';

const SOMEONE_ELSE = '__autre__';

/**
 * « Quel Julien ? » (règle 9) : l'analyse n'a pas su départager plusieurs personnes. Elle ne
 * choisit jamais : une personne présente répond, sur la ligne, et sa réponse est une correction.
 */
@Component({
  selector: 'app-owner-question',
  imports: [StateCard, Choice, Quote, Button],
  template: `
    <app-state-card where="À clarifier" [title]="question()" [titleId]="uid + '-title'" [message]="message()" [tone]="tone()">
      <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="8.5" r="3.5" /><path d="M5 19.5c.8-3.4 3.5-5 7-5s6.2 1.6 7 5" />
      </svg>
      @if (quote(); as q) {
        <app-quote [who]="q.who" [text]="q.text" />
      }
      <div role="radiogroup" [attr.aria-labelledby]="uid + '-title'">
        @for (person of item().owner_candidates; track person.id) {
          <app-choice [name]="uid" [value]="person.id" [label]="person.name ?? person.id" [detail]="person.title"
            [checked]="picked() === person.id" (picked)="pick($event)" />
        }
        <app-choice [name]="uid" [value]="someoneElse" label="Quelqu’un d’autre" [checked]="picked() === someoneElse" (picked)="pick($event)" />
      </div>
      @if (picked() === someoneElse) {
        <label class="field other">
          <span>Qui</span>
          <select (change)="other.set($any($event.target).value)">
            <option value="">Choisir une personne</option>
            @for (person of others(); track person.id) {
              <option [value]="person.id">{{ person.name }}, {{ person.title }}</option>
            }
          </select>
        </label>
      }
      <ng-container cardFooter>
        <button appButton="primary" type="button" [disabled]="busy()" (click)="assign()">
          {{ item().kind === 'decision' ? 'Attribuer la décision' : 'Attribuer l’action' }}
        </button>
        <button appButton="discreet" type="button" (click)="later()">Plus tard</button>
      </ng-container>
    </app-state-card>
  `,
  styles: `
    :host {
      display: block;
      margin: 4px 0 14px 38px;
    }
    .other {
      margin-top: 14px;
    }
    @media (max-width: 700px) {
      :host {
        margin-left: 0;
      }
    }
  `,
})
export class OwnerQuestion {
  protected readonly store = inject(MeetingStore);
  protected readonly uid = `owner-${Math.random().toString(36).slice(2, 8)}`;
  protected readonly someoneElse = SOMEONE_ELSE;

  readonly item = input.required<Item>();
  /** « Plus tard » : la question se replie, la ligne reste « à clarifier ». */
  readonly deferred = output<void>();

  protected readonly picked = signal<string | null>(null);
  protected readonly other = signal('');
  protected readonly message = signal('');
  protected readonly tone = signal<MessageTone>('neutral');
  protected readonly busy = signal(false);

  protected readonly question = computed(() => {
    const names = this.item().owner_candidates.map((p) => p.name ?? '');
    const first = sharedFirstName(names);
    return first ? `Quel ${first} ?` : 'Qui s’en charge ?';
  });

  protected readonly quote = computed(() => {
    const idx = this.item().evidence[0]?.turn_idx;
    const turn = idx === undefined || idx === null ? undefined : this.store.turnsByIdx().get(idx);
    return turn === undefined ? null : { who: `${this.store.speakerName(turn.speaker)}, ${clock(turn.start)}`, text: turn.text };
  });

  protected readonly others = computed(() => {
    const candidates = new Set(this.item().owner_candidates.map((p) => p.id));
    return this.store.present().filter((p) => !candidates.has(p.id));
  });

  protected pick(value: string): void {
    this.picked.set(value);
    this.message.set('');
  }

  protected later(): void {
    this.deferred.emit();
  }

  protected async assign(): Promise<void> {
    const picked = this.picked();
    const ownerId = picked === SOMEONE_ELSE ? this.other() : picked;
    if (!ownerId) {
      this.message.set('Choisissez une personne.');
      this.tone.set('error');
      return;
    }
    this.busy.set(true);
    try {
      const item = this.item();
      const result = await this.store.correct(item, { owner_id: ownerId });
      if ('conflict' in result) {
        this.message.set('La ligne vient d’être modifiée par quelqu’un d’autre. Vérifiez-la avant de choisir.');
        this.tone.set('error');
        return;
      }
      const name = this.store.people().get(ownerId)?.name ?? '';
      const what = item.kind === 'decision' ? 'Décision attribuée' : 'Action attribuée';
      this.store.showToast({ text: `${what} à ${name}.`, undo: () => this.store.undo(result.saved).then(() => undefined) });
    } catch {
      this.message.set('L’enregistrement n’a pas abouti. Réessayez.');
      this.tone.set('error');
    } finally {
      this.busy.set(false);
    }
  }
}
