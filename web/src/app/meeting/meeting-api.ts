import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';

// Ce que l'API renvoie pour la page Réunion (api/read/meetings.ts, api/write/).
// Une personne arrive toujours avec son identifiant : le nom ne sert qu'à l'afficher.

export type Person = { id: string; name: string | null; title: string | null };
export type Level = 'owner' | 'participant' | 'shared';
export type External = { name: string; company?: string | null; title?: string | null };

export type Speaker = {
  label: string;
  user_id: string | null;
  external_idx: number | null;
  status: 'matched' | 'to_associate' | 'external';
  turns: number;
  first_turn: number | null;
  suggestion: { user_id: string | null; external_idx: number | null; evidence: number[] } | null;
};

export type Job = {
  status: 'pending' | 'running' | 'done' | 'failed';
  stage: 'analysis' | 'validation' | null;
  attempts: number;
  error_code: string | null;
  response_source: 'mistral' | 'replay' | 'stored' | null;
  model: string | null;
  prompt_version: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  duration_ms: number | null;
};

export type Meeting = {
  id: string;
  title: string;
  short_title: string | null;
  started_at: string;
  duration_minutes: number;
  external_participants: External[];
  content_version: number;
  my_level: Level;
  can_edit: boolean;
  is_owner: boolean;
  people: (Person & { name: string; title: string; email: string; level: Level })[];
  speakers: Speaker[];
  job: Job | null;
  blocked_shares: number;
};

export type Turn = { idx: number; speaker: string; start: number; end: number; text: string };

export type Signed = { at: string; by: Person | null };

export type Item = {
  id: number;
  topic_id: number;
  kind: 'action' | 'decision';
  title: string;
  state: 'proposed' | 'to_clarify' | 'rejected';
  position: number;
  owner: Person | null;
  owner_candidates: Person[];
  owner_label: string | null;
  due_text: string | null;
  due_date: string | null;
  done: Signed | null;
  origin: 'ai' | 'manual';
  added: Signed | null;
  version: number;
  corrected: Signed | null;
  evidence: { turn_idx: number | null; quote: string; speaker: string | null; start: number | null }[];
  note: { missing_ref: string | null; note: string | null } | null;
  /** Avec qui la ligne est partagée. Seules les personnes présentes le voient. */
  shares: LineShare[];
};

export type LineShare = { user: Person; include_quote: boolean; by: Person | null; at: string };

/** Un collègue de la même organisation, à qui partager : sa fonction et son e-mail aident à choisir. */
export type Colleague = { id: string; name: string; title: string; email: string };

export type Topic = {
  id: number;
  title: string;
  context: string;
  evidence: number[];
  origin: 'ai' | 'manual';
  position: number;
  version: number;
  items: Item[];
};

export type SetAside = { id: number; title: string; reason: 'vague' | 'conditional' | 'withdrawn'; evidence: number[] };

export type Report = { topics: Topic[]; set_aside: SetAside[] };

export type Correction = {
  version: number;
  title?: string;
  kind?: Item['kind'];
  owner_id?: string | null;
  due_date?: string | null;
  state?: 'rejected';
};

export type NewItem = {
  kind: Item['kind'];
  title: string;
  topic_id?: number;
  owner_id?: string | null;
  due_date?: string | null;
  turns?: number[];
  set_aside_id?: number;
};

export type VoiceAnswer = { label: string } & ({ user_id: string } | { external_idx: number } | { external: true });

/** La ligne a changé depuis qu'on l'a lue : rien n'est écrit, voici la ligne telle qu'elle est. */
export class Conflict extends Error {
  readonly code: string;
  readonly current: Item;

  constructor(code: string, current: Item) {
    super(code);
    this.code = code;
    this.current = current;
  }
}

/** La page n'existe pas, ou la personne n'y a pas accès : c'est la même réponse (404). */
export const isNotFound = (error: unknown) => error instanceof HttpErrorResponse && error.status === 404;

/** Code d'erreur renvoyé par l'API (« responsable_invalide »...), jamais un texte du serveur. */
export const errorCode = (error: unknown): string | null =>
  error instanceof HttpErrorResponse && typeof error.error?.error === 'string' ? error.error.error : null;

@Injectable({ providedIn: 'root' })
export class MeetingApi {
  readonly #http = inject(HttpClient);

  meeting(id: string) {
    return firstValueFrom(this.#http.get<Meeting>(`/api/meetings/${encodeURIComponent(id)}`));
  }

  transcript(id: string) {
    return firstValueFrom(this.#http.get<{ turns: Turn[] }>(`/api/meetings/${encodeURIComponent(id)}/transcript`));
  }

  report(id: string) {
    return firstValueFrom(this.#http.get<Report>(`/api/meetings/${encodeURIComponent(id)}/report`));
  }

  correct(id: number, correction: Correction) {
    return this.#write(this.#http.patch<Item>(`/api/items/${id}`, correction));
  }

  undo(id: number, version: number) {
    return this.#write(this.#http.post<Item>(`/api/items/${id}/undo`, { version }));
  }

  restore(id: number, version: number) {
    return this.#write(this.#http.post<Item>(`/api/items/${id}/restore`, { version }));
  }

  setDone(id: number, done: boolean) {
    return this.#write(this.#http.put<Item>(`/api/items/${id}/done`, { done }));
  }

  setNote(id: number, note: string | null) {
    return this.#write(this.#http.put<Item>(`/api/items/${id}/note`, { note }));
  }

  add(meetingId: string, item: NewItem) {
    return firstValueFrom(this.#http.post<Item>(`/api/meetings/${encodeURIComponent(meetingId)}/items`, item));
  }

  associateVoice(meetingId: string, answer: VoiceAnswer) {
    return firstValueFrom(this.#http.post<Speaker>(`/api/meetings/${encodeURIComponent(meetingId)}/voices`, answer));
  }

  retry(meetingId: string) {
    return firstValueFrom(this.#http.post<{ status: 'pending' }>(`/api/meetings/${encodeURIComponent(meetingId)}/retry`, {}));
  }

  /** Une ligne par son lien : avec sa réunion seulement si la personne peut la lire. 404 sinon. */
  item(id: number) {
    return firstValueFrom(this.#http.get<{ id: number; meeting: { id: string } | null }>(`/api/items/${id}`));
  }

  colleagues() {
    return firstValueFrom(this.#http.get<{ colleagues: Colleague[] }>('/api/colleagues'));
  }

  shareLines(meetingId: string, body: { item_ids: number[]; user_ids: string[]; include_quote: boolean }) {
    return firstValueFrom(this.#http.post<{ shared: number }>(`/api/meetings/${encodeURIComponent(meetingId)}/shares`, body));
  }

  unshareLine(itemId: number, userId: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/items/${itemId}/shares/${encodeURIComponent(userId)}`));
  }

  shareMeeting(meetingId: string, userIds: string[]) {
    return firstValueFrom(this.#http.post<{ shared: number }>(`/api/meetings/${encodeURIComponent(meetingId)}/access`, { user_ids: userIds }));
  }

  unshareMeeting(meetingId: string, userId: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/meetings/${encodeURIComponent(meetingId)}/access/${encodeURIComponent(userId)}`));
  }

  async #write(request: Observable<Item>): Promise<Item> {
    try {
      return await firstValueFrom(request);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 409 && error.error?.current) {
        throw new Conflict(error.error.error, error.error.current as Item);
      }
      throw error;
    }
  }
}
