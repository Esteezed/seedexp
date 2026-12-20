import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Button } from './ui/button';
import { StateCard } from './ui/state-card';

/**
 * À la place de la page (maquette des états). Une réunion qui n'existe pas et une réunion
 * à laquelle on n'a pas accès donnent exactement la même page (règle 3).
 */
@Component({
  selector: 'app-not-found',
  imports: [StateCard, Button, RouterLink],
  template: `
    <div class="wrap">
      <h1 class="visually-hidden">Page introuvable</h1>
      <app-state-card where="Page introuvable" title="Cette page n’existe pas" titleId="not-found-title">
        <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2M9 9l4 4M13 9l-4 4" />
        </svg>
        <p>Le lien est peut-être incomplet, ou vous n’avez pas accès à son contenu.</p>
        <ng-container cardFooter>
          <a appButton="primary" routerLink="/">Retour aux réunions</a>
        </ng-container>
      </app-state-card>
    </div>
  `,
  styles: `
    .wrap {
      max-width: 460px;
    }
    p {
      margin: 0;
    }
  `,
})
export class NotFound {}
