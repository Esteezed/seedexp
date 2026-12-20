import { Component, computed, inject, output, signal } from '@angular/core';
import { Session } from '../session/session';
import { firstNames, groupBy, initials, lineCount, lineText, nameList, ofOrg } from '../shared/format';
import { Button } from '../ui/button';
import { Choice } from '../ui/choice';
import type { MessageTone } from '../ui/state-card';
import { MeetingApi, errorCode, type Colleague, type Item, type LineShare } from './meeting-api';
import { MeetingStore } from './meeting-store';

type Message = { text: string; tone: MessageTone };
type Email = { to: string; subject: string; link: string; read: string };

const ERRORS: Record<string, string> = {
  destinataire_a_deja_acces: 'Une de ces personnes lit déjà la réunion : elle voit déjà ces lignes.',
  destinataire_inconnu: 'Une de ces personnes n’est pas de votre organisation.',
  ligne_retiree: 'Une de ces lignes vient d’être retirée du compte rendu.',
};

/**
 * Le panneau de partage (maquette partage.html), à la place de la transcription. Il dit à qui,
 * montre exactement ce que les collègues verront, et partage pour de vrai. L'e-mail n'est pas
 * envoyé : l'application montre le message qu'elle aurait envoyé (cadrage, point 4).
 */
@Component({
  selector: 'app-share-panel',
  imports: [Button, Choice],
  template: `
    <div class="head">
      <h2 id="share-title" tabindex="-1">{{ heading() }}</h2>
      <button type="button" class="close" aria-label="Fermer le partage" (click)="closed.emit()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
    @if (store.meeting()?.is_owner) {
      <div class="scope" role="radiogroup" aria-labelledby="share-what">
        <p class="label" id="share-what">Que partager ?</p>
        <app-choice name="share-scope" value="lines" label="Des lignes" detail="Celles que vous cochez, sans la transcription"
          [checked]="!all()" (picked)="chooseAll(false)" />
        <app-choice name="share-scope" value="all" label="Tout le compte rendu" detail="Transcription comprise, en lecture seule"
          [checked]="all()" (picked)="chooseAll(true)" />
      </div>
    }
    @if (!all() && count() === 0) {
      <p class="hint">Cochez les lignes à partager.</p>
    }

    <p class="label" id="share-to">À qui ?</p>
    @for (person of recipients(); track person.id) {
      <div class="person">
        <span class="avatar" aria-hidden="true">{{ initials(person.name) }}</span>
        <div class="who">
          <p class="name">{{ person.name }}</p>
          <p class="title">{{ person.title }}</p>
        </div>
        <button type="button" class="remove" [attr.aria-label]="'Retirer ' + person.name + ' des destinataires'" (click)="remove(person)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    }
    <div class="combo">
      <input type="text" role="combobox" aria-autocomplete="list" aria-controls="share-colleagues" aria-labelledby="share-to"
        [attr.aria-expanded]="listOpen()" [attr.aria-activedescendant]="activeId()" [placeholder]="placeholder()"
        [value]="query()" (input)="typed($any($event.target).value)" (focus)="openList()" (click)="openList()" (blur)="listOpen.set(false)"
        (keydown)="key($event)" autocomplete="off" />
      @if (listOpen()) {
        <ul id="share-colleagues" role="listbox" aria-label="Collègues">
          @for (colleague of options(); track colleague.id; let i = $index) {
            <li role="option" [id]="'colleague-' + colleague.id" [attr.aria-selected]="i === active()"
              [class.active]="i === active()" (mousedown)="$event.preventDefault(); add(colleague)" (mouseenter)="active.set(i)">
              <span class="name">{{ colleague.name }}</span>
              <span class="title">{{ colleague.title }}, {{ colleague.email }}</span>
            </li>
          } @empty {
            <li class="none" role="option" aria-disabled="true" aria-selected="false">{{ noneText() }}</li>
          }
        </ul>
      }
    </div>

    @if (!all()) {
      <label class="check">
        <input type="checkbox" [checked]="includeQuote()" (change)="includeQuote.set($any($event.target).checked)" />
        <span>Inclure le sujet, son contexte et la citation</span>
      </label>
    }

    <p class="label preview-label">{{ previewTitle() }}</p>
    <div class="preview dark">
      @if (all()) {
        <p class="line">Le titre « {{ store.meeting()?.title }} » et la date de la réunion</p>
        <p class="line">{{ allLines() }}</p>
        <p class="line">La transcription complète et le déroulé</p>
      } @else if (count() === 0) {
        <p class="empty">Aucune ligne cochée.</p>
      } @else if (includeQuote()) {
        @for (group of groups(); track group.key) {
          <div class="group">
            <p class="topic">{{ group.title }}</p>
            @if (group.context) {
              <p class="context">{{ group.context }}</p>
            }
            @for (item of group.items; track item.id) {
              <p class="line">{{ text(item) }}</p>
              @for (quote of quotes(item); track $index) {
                <p class="quote">« {{ quote }} »</p>
              }
            }
          </div>
        }
      } @else {
        @for (item of picked(); track item.id) {
          <p class="line">{{ text(item) }}</p>
        }
      }
      <p class="foot">Partagé par {{ myName() }}. {{ footnote() }}</p>
    </div>

    <div class="buttons">
      <button appButton="primary" type="button" class="main" [disabled]="busy()" (click)="share('plain')">{{ shareLabel() }}</button>
      <button appButton="secondary" type="button" [disabled]="busy()" (click)="share('email')">Envoyer par e-mail</button>
      <button appButton="secondary" type="button" [disabled]="busy()" (click)="copyLink()">Copier le lien</button>
    </div>
    <div class="status" role="status">
      @if (message(); as m) {
        <p [class]="m.tone">{{ m.text }}</p>
      }
      @if (email(); as e) {
        <div class="email">
          <p class="demo">Démo : aucun e-mail n’est envoyé. Voici le message qui partirait.</p>
          <p><span class="key">À</span> {{ e.to }}</p>
          <p><span class="key">Objet</span> {{ e.subject }}</p>
          <p class="body">{{ e.subject }}. {{ e.read }} : <a [href]="e.link">{{ e.link }}</a></p>
        </div>
      }
    </div>

    @if (store.meeting()?.is_owner && readers().length > 0) {
      <div class="owner">
        <p>Tout le compte rendu est partagé, en lecture seule, avec :</p>
        @for (reader of readers(); track reader.id) {
          <div class="reader">
            <span>{{ reader.name }}</span>
            <button appButton="discreet" type="button" (click)="unshareMeeting(reader)">Ne plus partager</button>
          </div>
        }
      </div>
    }

    @if (store.canEdit() && lineShares().length > 0) {
      <div class="owner">
        <p>Lignes partagées seules :</p>
        @for (entry of lineShares(); track entry.item.id + '-' + entry.share.user.id) {
          <div class="reader line-share">
            <span class="share-text">
              <span class="share-title">{{ entry.item.title }}</span>
              <span class="share-who">avec {{ entry.share.user.name ?? 'une personne' }}</span>
            </span>
            <button appButton="discreet" type="button" [attr.aria-label]="unshareLineLabel(entry)" (click)="unshareLine(entry)">
              Ne plus partager
            </button>
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
      padding: 36px 32px 48px;
    }
    .head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    h2 {
      margin: 0;
      font-size: 28px;
      line-height: 1.15;
      letter-spacing: -0.5px;
      border-radius: 6px;
    }
    .close,
    .remove {
      flex: 0 0 44px;
      height: 44px;
      margin: -6px -10px 0 0;
      border: 0;
      border-radius: 999px;
      background: none;
      color: var(--text-2);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .close:hover,
    .remove:hover {
      background: var(--hover);
      color: var(--text);
    }
    .scope .label {
      margin-bottom: 0;
    }
    .hint {
      margin: 8px 0 0;
      color: var(--text-2);
    }
    .label {
      margin: 22px 0 8px;
      font-size: 14px;
      font-weight: 600;
    }
    .preview-label {
      margin-top: 26px;
    }
    .person {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 12px 14px;
      border-radius: 12px;
      background: #eef0f5;
    }
    .person + .person {
      margin-top: 8px;
    }
    .remove {
      margin: 0 -6px 0 0;
    }
    .avatar {
      flex: 0 0 40px;
      height: 40px;
      border-radius: 999px;
      background: var(--dark);
      color: var(--accent-on-dark);
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .who {
      flex: 1 1 0%;
      min-width: 0;
      line-height: 1.4;
    }
    .who p {
      margin: 0;
    }
    .who .name {
      font-weight: 600;
    }
    .who .title {
      font-size: 14px;
      color: var(--text-2);
    }
    .combo {
      position: relative;
      margin-top: 8px;
    }
    .combo input {
      width: 100%;
      box-sizing: border-box;
      height: 48px;
      padding: 0 14px;
      border: 1px solid #cdced0;
      border-radius: 12px;
      font: inherit;
      color: var(--text);
      background: var(--card);
    }
    .combo input:hover {
      border-color: var(--primary);
    }
    ul {
      position: absolute;
      z-index: 5;
      left: 0;
      right: 0;
      top: calc(100% + 4px);
      max-height: 320px;
      overflow-y: auto;
      margin: 0;
      padding: 6px;
      list-style: none;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--card);
      box-shadow: 0 12px 32px rgba(8, 9, 18, 0.14);
    }
    li {
      display: flex;
      flex-direction: column;
      justify-content: center;
      min-height: 44px;
      padding: 6px 10px;
      border-radius: 8px;
      cursor: pointer;
      line-height: 1.35;
    }
    li.active {
      background: var(--selected);
    }
    li .name {
      font-weight: 600;
    }
    li .title {
      font-size: 14px;
      color: var(--text-2);
      overflow-wrap: anywhere;
    }
    li.none {
      cursor: default;
      color: var(--text-2);
    }
    .check {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      margin-top: 18px;
      cursor: pointer;
    }
    .check input {
      flex: 0 0 20px;
      margin: 3px 0 0;
    }
    .preview {
      border-radius: 12px;
      background: var(--dark);
      color: var(--light);
      padding: 18px 20px;
      min-height: 120px;
      box-sizing: border-box;
    }
    .preview p {
      margin: 0;
    }
    .line {
      padding: 4px 0;
      font-size: 16px;
      line-height: 1.5;
    }
    .group + .group {
      margin-top: 14px;
    }
    .topic {
      font-weight: 600;
    }
    .context {
      font-size: 14px;
      color: var(--dark-text-2);
    }
    .quote {
      padding: 0 0 4px 14px;
      border-left: 2px solid var(--accent-on-dark);
      font-size: 14px;
      color: var(--dark-text-2);
    }
    .empty {
      color: var(--dark-text-2);
    }
    .preview .foot {
      margin-top: 12px;
      font-size: 14px;
      color: var(--dark-text-2);
    }
    .buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 22px;
    }
    .buttons .btn {
      flex: 1 1 150px;
      min-height: 48px;
    }
    .buttons .main {
      flex: 1 1 100%;
      min-height: 52px;
      font-size: 16px;
    }
    .status {
      margin-top: 16px;
      min-height: 72px;
      font-size: 15px;
      line-height: 1.55;
      color: #3c3c46;
    }
    .status p {
      margin: 0;
    }
    .error {
      color: var(--error);
    }
    .success {
      color: var(--success);
    }
    .email {
      margin-top: 10px;
      padding: 14px 16px;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--footer);
      font-size: 14px;
      overflow-wrap: anywhere;
    }
    .email p + p {
      margin-top: 4px;
    }
    .email .demo {
      font-weight: 600;
      color: var(--text);
    }
    .key {
      display: inline-block;
      min-width: 52px;
      color: var(--text-2);
    }
    .email .body {
      margin-top: 10px;
    }
    .owner {
      margin-top: 8px;
      padding-top: 20px;
      border-top: 1px solid var(--rule);
      font-size: 15px;
      color: #3c3c46;
    }
    .owner p {
      margin: 0 0 4px;
    }
    .reader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      color: var(--text);
    }
    .line-share {
      padding: 6px 0;
    }
    .line-share + .line-share {
      border-top: 1px solid var(--rule);
    }
    .share-text {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .share-who {
      font-size: 14px;
      color: var(--text-2);
    }
    @media (max-width: 700px) {
      :host {
        padding: 32px 20px 48px;
      }
    }
  `,
})
export class SharePanel {
  protected readonly store = inject(MeetingStore);
  readonly #api = inject(MeetingApi);
  readonly #session = inject(Session);
  readonly closed = output();

  protected readonly initials = initials;
  protected readonly colleagues = signal<Colleague[]>([]);
  protected readonly recipients = signal<Colleague[]>([]);
  protected readonly query = signal('');
  protected readonly listOpen = signal(false);
  protected readonly active = signal(0);
  protected readonly includeQuote = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal<Message | null>(null);
  protected readonly email = signal<Email | null>(null);

  constructor() {
    this.#api.colleagues().then(
      (list) => this.colleagues.set(list.colleagues),
      () => this.#say('La liste des collègues n’a pas pu être lue. Réessayez.', 'error'),
    );
  }

  protected readonly picked = this.store.pickedItems;
  protected readonly count = computed(() => this.picked().length);
  /** Tout le compte rendu est choisi (propriétaire seulement) : les cases ne comptent plus. */
  protected readonly all = this.store.shareAll;
  protected readonly allLines = computed(() => {
    const n = this.store.synthesis().flatMap((t) => t.items).length;
    if (n === 0) return 'Le compte rendu, même sans ligne';
    if (n === 1) return 'La ligne du compte rendu, avec son sujet et sa citation';
    return `Les ${lineCount(n)} du compte rendu, avec leurs sujets et leurs citations`;
  });
  protected readonly myName = computed(() => this.#session.me()?.name ?? '');
  protected readonly heading = computed(() => {
    if (this.all()) return 'Partager tout le compte rendu';
    return this.count() === 0 ? 'Partager des lignes' : `Partager ${lineCount(this.count())}`;
  });
  protected readonly placeholder = computed(() => {
    const org = this.#session.me()?.org_name;
    return org ? `Ajouter un collègue ${ofOrg(org)}` : 'Ajouter un collègue';
  });

  /** Les personnes qui lisent déjà la réunion voient déjà tout : elles ne sont pas proposées. */
  protected readonly options = computed(() => {
    const excluded = new Set([...(this.store.meeting()?.people ?? []).map((p) => p.id), ...this.recipients().map((r) => r.id)]);
    const words = this.query().trim().toLocaleLowerCase('fr-FR').split(/\s+/).filter((w) => w !== '');
    return this.colleagues().filter((c) => {
      if (excluded.has(c.id)) return false;
      const text = `${c.name} ${c.title} ${c.email}`.toLocaleLowerCase('fr-FR');
      return words.every((w) => text.includes(w));
    });
  });
  protected readonly noneText = computed(() =>
    this.query().trim() === '' ? 'Tous vos collègues ont déjà accès à cette réunion.' : 'Aucun collègue ne correspond.');
  protected readonly activeId = computed(() => {
    const option = this.options()[this.active()];
    return this.listOpen() && option ? `colleague-${option.id}` : null;
  });

  protected readonly previewTitle = computed(() => {
    const names = this.recipients().map((r) => r.name);
    if (names.length === 0) return 'Ce que vos collègues verront';
    return `Ce que ${firstNames(names)} ${names.length === 1 ? 'verra' : 'verront'}`;
  });
  /**
   * Ce que le collègue ne verra pas. Une seule phrase, avec ou sans la case : la citation, quand
   * elle est incluse, se voit dans l'aperçu au-dessus.
   */
  protected readonly footnote = computed(() => {
    const names = this.recipients().map((r) => r.name);
    if (this.all()) {
      const who = names.length === 0 ? 'Vos collègues' : firstNames(names);
      return `En lecture seule : ${who} ${names.length === 1 ? 'pourra' : 'pourront'} tout lire, sans rien corriger.`;
    }
    const who = names.length === 0 ? 'Vos collègues' : firstNames(names);
    const verb = names.length === 1 ? 'ne verra' : 'ne verront';
    return `${who} ${verb} rien d’autre : ni le titre de la réunion, ni la transcription complète.`;
  });

  protected readonly shareLabel = computed(() => {
    const names = this.recipients().map((r) => r.name);
    if (names.length === 0) return 'Partager';
    return names.length <= 3 ? `Partager avec ${firstNames(names)}` : `Partager avec ${names.length} collègues`;
  });

  /** Avec la case : les lignes sous leur sujet, avec son contexte, comme le collègue les lira. */
  protected readonly groups = computed(() => {
    const topics = new Map(this.store.report().topics.map((t) => [t.id, t]));
    return groupBy(this.picked(), (item) => String(item.topic_id)).map((group) => {
      const topic = topics.get(Number(group.key));
      return { key: group.key, title: topic?.title ?? '', context: topic?.context ?? '', items: group.items };
    });
  });

  /** Les personnes à qui tout le compte rendu est partagé. */
  protected readonly readers = computed(() => (this.store.meeting()?.people ?? []).filter((p) => p.level === 'shared'));
  /** Chaque ligne partagée seule, une fois par personne : le retrait se fait ligne par ligne. */
  protected readonly lineShares = computed(() =>
    this.store.report().topics.flatMap((t) => t.items).flatMap((item) => item.shares.map((share) => ({ item, share }))));

  protected text(item: Item): string {
    return lineText(item);
  }

  protected quotes(item: Item): string[] {
    return item.evidence.map((e) => e.quote);
  }

  // --- Destinataires --------------------------------------------------------------------

  protected openList(): void {
    this.active.set(0);
    this.listOpen.set(true);
  }

  protected typed(value: string): void {
    this.query.set(value);
    this.openList();
  }

  protected key(event: KeyboardEvent): void {
    const n = this.options().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.listOpen()) return this.openList();
      if (n > 0) this.active.set((this.active() + (event.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (event.key === 'Enter' && this.listOpen()) {
      event.preventDefault();
      const option = this.options()[this.active()];
      if (option) this.add(option);
    } else if (event.key === 'Escape' && this.listOpen()) {
      // Échap ferme d'abord la liste, puis le panneau
      event.stopPropagation();
      this.listOpen.set(false);
    }
  }

  /** La liste se referme après un choix : elle ne cache pas la suite du panneau. Taper la rouvre. */
  protected add(colleague: Colleague): void {
    this.recipients.update((list) => [...list, colleague]);
    this.query.set('');
    this.active.set(0);
    this.listOpen.set(false);
    this.message.set(null);
  }

  protected remove(colleague: Colleague): void {
    this.recipients.update((list) => list.filter((r) => r.id !== colleague.id));
  }

  // --- Partager -------------------------------------------------------------------------

  #say(text: string, tone: MessageTone): void {
    this.message.set({ text, tone });
  }

  #link(): string {
    if (this.all()) return `${location.origin}/reunions/${encodeURIComponent(this.store.id() ?? '')}`;
    return `${location.origin}/lignes/${this.picked().map((i) => i.id).join(',')}`;
  }

  protected chooseAll(on: boolean): void {
    this.store.shareAll.set(on);
    this.message.set(null);
    this.email.set(null);
  }

  /** Partage les lignes cochées, ou tout le compte rendu, avec les destinataires. false si rien n'a été partagé. */
  async #shareLines(): Promise<boolean> {
    this.email.set(null);
    if (!this.all() && this.count() === 0) {
      this.#say('Cochez d’abord au moins une ligne.', 'error');
      return false;
    }
    if (this.recipients().length === 0) {
      this.#say('Choisissez au moins un collègue.', 'error');
      return false;
    }
    this.busy.set(true);
    try {
      const ids = this.recipients().map((r) => r.id);
      if (this.all()) await this.store.shareMeeting(ids);
      else await this.store.shareLines(ids, this.includeQuote());
      return true;
    } catch (error) {
      this.#say(ERRORS[errorCode(error) ?? ''] ?? 'Le partage n’a pas abouti. Réessayez.', 'error');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** « 2 lignes partagées avec Hugo Lemaire. », « Tout le compte rendu est partagé avec Hugo Lemaire. » */
  #sharedText(): string {
    const names = nameList(this.recipients().map((r) => r.name));
    if (this.all()) return `Tout le compte rendu est partagé avec ${names}, en lecture seule.`;
    const n = this.count();
    return `${lineCount(n)} ${n === 1 ? 'partagée' : 'partagées'} avec ${names}.`;
  }

  protected async share(kind: 'plain' | 'email'): Promise<void> {
    const recipients = this.recipients();
    if (!(await this.#shareLines())) return;
    const n = this.count();
    const where = recipients.length === 1 ? 'son onglet' : 'leur onglet';
    if (kind === 'email') {
      this.#say(this.#sharedText(), 'success');
      // Ni le texte du compte rendu, ni le titre de la réunion : seulement le lien (cadrage, point 4)
      this.email.set({
        to: recipients.map((r) => r.email).join(', '),
        subject: this.all()
          ? `${this.myName()} vous a partagé un compte rendu`
          : `${this.myName()} vous a partagé ${lineCount(n)} d’un compte rendu`,
        link: this.#link(),
        read: this.all() ? 'Pour le lire' : n === 1 ? 'Pour la lire' : 'Pour les lire',
      });
    } else if (this.all()) {
      this.#say(`${this.#sharedText()} La réunion apparaît dans ${where} « Réunions ».`, 'success');
    } else {
      this.#say(`${this.#sharedText()} ${n === 1 ? 'Elle apparaît' : 'Elles apparaissent'} dans ${where} « Partagé avec moi ».`, 'success');
    }
    this.recipients.set([]);
  }

  /** On transmet un lien, jamais le texte. Sans partage, il mène à une page introuvable. */
  protected async copyLink(): Promise<void> {
    if (!this.all() && this.count() === 0) {
      this.email.set(null);
      this.#say('Cochez d’abord au moins une ligne.', 'error');
      return;
    }
    const withRecipients = this.recipients().length > 0;
    if (withRecipients && !(await this.#shareLines())) return;
    const shared = withRecipients ? `${this.#sharedText()} ` : '';
    const link = this.#link();
    try {
      await navigator.clipboard.writeText(link);
      this.#say(`${shared}Lien copié : ${this.#opensFor()}`, withRecipients ? 'success' : 'neutral');
    } catch {
      this.#say(`${shared}Copiez ce lien : ${link}. ${this.#opensFor()}`, 'neutral');
    }
    this.email.set(null);
    this.recipients.set([]);
  }

  #opensFor(): string {
    return this.all()
      ? 'il n’ouvre la réunion qu’aux personnes qui y ont accès.'
      : 'il n’ouvre ces lignes qu’aux personnes à qui elles sont partagées.';
  }

  protected unshareLineLabel(entry: { item: Item; share: LineShare }): string {
    return `Ne plus partager « ${entry.item.title} » avec ${entry.share.user.name ?? 'cette personne'}`;
  }

  protected async unshareLine(entry: { item: Item; share: LineShare }): Promise<void> {
    this.email.set(null);
    const who = entry.share.user.name ?? 'Cette personne';
    try {
      await this.store.unshareLine(entry.item, entry.share.user.id);
      this.#say(`${who} ne voit plus cette ligne.`, 'success');
    } catch {
      this.#say('Le retrait n’a pas abouti. Réessayez.', 'error');
    }
  }

  protected async unshareMeeting(reader: { id: string; name: string }): Promise<void> {
    this.email.set(null);
    try {
      await this.store.unshareMeeting(reader.id);
      this.#say(`${reader.name} ne voit plus ce compte rendu.`, 'success');
    } catch {
      this.#say('Le retrait n’a pas abouti. Réessayez.', 'error');
    }
  }
}
