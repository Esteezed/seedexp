import type { Routes } from '@angular/router';
import { HomePage } from './home/home-page';
import { LineLink } from './line-link';
import { MeetingPage } from './meeting/meeting-page';
import { NotFound } from './not-found';

// Aucun écran sans sa maquette. /lignes/:ids n'en est pas un : il mène à la réunion, à
// « Partagé avec moi », ou à la page introuvable.
export const routes: Routes = [
  { path: '', pathMatch: 'full', component: HomePage },
  { path: 'reunions/:id', component: MeetingPage },
  { path: 'lignes/:ids', component: LineLink },
  { path: '**', component: NotFound },
];
