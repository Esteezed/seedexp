import { Component, input } from '@angular/core';

/**
 * Ce qui a été dit, cité dans une carte ou un formulaire (maquette des états) :
 * qui parle et à quel moment, puis la phrase. Le texte vient de la transcription.
 */
@Component({
  selector: 'app-quote',
  template: `<blockquote><span class="who">{{ who() }}</span><br />{{ text() }}</blockquote>`,
  styles: `
    blockquote {
      margin: 0 0 16px;
      padding: 12px 14px;
      border-radius: 10px;
      background: var(--transcript);
      color: var(--text);
      font-size: 15px;
      line-height: 1.6;
    }
    .who {
      font-size: 13px;
      font-weight: 600;
    }
  `,
})
export class Quote {
  readonly who = input.required<string>();
  readonly text = input.required<string>();
}
