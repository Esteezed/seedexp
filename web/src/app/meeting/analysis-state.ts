import { Component, computed, inject, output, signal } from '@angular/core';
import { attempts } from '../shared/format';
import { Button } from '../ui/button';
import { StateCard } from '../ui/state-card';
import { MeetingStore } from './meeting-store';

type Step = { label: string; state: 'done' | 'current' | 'todo' };

/**
 * L'analyse en attente, en cours ou en échec, sur fond sombre (maquette des états).
 * Progression par étapes réelles, jamais un pourcentage, annoncée aux lecteurs d'écran.
 * La transcription reste lisible pendant ce temps.
 */
@Component({
  selector: 'app-analysis-state',
  imports: [StateCard, Button],
  template: `
    @if (store.job(); as job) {
      @if (job.status === 'failed') {
        <app-state-card [dark]="true" [alarm]="true" where="Analyse" title="Le compte rendu n’est pas prêt" titleId="analysis-title"
          [message]="retried()" tone="accent">
          <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5" /><path d="M12 8v5M12 16.5v.01" />
          </svg>
          <p class="strong">L’analyse n’a pas abouti après {{ tries() }}.</p>
          <p class="soft">La transcription reste lisible. Vous pouvez relancer l’analyse ou écrire le compte rendu vous-même.</p>
          <ng-container cardFooter>
            @if (store.canEdit()) {
              <button appButton="primary" type="button" [disabled]="busy()" (click)="retry()">Réessayer</button>
              <button appButton="secondary" type="button" (click)="writeByHand.emit()">Écrire à la main</button>
            }
          </ng-container>
        </app-state-card>
      } @else if (job.status === 'pending' || job.status === 'running') {
        <app-state-card [dark]="true" where="Analyse" title="Le compte rendu se prépare" titleId="analysis-title"
          [message]="retried()" tone="accent">
          <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            @if (job.status === 'pending') {
              <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
            } @else {
              <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4" />
            }
          </svg>
          @if (job.status === 'pending') {
            <p class="soft" aria-live="polite">En attente : une autre réunion passe avant.</p>
          } @else {
            <ol class="steps" aria-live="polite">
              @for (step of steps(); track step.label) {
                <li [class]="step.state">
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="8" cy="8" r="6" stroke-width="2" [attr.stroke]="step.state === 'todo' ? '#8083a0' : '#9cffff'"
                      [attr.fill]="step.state === 'done' ? '#9cffff' : 'none'" />
                  </svg>
                  {{ step.label }}
                  @if (step.state === 'current') {
                    <span class="visually-hidden">, étape en cours</span>
                  } @else if (step.state === 'done') {
                    <span class="visually-hidden">, terminée</span>
                  }
                </li>
              }
            </ol>
          }
          <ng-container cardFooter>
            <button appButton="secondary" type="button" (click)="readTranscript()">Lire la transcription</button>
          </ng-container>
        </app-state-card>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      max-width: 560px;
      margin-top: 28px;
    }
    :host:empty {
      display: none;
    }
    p {
      margin: 0;
    }
    .strong {
      font-weight: 600;
    }
    .soft {
      margin-top: 6px;
      color: var(--dark-text-2);
    }
    .strong + .soft {
      margin-top: 6px;
    }
    .steps {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-wrap: wrap;
      gap: 4px 16px;
      font-size: 14px;
    }
    .steps li {
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .steps .todo {
      color: #a1a3b2;
    }
  `,
})
export class AnalysisState {
  protected readonly store = inject(MeetingStore);
  readonly writeByHand = output<void>();

  protected readonly busy = signal(false);
  /** « Analyse relancée, vous pouvez continuer à lire. », gardé quand la carte passe en attente. */
  protected readonly retried = signal('');

  protected readonly tries = computed(() => attempts(Math.max(1, this.store.job()?.attempts ?? 1)));

  protected readonly steps = computed((): Step[] => {
    const stage = this.store.job()?.stage;
    const current = stage === 'validation' ? 2 : 1;
    return ['Reçue', 'Analyse', 'Vérification', 'Prête'].map((label, i) => ({
      label,
      state: i < current ? 'done' : i === current ? 'current' : 'todo',
    }));
  });

  protected async retry(): Promise<void> {
    this.busy.set(true);
    try {
      await this.store.retry();
      this.retried.set('Analyse relancée, vous pouvez continuer à lire.');
    } catch {
      this.retried.set('La relance n’a pas abouti. Réessayez dans un instant.');
    } finally {
      this.busy.set(false);
    }
  }

  protected readTranscript(): void {
    const panel = document.getElementById('transcript');
    panel?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    panel?.focus({ preventScroll: true });
  }
}
