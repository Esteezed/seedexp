import { Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NotFound } from '../not-found';
import { meetingWhen } from '../shared/format';
import { Button } from '../ui/button';
import { StateCard } from '../ui/state-card';
import { Toast } from '../ui/toast';
import { AnalysisState } from './analysis-state';
import { ItemForm } from './item-form';
import type { Topic } from './meeting-api';
import { MeetingStore } from './meeting-store';
import { PickRow } from './pick-row';
import { ReportRow } from './report-row';
import { SetAsideList } from './set-aside-list';
import { SharePanel } from './share-panel';
import { Timeline } from './timeline';
import { Transcript } from './transcript';
import { VoiceQuestion } from './voice-question';

const SOURCES: Record<string, string> = {
  mistral: 'appel à Mistral',
  replay: 'réponses enregistrées',
  stored: 'réponse déjà gardée en base',
};

/**
 * Page Réunion (maquette reunion.html). Le sombre, c'est la matière brute : l'en-tête, le
 * déroulé, l'analyse en cours. Le clair, c'est le compte rendu, prêt à lire. La transcription
 * est à droite, sous le compte rendu sur téléphone.
 */
@Component({
  selector: 'app-meeting-page',
  imports: [
    RouterLink, NotFound, Button, StateCard, Toast, AnalysisState, ItemForm, PickRow, ReportRow, SetAsideList, SharePanel,
    Timeline, Transcript, VoiceQuestion,
  ],
  providers: [MeetingStore],
  template: `
    @switch (store.state()) {
      @case ('loading') {
        <p class="pad loading" role="status">Chargement de la réunion…</p>
      }
      @case ('not_found') {
        <div class="pad"><app-not-found /></div>
      }
      @case ('unreachable') {
        <div class="pad">
          <p role="alert">Le serveur ne répond pas.</p>
          <button appButton="secondary" type="button" (click)="reload()">Réessayer</button>
        </div>
      }
      @case ('ready') {
        @if (store.meeting(); as meeting) {
          <header class="top dark" [class.sharing]="store.sharing()">
            <a routerLink="/" class="back">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
              Réunions
            </a>
            <div class="title-row">
              <div class="titles">
                <h1>{{ meeting.title }}</h1>
                @if (meeting.short_title) {
                  <p class="short">{{ meeting.short_title }}</p>
                }
                <p class="meta">{{ store.sharing() ? when() : summary() }}</p>
              </div>
              <!-- L'action de la page : bien visible, à hauteur du titre -->
              @if (store.canEdit() && !store.sharing()) {
                <button appButton="primary" type="button" class="share-start" id="share-start" (click)="startSharing()">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 15V4" /><path d="M7.5 8.5L12 4l4.5 4.5" /><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
                  </svg>
                  Partager
                </button>
              }
            </div>
            @if (!store.sharing()) {
              <app-analysis-state (writeByHand)="writeByHand()" />
              @if (store.turns().length > 0) {
                <app-timeline />
              }
            }
          </header>

          <div class="body" [class.sharing]="store.sharing()">
            <div class="report">
              @if (store.sharing()) {
                <h2 class="visually-hidden">Lignes à partager</h2>
                @if (store.shareAll()) {
                  <div class="all-note dark" role="note">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
                      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" />
                    </svg>
                    <div class="all-text">
                      <p class="all-title">Tout le compte rendu est sélectionné</p>
                      <p>Toutes ces lignes et la transcription complète, en lecture seule. Rien ne peut en être retiré.</p>
                    </div>
                    <button appButton="secondary" type="button" (click)="store.shareAll.set(false)">Choisir des lignes</button>
                  </div>
                }
                @for (topic of store.synthesis(); track topic.id) {
                  <section class="topic pick-topic" [attr.aria-labelledby]="'topic-' + topic.id">
                    <div class="topic-head">
                      <input type="checkbox" [checked]="store.shareAll() || topicState(topic) === 'all'"
                        [indeterminate]="!store.shareAll() && topicState(topic) === 'some'" [disabled]="store.shareAll()"
                        [attr.aria-label]="'Toutes les lignes de « ' + topic.title + ' »'" (change)="store.pickTopic(topic, $any($event.target).checked)" />
                      <h2 [id]="'topic-' + topic.id">{{ topic.title }}</h2>
                    </div>
                    @if (topic.context) {
                      <p class="context">{{ topic.context }}</p>
                    }
                    @for (item of topic.items; track item.id) {
                      <app-pick-row [item]="item" />
                    }
                  </section>
                } @empty {
                  <p class="nothing">Ce compte rendu n’a encore aucune ligne à partager.</p>
                }
              } @else {
              @if (blockedVisible()) {
                <app-state-card class="card" where="Visible par vous seulement" title="Un partage a été bloqué" titleId="blocked-title">
                  <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect x="5.5" y="10.5" width="13" height="9" rx="2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
                  </svg>
                  @if (meeting.blocked_shares > 1) {
                    <p>Ces partages n’ont pas été appliqués : les personnes n’appartiennent pas à votre organisation.
                      Elles ne voient rien de cette réunion et n’ont pas été prévenues.</p>
                  } @else {
                    <p>Ce partage n’a pas été appliqué : la personne n’appartient pas à votre organisation.
                      Elle ne voit rien de cette réunion et n’a pas été prévenue.</p>
                  }
                  <ng-container cardFooter>
                    <button appButton="secondary" type="button" (click)="dismissBlocked()">J’ai compris</button>
                  </ng-container>
                </app-state-card>
              }

              <app-voice-question />

              @for (topic of store.synthesis(); track topic.id) {
                <section class="topic" [attr.aria-labelledby]="'topic-' + topic.id">
                  <h2 [id]="'topic-' + topic.id">{{ topic.title }}</h2>
                  @if (topic.context) {
                    <p class="context">{{ topic.context }}</p>
                  }
                  @for (item of topic.items; track item.id) {
                    <app-report-row [item]="item" />
                  }
                  <!-- Corriger se fait sur la ligne ; ajouter, en bas du sujet ou depuis la transcription -->
                  @if (store.canEdit()) {
                    @if (addingTo() === topic.id) {
                      <app-item-form mode="add" [topicId]="topic.id" (closed)="topicAddClosed($event.saved !== null)" />
                    } @else {
                      <button appButton="discreet" type="button" class="add-line" (click)="addingTo.set(topic.id)">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                          stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                        Ajouter une décision ou une action
                      </button>
                    }
                  }
                </section>
              }

              @if (empty()) {
                <app-state-card class="card" where="Compte rendu" title="Aucune décision ni action" titleId="empty-title">
                  <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  @if (store.alsoDiscussed().length > 0) {
                    <p class="card-strong">Aussi abordé</p>
                    @for (topic of store.alsoDiscussed(); track topic.id) {
                      <p class="card-line">
                        <button type="button" class="topic-link" (click)="store.showTurns(topic.evidence)">{{ topic.title }}</button> : {{ topic.context }}
                      </p>
                    }
                  } @else {
                    <p>L’analyse n’a trouvé ni décision ni action dans cette réunion.</p>
                  }
                  <ng-container cardFooter>
                    @if (store.canEdit() && !store.addingFree()) {
                      <button appButton="secondary" type="button" (click)="store.addingFree.set(true)">Ajouter une décision ou une action</button>
                    }
                  </ng-container>
                </app-state-card>
              }

              @if (store.addingFree()) {
                <section class="free" aria-labelledby="free-title">
                  <h2 id="free-title">Ajouts des participants</h2>
                  <app-item-form mode="add" (closed)="freeClosed($event.saved !== null)" />
                </section>
              }

              @if (!empty() && store.alsoDiscussed().length > 0) {
                <section class="also" aria-labelledby="also-title">
                  <h2 id="also-title">Aussi abordé</h2>
                  @for (topic of store.alsoDiscussed(); track topic.id) {
                    <p>
                      <button type="button" class="topic-link" (click)="store.showTurns(topic.evidence)">{{ topic.title }}</button> : {{ topic.context }}
                    </p>
                  }
                </section>
              }

              <app-set-aside-list />

              @if (store.job()?.status === 'done') {
                <p class="footnote">Synthèse générée automatiquement. Toute personne présente peut la corriger ou la compléter.</p>
                @if (analysis(); as text) {
                  <p class="footnote small">{{ text }}</p>
                }
              }
              }
            </div>

            @if (store.sharing()) {
              <aside class="share" #shareAside aria-labelledby="share-title" (keydown.escape)="stopSharing()">
                <app-share-panel (closed)="stopSharing()" />
              </aside>
              @if (!panelInView()) {
                <button appButton="primary" type="button" class="jump" (click)="toPanel()">{{ jumpLabel() }}</button>
              }
            } @else {
              <aside class="transcript" aria-label="Transcription">
                <div class="sticky" #scroller>
                  <app-transcript [scroller]="wide() ? scroller : null" />
                </div>
              </aside>
            }
          </div>

          <app-toast [text]="store.toast()?.text ?? null" [undoable]="!!store.toast()?.undo" (undo)="undo()" (closed)="store.closeToast()" />
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
    }
    .pad {
      padding: 36px clamp(20px, 4.5vw, 72px);
    }
    .loading {
      color: var(--text-2);
    }
    .top {
      background: var(--dark);
      color: var(--light);
      box-sizing: border-box;
      padding: 28px clamp(20px, 4.5vw, 72px) 30px;
      border-left: 1px solid var(--dark-surface-2);
    }
    .title-row {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 0 32px;
    }
    .titles {
      flex: 1 1 480px;
      min-width: 0;
    }
    .share-start {
      flex: none;
      margin-top: 22px;
      min-height: 52px;
      padding: 0 28px 0 22px;
      gap: 10px;
      font-size: 16px;
      font-weight: 600;
      box-shadow: 0 10px 30px rgba(6, 85, 255, 0.4);
    }
    .share-start:hover {
      box-shadow: 0 12px 34px rgba(6, 85, 255, 0.55);
    }
    .back {
      display: inline-flex;
      vertical-align: top;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      font-size: 14px;
      color: #cdced0;
      text-decoration: none;
      border-radius: 8px;
    }
    .back:hover {
      color: var(--light);
      text-decoration: underline;
    }
    h1 {
      margin: 22px 0 0;
      font-size: clamp(30px, 3.4vw, 48px);
      line-height: 1.06;
      letter-spacing: -1px;
      text-wrap: balance;
    }
    .short {
      margin: 12px 0 0;
      font-size: 20px;
      line-height: 1.4;
      color: var(--accent-on-dark);
    }
    .meta {
      margin: 14px 0 0;
      font-size: 14px;
      color: var(--dark-text-2);
    }
    .body {
      flex: 1 1 0%;
      display: flex;
      flex-wrap: wrap;
      align-items: stretch;
    }
    .report {
      flex: 999 1 620px;
      min-width: 0;
      box-sizing: border-box;
      padding: 4px clamp(20px, 4.5vw, 72px) 72px;
    }
    .card {
      display: block;
      margin-top: 32px;
      max-width: 620px;
    }
    .card p {
      margin: 0;
    }
    .card-strong {
      margin: 0;
      font-weight: 600;
    }
    .card .card-line {
      margin-top: 2px;
      color: #3c3c46;
    }
    .topic {
      margin-top: 44px;
    }
    .topic h2 {
      margin: 0 0 14px;
      font-size: 26px;
      line-height: 1.2;
      letter-spacing: -0.5px;
    }
    .topic h2:has(+ .context) {
      margin-bottom: 0;
    }
    .context {
      margin: 10px 0 14px;
      max-width: 66ch;
      color: #3c3c46;
    }
    .add-line {
      margin: 10px 0 0 -12px;
      gap: 8px;
    }
    .free {
      margin-top: 44px;
    }
    .free h2 {
      margin: 0 0 12px;
      font-size: 26px;
      letter-spacing: -0.5px;
    }
    .also {
      margin-top: 48px;
      padding-top: 24px;
      border-top: 1px solid var(--text);
    }
    .also h2 {
      margin: 0 0 8px;
      font-size: 20px;
    }
    .also p {
      margin: 4px 0 0;
      color: #3c3c46;
    }
    .also h2 + p {
      margin-top: 0;
    }
    .topic-link {
      padding: 0;
      border: 0;
      border-radius: 4px;
      background: none;
      color: inherit;
      font: inherit;
      text-decoration: underline;
      text-decoration-color: var(--control-border);
      text-underline-offset: 3px;
    }
    .topic-link:hover {
      color: var(--link);
      text-decoration-color: currentColor;
    }
    .footnote {
      margin: 24px 0 0;
      font-size: 14px;
      color: var(--text-2);
    }
    .footnote.small {
      margin-top: 6px;
      font-size: 13px;
    }
    .body.sharing .report {
      flex-basis: 560px;
    }
    .topic-head {
      display: flex;
      gap: 14px;
      align-items: center;
    }
    .topic-head input {
      flex: 0 0 20px;
      margin: 0;
    }
    .pick-topic h2 {
      margin-bottom: 0;
      font-size: 24px;
      letter-spacing: -0.4px;
    }
    /* En mode partage, l'en-tête se resserre : ni déroulé, ni bouton (maquette du partage) */
    .top.sharing {
      padding-bottom: 34px;
    }
    .top.sharing h1 {
      margin-top: 12px;
    }
    .top.sharing .short {
      margin-top: 10px;
    }
    .top.sharing .meta {
      margin-top: 12px;
    }
    .pick-topic .context {
      margin: 8px 0 12px;
      max-width: 64ch;
    }
    .pick-topic {
      margin-top: 36px;
    }
    .pick-topic .topic-head:has(+ app-pick-row) {
      margin-bottom: 12px;
    }
    /* « Partager tout le compte rendu » : ce qui sera visible, et comment revenir aux lignes */
    .all-note {
      position: sticky;
      top: 12px;
      z-index: 2;
      display: flex;
      flex-wrap: wrap;
      gap: 10px 14px;
      align-items: center;
      margin-top: 32px;
      padding: 14px 16px 14px 18px;
      border-radius: 16px;
      background: var(--dark);
      color: var(--light);
      box-shadow: 0 12px 32px rgba(8, 9, 18, 0.18);
    }
    .all-note svg {
      flex: none;
      color: var(--accent-on-dark);
    }
    .all-text {
      flex: 1 1 260px;
      min-width: 0;
    }
    .all-note p {
      margin: 0;
      font-size: 14px;
      color: var(--dark-text-2);
    }
    .all-note .all-title {
      font-family: Archivo, sans-serif;
      font-size: 18px;
      color: var(--light);
    }
    .nothing {
      margin-top: 36px;
      color: var(--text-2);
    }
    .share {
      flex: 1 1 440px;
      min-width: 0;
      box-sizing: border-box;
      background: var(--card);
      border-left: 1px solid var(--rule);
    }
    /* Sur téléphone, le panneau passe sous le compte rendu : ce bouton y mène (cadrage, point 4) */
    .jump {
      position: fixed;
      z-index: 10;
      left: 50%;
      bottom: 20px;
      transform: translateX(-50%);
      min-height: 52px;
      padding: 0 28px;
      box-shadow: 0 10px 28px rgba(8, 9, 18, 0.22);
    }
    @media (min-width: 1080px) {
      .jump {
        display: none;
      }
    }
    .transcript {
      flex: 1 1 380px;
      min-width: 0;
      box-sizing: border-box;
      background: var(--transcript);
    }
    .sticky {
      padding: 40px 28px 48px;
    }
    @media (min-width: 1100px) {
      .sticky {
        position: sticky;
        top: 0;
        max-height: 100vh;
        overflow-y: auto;
        box-sizing: border-box;
      }
    }
    @media (max-width: 700px) {
      .sticky {
        padding: 32px 20px 48px;
      }
    }
  `,
})
export class MeetingPage {
  protected readonly store = inject(MeetingStore);

  /** L'identifiant de la réunion, lu dans l'adresse (/reunions/:id). */
  readonly id = input.required<string>();
  /** ?ligne=12 : arrivée par un lien de partage, la ligne est ouverte avec sa citation. */
  readonly ligne = input<string>();

  readonly #dismissed = signal(false);
  #openedLine: number | null = null;
  /** Sur grand écran, la transcription défile à part et suit la ligne ouverte. */
  protected readonly wide = signal(typeof window !== 'undefined' && window.matchMedia('(min-width: 1100px)').matches);
  private readonly shareAside = viewChild<ElementRef<HTMLElement>>('shareAside');
  /** Sur téléphone, le bouton qui mène au panneau s'efface quand le panneau est à l'écran. */
  protected readonly panelInView = signal(false);

  constructor() {
    effect(() => {
      const id = this.id();
      this.#dismissed.set(sessionStorage.getItem(`releve:partage-bloque:${id}`) === 'vu');
      void this.store.load(id);
    });
    effect(() => {
      const line = Number(this.ligne());
      if (this.store.state() !== 'ready' || !Number.isInteger(line) || line <= 0 || this.#openedLine === line) return;
      if (!this.store.visibleItems().some((i) => i.id === line)) return;
      // Une seule fois : relire le compte rendu après une correction ne doit pas refermer la ligne
      this.#openedLine = line;
      untracked(() => {
        this.store.selectItem(line);
        setTimeout(() => document.getElementById(`item-${line}`)?.scrollIntoView({ block: 'center' }));
      });
    });
    effect((onCleanup) => {
      const aside = this.shareAside()?.nativeElement;
      this.panelInView.set(false);
      if (aside === undefined || typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver(([entry]) => this.panelInView.set(entry?.isIntersecting ?? false));
      observer.observe(aside);
      onCleanup(() => observer.disconnect());
    });
    effect(() => {
      const title = this.store.meeting()?.title;
      document.title = title ? `${title} – Relevé` : 'Relevé';
    });
    if (typeof window !== 'undefined') {
      window.matchMedia('(min-width: 1100px)').addEventListener('change', (event) => this.wide.set(event.matches));
    }
  }

  /** « Lundi 19 octobre 2026, 9 h 30, 3 minutes. Hugo Lemaire, Inès Benali, Théo Marchand. » (maquette : des virgules) */
  protected readonly summary = computed(() => {
    const meeting = this.store.meeting();
    if (meeting === null) return '';
    const present = meeting.people.filter((p) => p.level !== 'shared').map((p) => p.name);
    const externals = meeting.external_participants.map((x) => (x.company ? `${x.name} (${x.company})` : x.name));
    const names = [...present, ...externals];
    return `${meetingWhen(meeting.started_at, meeting.duration_minutes)}.${names.length > 0 ? ` ${names.join(', ')}.` : ''}`;
  });

  protected readonly blockedVisible = computed(() =>
    (this.store.meeting()?.is_owner ?? false) && (this.store.meeting()?.blocked_shares ?? 0) > 0 && !this.#dismissed());

  /** L'analyse est finie et n'a rien trouvé (m-008) : un état vide clair. */
  protected readonly empty = computed(() => this.store.job()?.status === 'done' && this.store.synthesis().length === 0);

  /** Ce que l'analyse a coûté : le nombre de tokens est visible sur la page (cadrage, point 5). */
  protected readonly analysis = computed(() => {
    const job = this.store.job();
    if (job === null || job.status !== 'done' || job.model === null) return null;
    const number = new Intl.NumberFormat('fr-FR');
    const source = job.response_source ? `, ${SOURCES[job.response_source] ?? job.response_source}` : '';
    const tokens = job.tokens_in !== null && job.tokens_out !== null
      ? `, ${number.format(job.tokens_in)} tokens lus et ${number.format(job.tokens_out)} écrits`
      : '';
    return `Analyse : ${job.model}, prompt ${job.prompt_version ?? '?'}${source}${tokens}.`;
  });

  /** « Mardi 20 octobre 2026, 10 h, 4 minutes » : en mode partage, sans les noms (maquette). */
  protected readonly when = computed(() => {
    const meeting = this.store.meeting();
    return meeting === null ? '' : meetingWhen(meeting.started_at, meeting.duration_minutes);
  });

  /** Le bouton flottant du téléphone : « Partager tout », « Partager (3) » ou « Partager ». */
  protected readonly jumpLabel = computed(() => {
    if (this.store.shareAll()) return 'Partager tout';
    const n = this.store.picked().size;
    return n > 0 ? `Partager (${n})` : 'Partager';
  });

  /** La case d'un sujet : toutes ses lignes cochées, une partie, ou aucune. */
  protected topicState(topic: Topic): 'all' | 'some' | 'none' {
    const picked = topic.items.filter((i) => this.store.picked().has(i.id)).length;
    return picked === 0 ? 'none' : picked === topic.items.length ? 'all' : 'some';
  }

  protected startSharing(): void {
    this.store.startSharing();
    this.#focusShare();
  }

  /** Sur grand écran, le panneau est à côté : on y va. Sur téléphone, on coche d'abord. */
  #focusShare(): void {
    setTimeout(() => {
      if (this.wide()) document.getElementById('share-title')?.focus();
      else (document.querySelector('.pick-topic input') as HTMLElement | null)?.focus();
    });
  }

  protected stopSharing(): void {
    this.store.stopSharing();
    setTimeout(() => document.getElementById('share-start')?.focus());
  }

  protected toPanel(): void {
    const title = document.getElementById('share-title');
    title?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    title?.focus({ preventScroll: true });
  }

  protected reload(): void {
    void this.store.load(this.id());
  }

  protected dismissBlocked(): void {
    sessionStorage.setItem(`releve:partage-bloque:${this.id()}`, 'vu');
    this.#dismissed.set(true);
  }

  protected writeByHand(): void {
    this.store.addingFree.set(true);
    queueMicrotask(() => document.getElementById('free-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  /** Le sujet où le formulaire d'ajout est ouvert, en bas de ses lignes. */
  protected readonly addingTo = signal<number | null>(null);

  protected topicAddClosed(saved: boolean): void {
    this.addingTo.set(null);
    if (saved) this.store.showToast({ text: 'Ligne ajoutée au compte rendu.' });
  }

  protected freeClosed(saved: boolean): void {
    this.store.addingFree.set(false);
    if (saved) this.store.showToast({ text: 'Ligne ajoutée au compte rendu, sous « Ajouts des participants ».' });
  }

  protected async undo(): Promise<void> {
    const toast = this.store.toast();
    this.store.closeToast();
    await toast?.undo?.();
  }
}
