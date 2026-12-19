import { Directive, computed, input } from '@angular/core';

/**
 * Bouton du tableau « Ce qui se clique » : principal (un seul par zone), secondaire (toujours
 * entouré) ou discret (texte bleu, fond au survol). Les états sont dans styles.css.
 * S'utilise sur un vrai <button> ou un lien : <button appButton="primary">.
 */
@Directive({
  selector: '[appButton]',
  host: { '[class]': 'classes()' },
})
export class Button {
  readonly appButton = input.required<'primary' | 'secondary' | 'discreet'>();
  protected readonly classes = computed(() => `btn btn-${this.appButton()}`);
}
