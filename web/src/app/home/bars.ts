import { Component, computed, input } from '@angular/core';

/**
 * Le déroulé en petit, sur une carte de l'Accueil : une barre par prise de parole, large comme
 * sa durée, bleue si le compte rendu la reprend. Sur fond sombre, pendant l'analyse, toutes les
 * barres sont grises : un reflet passe dessus, sans jamais simuler un pourcentage.
 */
@Component({
  selector: 'app-bars',
  template: `
    <div class="wrap" [class.dark]="dark()" [attr.title]="summary()">
      <svg [attr.viewBox]="'0 0 1000 ' + height()" preserveAspectRatio="none" aria-hidden="true" [style.height.px]="height()">
        <path [attr.d]="paths().plain" [attr.fill]="dark() ? '#343953' : '#d5d8e2'" />
        @if (!dark()) {
          <path [attr.d]="paths().cited" fill="#0655ff" />
        }
      </svg>
      @if (sweep()) {
        <div class="sweep" aria-hidden="true"></div>
      }
    </div>
  `,
  styles: `
    .wrap {
      position: relative;
      overflow: hidden;
    }
    .wrap.dark {
      border-radius: 4px;
    }
    svg {
      display: block;
      width: 100%;
    }
    .sweep {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      width: 25%;
      background: var(--accent-on-dark);
      mix-blend-mode: overlay;
      animation: sweep 2.6s linear infinite;
    }
    @keyframes sweep {
      from {
        transform: translateX(-100%);
      }
      to {
        transform: translateX(400%);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .sweep {
        animation: none;
        display: none;
      }
    }
  `,
})
export class Bars {
  readonly timeline = input.required<[number, number, boolean][]>();
  readonly dark = input(false);
  /** Analyse en cours : le reflet passe sur les barres. */
  readonly sweep = input(false);

  protected readonly height = computed(() => (this.dark() ? 36 : 28));

  /** Au survol, en clair : « 22 prises de parole, dont 18 reprises dans le compte rendu ». */
  protected readonly summary = computed(() => {
    const turns = this.timeline();
    if (this.dark()) return `${turns.length} prises de parole, en cours d’analyse`;
    const cited = turns.filter(([, , isCited]) => isCited).length;
    return `${turns.length} prises de parole, dont ${cited} reprise${cited > 1 ? 's' : ''} dans le compte rendu`;
  });

  protected readonly paths = computed(() => {
    const turns = this.timeline();
    const total = Math.max(1, ...turns.map(([, end]) => end));
    const h = this.height();
    let plain = '';
    let cited = '';
    for (const [start, end, isCited] of turns) {
      const x = (start / total) * 1000;
      const raw = ((end - start) / total) * 1000;
      const w = Math.max(raw - Math.min(2, raw * 0.25), 0.6);
      const rect = `M${x.toFixed(1)} 0h${w.toFixed(1)}v${h}h-${w.toFixed(1)}z`;
      if (isCited && !this.dark()) cited += rect;
      else plain += rect;
    }
    return { plain, cited };
  });
}
