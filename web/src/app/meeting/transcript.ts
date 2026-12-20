import { Component, ElementRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { clock } from '../shared/format';
import { ItemForm } from './item-form';
import type { Turn } from './meeting-api';
import { MeetingStore } from './meeting-store';

/** Nombre de prises de parole montrées autour de la citation, avant « Toute la transcription ». */
const WINDOW = 10;

/**
 * Prise de parole (« Ce qui se clique ») : blanche si elle est reprise dans le compte rendu,
 * sombre quand elle est la citation de la ligne ouverte. Un clic ouvre la ligne qui la cite.
 */
@Component({
  selector: 'app-turn',
  template: `
    <div class="turn" [class.cited]="cited()" [class.chosen]="chosen()">
      <button type="button" class="main" [attr.aria-pressed]="chosen()" (click)="picked.emit()">
        <span class="head">
          <span class="who">{{ name() }}</span>
          <span class="time">{{ time() }}</span>
        </span>
        <span class="text">{{ turn().text }}</span>
        @if (cited()) {
          <span class="visually-hidden">Reprise dans le compte rendu.</span>
        }
      </button>
      @if (canAdd()) {
        <button type="button" class="add" aria-label="Créer une action ou une décision depuis cette ligne" (click)="add.emit()">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      }
    </div>
  `,
  styles: `
    .turn {
      position: relative;
      margin-top: 10px;
      border-radius: 12px;
      color: var(--text);
    }
    .main {
      display: block;
      width: 100%;
      box-sizing: border-box;
      padding: 12px 14px;
      border: 1px solid transparent;
      border-radius: 12px;
      background: transparent;
      color: inherit;
      text-align: left;
      transition: border-color 0.15s;
    }
    .main:hover {
      border-color: var(--primary);
    }
    .cited .main {
      background: var(--card);
    }
    .chosen .main {
      background: var(--dark);
      border-color: var(--dark);
      color: var(--light);
    }
    .head {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      padding-right: 30px;
      font-size: 13px;
    }
    .who {
      font-weight: 600;
    }
    .time {
      color: var(--text-2);
    }
    .chosen .time {
      color: var(--accent-on-dark);
    }
    .text {
      display: block;
      margin-top: 4px;
      font-size: 15px;
      line-height: 1.55;
    }
    .add {
      position: absolute;
      top: 2px;
      right: 2px;
      width: 44px;
      height: 44px;
      border: 0;
      border-radius: 10px;
      background: none;
      color: var(--text-2);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .add:hover {
      color: var(--link);
    }
    .chosen .add {
      color: var(--accent-on-dark);
    }
    .chosen .add:focus-visible {
      outline-color: var(--accent-on-dark);
    }
  `,
})
export class TurnCard {
  readonly turn = input.required<Turn>();
  readonly name = input.required<string>();
  readonly cited = input(false);
  readonly chosen = input(false);
  readonly canAdd = input(false);
  readonly picked = output<void>();
  readonly add = output<void>();

  protected readonly time = computed(() => clock(this.turn().start));
}

/**
 * « Ce qui a été dit » : la transcription, lisible dès l'arrivée de la réunion. Les passages
 * repris sont blancs, donc on voit ce que l'analyse a laissé. Sur n'importe quelle ligne,
 * une personne présente peut ajouter une action ou une décision : le serveur recopie le texte.
 */
@Component({
  selector: 'app-transcript',
  imports: [TurnCard, ItemForm],
  template: `
    <section class="panel" aria-labelledby="transcript-title" tabindex="-1" id="transcript">
      <div class="top">
        <h2 id="transcript-title">Ce qui a été dit</h2>
        @if (!full() && store.turns().length > shown().length) {
          <button type="button" class="all" (click)="full.set(true)">Toute la transcription</button>
        }
      </div>
      @if (store.turns().length === 0) {
        <p class="empty">La transcription est vide.</p>
      }
      <div class="turns">
        @for (turn of shown(); track turn.idx) {
          <app-turn
            [attr.id]="'turn-' + turn.idx"
            [turn]="turn"
            [name]="store.speakerName(turn.speaker)"
            [cited]="store.citedTurns().has(turn.idx)"
            [chosen]="store.focusedTurns().has(turn.idx)"
            [canAdd]="store.canEdit()"
            (picked)="pick(turn)"
            (add)="adding.set(turn.idx)"
          />
          @if (adding() === turn.idx) {
            <app-item-form mode="add" [turns]="[turn.idx]" (closed)="added($event.saved !== null)" />
          }
        }
      </div>
    </section>
  `,
  styles: `
    .panel {
      outline: none;
    }
    .top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      min-height: 44px;
    }
    h2 {
      margin: 0;
      font-size: 20px;
    }
    .all {
      min-height: 44px;
      padding: 0 4px;
      border: 0;
      border-radius: 8px;
      background: none;
      color: var(--link);
      font-size: 14px;
      font-weight: 500;
    }
    .all:hover {
      text-decoration: underline;
    }
    .empty {
      color: var(--text-2);
    }
    app-item-form {
      display: block;
      margin-top: 10px;
    }
  `,
})
export class Transcript {
  protected readonly store = inject(MeetingStore);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Défilement interne : sur grand écran, la transcription a sa propre barre de défilement. */
  readonly scroller = input<HTMLElement | null>(null);
  readonly addedLine = output<void>();

  protected readonly full = signal(false);
  protected readonly adding = signal<number | null>(null);

  /** La première prise de parole citée par ce qui est ouvert, sinon le début. */
  readonly #focusIdx = computed(() => {
    const focused = [...this.store.focusedTurns()];
    return focused.length === 0 ? null : Math.min(...focused);
  });

  protected readonly shown = computed(() => {
    const turns = this.store.turns();
    if (this.full()) return turns;
    const focus = this.#focusIdx();
    const at = focus === null ? 0 : Math.max(0, turns.findIndex((t) => t.idx === focus) - 2);
    return turns.slice(at, at + WINDOW);
  });

  constructor() {
    // La citation de la ligne ouverte reste visible dans la transcription
    effect(() => {
      const focus = this.#focusIdx();
      const scroller = this.scroller();
      if (focus === null || scroller === null) return;
      queueMicrotask(() => {
        const turn = this.#host.nativeElement.querySelector<HTMLElement>(`#turn-${focus}`);
        if (turn === null) return;
        const top = turn.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
        scroller.scrollTo({ top: Math.max(0, top - 80), behavior: 'smooth' });
      });
    });
  }

  protected pick(turn: Turn): void {
    const item = this.store.visibleItems().find((i) => i.evidence.some((e) => e.turn_idx === turn.idx));
    if (item === undefined) {
      this.store.showTurns(this.store.focusedTurns().has(turn.idx) ? [] : [turn.idx]);
      return;
    }
    if (this.store.selectedItemId() !== item.id) this.store.selectItem(item.id);
    document.getElementById(`item-${item.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  protected added(saved: boolean): void {
    this.adding.set(null);
    if (saved) {
      this.store.showToast({ text: 'Ligne ajoutée au compte rendu, sous « Ajouts des participants ».' });
      this.addedLine.emit();
    }
  }
}
