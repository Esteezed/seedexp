import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Session } from '../session/session';
import { voiceName } from '../shared/format';
import {
  Conflict, MeetingApi, errorCode, isNotFound,
  type Correction, type Item, type Meeting, type NewItem, type Report, type Topic, type Turn, type VoiceAnswer,
} from './meeting-api';

/** Message du bas de page, dix secondes, avec « Annuler » quand on peut revenir en arrière. */
export type Toast = { text: string; undo?: () => Promise<void> };

/** Ce que la transcription montre : la citation d'une ligne, ou une prise de parole choisie. */
type Focus = { kind: 'item'; id: number } | { kind: 'turns'; turns: number[] } | null;

const POLL_MS = 2000;
const TOAST_MS = 10_000;

/**
 * État de la page Réunion, fourni par la page à ses composants. Toute écriture passe par
 * l'API, qui décide ; la page ne fait que remplacer la ligne par celle que l'API renvoie.
 */
@Injectable()
export class MeetingStore {
  readonly #api = inject(MeetingApi);
  readonly #session = inject(Session);
  #poll: ReturnType<typeof setTimeout> | undefined;
  #toastTimer: ReturnType<typeof setTimeout> | undefined;

  readonly id = signal<string | null>(null);
  readonly state = signal<'loading' | 'ready' | 'not_found' | 'unreachable'>('loading');
  readonly meeting = signal<Meeting | null>(null);
  readonly turns = signal<Turn[]>([]);
  readonly report = signal<Report>({ topics: [], set_aside: [] });
  readonly focus = signal<Focus>(null);
  readonly toast = signal<Toast | null>(null);
  /** « Écrire à la main » ou « Ajouter une décision ou une action » : le formulaire d'ajout est ouvert. */
  readonly addingFree = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.#poll);
      clearTimeout(this.#toastTimer);
    });
  }

  readonly meId = computed(() => this.#session.me()?.id ?? null);
  readonly canEdit = computed(() => this.meeting()?.can_edit ?? false);
  readonly job = computed(() => this.meeting()?.job ?? null);
  readonly analysing = computed(() => this.job()?.status === 'pending' || this.job()?.status === 'running');

  /** Les personnes qui ont accès, par identifiant. */
  readonly people = computed(() => new Map((this.meeting()?.people ?? []).map((p) => [p.id, p])));
  /** Les personnes présentes : celles qu'on propose comme responsables (maquette, « Qui »). */
  readonly present = computed(() => (this.meeting()?.people ?? []).filter((p) => p.level !== 'shared'));

  readonly turnsByIdx = computed(() => new Map(this.turns().map((t) => [t.idx, t])));

  /** Lignes visibles : une ligne retirée reste en base, mais ne s'affiche plus. */
  readonly visibleItems = computed(() =>
    this.report().topics.flatMap((t) => t.items).filter((i) => i.state !== 'rejected'));

  /** La synthèse : les sujets qui portent au moins une ligne visible. */
  readonly synthesis = computed(() =>
    this.report().topics
      .map((t) => ({ ...t, items: t.items.filter((i) => i.state !== 'rejected') }))
      .filter((t) => t.items.length > 0));

  /** Les lignes retirées par une personne, repliées en bas du compte rendu, d'où on peut les remettre. */
  readonly removedItems = computed(() =>
    this.report().topics.flatMap((t) => t.items).filter((i) => i.state === 'rejected'));

  /** « Aussi abordé » : les autres sujets, quand ils ont un fait utile. */
  readonly alsoDiscussed = computed(() =>
    this.report().topics.filter((t) => t.context.trim() !== '' && t.items.every((i) => i.state === 'rejected')));

  /** Les prises de parole reprises dans le compte rendu : colorées dans le déroulé, blanches à droite. */
  readonly citedTurns = computed(() => {
    const cited = new Set<number>();
    for (const topic of this.report().topics) {
      if (topic.context.trim() !== '' || topic.items.some((i) => i.state !== 'rejected')) {
        for (const idx of topic.evidence) cited.add(idx);
      }
    }
    for (const item of this.visibleItems()) {
      for (const e of item.evidence) if (e.turn_idx !== null) cited.add(e.turn_idx);
    }
    return cited;
  });

  readonly selectedItemId = computed(() => {
    const focus = this.focus();
    return focus?.kind === 'item' ? focus.id : null;
  });

  /** Les prises de parole à montrer comme citation, en sombre dans la transcription. */
  readonly focusedTurns = computed(() => {
    const focus = this.focus();
    if (focus === null) return new Set<number>();
    if (focus.kind === 'turns') return new Set(focus.turns);
    const item = this.visibleItems().find((i) => i.id === focus.id);
    return new Set((item?.evidence ?? []).map((e) => e.turn_idx).filter((n): n is number => n !== null));
  });

  /** Nom affiché pour un locuteur de la transcription, d'après les voix associées. */
  readonly speakerNames = computed(() => {
    const meeting = this.meeting();
    const names = new Map<string, string>();
    for (const speaker of meeting?.speakers ?? []) {
      let name = voiceName(speaker.label);
      if (speaker.user_id !== null) name = this.people().get(speaker.user_id)?.name ?? name;
      else if (speaker.external_idx !== null) name = meeting?.external_participants[speaker.external_idx]?.name ?? name;
      names.set(speaker.label, name);
    }
    return names;
  });

  speakerName(label: string): string {
    return this.speakerNames().get(label) ?? voiceName(label);
  }

  /** Nom d'une personne pour l'affichage. La personne connectée est « Vous ». */
  personName(person: { id: string; name: string | null } | null): string | null {
    if (person === null) return null;
    if (person.id === this.meId()) return 'Vous';
    return person.name ?? this.people().get(person.id)?.name ?? null;
  }

  // --- Chargement ---------------------------------------------------------------------

  async load(id: string): Promise<void> {
    this.id.set(id);
    this.state.set('loading');
    this.focus.set(null);
    this.stopSharing();
    try {
      const [meeting, transcript, report] = await Promise.all([
        this.#api.meeting(id), this.#api.transcript(id), this.#api.report(id),
      ]);
      this.meeting.set(meeting);
      this.turns.set(transcript.turns);
      this.report.set(report);
      this.state.set('ready');
      this.#watchAnalysis();
    } catch (error) {
      this.state.set(isNotFound(error) ? 'not_found' : 'unreachable');
    }
  }

  async reloadReport(): Promise<void> {
    const id = this.id();
    if (id !== null) this.report.set(await this.#api.report(id));
  }

  async reloadMeeting(): Promise<void> {
    const id = this.id();
    if (id !== null) this.meeting.set(await this.#api.meeting(id));
  }

  /** Tant que l'analyse tourne, l'étape réelle est relue toutes les deux secondes. */
  #watchAnalysis(): void {
    clearTimeout(this.#poll);
    if (!this.analysing()) return;
    this.#poll = setTimeout(async () => {
      try {
        await this.reloadMeeting();
        if (!this.analysing()) await this.reloadReport();
      } catch {
        // Le serveur ne répond pas : on réessaiera au prochain tour
      }
      this.#watchAnalysis();
    }, POLL_MS);
  }

  // --- Sélection ----------------------------------------------------------------------

  selectItem(id: number | null): void {
    this.focus.set(id === null || this.selectedItemId() === id ? null : { kind: 'item', id });
  }

  showTurns(turns: number[]): void {
    this.focus.set(turns.length === 0 ? null : { kind: 'turns', turns });
  }

  // --- Écritures ----------------------------------------------------------------------

  showToast(toast: Toast): void {
    clearTimeout(this.#toastTimer);
    this.toast.set(toast);
    this.#toastTimer = setTimeout(() => this.toast.set(null), TOAST_MS);
  }

  closeToast(): void {
    clearTimeout(this.#toastTimer);
    this.toast.set(null);
  }

  #replace(item: Item): void {
    this.report.update((report) => ({
      ...report,
      topics: report.topics.map((t): Topic => ({ ...t, items: t.items.map((i) => (i.id === item.id ? item : i)) })),
    }));
  }

  /**
   * Corrige une ligne avec le numéro de version lu. Si quelqu'un est passé entre-temps sans
   * toucher à ce qu’on corrige (une case « prise en compte » cochée), on renvoie avec le nouveau numéro.
   * Sinon la correction n'est pas écrite : l'appelant montre les deux versions.
   */
  async correct(base: Item, changes: Omit<Correction, 'version'>): Promise<{ saved: Item } | { conflict: Item }> {
    try {
      const saved = await this.#api.correct(base.id, { version: base.version, ...changes });
      this.#replace(saved);
      return { saved };
    } catch (error) {
      if (!(error instanceof Conflict)) throw error;
      const current = error.current;
      const untouched = current.title === base.title && current.kind === base.kind && current.state === base.state
        && current.owner?.id === base.owner?.id && current.due_date === base.due_date;
      if (untouched) return this.correct(current, changes);
      this.#replace(current);
      return { conflict: current };
    }
  }

  /** « Annuler » sa dernière correction : une nouvelle correction, écrite par la base. */
  async undo(item: Item): Promise<boolean> {
    try {
      this.#replace(await this.#api.undo(item.id, item.version));
      return true;
    } catch (error) {
      if (error instanceof Conflict) this.#replace(error.current);
      return false;
    }
  }

  /** « Remettre » une ligne retirée. false si quelqu'un est passé entre-temps : la ligne est relue. */
  async restore(item: Item): Promise<boolean> {
    try {
      this.#replace(await this.#api.restore(item.id, item.version));
      return true;
    } catch (error) {
      if (error instanceof Conflict) {
        this.#replace(error.current);
        return false;
      }
      throw error;
    }
  }

  async setDone(item: Item, done: boolean): Promise<Item> {
    const saved = await this.#api.setDone(item.id, done);
    this.#replace(saved);
    return saved;
  }

  async setNote(item: Item, note: string | null): Promise<Item> {
    const saved = await this.#api.setNote(item.id, note);
    this.#replace(saved);
    return saved;
  }

  /** Ajoute une ligne, puis relit le compte rendu (un sujet a pu être créé) et l'ouvre. */
  async add(item: NewItem): Promise<{ added: Item } | { error: string }> {
    const id = this.id();
    if (id === null) return { error: 'introuvable' };
    try {
      const added = await this.#api.add(id, item);
      await this.reloadReport();
      this.focus.set({ kind: 'item', id: added.id });
      return { added };
    } catch (error) {
      return { error: errorCode(error) ?? 'erreur' };
    }
  }

  // --- Partage ------------------------------------------------------------------------

  /** La page est en mode partage : une case par ligne, le panneau à la place de la transcription. */
  readonly sharing = signal(false);
  readonly picked = signal<ReadonlySet<number>>(new Set());
  /** Le propriétaire a choisi « Partager tout le compte rendu » : toutes les lignes, la transcription comprise. */
  readonly shareAll = signal(false);
  /** Les lignes cochées, dans l'ordre du compte rendu. */
  readonly pickedItems = computed(() => this.synthesis().flatMap((t) => t.items).filter((i) => this.picked().has(i.id)));

  startSharing(itemId?: number): void {
    this.focus.set(null);
    this.picked.set(new Set(itemId === undefined ? [] : [itemId]));
    this.shareAll.set(false);
    this.sharing.set(true);
  }

  stopSharing(): void {
    this.sharing.set(false);
    this.shareAll.set(false);
    this.picked.set(new Set());
  }

  togglePick(id: number): void {
    this.picked.update((picked) => {
      const next = new Set(picked);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** La case d'un sujet coche ou décoche toutes ses lignes. */
  pickTopic(topic: Topic, on: boolean): void {
    this.picked.update((picked) => {
      const next = new Set(picked);
      for (const item of topic.items) {
        if (on) next.add(item.id);
        else next.delete(item.id);
      }
      return next;
    });
  }

  /** Partage les lignes cochées, puis relit le compte rendu : chaque ligne dit avec qui. */
  async shareLines(userIds: string[], includeQuote: boolean): Promise<void> {
    const id = this.id();
    if (id === null) return;
    await this.#api.shareLines(id, { item_ids: [...this.picked()], user_ids: userIds, include_quote: includeQuote });
    await this.reloadReport();
  }

  async shareLine(item: Item, userId: string, includeQuote: boolean): Promise<void> {
    const id = this.id();
    if (id === null) return;
    await this.#api.shareLines(id, { item_ids: [item.id], user_ids: [userId], include_quote: includeQuote });
    await this.reloadReport();
  }

  async unshareLine(item: Item, userId: string): Promise<void> {
    await this.#api.unshareLine(item.id, userId);
    await this.reloadReport();
  }

  async shareMeeting(userIds: string[]): Promise<void> {
    const id = this.id();
    if (id === null) return;
    await this.#api.shareMeeting(id, userIds);
    await this.reloadMeeting();
  }

  async unshareMeeting(userId: string): Promise<void> {
    const id = this.id();
    if (id === null) return;
    await this.#api.unshareMeeting(id, userId);
    await this.reloadMeeting();
  }

  async associateVoice(answer: VoiceAnswer): Promise<void> {
    const id = this.id();
    if (id === null) return;
    await this.#api.associateVoice(id, answer);
    await Promise.all([this.reloadMeeting(), this.reloadReport()]);
  }

  async retry(): Promise<void> {
    const id = this.id();
    if (id === null) return;
    await this.#api.retry(id);
    await this.reloadMeeting();
    this.#watchAnalysis();
  }
}
