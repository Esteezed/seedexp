import { Component, inject, signal } from '@angular/core';
import { Button } from '../ui/button';
import type { Item, SetAside } from './meeting-api';
import { MeetingStore } from './meeting-store';

const REASONS: Record<SetAside['reason'], string> = {
  vague: 'Trop vague',
  conditional: 'Sous condition',
  withdrawn: 'Retiré pendant la réunion',
};

/**
 * « Écartés » : repliés en bas de la réunion, cinq au plus, jamais dans l'accueil (cadrage,
 * point 5). Un clic sur « Garder » en fait une action ou une décision, avec ses lignes comme
 * citation. Pas de maquette dédiée : dessiné avec les composants existants.
 */
@Component({
  selector: 'app-set-aside-list',
  imports: [Button],
  template: `
    @if (store.report().set_aside.length > 0) {
      <section class="set-aside" aria-labelledby="set-aside-title">
        <h2 id="set-aside-title">
          <button type="button" class="toggle" [attr.aria-expanded]="open()" aria-controls="set-aside-list" (click)="open.set(!open())">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
              stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" [class.turned]="open()">
              <path d="M9 6l6 6-6 6" />
            </svg>
            Écartés ({{ store.report().set_aside.length }})
          </button>
        </h2>
        @if (open()) {
          <p class="lead">Des engagements trop vagues, sous condition ou retirés. Rien n’est perdu : gardez ceux qui comptent.</p>
          <ul id="set-aside-list">
            @for (entry of store.report().set_aside; track entry.id) {
              <li>
                <button type="button" class="title" [attr.aria-pressed]="isShown(entry)" (click)="show(entry)">{{ entry.title }}</button>
                <p class="reason">{{ reason(entry) }}</p>
                @if (store.canEdit()) {
                  <div class="commands">
                    <button appButton="discreet" type="button" [disabled]="busy()" (click)="keep(entry, 'action')">Garder comme action</button>
                    <button appButton="discreet" type="button" [disabled]="busy()" (click)="keep(entry, 'decision')">Garder comme décision</button>
                  </div>
                }
              </li>
            }
          </ul>
        }
      </section>
    }
  `,
  styles: `
    .set-aside {
      margin-top: 36px;
    }
    h2 {
      margin: 0;
      font-size: 20px;
    }
    .toggle {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      padding: 0 8px 0 0;
      border: 0;
      border-radius: 8px;
      background: none;
      color: var(--text);
      font: inherit;
    }
    .toggle svg {
      transition: transform 0.15s;
    }
    .toggle svg.turned {
      transform: rotate(90deg);
    }
    .lead {
      margin: 4px 0 8px;
      font-size: 14px;
      color: var(--text-2);
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      border-top: 1px solid var(--rule);
      padding: 6px 0 4px;
    }
    .title {
      min-height: 44px;
      padding: 8px 0;
      border: 0;
      border-radius: 8px;
      background: none;
      color: var(--text);
      font-size: 16px;
      text-align: left;
    }
    .title:hover {
      color: var(--link);
    }
    .title[aria-pressed='true'] {
      text-decoration: underline;
    }
    .reason {
      margin: -6px 0 2px;
      font-size: 14px;
      color: var(--text-2);
    }
    .commands {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-left: -12px;
    }
    .commands .btn {
      padding: 0 12px;
      font-size: 14px;
    }
  `,
})
export class SetAsideList {
  protected readonly store = inject(MeetingStore);
  protected readonly open = signal(false);
  protected readonly busy = signal(false);

  protected reason(entry: SetAside): string {
    return REASONS[entry.reason];
  }

  protected isShown(entry: SetAside): boolean {
    const focused = this.store.focusedTurns();
    return this.store.selectedItemId() === null && entry.evidence.length > 0 && entry.evidence.every((n) => focused.has(n));
  }

  /** Ses lignes s'affichent dans la transcription, pour juger avant de garder. */
  protected show(entry: SetAside): void {
    this.store.showTurns(this.isShown(entry) ? [] : entry.evidence);
  }

  protected async keep(entry: SetAside, kind: Item['kind']): Promise<void> {
    this.busy.set(true);
    try {
      const result = await this.store.add({ kind, title: entry.title, set_aside_id: entry.id });
      this.store.showToast({
        text: 'added' in result
          ? `Gardé comme ${kind === 'action' ? 'action' : 'décision'}, sous « Ajouts des participants ».`
          : 'L’enregistrement n’a pas abouti. Réessayez.',
      });
    } finally {
      this.busy.set(false);
    }
  }
}
