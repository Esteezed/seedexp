import { Component, input, output } from '@angular/core';

/**
 * Choix, « réponse à une question » dans le tableau « Ce qui se clique ».
 * Un vrai bouton radio, caché à la vue mais pas au clavier ni aux lecteurs d'écran :
 * les flèches passent d'un choix à l'autre. Le choix fait se voit au rond plein, pas
 * seulement à la couleur.
 */
@Component({
  selector: 'app-choice',
  template: `
    <label class="choice" [class.checked]="checked()" [class.disabled]="disabled()">
      <input
        type="radio"
        class="visually-hidden"
        [name]="name()"
        [value]="value()"
        [checked]="checked()"
        [disabled]="disabled()"
        (change)="picked.emit(value())"
      />
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8.5" [attr.fill]="disabled() ? '#eef0f5' : '#ffffff'" [attr.stroke]="checked() ? '#0655ff' : '#767985'"
          stroke-width="1.5" [attr.stroke-dasharray]="disabled() ? '3 3' : null" />
        @if (checked()) {
          <circle cx="10" cy="10" r="4.5" fill="#0655ff" />
        }
      </svg>
      <span class="text">
        <span class="label">{{ label() }}</span>
        @if (detail()) {
          <span class="detail">{{ detail() }}</span>
        }
      </span>
    </label>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
    }
    .choice {
      flex: 1 1 auto;
      position: relative;
      display: flex;
      gap: 12px;
      align-items: center;
      min-height: 56px;
      box-sizing: border-box;
      margin-top: 8px;
      padding: 9px 14px;
      border: 1px solid var(--control-border);
      border-radius: 12px;
      background: var(--card);
      cursor: pointer;
      transition: background-color 0.15s, border-color 0.15s;
    }
    .choice:hover {
      border-color: var(--primary);
      background: var(--hover);
    }
    .choice:has(input:focus-visible) {
      outline: 3px solid var(--primary);
      outline-offset: 2px;
    }
    .choice.checked {
      border-color: var(--primary);
      background: var(--selected);
    }
    /* Indisponible : rond en pointillés et texte qui dit pourquoi, pas seulement une couleur */
    .choice.disabled {
      cursor: not-allowed;
      border-style: dashed;
      background: var(--footer);
    }
    .choice.disabled:hover {
      border-color: var(--control-border);
      background: var(--footer);
    }
    svg {
      flex: 0 0 20px;
    }
    .text {
      min-width: 0;
      display: flex;
      flex-direction: column;
      line-height: 1.35;
    }
    .label {
      font-weight: 600;
    }
    .detail {
      font-size: 14px;
      color: var(--text-2);
    }
  `,
})
export class Choice {
  readonly name = input.required<string>();
  readonly value = input.required<string>();
  readonly label = input.required<string>();
  readonly detail = input<string | null>(null);
  readonly checked = input(false);
  readonly disabled = input(false);
  readonly picked = output<string>();
}
