import { Component, computed, inject, input } from '@angular/core';
import { lineText, nameList } from '../shared/format';
import { ItemMark } from '../ui/item-mark';
import type { Item } from './meeting-api';
import { MeetingStore } from './meeting-store';

/**
 * Une ligne du compte rendu en mode partage (maquette partage.html) : une case, le repère, et la
 * phrase telle que le collègue la lira. Toute la ligne coche la case.
 */
@Component({
  selector: 'app-pick-row',
  imports: [ItemMark],
  template: `
    <label class="pick" [class.on]="checked()" [class.all]="store.shareAll()">
      <input type="checkbox" [checked]="checked()" [disabled]="store.shareAll()" (change)="store.togglePick(item().id)" />
      <span class="mark">
        <app-item-mark [kind]="item().kind" [done]="item().done !== null" [label]="markLabel()" />
      </span>
      <span class="text">
        <span class="title" [class.decision]="item().kind === 'decision'">{{ text() }}</span>
        @if (sharedWith(); as names) {
          <span class="shared">{{ names }}</span>
        }
      </span>
    </label>
  `,
  styles: `
    .pick {
      display: flex;
      gap: 14px;
      align-items: flex-start;
      margin: 0 -16px;
      padding: 12px 16px;
      border-top: 1px solid var(--rule);
      cursor: pointer;
      transition: background-color 0.15s;
    }
    .pick:hover {
      background: var(--hover);
    }
    .pick.on {
      background: var(--selected);
    }
    /* Tout le compte rendu est choisi : la ligne est comprise, et ne se décoche pas */
    .pick.all {
      cursor: default;
    }
    .pick.all:hover {
      background: var(--selected);
    }
    input {
      flex: 0 0 20px;
      margin: 3px 0 0;
    }
    .mark {
      flex: 0 0 18px;
      min-width: 0;
      height: 26px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .text {
      flex: 1 1 0%;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    .title {
      font-size: 17px;
      line-height: 1.5;
    }
    .title.decision {
      font-weight: 600;
    }
    .shared {
      margin-top: 2px;
      font-size: 14px;
      color: var(--text-2);
    }
    @media (max-width: 700px) {
      .pick {
        margin: 0 -20px;
        padding: 12px 20px;
      }
    }
  `,
})
export class PickRow {
  protected readonly store = inject(MeetingStore);
  readonly item = input.required<Item>();

  protected readonly checked = computed(() => this.store.shareAll() || this.store.picked().has(this.item().id));
  protected readonly text = computed(() => lineText(this.item()));
  protected readonly markLabel = computed(() => (this.item().done ? 'Action prise en compte' : 'Action'));
  protected readonly sharedWith = computed(() => {
    const names = this.item().shares.map((s) => s.user.name ?? 'une personne');
    return names.length === 0 ? null : `Déjà partagée avec ${nameList(names)}`;
  });
}
