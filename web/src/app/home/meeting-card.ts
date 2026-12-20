import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { cardWhen, countSummary } from '../shared/format';
import { Bars } from './bars';
import type { MeetingCard as Card } from './home-api';

/** Au-delà, les derniers sujets sont résumés : « et 22 autres sujets » (maquette accueil.html). */
const SHOWN_TOPICS = 5;

/**
 * Une réunion sur l'Accueil : son titre d'origine, son titre court, son déroulé et ses sujets
 * (cadrage, point 2). Le titre est le lien vers la page Réunion.
 */
@Component({
  selector: 'app-meeting-card',
  imports: [RouterLink, Bars],
  template: `
    <article class="card" [attr.aria-labelledby]="'card-' + meeting().id">
      <p class="when">{{ when() }}</p>
      <h2 [id]="'card-' + meeting().id"><a [routerLink]="['/reunions', meeting().id]">{{ meeting().title }}</a></h2>
      @if (meeting().short_title) {
        <p class="short">{{ meeting().short_title }}</p>
      }
      <div class="bars">
        <app-bars [timeline]="meeting().timeline" />
      </div>
      <ul class="topics">
        @for (topic of topics().shown; track $index) {
          <li>{{ topic }}</li>
        }
        @if (topics().more > 0) {
          <li>et {{ topics().more }} autres sujets</li>
        }
      </ul>
      <p class="foot">
        <span class="count">{{ count() }}</span>
      </p>
    </article>
  `,
  styles: `
    :host {
      display: flex;
      min-width: 0;
    }
    .card {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
      padding: 24px;
      border: 1px solid var(--rule);
      border-radius: 16px;
      background: var(--card);
      transition: border-color 0.15s;
    }
    .card:hover,
    .card:focus-within {
      border-color: var(--control-border);
    }
    .when {
      margin: 0;
      font-size: 14px;
      color: var(--text-2);
    }
    h2 {
      margin: 8px 0 0;
      font-size: 22px;
      line-height: 1.25;
      letter-spacing: -0.3px;
    }
    h2 a {
      color: var(--text);
      text-decoration: none;
      border-radius: 4px;
    }
    h2 a:hover {
      text-decoration: underline;
      text-underline-offset: 4px;
    }
    .short {
      margin: 8px 0 0;
      font-size: 16px;
      line-height: 1.45;
      color: var(--link);
    }
    .bars {
      margin-top: auto;
      padding-top: 20px;
    }
    .topics {
      margin: 18px 0 0;
      padding: 0;
      list-style: none;
      min-height: 132px;
      font-size: 15px;
      line-height: 1.75;
      color: #3c3c46;
    }
    .foot {
      margin: 16px 0 0;
      padding-top: 14px;
      border-top: 1px solid var(--rule);
      font-size: 14px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 4px 12px;
    }
    .count {
      font-weight: 600;
    }
  `,
})
export class MeetingCard {
  readonly meeting = input.required<Card>();

  protected readonly when = computed(() => cardWhen(this.meeting().started_at, this.meeting().duration_minutes));
  protected readonly count = computed(() => countSummary(this.meeting().decisions, this.meeting().actions));
  protected readonly topics = computed(() => {
    const all = this.meeting().topics;
    if (all.length <= SHOWN_TOPICS) return { shown: all, more: 0 };
    return { shown: all.slice(0, SHOWN_TOPICS - 1), more: all.length - (SHOWN_TOPICS - 1) };
  });
}
