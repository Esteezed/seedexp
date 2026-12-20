import { Component, input, output } from '@angular/core';

/**
 * « Revenir en arrière » (maquette des états) : en bas de page, dix secondes, après chaque
 * correction, sans bloquer la lecture. Annoncé aux lecteurs d'écran.
 */
@Component({
  selector: 'app-toast',
  template: `
    <div class="zone" role="status" aria-live="polite">
      @if (text()) {
        <div class="toast dark">
          <span class="text">{{ text() }}</span>
          @if (undoable()) {
            <button type="button" class="undo" (click)="undo.emit()">Annuler</button>
          }
          <button type="button" class="close" aria-label="Fermer le message" (click)="closed.emit()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      }
    </div>
  `,
  styles: `
    .zone {
      position: fixed;
      left: 50%;
      bottom: 24px;
      transform: translateX(-50%);
      z-index: 20;
      width: min(560px, calc(100vw - 32px));
      pointer-events: none;
    }
    .toast {
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 52px;
      box-sizing: border-box;
      padding: 4px 4px 4px 16px;
      border-radius: 12px;
      background: var(--dark);
      color: var(--light);
      box-shadow: 0 10px 30px rgba(8, 9, 18, 0.25);
    }
    .text {
      flex: 1 1 auto;
      font-size: 15px;
      line-height: 1.4;
    }
    .undo {
      min-height: 44px;
      padding: 0 18px;
      border: 1px solid #5a5e74;
      border-radius: 999px;
      background: transparent;
      color: var(--light);
      font-size: 15px;
      font-weight: 500;
    }
    .undo:hover {
      border-color: var(--accent-on-dark);
      background: var(--dark-surface-2);
    }
    .close {
      width: 44px;
      height: 44px;
      border: 0;
      border-radius: 10px;
      background: none;
      color: var(--dark-text-2);
      display: flex;
      align-items: center;
      justify-content: center;
    }
  `,
})
export class Toast {
  readonly text = input<string | null>(null);
  readonly undoable = input(false);
  readonly undo = output<void>();
  readonly closed = output<void>();
}
