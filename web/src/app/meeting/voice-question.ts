import { Component, computed, inject, signal } from '@angular/core';
import { clock, voiceName, voiceQuestion } from '../shared/format';
import { Button } from '../ui/button';
import { Choice } from '../ui/choice';
import { Quote } from '../ui/quote';
import { StateCard, type MessageTone } from '../ui/state-card';
import type { Speaker, VoiceAnswer } from './meeting-api';
import { MeetingStore } from './meeting-store';

const EXTERNAL = 'externe';

/**
 * « Qui est la voix numéro 2 ? » : un nom de locuteur n'est pas une preuve (cadrage, point 4).
 * Une question à la fois, jamais bloquante. La suggestion de l'analyse vient en premier, mais
 * c'est une personne présente qui répond. La réponse vaut pour toutes les prises de parole de
 * la voix et pour les lignes qui lui étaient attribuées, sans nouvel appel au modèle.
 */
@Component({
  selector: 'app-voice-question',
  imports: [StateCard, Choice, Quote, Button],
  template: `
    @if (voice(); as v) {
      <app-state-card where="Voix à associer" [title]="title()" titleId="voice-question-title" [message]="message()" [tone]="tone()">
        <svg cardIcon width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
          <rect x="8.5" y="6" width="7" height="9" rx="3.5" />
        </svg>
        @if (quote(); as q) {
          <app-quote [who]="q.who" [text]="q.text" />
        }
        <div role="radiogroup" aria-labelledby="voice-question-title">
          @for (choice of choices(); track choice.value) {
            <app-choice name="voice" [value]="choice.value" [label]="choice.label" [detail]="choice.detail"
              [checked]="picked() === choice.value" (picked)="pick($event)" />
          }
        </div>
        <p class="scope">{{ scope() }}</p>
        <ng-container cardFooter>
          <button appButton="primary" type="button" [disabled]="busy()" (click)="associate(v)">Associer la voix</button>
          <button appButton="discreet" type="button" (click)="later(v)">Plus tard</button>
        </ng-container>
      </app-state-card>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    :host:not(:empty) {
      margin-top: 32px;
    }
    .scope {
      margin: 14px 0 0;
      font-size: 14px;
      color: var(--text-2);
    }
  `,
})
export class VoiceQuestion {
  protected readonly store = inject(MeetingStore);

  readonly #later = signal<string[]>([]);
  protected readonly picked = signal<string | null>(null);
  protected readonly message = signal('');
  protected readonly tone = signal<MessageTone>('neutral');
  protected readonly busy = signal(false);

  /** La première voix à associer, dans l'ordre où elle prend la parole. */
  protected readonly voice = computed(() => {
    if (!this.store.canEdit()) return null;
    return this.store.meeting()?.speakers.find((s) => s.status === 'to_associate' && !this.#later().includes(s.label)) ?? null;
  });

  protected readonly title = computed(() => voiceQuestion(this.voice()?.label ?? ''));

  protected readonly quote = computed(() => {
    const voice = this.voice();
    const idx = voice?.suggestion?.evidence[0] ?? voice?.first_turn ?? null;
    const turn = idx === null ? undefined : this.store.turnsByIdx().get(idx);
    return turn === undefined || voice === null ? null : { who: `${voiceName(voice.label)}, ${clock(turn.start)}`, text: turn.text };
  });

  protected readonly scope = computed(() => {
    const turns = this.voice()?.turns ?? 0;
    return turns > 1 ? `La réponse s’applique à ses ${turns} prises de parole.` : 'La réponse s’applique à sa prise de parole.';
  });

  /** Les personnes qui ont accès et les externes de la liste, sauf ceux déjà associés à une autre voix. */
  protected readonly choices = computed(() => {
    const meeting = this.store.meeting();
    const voice = this.voice();
    if (meeting === null || voice === null) return [];
    const taken = meeting.speakers.filter((s) => s.label !== voice.label);
    const users = meeting.people
      .filter((p) => !taken.some((s) => s.user_id === p.id))
      .map((p) => ({ value: `u:${p.id}`, label: p.name, detail: p.title as string | null }));
    const externals = meeting.external_participants
      .map((x, idx) => ({ x, idx }))
      .filter(({ idx }) => !taken.some((s) => s.external_idx === idx))
      .map(({ x, idx }) => ({ value: `x:${idx}`, label: x.name, detail: [x.title, x.company].filter((d) => d).join(', ') || null }));
    const suggested = voice.suggestion?.user_id ? `u:${voice.suggestion.user_id}`
      : voice.suggestion?.external_idx !== null && voice.suggestion?.external_idx !== undefined ? `x:${voice.suggestion.external_idx}` : null;
    const people = [...users, ...externals].sort((a, b) => Number(b.value === suggested) - Number(a.value === suggested));
    return [...people, { value: EXTERNAL, label: 'Une personne externe', detail: 'Sans compte dans l’application' }];
  });

  protected pick(value: string): void {
    this.picked.set(value);
    this.message.set('');
  }

  protected later(voice: Speaker): void {
    this.#later.update((labels) => [...labels, voice.label]);
    this.picked.set(null);
    this.message.set('');
  }

  protected async associate(voice: Speaker): Promise<void> {
    const picked = this.picked();
    if (picked === null) {
      this.message.set('Choisissez une personne.');
      this.tone.set('error');
      return;
    }
    const answer: VoiceAnswer = picked === EXTERNAL ? { label: voice.label, external: true }
      : picked.startsWith('u:') ? { label: voice.label, user_id: picked.slice(2) }
      : { label: voice.label, external_idx: Number(picked.slice(2)) };
    const name = this.choices().find((c) => c.value === picked)?.label ?? '';
    this.busy.set(true);
    try {
      await this.store.associateVoice(answer);
      this.picked.set(null);
      this.message.set('');
      this.store.showToast({
        text: picked === EXTERNAL ? `${voiceName(voice.label)} notée comme personne externe.` : `${voiceName(voice.label)} associée à ${name}.`,
      });
    } catch {
      this.message.set('L’enregistrement n’a pas abouti. Réessayez.');
      this.tone.set('error');
    } finally {
      this.busy.set(false);
    }
  }
}
