import type { Routes } from '@angular/router';
import { HomePage } from './home/home-page';
import { MeetingPage } from './meeting/meeting-page';
import { NotFound } from './not-found';

// Aucun écran avant sa maquette : le partage arrive à l'étape 8.
export const routes: Routes = [
  { path: '', pathMatch: 'full', component: HomePage },
  { path: 'reunions/:id', component: MeetingPage },
  { path: '**', component: NotFound },
];
