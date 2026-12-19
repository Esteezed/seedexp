import { Component, computed, inject, input, output, signal, type OnInit } from '@angular/core';
import { clock } from '../shared/format';
import { Button } from '../ui/button';
import { Choice } from '../ui/choice';
import { Quote } from '../ui/quote';
import type { MessageTone } from '../ui/state-card';
import type { Correction, Item, NewItem } from './meeting-api';
import { MeetingStore } from './meeting-store';

/** Valeur du champ « Qui » quand le responsable n'a pas de compte : on le garde tel quel. */
const KEEP_LABEL = '__keep__';

const ERRORS: Record<string, string> = {
  responsable_invalide: 'Cette personne n’a pas accès à la réunion.',
  ligne_inconnue: 'Cette ligne de la transcription n’existe pas.',
  deja_garde: 'Cet engagement a déjà été gardé.',
};

/**
 * Corriger sur place, sans fenêtre (maquette « Corriger sans quitter la page »), ou ajouter
 * une ligne : « Compléter » un sujet, depuis une prise de parole, ou « Écrire à la main ».
 * Rien n'est signé ici : la base signe chaque changement au nom de la personne connectée.
 */
@Component({
  selector: 'app-item-form',
  imports: [Button, Choice, Quote],
  template: `
    <form class="form" (submit)="$event.preventDefault(); save()" [attr.aria-label]="formLabel()">
      @if (quote(); as q) {
        <app-quote [who]="q.who" [text]="q.text" />
      } @else if (mode() === 'add') {
        <p class="hint">Sans citation : la ligne sera marquée « hors enregistrement ».</p>
      }
      @if (mode() === 'add') {
        <fieldset class="kinds">
          <legend class="visually-hidden">Type de ligne</legend>
          <app-choice [name]="uid + '-kind'" value="action" label="Action" [checked]="kind() === 'action'" (picked)="kind.set('action')" />
          <app-choice [name]="uid + '-kind'" value="decision" label="Décision" [checked]="kind() === 'decision'" (picked)="kind.set('decision')" />
        </fieldset>
      }
      <label class="field">
        <span>{{ kind() === 'decision' ? 'Décision' : 'Action' }}</span>
        <input type="text" maxlength="500" [value]="title()" (input)="title.set($any($event.target).value)" />
      </label>
      <div class="pair">
        <label class="field">
          <span>Qui</span>
          <select (change)="owner.set($any($event.target).value)">
            <option value="" [selected]="owner() === ''">Personne</option>
            @if (labelOption(); as label) {
              <option [value]="keepLabel" [selected]="owner() === keepLabel">{{ label }}</option>
            }
            @for (person of ownerChoices(); track person.id) {
              <option [value]="person.id" [selected]="owner() === person.id">{{ person.name }}</option>
            }
          </select>
        </label>
        <label class="field">
          <span>Quand</span>
          <input type="date" [value]="due()" (input)="due.set($any($event.target).value)" />
        </label>
      </div>
      <div class="foot">
        <p class="message" [class]="tone()" role="status">{{ message() }}</p>
        <button appButton="primary" type="submit" [disabled]="busy()">{{ mode() === 'add' ? 'Ajouter' : 'Enregistrer' }}</button>
        <button appButton="discreet" type="button" (click)="cancel()">Annuler</button>
      </div>
    </form>
  `,
  styles: `
    .form {
      margin: 4px 0 12px;
      padding: 18px;
      border: 1px solid var(--border);
      border-radius: 16px;
      background: var(--card);
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .hint {
      margin: 0;
      font-size: 14px;
      color: var(--text-2);
    }
    .kinds {
      margin: 0;
      padding: 0;
      border: 0;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 0 10px;
    }
    .kinds app-choice ::ng-deep .choice {
      margin-top: 0;
    }
    .pair {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 14px;
    }
    .foot {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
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
    .success {
      color: var(--success);
    }
  `,
})
export class ItemForm implements OnInit {
  protected readonly store = inject(MeetingStore);
  protected readonly uid = `item-form-${Math.random().toString(36).slice(2, 8)}`;
  protected readonly keepLabel = KEEP_LABEL;

  readonly mode = input.required<'correct' | 'add'>();
  /** La ligne corrigée (mode correct). */
  readonly item = input<Item | null>(null);
  /** Ajout : le sujet (« Compléter »), les prises de parole citées, ou l'écarté gardé. */
  readonly topicId = input<number | null>(null);
  readonly turns = input<number[]>([]);
  readonly defaultKind = input<Item['kind']>('action');

  /** La ligne enregistrée, ou null si rien n'a été modifié. */
  readonly closed = output<{ saved: Item | null; conflict?: { current: Item; changes: Omit<Correction, 'version'> } }>();

  protected readonly kind = signal<Item['kind']>('action');
  protected readonly title = signal('');
  protected readonly owner = signal('');
  protected readonly due = signal('');
  protected readonly message = signal('');
  protected readonly tone = signal<MessageTone>('neutral');
  protected readonly busy = signal(false);

  ngOnInit(): void {
    const item = this.item();
    this.kind.set(item?.kind ?? this.defaultKind());
    this.title.set(item?.title ?? '');
    this.owner.set(item?.owner?.id ?? (item?.owner_label ? KEEP_LABEL : ''));
    this.due.set(item?.due_date ?? '');
  }

  protected readonly formLabel = computed(() => (this.mode() === 'add' ? 'Ajouter une ligne' : 'Corriger la ligne'));

  /** Les personnes présentes, et le responsable actuel s'il n'en fait pas partie. */
  protected readonly ownerChoices = computed(() => {
    const choices = this.store.present().map((p) => ({ id: p.id, name: p.name }));
    const current = this.item()?.owner;
    if (current && !choices.some((c) => c.id === current.id)) {
      choices.push({ id: current.id, name: current.name ?? current.id });
    }
    return choices;
  });

  protected readonly labelOption = computed(() => {
    const item = this.item();
    return item && item.owner === null && item.owner_label ? `${item.owner_label} (sans compte)` : null;
  });

  /** La citation : la première ligne de la ligne corrigée, ou la prise de parole choisie. */
  protected readonly quote = computed(() => {
    const idx = this.item()?.evidence[0]?.turn_idx ?? this.turns()[0];
    const turn = idx === undefined || idx === null ? undefined : this.store.turnsByIdx().get(idx);
    return turn === undefined ? null : { who: `${this.store.speakerName(turn.speaker)}, ${clock(turn.start)}`, text: turn.text };
  });

  protected cancel(): void {
    this.closed.emit({ saved: null });
  }

  protected async save(): Promise<void> {
    const title = this.title().trim();
    if (title === '') {
      this.#say('Écrivez d’abord le texte de la ligne.', 'error');
      return;
    }
    this.busy.set(true);
    try {
      if (this.mode() === 'add') await this.#add(title);
      else await this.#correct(title);
    } catch {
      this.#say('L’enregistrement n’a pas abouti. Réessayez.', 'error');
    } finally {
      this.busy.set(false);
    }
  }

  async #add(title: string): Promise<void> {
    const owner = this.owner();
    const item: NewItem = {
      kind: this.kind(),
      title,
      ...(owner !== '' && owner !== KEEP_LABEL ? { owner_id: owner } : {}),
      ...(this.due() !== '' ? { due_date: this.due() } : {}),
      ...(this.topicId() !== null ? { topic_id: this.topicId()! } : {}),
      ...(this.turns().length > 0 ? { turns: this.turns() } : {}),
    };
    const result = await this.store.add(item);
    if ('error' in result) {
      this.#say(ERRORS[result.error] ?? 'L’ajout n’a pas abouti. Réessayez.', 'error');
      return;
    }
    this.closed.emit({ saved: result.added });
  }

  async #correct(title: string): Promise<void> {
    const item = this.item()!;
    const changes: Omit<Correction, 'version'> = {};
    if (title !== item.title) changes.title = title;
    const owner = this.owner();
    const initialOwner = item.owner?.id ?? (item.owner_label ? KEEP_LABEL : '');
    if (owner !== initialOwner && owner !== KEEP_LABEL) changes.owner_id = owner === '' ? null : owner;
    if (this.due() !== (item.due_date ?? '')) changes.due_date = this.due() === '' ? null : this.due();
    if (Object.keys(changes).length === 0) {
      this.closed.emit({ saved: null });
      return;
    }
    const result = await this.store.correct(item, changes).catch((error: unknown) => {
      const code = (error as { error?: { error?: string } })?.error?.error;
      if (code && ERRORS[code]) {
        this.#say(ERRORS[code]!, 'error');
        return null;
      }
      throw error;
    });
    if (result === null) return;
    if ('conflict' in result) this.closed.emit({ saved: null, conflict: { current: result.conflict, changes } });
    else this.closed.emit({ saved: result.saved });
  }

  #say(text: string, tone: MessageTone): void {
    this.message.set(text);
    this.tone.set(tone);
  }
}
