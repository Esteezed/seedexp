// Les chiffres de la console, écrits comme on les lit : « 0,017 € », « 65,7 k », « 8,1 s ».

const NBSP = '\u202f';

/** « 6,18 € », « 0,017 € », « 0,0014 € » : assez de chiffres pour lire un coût de quelques millièmes. */
export function euros(value: number): string {
  if (value === 0) return `0${NBSP}€`;
  const options: Intl.NumberFormatOptions =
    value >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : value >= 0.01 ? { minimumFractionDigits: 3, maximumFractionDigits: 3 }
    : { maximumSignificantDigits: 2 };
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', ...options }).format(value);
}

/** « 0,00099 € », « 0,00100 € » : cinq décimales pour tous, les virgules s'alignent dans une colonne. */
export function eurosColumn(value: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 5, maximumFractionDigits: 5 }).format(value);
}

/** « 3 640 » en entier, « 65,7 k » au-delà de 10 000. */
export function tokens(value: number): string {
  if (value < 10_000) return new Intl.NumberFormat('fr-FR').format(value);
  return new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

/** « 8,1 s », « 1 min 05 s ». */
export function seconds(ms: number): string {
  if (ms < 60_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(ms / 1000)}${NBSP}s`;
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}${NBSP}min ${String(total % 60).padStart(2, '0')}${NBSP}s`;
}

/** « 2 h 44 », « 45 min ». */
export function hoursMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}${NBSP}min`;
  return `${Math.floor(minutes / 60)}${NBSP}h ${String(minutes % 60).padStart(2, '0')}`;
}

/** « il y a 2 s », « il y a 3 min ». */
export function ago(at: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (s < 60) return `il y a ${s}${NBSP}s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)}${NBSP}min`;
  return `il y a ${Math.round(s / 3600)}${NBSP}h`;
}

/** « 85 % ». */
export function percent(value: number): string {
  return `${value}${NBSP}%`;
}
