import { Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MeetingApi } from '../meeting/meeting-api';
import { Session } from '../session/session';
import { dayMonth, firstName, lineText, longDate, meetingLink, shortDate, shortDay } from '../shared/format';
import { Button } from '../ui/button';
import { Toast } from '../ui/toast';
import { Arriving } from './arriving';
import { HomeApi, type Line, type MeetingList } from './home-api';
import { HomeLine } from './home-line';
import { MeetingCard } from './meeting-card';

type Tab = 'meetings' | 'actions' | 'shared';
const TABS: { id: Tab; label: string }[] = [
  { id: 'meetings', label: 'Réunions' },
  { id: 'actions', label: 'Mes actions' },
  { id: 'shared', label: 'Partagé avec moi' },
];
const SEARCH_DELAY_MS = 250;
const POLL_MS = 2500;
const TOAST_MS = 10_000;

/**
 * Accueil (maquettes accueil*.html) : trois onglets et une recherche par mots commune, qui
 * filtre les trois à la fois (cadrage, point 2). En tête, les réunions dont l'analyse n'est pas
 * finie. Tout ce qui s'affiche vient des listes de l'API, déjà filtrées par PostgreSQL.
 */
@Component({
  selector: 'app-home-page',
  imports: [RouterLink, Button, Toast, Arriving, HomeLine, MeetingCard],
  template: `
    <header class="top dark">
      <div class="intro">
        <div>
          @if (dateText(); as text) {
            <p class="date">{{ text }} (date de démo)</p>
          }
          <h1>{{ greeting() }}</h1>
        </div>
        <label class="search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
            aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>
          <input id="recherche" type="search" aria-label="Rechercher" placeholder="Une décision, un sujet, une personne"
            maxlength="100" [value]="query()" (input)="search($any($event.target).value)" />
        </label>
      </div>

      @for (meeting of arriving(); track meeting.id) {
        <app-arriving [meeting]="meeting" (retried)="reloadMeetings()" />
      }

      <div class="tabs" role="tablist" aria-label="Accueil" (keydown)="moveTab($event)">
        @for (t of tabs; track t.id) {
          <button type="button" role="tab" [id]="'tab-' + t.id" [attr.aria-selected]="tab() === t.id"
            [attr.aria-controls]="'panel-' + t.id" [tabIndex]="tab() === t.id ? 0 : -1" (click)="tab.set(t.id)">
            {{ t.label }}
            @if (badge(t.id); as b) {
              <span class="badge" aria-hidden="true">{{ b.count }}</span><span class="visually-hidden">, {{ b.spoken }}</span>
            }
          </button>
        }
      </div>
    </header>

    <div class="panel" role="tabpanel" [id]="'panel-' + tab()" [attr.aria-labelledby]="'tab-' + tab()" tabindex="0">
      @if (state() === 'loading') {
        <p class="soft" role="status">Chargement…</p>
      } @else if (state() === 'unreachable') {
        <p role="alert">Le serveur ne répond pas.</p>
        <button appButton="secondary" type="button" (click)="load()">Réessayer</button>
      } @else {
        @switch (tab()) {
          @case ('meetings') {
            @if (cards().length > 0) {
              <p class="legend">
                <span>Sous chaque titre, le déroulé : une barre par prise de parole, large comme sa durée.</span>
                <span class="key"><i class="swatch cited" aria-hidden="true"></i>Repris dans le compte rendu</span>
                <span class="key"><i class="swatch" aria-hidden="true"></i>Pas repris</span>
              </p>
              <div class="grid">
                @for (meeting of cards(); track meeting.id) {
                  <app-meeting-card [meeting]="meeting" />
                }
              </div>
              @if (pages() > 1) {
                <nav class="pager" aria-label="Pages de réunions">
                  @if (page() > 1) {
                    <button appButton="secondary" type="button" (click)="goTo(page() - 1)">Plus récentes</button>
                  }
                  <span class="soft">Page {{ page() }} sur {{ pages() }}</span>
                  @if (page() < pages()) {
                    <button appButton="secondary" type="button" (click)="goTo(page() + 1)">Plus anciennes</button>
                  }
                </nav>
              }
            } @else {
              <p class="soft">{{ searching() ? 'Aucune réunion ne contient ces mots.' : 'Aucune réunion pour l’instant.' }}</p>
            }
          }
          @case ('actions') {
            <div class="lines">
              @for (line of actions(); track line.id) {
                <app-home-line [line]="line" [pressable]="line.can_ack === true" (toggled)="toggleDone(line)">
                  <dl class="facts">
                    <div>
                      <dt>Échéance</dt>
                      <dd class="due" [class.late]="late(line)">{{ dueLabel(line) }}</dd>
                    </div>
                    @if (line.topic) {
                      <div>
                        <dt>Sujet</dt>
                        <dd>{{ line.topic.title }}</dd>
                      </div>
                    }
                    <div>
                      <dt>Réunion</dt>
                      @if (line.meeting; as meeting) {
                        <dd><a [routerLink]="['/reunions', meeting.id]">{{ link(meeting.title, meeting.started_at) }}</a></dd>
                      } @else {
                        <dd>Non visible : seule cette ligne vous a été partagée</dd>
                      }
                    </div>
                  </dl>
                </app-home-line>
              } @empty {
                <p class="soft">{{ searching() ? 'Aucune de vos actions ne contient ces mots.' : 'Aucune action ne vous est attribuée.' }}</p>
              }
            </div>
          }
          @case ('shared') {
            <div class="lines">
              <!-- Rangées par sujet : le sujet et son contexte une seule fois, puis ses lignes -->
              @for (group of sharedGroups(); track group.key) {
                <section class="group" [attr.aria-labelledby]="'group-' + group.key">
                  @if (group.topic; as topic) {
                    <p class="eyebrow">Sujet</p>
                    <h2 class="group-title" [id]="'group-' + group.key">{{ topic.title }}</h2>
                    @if (topic.context) {
                      <p class="group-context">{{ topic.context }}</p>
                    }
                  } @else {
                    <p class="eyebrow">Sans sujet</p>
                    <h2 class="group-title" [id]="'group-' + group.key">Lignes partagées seules</h2>
                    <p class="group-context">Ni leur sujet, ni la citation ne vous ont été partagés.</p>
                  }
                  @for (line of group.lines; track line.id) {
                    <app-home-line [line]="line" [sideWidth]="260" [text]="lineText(line)" [showContext]="false">
                      <dl class="facts">
                        <div>
                          <dt>Partagé par</dt>
                          <dd>{{ line.shared?.by?.name ?? 'une personne' }}, {{ sharedOn(line) }}</dd>
                        </div>
                        @if (line.kind === 'action') {
                          <!-- Seul le responsable la marque ; ici, on lit où elle en est, en toutes lettres -->
                          <div>
                            <dt>Prise en compte</dt>
                            <dd class="ack" [class.done]="line.done !== null">{{ ackText(line) }}</dd>
                          </div>
                        }
                      </dl>
                    </app-home-line>
                  }
                </section>
              } @empty {
                <p class="soft">{{ searching() ? 'Aucune ligne partagée ne contient ces mots.' : 'Aucune ligne ne vous a été partagée.' }}</p>
              }
            </div>
          }
        }
      }
    </div>

    <app-toast [text]="toast()?.text ?? null" [undoable]="!!toast()?.undo" (undo)="undo()" (closed)="closeToast()" />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
    }
    .top {
      background: var(--dark);
      color: var(--light);
      box-sizing: border-box;
      padding: 36px clamp(20px, 4.5vw, 72px) 0;
      border-left: 1px solid var(--dark-surface-2);
    }
    .intro {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-end;
      gap: 20px;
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
    .search {
      flex: 0 1 416px;
      display: flex;
      align-items: center;
      gap: 10px;
      height: 48px;
      box-sizing: border-box;
      padding: 0 18px;
      border-radius: 999px;
      background: var(--dark-surface-2);
      color: var(--dark-text-2);
    }
    .search:focus-within {
      outline: 3px solid var(--primary);
      outline-offset: 2px;
    }
    .search input {
      flex: 1 1 0%;
      min-width: 0;
      border: 0;
      background: none;
      color: var(--light);
      font: inherit;
    }
    .search input:focus-visible {
      outline: none;
    }
    .search input::placeholder {
      color: #8c8fa3;
    }
    .tabs {
      display: flex;
      gap: clamp(14px, 2.3vw, 32px);
      margin-top: 30px;
      overflow-x: auto;
      white-space: nowrap;
    }
    [role='tab'] {
      min-height: 48px;
      padding: 0 2px;
      border: 0;
      border-bottom: 3px solid transparent;
      background: none;
      color: var(--dark-text-2);
      font-size: 16px;
      font-weight: 500;
    }
    [role='tab']:hover {
      color: var(--light);
    }
    [role='tab'][aria-selected='true'] {
      color: var(--light);
      border-bottom-color: var(--accent-on-dark);
    }
    .badge {
      display: inline-block;
      min-width: 22px;
      margin-left: 8px;
      padding: 0 7px;
      box-sizing: border-box;
      border-radius: 999px;
      background: #2c3047;
      color: var(--light);
      font-size: 12px;
      font-weight: 600;
      line-height: 22px;
      text-align: center;
    }
    [role='tab'][aria-selected='true'] .badge {
      background: var(--accent-on-dark);
      color: var(--dark);
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 18px;
      margin: 0 0 18px;
      font-size: 13px;
      color: var(--text-2);
    }
    .key {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .swatch {
      width: 14px;
      height: 10px;
      border-radius: 2px;
      background: #d5d8e2;
    }
    .swatch.cited {
      background: var(--primary);
    }
    .panel {
      box-sizing: border-box;
      padding: 36px clamp(20px, 4.5vw, 72px) 72px;
    }
    .panel:focus-visible {
      outline-offset: -3px;
    }
    /* Trois colonnes sur un grand écran, une seule sur téléphone ; une carte seule garde sa largeur. */
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
      gap: 20px;
    }
    .lines {
      max-width: 1040px;
    }
    .lines .soft {
      margin: 0;
    }
    .soft {
      color: var(--text-2);
    }
    /* La colonne de droite d'une ligne : chaque information a son libellé */
    .facts {
      margin: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .facts dt {
      font-size: 12px;
      line-height: 1.4;
      font-weight: 600;
      color: var(--text-2);
    }
    .facts dd {
      margin: 0;
      color: #3c3c46;
    }
    .due {
      font-weight: 500;
    }
    .facts .due.late {
      color: var(--error);
    }
    .facts .ack.done {
      color: var(--text);
    }
    .group + .group {
      margin-top: 40px;
    }
    .eyebrow {
      margin: 0;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-2);
    }
    .group-title {
      margin: 2px 0 0;
      font-size: 22px;
      line-height: 1.25;
      letter-spacing: -0.3px;
    }
    .group-context {
      margin: 6px 0 14px;
      max-width: 64ch;
      font-size: 15px;
      color: #3c3c46;
    }
    .pager {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px 20px;
      margin-top: 28px;
    }
    @media (max-width: 700px) {
      .top {
        border-left: 0;
      }
      .search {
        flex-basis: 100%;
      }
    }
  `,
})
export class HomePage {
  readonly #api = inject(HomeApi);
  readonly #meetingApi = inject(MeetingApi);
  readonly #session = inject(Session);
  #searchTimer: ReturnType<typeof setTimeout> | undefined;
  #pollTimer: ReturnType<typeof setTimeout> | undefined;
  #toastTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly tabs = TABS;
  protected readonly tab = signal<Tab>('meetings');
  /** ?onglet=partage : un lien de partage ouvert par la personne qui a reçu les lignes. */
  readonly onglet = input<string>();
  protected readonly query = signal('');
  protected readonly page = signal(1);
  protected readonly state = signal<'loading' | 'ready' | 'unreachable'>('loading');
  protected readonly meetings = signal<MeetingList | null>(null);
  protected readonly actions = signal<Line[]>([]);
  protected readonly shared = signal<Line[]>([]);
  protected readonly toast = signal<{ text: string; undo?: () => Promise<void> } | null>(null);

  constructor() {
    effect(() => {
      if (this.onglet() === 'partage') this.tab.set('shared');
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.#searchTimer);
      clearTimeout(this.#pollTimer);
      clearTimeout(this.#toastTimer);
    });
    void this.load();
  }

  protected readonly greeting = computed(() => {
    const me = this.#session.me();
    return me ? `Bonjour ${firstName(me.name)}` : 'Bonjour';
  });
  protected readonly dateText = computed(() => {
    const today = this.#session.today();
    return today === null ? null : longDate(today);
  });
  protected readonly searching = computed(() => this.query().trim() !== '');
  protected readonly arriving = computed(() => this.meetings()?.arriving ?? []);
  /** Une réunion « Vient d'arriver » est déjà en tête : elle ne revient pas dans la grille. */
  protected readonly cards = computed(() => {
    const arriving = new Set(this.arriving().map((m) => m.id));
    return (this.meetings()?.meetings ?? []).filter((m) => !arriving.has(m.id));
  });
  protected readonly pages = computed(() => {
    const list = this.meetings();
    return list === null ? 1 : Math.max(1, Math.ceil(list.total / list.page_size));
  });

  protected count(tab: Tab): number {
    if (tab === 'meetings') return this.meetings()?.total ?? 0;
    return (tab === 'actions' ? this.actions() : this.shared()).length;
  }

  /**
   * La pastille d'un onglet. Pendant une recherche : le nombre de résultats. Sinon, ce qui attend :
   * les actions pas encore prises en compte, les lignes reçues. Rien sur « Réunions », dont les
   * analyses en cours sont déjà en haut de la page.
   */
  protected badge(tab: Tab): { count: number; spoken: string } | null {
    if (this.searching()) {
      const n = this.count(tab);
      return { count: n, spoken: n === 1 ? '1 résultat' : `${n} résultats` };
    }
    if (tab === 'meetings') return null;
    const n = tab === 'actions' ? this.actions().filter((line) => line.done === null).length : this.shared().length;
    if (n === 0) return null;
    if (tab === 'actions') return { count: n, spoken: n === 1 ? '1 action pas encore prise en compte' : `${n} actions pas encore prises en compte` };
    return { count: n, spoken: n === 1 ? '1 ligne reçue' : `${n} lignes reçues` };
  }

  // --- Chargement ---------------------------------------------------------------------

  async load(): Promise<void> {
    const q = this.query();
    try {
      const [meetings, actions, shared] = await Promise.all([
        this.#api.meetings(q, this.page()), this.#api.actions(q), this.#api.shared(q),
      ]);
      // Une réponse arrivée après une recherche plus récente ne remplace rien
      if (q !== this.query()) return;
      this.meetings.set(meetings);
      this.actions.set(actions.items);
      this.shared.set(shared.items);
      this.state.set('ready');
      this.#watch();
    } catch {
      this.state.set('unreachable');
    }
  }

  async reloadMeetings(): Promise<void> {
    const q = this.query();
    try {
      const meetings = await this.#api.meetings(q, this.page());
      if (q === this.query()) this.meetings.set(meetings);
    } catch {
      // Le serveur ne répond pas : la liste affichée reste, on réessaiera au prochain tour
    }
    this.#watch();
  }

  /** Tant qu'une analyse tourne, la liste est relue : la carte avance d'étape en étape. */
  #watch(): void {
    clearTimeout(this.#pollTimer);
    const running = this.arriving().some((m) => m.job?.status === 'pending' || m.job?.status === 'running');
    if (running) this.#pollTimer = setTimeout(() => void this.reloadMeetings(), POLL_MS);
  }

  protected search(value: string): void {
    this.query.set(value);
    this.page.set(1);
    clearTimeout(this.#searchTimer);
    this.#searchTimer = setTimeout(() => void this.load(), SEARCH_DELAY_MS);
  }

  protected goTo(page: number): void {
    this.page.set(page);
    void this.reloadMeetings();
  }

  // --- Onglets : flèches, Début et Fin, comme le motif ARIA -----------------------------

  protected moveTab(event: KeyboardEvent): void {
    const index = TABS.findIndex((t) => t.id === this.tab());
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = TABS[(next + TABS.length) % TABS.length]!;
    this.tab.set(tab.id);
    document.getElementById(`tab-${tab.id}`)?.focus();
  }

  // --- Lignes -------------------------------------------------------------------------

  protected link(title: string, startedAt: string): string {
    return meetingLink(title, startedAt);
  }

  /** La phrase telle qu'elle a été partagée : avec le responsable et l'échéance pour une action. */
  protected lineText(line: Line): string {
    return lineText(line);
  }

  /** Sous le libellé « Prise en compte » : « Par Antoine Perrin, le 12 octobre » ou « Pas encore ». */
  protected ackText(line: Line): string {
    if (line.done === null) return 'Pas encore';
    return line.done.by?.name ? `Par ${line.done.by.name}, le ${dayMonth(line.done.at)}` : `Le ${dayMonth(line.done.at)}`;
  }

  /** « Partagé avec moi » par sujet, dans l'ordre des partages ; les lignes sans sujet visible ensemble. */
  protected readonly sharedGroups = computed(() => {
    const groups = new Map<string, { key: string; topic: { title: string; context: string } | null; lines: Line[] }>();
    for (const line of this.shared()) {
      const key = line.topic ? `t${line.topic.id}` : 'seules';
      const group = groups.get(key) ?? { key, topic: line.topic, lines: [] };
      group.lines.push(line);
      groups.set(key, group);
    }
    return [...groups.values()];
  });

  protected sharedOn(line: Line): string {
    return line.shared ? shortDate(line.shared.at) : '';
  }

  protected late(line: Line): boolean {
    const today = this.#session.today();
    return line.done === null && line.due_date !== null && today !== null && line.due_date < today;
  }

  /** « mer. 21 oct. », « mi-novembre », « sans date » ; « en retard, … » passé la date de démo. */
  protected dueLabel(line: Line): string {
    const when = line.due_date ? shortDay(line.due_date) : line.due_text ?? 'sans date';
    return this.late(line) ? `en retard, ${when}` : when;
  }

  protected async toggleDone(line: Line): Promise<void> {
    try {
      const saved = await this.#setDone(line, line.done === null);
      this.showToast({
        text: saved.done ? 'Action prise en compte.' : 'Prise en compte retirée.',
        undo: () => this.#setDone(saved, saved.done === null).then(() => undefined),
      });
    } catch {
      this.showToast({ text: 'L’enregistrement n’a pas abouti. Réessayez.' });
    }
  }

  async #setDone(line: Line, done: boolean): Promise<Line> {
    const item = await this.#meetingApi.setDone(line.id, done);
    const saved = { ...line, done: item.done, version: item.version };
    this.actions.update((lines) => lines.map((l) => (l.id === line.id ? saved : l)));
    return saved;
  }

  // --- Message du bas -------------------------------------------------------------------

  protected showToast(toast: { text: string; undo?: () => Promise<void> }): void {
    clearTimeout(this.#toastTimer);
    this.toast.set(toast);
    this.#toastTimer = setTimeout(() => this.toast.set(null), TOAST_MS);
  }

  protected closeToast(): void {
    clearTimeout(this.#toastTimer);
    this.toast.set(null);
  }

  protected async undo(): Promise<void> {
    const toast = this.toast();
    this.closeToast();
    await toast?.undo?.();
  }
}
