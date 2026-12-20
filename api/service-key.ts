// Clé de service de la porte d'entrée des réunions. Jamais le cookie d'un utilisateur.
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** En-tête « Authorization: Bearer <clé> ». Comparaison en temps constant. */
export function isValidServiceKey(authorization: string | undefined, expected: string): boolean {
  if (!authorization?.startsWith('Bearer ')) return false;
  return timingSafeEqual(digest(authorization.slice('Bearer '.length)), digest(expected));
}
