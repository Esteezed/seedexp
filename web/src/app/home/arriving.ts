import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MeetingApi } from '../meeting/meeting-api';
import { attempts } from '../shared/format';
import { AnalysisSteps } from '../ui/analysis-steps';
import { Button } from '../ui/button';
import { StateCard } from '../ui/state-card';
import { Bars } from './bars';
import type { MeetingCard } from './home-api';

/**
 * « Vient d'arriver » (maquette accueil.html) : une réunion dont l'analyse n'est pas finie. La
 * transcription se lit tout de suite. En échec, la même carte que sur la page Réunion
 * (maquette des états) : relancer, ou écrire le compte rendu soi-même.
 */
@Component({
  selector: 'app-arriving',
  imports: [RouterLink, AnalysisSteps, Bars, Button, StateCard],
  template: `
    @if (meeting().job?.status === 'failed') {
      <app-state-card class="failed" [dark]="true" [alarm]="true" where="Analyse" [title]="meeting().title"
        [titleId]="'arriving-' + meeting().id" [message]="message()" tone="accent">
        <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" /><path d="M12 8v5M12 16.5v.01" />
        </svg>
        <p class="strong">L’analyse n’a pas abouti après {{ tries() }}.</p>
        <p class="soft">La transcription reste lisible. Vous pouvez relancer l’analyse ou écrire le compte rendu vous-même.</p>
        <ng-container cardFooter>
          @if (meeting().my_level !== 'shared') {
            <button appButton="primary" type="button" [disabled]="busy()" (click)="retry()">Réessayer</button>
            <a appButton="secondary" [routerLink]="['/reunions', meeting().id]">Écrire à la main</a>
          } @else {
            <a appButton="secondary" [routerLink]="['/reunions', meeting().id]">Lire la transcription</a>
          }
        </ng-container>
      </app-state-card>
    } @else {
      <section class="arriving" [attr.aria-labelledby]="'arriving-' + meeting().id">
        <div class="head">
          <div class="titles">
            <p class="eyebrow">Vient d’arriver</p>
            <h2 [id]="'arriving-' + meeting().id">{{ meeting().title }}</h2>
          </div>
          <a appButton="secondary" [routerLink]="['/reunions', meeting().id]">Lire la transcription</a>
        </div>
        <div class="bars">
          <app-bars [timeline]="meeting().timeline" [dark]="true" [sweep]="meeting().job?.status === 'running'" />
        </div>
        @if (meeting().job?.status === 'running') {
          <div class="steps"><app-analysis-steps [stage]="meeting().job?.stage ?? null" /></div>
        } @else {
          <p class="waiting" role="status">En attente : une autre réunion passe avant.</p>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
      margin-top: 36px;
    }
    :host + :host {
      margin-top: 16px;
    }
    .failed {
      display: block;
      max-width: 560px;
    }
    .failed p {
      margin: 0;
    }
    .strong {
      font-weight: 600;
    }
    .soft {
      margin-top: 6px;
      color: var(--dark-text-2);
    }
    .arriving {
      padding: 24px 26px;
      border: 1px solid var(--dark-border);
      border-radius: 16px;
      background: var(--dark-surface);
    }
    .head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 14px 24px;
    }
    .titles {
      flex: 1 1 360px;
      min-width: 0;
    }
    .eyebrow {
      margin: 0;
      font-size: 14px;
      color: var(--accent-on-dark);
    }
    h2 {
      margin: 4px 0 0;
      font-size: 24px;
      line-height: 1.25;
    }
    .bars {
      margin-top: 20px;
    }
    .steps {
      margin-top: 18px;
    }
    .waiting {
      margin: 18px 0 0;
      font-size: 14px;
      color: var(--dark-text-2);
    }
  `,
})
export class Arriving {
  readonly #api = inject(MeetingApi);
  readonly meeting = input.required<MeetingCard>();
  /** L'analyse est relancée : l'Accueil relit la liste. */
  readonly retried = output();

  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly tries = computed(() => attempts(Math.max(1, this.meeting().job?.attempts ?? 1)));

  protected async retry(): Promise<void> {
    this.busy.set(true);
    try {
      await this.#api.retry(this.meeting().id);
      this.message.set('Analyse relancée, vous pouvez continuer à lire.');
      this.retried.emit();
    } catch {
      this.message.set('La relance n’a pas abouti. Réessayez dans un instant.');
    } finally {
      this.busy.set(false);
    }
  }
}
