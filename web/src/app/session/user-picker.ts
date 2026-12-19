import { DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal, type OnInit } from '@angular/core';
import { groupBy } from '../shared/format';
import { Button } from '../ui/button';
import { Choice } from '../ui/choice';
import { StateCard, type MessageTone } from '../ui/state-card';
import { Session } from './session';

/**
 * Sélecteur d'utilisateur de la démo. Pas de maquette dédiée : il est fait, avec accord,
 * des composants existants (carte d'état, choix, boutons). Affiché à la place de la page
 * tant que personne n'est choisi, puis dans une fenêtre ouverte depuis la barre latérale.
 */
@Component({
  selector: 'app-user-picker',
  imports: [StateCard, Choice, Button],
  template: `
    <form (submit)="$event.preventDefault(); submit()">
      <app-state-card
        [where]="dialogRef ? 'Changer d’utilisateur' : 'Démo, sans mot de passe'"
        title="Qui êtes-vous ?"
        titleId="user-picker-title"
        [message]="message()"
        [tone]="tone()"
      >
        <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="8.5" r="3.7" />
          <path d="M5 19.5c.8-3.4 3.5-5 7-5s6.2 1.6 7 5" />
        </svg>
        <p class="intro">Choisissez une personne pour voir l’application avec ses accès.</p>
        @for (group of groups(); track group.key) {
          <fieldset>
            <legend>{{ group.key }}</legend>
            <div class="choices">
            @for (user of group.items; track user.id) {
              <app-choice
                name="user"
                [value]="user.id"
                [label]="user.name"
                [detail]="user.title"
                [checked]="selected() === user.id"
                (picked)="pick($event)"
              />
            }
            </div>
          </fieldset>
        }
        <ng-container cardFooter>
          <button appButton="primary" type="submit" [disabled]="saving()">
            {{ dialogRef ? 'Changer' : 'Continuer' }}
          </button>
          @if (dialogRef) {
            <button appButton="discreet" type="button" (click)="dialogRef.close()">Annuler</button>
          }
        </ng-container>
      </app-state-card>
    </form>
  `,
  styles: `
    :host,
    form {
      display: flex;
      flex-direction: column;
      min-height: 0;
      max-height: inherit;
    }
    .intro {
      margin: 0;
      color: var(--text-2);
    }
    fieldset {
      margin: 18px 0 0;
      padding: 0;
      border: 0;
      min-width: 0;
    }
    .choices {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
      column-gap: 8px;
    }
    legend {
      padding: 0;
      font-size: 14px;
      font-weight: 600;
      color: var(--text-2);
    }
  `,
})
export class UserPicker implements OnInit {
  protected readonly dialogRef = inject(DialogRef, { optional: true });
  readonly #session = inject(Session);

  protected readonly groups = computed(() => groupBy(this.#session.demoUsers(), (u) => u.org_name));
  protected readonly selected = signal<string | null>(this.#session.me()?.id ?? null);
  protected readonly message = signal('');
  protected readonly tone = signal<MessageTone>('neutral');
  protected readonly saving = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      await this.#session.loadDemoUsers();
    } catch {
      this.#say('La liste n’a pas pu être chargée. Rechargez la page.', 'error');
    }
  }

  protected pick(userId: string): void {
    this.selected.set(userId);
    this.#say('', 'neutral');
  }

  protected async submit(): Promise<void> {
    const userId = this.selected();
    if (userId === null) {
      this.#say('Choisissez une personne.', 'error');
      return;
    }
    if (userId === this.#session.me()?.id) {
      this.dialogRef?.close();
      return;
    }
    this.saving.set(true);
    try {
      await this.#session.choose(userId);
    } catch {
      this.saving.set(false);
      this.#say('Le changement n’a pas abouti. Réessayez.', 'error');
    }
  }

  #say(text: string, tone: MessageTone): void {
    this.message.set(text);
    this.tone.set(tone);
  }
}
