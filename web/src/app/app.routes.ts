import type { Routes } from '@angular/router';
import { MeetingPage } from './meeting/meeting-page';
import { NotFound } from './not-found';

// Aucun écran avant sa maquette : l'accueil arrive à l'étape 7, le partage à l'étape 8.
export const routes: Routes = [
  { path: '', pathMatch: 'full', children: [] },
  { path: 'reunions/:id', component: MeetingPage },
  { path: '**', component: NotFound },
];
