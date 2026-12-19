import { NgTemplateOutlet } from '@angular/common';
import { Component, input, output } from '@angular/core';

/**
 * Le repère d'une ligne : un losange plein pour une décision, un rond à cocher pour une action
 * (cadrage, point 7 : jamais la couleur seule). Le rond est un bouton « prise en compte » quand la personne
 * peut cocher, une image sinon. Le même partout : page Réunion, Mes actions, Partagé avec moi.
 */
@Component({
  selector: 'app-item-mark',
  template: `
    @if (kind() === 'decision') {
      <span class="mark" role="img" aria-label="Décision">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1l7 7-7 7-7-7z" fill="#0655ff" /></svg>
      </span>
    } @else if (pressable()) {
      <button type="button" class="mark tick" [attr.aria-pressed]="done()" [attr.aria-label]="label()" (click)="toggled.emit()">
        <ng-container [ngTemplateOutlet]="circle" />
      </button>
    } @else {
      <span class="mark" role="img" [attr.aria-label]="label()"><ng-container [ngTemplateOutlet]="circle" /></span>
    }
    <ng-template #circle>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8" [attr.fill]="done() ? '#101216' : '#ffffff'" stroke="#101216" stroke-width="1.6" />
        <path d="M6 10.3l2.7 2.7L14 7.6" fill="none" [attr.stroke]="done() ? '#ffffff' : 'transparent'" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </ng-template>
  `,
  imports: [NgTemplateOutlet],
  styles: `
    :host {
      display: contents;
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
  `,
})
export class ItemMark {
  readonly kind = input.required<'action' | 'decision'>();
  readonly done = input(false);
  /** « Marquer comme prise en compte », « Prise en compte par Hugo Lemaire le 12 octobre »... (ackLabel) */
  readonly label = input('');
  readonly pressable = input(false);
  readonly toggled = output();
}
