import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Item, Person, Signed } from '../meeting/meeting-api';

// Ce que l'API renvoie pour l'Accueil (api/read/meetings.ts, api/read/lines.ts).

export type CardJob = { status: 'pending' | 'running' | 'done' | 'failed'; stage: 'analysis' | 'validation' | null; attempts: number };

export type MeetingCard = {
  id: string;
  title: string;
  short_title: string | null;
  started_at: string;
  duration_minutes: number;
  my_level: 'owner' | 'participant' | 'shared';
  topics: string[];
  decisions: number;
  actions: number;
  job: CardJob | null;
  /** [début, fin, reprise dans le compte rendu] pour chaque prise de parole. */
  timeline: [number, number, boolean][];
};

export type MeetingList = { page: number; page_size: number; total: number; meetings: MeetingCard[]; arriving: MeetingCard[] };

/** Une ligne hors de sa réunion. Le sujet et la réunion ne viennent que si la personne peut les lire. */
export type Line = Pick<Item, 'id' | 'kind' | 'title' | 'state' | 'owner' | 'owner_label' | 'due_text' | 'due_date' | 'done' | 'version'> & {
  topic: { id: number; title: string; context: string } | null;
  meeting?: { id: string; title: string; short_title: string | null; started_at: string } | null;
  shared?: { by: Person | null; at: string; include_quote: boolean };
  /** « Partagé avec moi » : la citation, si la case a été cochée au partage. */
  evidence?: { quote: string }[];
  /** « Mes actions » : je peux la marquer prise en compte (je peux écrire dans sa réunion). */
  can_ack?: boolean;
};

export type { Signed };

const params = (q: string, page?: number) => {
  let p = new HttpParams();
  if (q.trim() !== '') p = p.set('q', q.trim());
  if (page !== undefined && page > 1) p = p.set('page', page);
  return p;
};

@Injectable({ providedIn: 'root' })
export class HomeApi {
  readonly #http = inject(HttpClient);

  meetings(q: string, page = 1) {
    return firstValueFrom(this.#http.get<MeetingList>('/api/meetings', { params: params(q, page) }));
  }

  actions(q: string) {
    return firstValueFrom(this.#http.get<{ items: Line[] }>('/api/me/actions', { params: params(q) }));
  }

  shared(q: string) {
    return firstValueFrom(this.#http.get<{ items: Line[] }>('/api/shared-with-me', { params: params(q) }));
  }
}
