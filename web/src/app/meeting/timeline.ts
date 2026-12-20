import { Component, computed, inject, signal } from '@angular/core';
import { clock } from '../shared/format';
import type { Item } from './meeting-api';
import { MeetingStore } from './meeting-store';

/** Écart minimal entre deux noms de sujet sous le déroulé, en pourcentage de la largeur. */
const LABEL_GAP = 14;
/** Place réservée au dernier nom quand il tombe tout au bout : il est alors aligné à droite. */
const LAST_LABEL = 26;

/**
 * Le déroulé de la réunion, élément signature (cadrage, point 7) : une barre par prise de
 * parole, large comme sa durée, colorée si elle est reprise dans le compte rendu. Au-dessus,
 * un losange par décision et un rond par action, à l'endroit de leur citation. SVG calculé
 * depuis start et end, sans bibliothèque : il reste lisible avec les 1 142 prises de m-004.
 * Une légende visible dit ce que sont les barres ; au survol, une barre dit qui parle et quand,
 * et un clic montre ce passage dans la transcription.
 */
@Component({
  selector: 'app-timeline',
  template: `
    <section class="timeline" aria-label="Déroulé de la réunion">
      <div class="markers">
        @for (marker of markers(); track marker.item.id) {
          <button
            type="button"
            class="marker"
            [style.left.%]="marker.left"
            [attr.aria-label]="(marker.item.kind === 'decision' ? 'Décision : ' : 'Action : ') + marker.item.title"
            [attr.aria-pressed]="marker.item.id === store.selectedItemId()"
            (click)="open(marker.item)"
          >
            @if (marker.item.kind === 'decision') {
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 1l7 7-7 7-7-7z" [attr.fill]="marker.item.id === store.selectedItemId() ? '#ffffff' : '#4d86ff'" />
              </svg>
            } @else {
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <circle
                  cx="8" cy="8" r="6" stroke="#fafafa" stroke-width="2"
                  [attr.fill]="marker.item.id === store.selectedItemId() ? '#fafafa' : '#080912'"
                />
              </svg>
            }
          </button>
        }
      </div>
      <!-- Au survol seulement : la légende ci-dessous dit l'essentiel au clavier et au toucher -->
      <div class="bars-wrap" (mousemove)="hover($event)" (mouseleave)="hovered.set(null)" (click)="read()">
        <svg class="bars" viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">
          @for (bar of bars(); track bar.idx) {
            <rect [attr.x]="bar.x" y="0" [attr.width]="bar.width" height="40" [attr.rx]="bar.rx" [attr.fill]="bar.fill" />
          }
        </svg>
        @if (hovered(); as tip) {
          <div class="tip" aria-hidden="true" [style.left.%]="tip.left" [class.end]="tip.left > 70">
            <strong>{{ tip.name }}</strong>, {{ tip.time }}
            <span>{{ tip.cited ? 'Repris dans le compte rendu' : 'Pas repris dans le compte rendu' }}. Cliquer pour lire ce passage.</span>
          </div>
        }
      </div>
      <div class="labels" aria-hidden="true">
        @for (label of labels(); track label.id) {
          <span
            [style.left.%]="label.right ? null : label.left"
            [style.right.px]="label.right ? 0 : null"
            [style.max-width]="'calc(' + label.width + '% - 16px)'"
            [attr.title]="label.title"
          >{{ label.title }}</span>
        }
      </div>
      <p class="legend">
        <span>Une barre par prise de parole, large comme sa durée.</span>
        <span class="key"><i class="swatch cited" aria-hidden="true"></i>Repris dans le compte rendu</span>
        <span class="key"><i class="swatch" aria-hidden="true"></i>Pas repris</span>
        <span class="key">
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1l7 7-7 7-7-7z" fill="#4d86ff" /></svg>Décision
        </span>
        <span class="key">
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="#fafafa" stroke-width="2" fill="#080912" /></svg>Action
        </span>
      </p>
    </section>
  `,
  styles: `
    .timeline {
      margin-top: 34px;
    }
    .markers {
      position: relative;
      height: 22px;
    }
    /* Zone cliquable de 44 px, le repère dessiné reste en bas, au-dessus de sa barre */
    .marker {
      position: absolute;
      top: -24px;
      width: 44px;
      height: 44px;
      margin-left: -22px;
      padding: 0;
      border: 0;
      border-radius: 6px;
      background: none;
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }
    .bars-wrap {
      position: relative;
      margin-top: 6px;
      cursor: pointer;
    }
    .bars {
      display: block;
      width: 100%;
      height: 40px;
    }
    .tip {
      position: absolute;
      bottom: calc(100% + 8px);
      z-index: 2;
      transform: translateX(-12px);
      width: max-content;
      max-width: 280px;
      padding: 8px 12px;
      border-radius: 10px;
      background: var(--light);
      color: var(--text);
      font-size: 13px;
      line-height: 1.45;
      pointer-events: none;
      box-shadow: 0 6px 20px rgb(0 0 0 / 35%);
    }
    .tip.end {
      transform: translateX(calc(-100% + 12px));
    }
    .tip span {
      display: block;
      color: var(--text-2);
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 18px;
      margin: 10px 0 0;
      font-size: 13px;
      color: var(--dark-text-2);
    }
    .key {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .swatch {
      width: 14px;
      height: 10px;
      border-radius: 2px;
      background: #2c3047;
    }
    .swatch.cited {
      background: var(--accent-on-dark);
    }
    .labels {
      position: relative;
      height: 22px;
      margin-top: 8px;
      font-size: 13px;
      color: var(--dark-text-2);
      white-space: nowrap;
    }
    .labels span {
      position: absolute;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    @media (max-width: 700px) {
      .labels {
        display: none;
      }
    }
  `,
})
export class Timeline {
  protected readonly store = inject(MeetingStore);

  readonly #total = computed(() => Math.max(1, ...this.store.turns().map((t) => t.end)));

  #left(turnIdx: number | null | undefined): number | null {
    const turn = turnIdx === null || turnIdx === undefined ? undefined : this.store.turnsByIdx().get(turnIdx);
    return turn === undefined ? null : (turn.start / this.#total()) * 100;
  }

  protected readonly bars = computed(() => {
    const scale = 1000 / this.#total();
    const cited = this.store.citedTurns();
    return this.store.turns().map((turn) => {
      const width = (turn.end - turn.start) * scale;
      return {
        idx: turn.idx,
        x: (turn.start * scale).toFixed(1),
        width: Math.max(width - Math.min(2, width * 0.25), 0.6).toFixed(1),
        rx: width > 6 ? 3 : 0,
        fill: cited.has(turn.idx) ? '#9cffff' : '#2c3047',
      };
    });
  });

  /** Une ligne sans citation (ajoutée à la main, hors enregistrement) n'a pas de place dans le déroulé. */
  protected readonly markers = computed(() =>
    this.store.visibleItems()
      .map((item) => ({ item, left: this.#left(item.evidence[0]?.turn_idx) }))
      .filter((m): m is { item: Item; left: number } => m.left !== null));

  /** Le nom de chaque sujet sous son premier passage cité, sans chevauchement. */
  protected readonly labels = computed(() => {
    const placed: { id: number; title: string; left: number }[] = [];
    const topics = this.store.synthesis()
      .map((topic) => {
        const turns = [...topic.evidence, ...topic.items.flatMap((i) => i.evidence.map((e) => e.turn_idx))];
        const lefts = turns.map((idx) => this.#left(idx)).filter((l): l is number => l !== null);
        return { id: topic.id, title: topic.title, left: lefts.length > 0 ? Math.min(...lefts) : null };
      })
      .filter((t): t is { id: number; title: string; left: number } => t.left !== null)
      .sort((a, b) => a.left - b.left);
    for (const topic of topics) {
      const last = placed[placed.length - 1];
      if (last === undefined || topic.left - last.left >= LABEL_GAP) placed.push(topic);
    }
    // Chaque nom s'arrête où commence le suivant : un nom trop long finit par « … »
    const labels = placed.map((label, i) => ({ ...label, width: (placed[i + 1]?.left ?? 100) - label.left, right: false }));
    const last = labels[labels.length - 1];
    const before = labels[labels.length - 2];
    if (last !== undefined && last.width < LAST_LABEL) {
      last.right = true;
      last.width = before === undefined ? LAST_LABEL : Math.min(LAST_LABEL, (100 - before.left) / 2);
      if (before !== undefined) before.width = 100 - last.width - before.left;
    }
    return labels;
  });

  /** La prise de parole sous la souris, avec ce qu'il faut pour l'infobulle. */
  protected readonly hovered = signal<{ idx: number; left: number; name: string; time: string; cited: boolean } | null>(null);

  protected hover(event: MouseEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * this.#total();
    const turn = this.#turnAt(at);
    if (turn === undefined) {
      this.hovered.set(null);
      return;
    }
    if (this.hovered()?.idx === turn.idx) return;
    this.hovered.set({
      idx: turn.idx,
      left: (turn.start / this.#total()) * 100,
      name: this.store.speakerName(turn.speaker),
      time: clock(turn.start),
      cited: this.store.citedTurns().has(turn.idx),
    });
  }

  protected read(): void {
    const tip = this.hovered();
    if (tip !== null) this.store.showTurns([tip.idx]);
  }

  /** Les prises de parole sont rangées par début : recherche par moitiés, 11 pas pour m-004. */
  #turnAt(at: number) {
    const turns = this.store.turns();
    let low = 0;
    let high = turns.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (turns[mid]!.start <= at) low = mid;
      else high = mid - 1;
    }
    const turn = turns[low];
    return turn !== undefined && turn.start <= at && at <= turn.end ? turn : undefined;
  }

  protected open(item: Item): void {
    if (this.store.selectedItemId() !== item.id) this.store.selectItem(item.id);
    const row = document.getElementById(`item-${item.id}`);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row?.querySelector<HTMLElement>('.line')?.focus({ preventScroll: true });
  }
}
