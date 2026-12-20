import { Component, input } from '@angular/core';

export type MessageTone = 'error' | 'success' | 'neutral' | 'accent';

/**
 * Carte d'état, toujours la même structure (cadrage, point 7) : où elle apparaît,
 * la question ou le message, puis les actions dans le pied. L'icône et le corps
 * sont fournis par la carte qui l'utilise ; le message du pied est annoncé aux
 * lecteurs d'écran (role="status"). Sur fond sombre (« ce qui est en cours »), dark.
 */
@Component({
  selector: 'app-state-card',
  host: { '[class.dark]': 'dark()', '[class.alarm]': 'alarm()' },
  template: `
    <article class="card" [attr.aria-labelledby]="titleId()">
      <header>
        <span class="icon"><ng-content select="[cardIcon]" /></span>
        <div class="heading">
          <p class="where">{{ where() }}</p>
          <h2 [id]="titleId()">{{ title() }}</h2>
        </div>
      </header>
      <div class="body"><ng-content /></div>
      <footer>
        <p class="message" [class]="tone()" role="status">{{ message() }}</p>
        <ng-content select="[cardFooter]" />
      </footer>
    </article>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      max-height: inherit;
    }
    .card {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      max-height: inherit;
      border: 1px solid var(--border);
      border-radius: 16px;
      background: var(--card);
      overflow: hidden;
    }
    header {
      display: flex;
      gap: 14px;
      align-items: flex-start;
      padding: 22px 22px 0;
    }
    .icon {
      flex: 0 0 44px;
      height: 44px;
      border-radius: 12px;
      background: var(--selected);
      color: var(--link);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .heading {
      min-width: 0;
    }
    .where {
      margin: 0;
      font-size: 13px;
      line-height: 1.4;
      color: var(--text-2);
    }
    h2 {
      margin: 2px 0 0;
      font-size: 20px;
      line-height: 1.25;
      letter-spacing: -0.2px;
    }
    .body {
      flex: 1 1 0%;
      min-height: 0;
      overflow-y: auto;
      padding: 16px 22px 22px;
      font-size: 15px;
      line-height: 1.6;
    }
    footer {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      min-height: 44px;
      padding: 14px 22px;
      background: var(--footer);
      border-top: 1px solid var(--border);
    }
    .message {
      margin: 0;
      flex: 1 1 100%;
      font-size: 14px;
      line-height: 1.5;
    }
    .message:empty {
      position: absolute;
    }
    .error {
      color: var(--error);
    }
    .success {
      color: var(--success);
    }
    .neutral {
      color: #3c3c46;
    }
    /* Carte sombre : l'analyse en attente, en cours ou en échec (maquette des états) */
    :host(.dark) .card {
      border-color: #2b3048;
      background: var(--dark-surface);
      color: var(--light);
    }
    :host(.dark) .icon {
      background: #1e2338;
      color: var(--accent-on-dark);
    }
    /* Échec de l'analyse : l'icône passe au rouge clair, le texte dit l'échec */
    :host(.dark.alarm) .icon {
      color: #ff9d94;
    }
    :host(.dark) .where {
      color: var(--dark-text-2);
    }
    :host(.dark) footer {
      background: #0d101c;
      border-top-color: #2b3048;
    }
    .accent {
      color: var(--accent-on-dark);
    }
  `,
})
export class StateCard {
  readonly where = input.required<string>();
  readonly title = input.required<string>();
  readonly titleId = input.required<string>();
  readonly message = input('');
  readonly tone = input<MessageTone>('neutral');
  readonly dark = input(false);
  readonly alarm = input(false);
}
