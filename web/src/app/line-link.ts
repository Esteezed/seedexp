import { Component, effect, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MeetingApi } from './meeting/meeting-api';
import { NotFound } from './not-found';

const ITEM_ID = /^[1-9][0-9]{0,9}$/;

/**
 * Le lien copié depuis le partage (/lignes/12,14). Il n'ouvre rien à lui seul : sans partage, la
 * page est introuvable, la même que pour un lien qui n'existe pas (règle 3). Avec un accès, il
 * mène à la réunion pour qui peut la lire, sinon à l'onglet « Partagé avec moi ».
 */
@Component({
  selector: 'app-line-link',
  imports: [NotFound],
  template: `
    @if (missing()) {
      <div class="pad"><app-not-found /></div>
    } @else {
      <p class="pad soft" role="status">Ouverture du lien…</p>
    }
  `,
  styles: `
    .pad {
      padding: 36px clamp(20px, 4.5vw, 72px);
    }
    .soft {
      color: var(--text-2);
    }
  `,
})
export class LineLink {
  readonly #api = inject(MeetingApi);
  readonly #router = inject(Router);
  readonly ids = input.required<string>();
  protected readonly missing = signal(false);

  constructor() {
    effect(() => void this.#open(this.ids()));
  }

  async #open(raw: string): Promise<void> {
    const ids = raw.split(',');
    if (ids.length > 100 || !ids.every((id) => ITEM_ID.test(id))) {
      this.missing.set(true);
      return;
    }
    const results = await Promise.allSettled(ids.map((id) => this.#api.item(Number(id))));
    const visible = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const first = visible[0];
    if (first === undefined) {
      this.missing.set(true);
      return;
    }
    if (first.meeting !== null) {
      await this.#router.navigate(['/reunions', first.meeting.id], { queryParams: { ligne: first.id }, replaceUrl: true });
    } else {
      await this.#router.navigate(['/'], { queryParams: { onglet: 'partage' }, replaceUrl: true });
    }
  }
}
