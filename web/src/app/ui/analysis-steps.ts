import { Component, computed, input } from '@angular/core';

type Step = { label: string; state: 'done' | 'current' | 'todo' };

/**
 * Les étapes réelles de l'analyse, jamais un pourcentage (cadrage, point 7) : reçue, analyse,
 * vérification, prête. Sur fond sombre, à l'Accueil et sur la page Réunion. Chaque changement
 * d'étape est annoncé aux lecteurs d'écran.
 */
@Component({
  selector: 'app-analysis-steps',
  template: `
    <ol class="steps" role="status">
      @for (step of steps(); track step.label) {
        <li [class]="step.state">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" stroke-width="2" [attr.stroke]="step.state === 'todo' ? '#6b6d7d' : '#9cffff'"
              [attr.fill]="step.state === 'done' ? '#9cffff' : 'none'" />
          </svg>
          {{ step.label }}{{ step.state === 'current' ? ' en cours' : '' }}
          @if (step.state === 'done') {
            <span class="visually-hidden">, terminée</span>
          }
        </li>
      }
    </ol>
  `,
  styles: `
    .steps {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-wrap: wrap;
      gap: 8px 28px;
      font-size: 14px;
      color: var(--light);
    }
    .steps li {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .steps .todo {
      color: #9a9cab;
    }
  `,
})
export class AnalysisSteps {
  readonly stage = input<'analysis' | 'validation' | null>(null);

  protected readonly steps = computed((): Step[] => {
    const current = this.stage() === 'validation' ? 2 : 1;
    return ['Reçue', 'Analyse', 'Vérification', 'Prête'].map((label, i) => ({
      label,
      state: i < current ? 'done' : i === current ? 'current' : 'todo',
    }));
  });
}
