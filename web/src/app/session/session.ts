import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type Me = { id: string; name: string; title: string; email: string; org_id: string; org_name: string };
export type DemoUser = { id: string; name: string; title: string; org_name: string };

/**
 * Qui suis-je ? Le serveur garde le choix dans un cookie httpOnly : la page ne le lit pas,
 * elle demande /api/me. Changer de personne recharge toute la page, pour qu'il ne reste
 * en mémoire rien de ce que voyait la personne précédente.
 */
@Injectable({ providedIn: 'root' })
export class Session {
  readonly #http = inject(HttpClient);

  /** undefined : pas encore su. null : personne n'est choisi. */
  readonly me = signal<Me | null | undefined>(undefined);
  /** Date de référence de la démo (AAAA-MM-JJ). */
  readonly today = signal<string | null>(null);
  /** Le serveur n'a pas répondu. */
  readonly unreachable = signal(false);
  /** Liste du sélecteur, par organisation puis par nom, dans l'ordre du français. */
  readonly demoUsers = signal<DemoUser[]>([]);

  async load(): Promise<void> {
    this.unreachable.set(false);
    try {
      const demo = await firstValueFrom(this.#http.get<{ today: string }>('/api/demo'));
      this.today.set(demo.today);
      this.me.set(await firstValueFrom(this.#http.get<Me>('/api/me')));
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.me.set(null);
      } else {
        this.unreachable.set(true);
      }
    }
  }

  /** Chargée une fois. Avant d'ouvrir la fenêtre, pour que le focus aille à la personne actuelle. */
  async loadDemoUsers(): Promise<void> {
    if (this.demoUsers().length > 0) return;
    const { users } = await firstValueFrom(this.#http.get<{ users: DemoUser[] }>('/api/demo-users'));
    const collator = new Intl.Collator('fr');
    this.demoUsers.set(
      [...users].sort((a, b) => collator.compare(a.org_name, b.org_name) || collator.compare(a.name, b.name)),
    );
  }

  async choose(userId: string): Promise<void> {
    await firstValueFrom(this.#http.post<Me>('/api/session', { user_id: userId }));
    window.location.assign('/');
  }
}
