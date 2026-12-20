// Mise en forme de l'interface, sans navigateur.
import { expect, test } from 'vitest';
import {
  ackLabel, attempts, cardWhen, clock, countSummary, dayMonth, firstName, firstNames, groupBy, initials, lineCount, lineText,
  longDate, meetingLink, meetingWhen, nameList, ofName, ofOrg, sharedFirstName, shortDate, shortDay, voiceName, voiceQuestion, whenChanged,
} from '../../web/src/app/shared/format.ts';

test('initiales du bouton « Changer d’utilisateur »', () => {
  expect(initials('Hugo Lemaire')).toBe('HL');
  expect(initials('Marie-Claire de la Tour')).toBe('MT');
  expect(initials('  Inès  ')).toBe('I');
  expect(initials('élodie roux')).toBe('ÉR');
  expect(initials('')).toBe('?');
});

test('prénom de « Bonjour Hugo »', () => {
  expect(firstName('Hugo Lemaire')).toBe('Hugo');
  expect(firstName(' Inès Benali ')).toBe('Inès');
});

test('date de démo de l’en-tête, sans décalage de fuseau', () => {
  expect(longDate('2026-11-13')).toBe('Vendredi 13 novembre 2026');
  expect(longDate('2026-01-01')).toBe('Jeudi 1 janvier 2026');
});

test('regroupement par organisation, dans l’ordre reçu', () => {
  const people = [
    { name: 'B', org: 'Cabinet' },
    { name: 'A', org: 'Cabinet' },
    { name: 'C', org: 'Mutuelle' },
  ];
  expect(groupBy(people, (p) => p.org)).toEqual([
    { key: 'Cabinet', items: [people[0], people[1]] },
    { key: 'Mutuelle', items: [people[2]] },
  ]);
});

test('horodatage d’une prise de parole', () => {
  expect(clock(0)).toBe('0:00');
  expect(clock(62.7)).toBe('1:02');
  expect(clock(3725)).toBe('1:02:05');
});

test('échéance et signature d’une ligne', () => {
  expect(shortDay('2026-10-21')).toBe('mer. 21 oct.');
  expect(shortDay('2026-10-19')).toBe('lun. 19 oct.');
  // Minuit passé à Paris, encore la veille en UTC : c'est le jour de Paris qui compte
  expect(dayMonth('2026-10-11T22:30:00Z')).toBe('12 octobre');
});

test('en-tête de la réunion, à l’heure de Paris', () => {
  expect(meetingWhen('2026-10-19T07:30:00Z', 3)).toBe('Lundi 19 octobre 2026, 9 h 30, 3 minutes');
  expect(meetingWhen('2026-11-02T13:00:00Z', 1)).toBe('Lundi 2 novembre 2026, 14 h, 1 minute');
});

test('voix à associer', () => {
  expect(voiceName('Speaker 2')).toBe('Voix 2');
  expect(voiceName('Julien')).toBe('Julien');
  expect(voiceQuestion('Speaker 2')).toBe('Qui est la voix numéro 2 ?');
  expect(voiceQuestion('Julien')).toBe('Qui est « Julien » ?');
});

test('questions et messages', () => {
  expect(sharedFirstName(['Julien Petit', 'Julien Carpentier'])).toBe('Julien');
  expect(sharedFirstName(['Julien Petit', 'Inès Benali'])).toBeNull();
  expect(sharedFirstName(['Julien Petit'])).toBeNull();
  expect(attempts(3)).toBe('trois essais');
  expect(attempts(1)).toBe('un essai');
});

test('« Version d’Inès », « Version de Théo », à l’instant ou le jour', () => {
  expect(ofName('Inès Benali')).toBe('d’Inès Benali');
  expect(ofName('Hugo Lemaire')).toBe('d’Hugo Lemaire');
  expect(ofName('Théo Marchand')).toBe('de Théo Marchand');
  const now = new Date('2026-10-12T10:00:00Z');
  expect(whenChanged('2026-10-12T09:59:30Z', now)).toBe('à l’instant');
  expect(whenChanged('2026-10-10T09:00:00Z', now)).toBe('le 10 octobre');
});

test('cartes et lignes de l’Accueil', () => {
  expect(cardWhen('2026-10-12T09:30:00+02:00', 3)).toBe('Lundi 12 octobre, 3 min');
  expect(cardWhen('2026-10-08T14:00:00+02:00', 125)).toBe('Jeudi 8 octobre, 2 h 05');
  expect(shortDate('2026-10-20T10:00:00Z')).toBe('20 oct.');
  expect(meetingLink('Atelier client – revue des processus logistiques (Groupe Albane)', '2026-10-08T09:00:00+02:00'))
    .toBe('Atelier client, 8 oct.');
  expect(meetingLink('Point juridique', '2026-10-19T11:00:00+02:00')).toBe('Point juridique, 19 oct.');
  expect(countSummary(1, 6)).toBe('1 décision, 6 actions');
  expect(countSummary(15, 15)).toBe('15 décisions, 15 actions');
  expect(countSummary(0, 1)).toBe('Aucune décision, 1 action');
  expect(countSummary(0, 0)).toBe('Aucune décision ni action');
});

test('« Prise en compte » : ce que dit la case d’une action, à voix haute', () => {
  const at = '2026-10-12T10:00:00Z';
  expect(ackLabel(null, true)).toBe('Marquer comme prise en compte');
  expect(ackLabel(null, false)).toBe('Pas encore prise en compte');
  expect(ackLabel({ by: { name: 'Hugo Lemaire' }, at }, false)).toBe('Prise en compte par Hugo Lemaire le 12 octobre.');
  expect(ackLabel({ by: { name: 'Hugo Lemaire' }, at }, true))
    .toBe('Prise en compte par Hugo Lemaire le 12 octobre. Retirer la prise en compte');
  expect(ackLabel({ by: null, at }, false)).toBe('Prise en compte le 12 octobre.');
});

test('une ligne en une phrase, telle qu’on la partage (maquette du partage)', () => {
  const base = { owner: null, owner_label: null, state: 'proposed', due_date: null, due_text: null };
  expect(lineText({ ...base, kind: 'decision', title: 'Ouvrir un poste', owner: { name: 'Camille Roussel' } }))
    .toBe('Ouvrir un poste');
  expect(lineText({ ...base, kind: 'action', title: 'Publier l’annonce', owner: { name: 'Antoine Perrin' }, due_text: 'avant le 30 oct.' }))
    .toBe('Publier l’annonce (Antoine Perrin, avant le 30 oct.)');
  expect(lineText({ ...base, kind: 'action', title: 'Envoyer', owner: { name: 'Karim Haddad' }, due_date: '2026-10-23' }))
    .toBe('Envoyer (Karim Haddad, ven. 23 oct.)');
  expect(lineText({ ...base, kind: 'action', title: 'Relancer', state: 'to_clarify' })).toBe('Relancer (à clarifier, sans date)');
  expect(lineText({ ...base, kind: 'action', title: 'Relancer', owner_label: 'le client' })).toBe('Relancer (le client, sans date)');
});

test('les prénoms des destinataires, et le nombre de lignes', () => {
  expect(firstNames([])).toBe('');
  expect(firstNames(['Hugo Lemaire'])).toBe('Hugo');
  expect(firstNames(['Hugo Lemaire', 'Sophie Garnier'])).toBe('Hugo et Sophie');
  expect(firstNames(['Hugo Lemaire', 'Sophie Garnier', 'Antoine Perrin'])).toBe('Hugo, Sophie et Antoine');
  expect(nameList(['Hugo Lemaire', 'Inès Benali'])).toBe('Hugo Lemaire et Inès Benali');
  expect(lineCount(1)).toBe('1 ligne');
  expect(lineCount(2)).toBe('2 lignes');
});

test('« Ajouter un collègue du Cabinet Tilleul » : l’article suit le nom de l’organisation', () => {
  expect(ofOrg('Cabinet Tilleul')).toBe('du Cabinet Tilleul');
  expect(ofOrg('Mutuelle des Trois Rivières')).toBe('de la Mutuelle des Trois Rivières');
  expect(ofOrg('Atelier Nord')).toBe('de l’Atelier Nord');
});
