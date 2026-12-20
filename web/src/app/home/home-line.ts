import { Component, computed, input, output } from '@angular/core';
import { ackLabel } from '../shared/format';
import { ItemMark } from '../ui/item-mark';
import type { Line } from './home-api';

/**
 * Une ligne hors de sa réunion, dans « Mes actions » ou « Partagé avec moi ». Elle dit quoi,
 * avec son contexte dessous quand la personne peut le lire (cadrage, point 7 : jamais une
 * action seule). La colonne de droite (échéance, sujet, réunion ou partage) est fournie par l'onglet.
 */
@Component({
  selector: 'app-home-line',
  imports: [ItemMark],
  template: `
    <div class="row" [class.pressable]="pressable()">
      <div class="mark">
        <app-item-mark [kind]="line().kind" [done]="done()" [label]="doneLabel()" [pressable]="pressable()" (toggled)="toggled.emit()" />
      </div>
      <div class="body">
        <div class="main">
          <p class="title" [class.decision]="line().kind === 'decision'">{{ text() ?? line().title }}</p>
          @if (showContext() && line().topic?.context; as context) {
            <p class="context">{{ context }}</p>
          }
          @for (evidence of line().evidence ?? []; track $index) {
            <p class="quote">« {{ evidence.quote }} »</p>
          }
        </div>
        <div class="side" [style.flex-basis.px]="sideWidth()"><ng-content /></div>
      </div>
    </div>
  `,
  styles: `
    .row {
      display: flex;
      gap: 16px;
      align-items: flex-start;
      padding: 18px 0;
      border-top: 1px solid var(--rule);
    }
    /* Une ligne qui se coche se signale au survol ; une ligne seulement lue, non (maquettes). */
    .row.pressable {
      margin: 0 -16px;
      padding: 18px 16px;
      transition: background-color 0.15s;
    }
    .row.pressable:hover {
      background: var(--hover);
    }
    .mark {
      display: flex;
      margin-top: -10px;
    }
    /* La case partagée rentre de 10 px des deux côtés ; ici, seulement à gauche (maquette). */
    .row.pressable .mark {
      margin-right: 10px;
    }
    .body {
      flex: 1 1 0%;
      min-width: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 6px 32px;
      justify-content: space-between;
    }
    .main {
      flex: 1 1 420px;
      min-width: 0;
    }
    .title {
      margin: 0;
      font-size: 18px;
      line-height: 1.45;
      font-weight: 500;
    }
    .title.decision {
      font-weight: 600;
    }
    .context {
      margin: 4px 0 0;
      max-width: 64ch;
      font-size: 15px;
      color: #3c3c46;
    }
    .quote {
      margin: 6px 0 0;
      padding-left: 12px;
      max-width: 64ch;
      border-left: 2px solid var(--border);
      font-size: 14px;
      color: var(--text-2);
    }
    .side {
      flex: 0 1 210px;
      font-size: 14px;
      line-height: 1.6;
      color: var(--text-2);
    }
  `,
})
export class HomeLine {
  readonly line = input.required<Line>();
  /** La case « prise en compte » se coche ici (« Mes actions ») ; ailleurs elle se lit seulement. */
  readonly pressable = input(false);
  /** Largeur de la colonne de droite : 210 px pour « Mes actions », 260 pour « Partagé avec moi » (maquettes). */
  readonly sideWidth = input(210);
  /** « Partagé avec moi » range les lignes par sujet : le contexte est dit une fois, en tête du groupe. */
  readonly showContext = input(true);
  /** Le texte de la ligne, s'il diffère du titre (« Partagé avec moi » : la phrase telle que partagée). */
  readonly text = input<string | null>(null);
  readonly toggled = output();

  protected readonly done = computed(() => this.line().done !== null);
  protected readonly doneLabel = computed(() => ackLabel(this.line().done, this.pressable()));
}
