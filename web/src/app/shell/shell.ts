import { Dialog } from '@angular/cdk/dialog';
import { Component, computed, inject, type OnInit } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { Session } from '../session/session';
import { UserPicker } from '../session/user-picker';
import { firstName, initials, longDate } from '../shared/format';
import { Button } from '../ui/button';

/**
 * Cadre commun : barre latérale sombre et en-tête (maquette accueil.html).
 * En bas de la barre, la console de l'opérateur, visible sans personne choisie.
 */
@Component({
  selector: 'app-shell',
  imports: [RouterLink, RouterOutlet, UserPicker, Button],
  template: `
    <div class="shell">
      <nav class="rail dark" aria-label="Navigation">
        <p class="logo"><span aria-hidden="true">R<span class="dot">.</span></span><span class="visually-hidden">Relevé</span></p>
        @if (session.me()) {
          <a class="link" routerLink="/" aria-label="Réunions" [class.current]="home()" [attr.aria-current]="home() ? 'page' : null">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
          </a>
          <button type="button" class="link" aria-label="Rechercher" (click)="search()">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>
          </button>
        }
        <div class="spacer"></div>
        <a class="link" routerLink="/console" aria-label="Console Seedext" [class.current]="console()" [attr.aria-current]="console() ? 'page' : null">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
            stroke-linejoin="round" aria-hidden="true"><path d="M4.2 17.5a8.5 8.5 0 1 1 15.6 0" /><path d="M12 14l3.8-4.2" /><circle cx="12" cy="14" r="1.3" /></svg>
        </a>
        @if (session.me(); as me) {
          <button type="button" class="user" [attr.aria-label]="'Changer d’utilisateur, actuellement ' + me.name" (click)="openPicker()">
            {{ userInitials() }}
          </button>
        }
      </nav>
      <div class="main">
        @if (!ownHeader()) {
          <header class="top dark">
            @if (dateText(); as text) {
              <p class="date">{{ text }} (date de démo)</p>
            }
            <h1>{{ greeting() }}</h1>
          </header>
        }
        <main [class.bare]="ownHeader()">
          @if (console()) {
            <router-outlet />
          } @else if (session.unreachable()) {
            <p class="unreachable" role="alert">Le serveur ne répond pas.</p>
            <button appButton="secondary" type="button" (click)="session.load()">Réessayer</button>
          } @else if (session.me() === null) {
            <div class="picker"><app-user-picker /></div>
          } @else if (session.me()) {
            <router-outlet />
          }
        </main>
      </div>
    </div>
  `,
  styles: `
    .shell {
      display: flex;
      min-height: 100vh;
    }
    .rail {
      flex: 0 0 80px;
      background: var(--dark);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      padding: 22px 0;
      box-sizing: border-box;
    }
    .logo {
      margin: 0;
      font-family: Archivo, sans-serif;
      font-weight: 600;
      font-size: 26px;
      line-height: 48px;
      color: var(--light);
      letter-spacing: -1px;
    }
    .dot {
      color: var(--accent-on-dark);
    }
    .link {
      width: 48px;
      height: 48px;
      border: 0;
      border-radius: 14px;
      background: none;
      color: #a1a1aa;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background-color 0.15s, color 0.15s;
    }
    .link:hover {
      background: var(--dark-surface-2);
      color: var(--light);
    }
    .link.current {
      background: var(--dark-surface-2);
      color: var(--accent-on-dark);
    }
    .spacer {
      flex: 1 1 0%;
    }
    .user {
      width: 44px;
      height: 44px;
      border-radius: 999px;
      border: 1px solid #3c3c46;
      background: var(--text);
      color: var(--light);
      font-size: 14px;
      font-weight: 600;
      transition: background-color 0.15s, border-color 0.15s;
    }
    .user:hover {
      border-color: var(--accent-on-dark);
      background: var(--dark-surface-2);
    }
    .main {
      flex: 999 1 560px;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    .top {
      background: var(--dark);
      color: var(--light);
      box-sizing: border-box;
      padding: 36px clamp(20px, 4.5vw, 72px);
      border-left: 1px solid var(--dark-surface-2);
    }
    .date {
      margin: 0;
      font-size: 14px;
      color: var(--dark-text-2);
    }
    h1 {
      margin: 6px 0 0;
      font-size: clamp(32px, 3.6vw, 50px);
      line-height: 1.06;
      letter-spacing: -1px;
    }
    main {
      padding: 36px clamp(20px, 4.5vw, 72px);
    }
    main.bare {
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
      padding: 0;
    }
    .picker {
      max-width: 880px;
    }
    .unreachable {
      margin: 0 0 12px;
    }
    @media (max-width: 700px) {
      .shell {
        flex-direction: column;
      }
      .main {
        flex: 1 1 auto;
      }
      .rail {
        flex: 0 0 auto;
        flex-direction: row;
        padding: 10px 16px;
      }
      .top {
        border-left: 0;
      }
    }
  `,
})
export class Shell implements OnInit {
  protected readonly session = inject(Session);
  readonly #dialog = inject(Dialog);
  readonly #router = inject(Router);

  readonly #url = toSignal(
    this.#router.events.pipe(filter((e) => e instanceof NavigationEnd), map((e) => e.urlAfterRedirects)),
    { initialValue: this.#router.url },
  );
  protected readonly home = computed(() => this.#url().split(/[?#]/)[0] === '/');
  /** La console de l'opérateur ne dépend pas de la personne choisie : Seedext n'est pas un client. */
  protected readonly console = computed(() => /^\/console(?:[/?#]|$)/.test(this.#url()));
  /** L'Accueil, la page Réunion et la console ont leur propre en-tête sombre : le cadre n'en met pas. */
  protected readonly ownHeader = computed(
    () => this.console() || (!!this.session.me() && (this.home() || this.#url().startsWith('/reunions/'))),
  );

  protected readonly userInitials = computed(() => initials(this.session.me()?.name ?? ''));
  protected readonly greeting = computed(() => {
    const me = this.session.me();
    return me ? `Bonjour ${firstName(me.name)}` : 'Bonjour';
  });
  protected readonly dateText = computed(() => {
    const today = this.session.today();
    return today === null ? null : longDate(today);
  });

  ngOnInit(): void {
    void this.session.load();
  }

  /** « Rechercher » : le champ de recherche de l'Accueil, où qu'on soit. */
  protected async search(): Promise<void> {
    if (!this.home()) await this.#router.navigateByUrl('/');
    setTimeout(() => document.getElementById('recherche')?.focus());
  }

  protected async openPicker(): Promise<void> {
    // La liste d'abord : à l'ouverture, le focus va sur la personne actuelle
    await this.session.loadDemoUsers().catch(() => undefined);
    this.#dialog.open(UserPicker, {
      ariaLabelledBy: 'user-picker-title',
      autoFocus: 'input[type="radio"]:checked',
      width: 'min(760px, calc(100vw - 32px))',
      maxHeight: 'calc(100vh - 32px)',
      backdropClass: 'cdk-overlay-dark-backdrop',
    });
  }
}
