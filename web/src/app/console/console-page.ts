import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal, type OnInit } from '@angular/core';
import { Button } from '../ui/button';
import { Choice } from '../ui/choice';
import { ConsoleApi, type EvalScore, type MeetingUsage, type ModelOption, type Usage } from './console-api';
import { ago, euros, eurosColumn, hoursMinutes, percent, seconds, tokens } from './console-format';

type State = 'loading' | 'closed' | 'open' | 'unreachable';

const POLL_MS = 3000;
/** Au-delà, l'instantané est vieux : le worker ne tourne plus, ou n'écrit plus. */
const STALE_MS = 15_000;

/**
 * Console de l'opérateur, Seedext : ce que coûtent les analyses de tous ses clients, et ce
 * qu'elles valent. Aucun contenu de réunion : des identifiants, des statuts, des tokens et des
 * durées (api/ops). Pas de maquette : écart accepté pour ce bonus. Composants existants.
 */
@Component({
  selector: 'app-console-page',
  imports: [Button, Choice],
  template: `
    <header class="top dark">
      <div class="head">
        <div>
          <p class="eyebrow">Console Seedext, réservée à l’opérateur</p>
          <h1>Ce que coûte l’analyse</h1>
        </div>
        @if (state() === 'open') {
          <button appButton="secondary" type="button" (click)="close()">Fermer la console</button>
        }
      </div>
      @if (state() === 'open' && usage(); as u) {
        <div class="hero">
          <p class="hero-label">Coût des {{ u.totals.done }} analyses, {{ hoursMinutes(u.totals.meeting_minutes) }} de réunions</p>
          <p class="hero-value">{{ euros(u.totals.cost_eur) }}</p>
          @if (perThousandHours(); as projection) {
            <p class="hero-sub">Soit <strong>{{ projection }}</strong> pour 1 000 heures de réunion, au même prix.</p>
          }
        </div>
        <dl class="facts">
          <div><dt>Modèle</dt><dd>{{ models() }}</dd></div>
          <div><dt>Prompt</dt><dd>{{ prompts() }}</dd></div>
          <div><dt>Réponses</dt><dd>{{ u.worker?.source === 'mistral' ? 'Mistral en direct' : 'Enregistrées, relues' }}</dd></div>
        </dl>
        <p class="worker" role="status">
          <span class="pulse" [class.off]="stale()" aria-hidden="true"></span>{{ workerText() }}
        </p>
      }
    </header>

    <div class="body">
      @switch (state()) {
        @case ('loading') {
          <p class="soft" role="status">Chargement de la console…</p>
        }
        @case ('unreachable') {
          <p role="alert">Le serveur ne répond pas.</p>
          <button appButton="secondary" type="button" (click)="load()">Réessayer</button>
        }
        @case ('closed') {
          <section class="intro" aria-labelledby="intro-title">
            <h2 id="intro-title">Ce que l’application coûte à Seedext</h2>
            <p>Les tokens de chaque analyse, leur coût en euros, sa durée et la qualité mesurée, pour toutes les organisations clientes.</p>
            <p>Aucun contenu de réunion : des identifiants, des statuts, des tokens et des durées. Aucune personne d’une organisation cliente n’y a accès.</p>
            <p class="soft">Démo : il n’y a pas de vraie authentification, comme pour le choix de la personne.</p>
            <button appButton="primary" type="button" (click)="open()">Ouvrir la console</button>
          </section>
        }
        @case ('open') {
          @if (usage(); as u) {
            <section class="kpis" aria-label="Chiffres clés">
              <div class="tile">
                <p class="label">Analyses prêtes</p>
                <p class="value">{{ u.totals.done }} / {{ u.totals.meetings }}</p>
                <p class="sub">{{ queueText() }}</p>
              </div>
              <div class="tile">
                <p class="label">Tokens consommés</p>
                <p class="value">{{ tokens(u.totals.tokens_in + u.totals.tokens_out) }}</p>
                <p class="sub">{{ tokens(u.totals.tokens_in) }} lus, {{ tokens(u.totals.tokens_out) }} écrits</p>
              </div>
              <div class="tile">
                <p class="label">Durée moyenne de l’appel au modèle</p>
                <p class="value">{{ u.totals.avg_call_ms !== null ? seconds(u.totals.avg_call_ms) : u.totals.avg_analysis_ms !== null ? seconds(u.totals.avg_analysis_ms) : 'Pas encore' }}</p>
                <p class="sub">{{ durationText() }}</p>
              </div>
              <div class="tile">
                <p class="label">Qualité mesurée</p>
                @if (u.current_eval; as e) {
                  <p class="value">{{ percent(extra(e)) }} <span class="unit">en trop</span></p>
                  <p class="sub">Oubliés {{ percent(missed(e)) }}, échéances justes {{ e.dues_ok }} sur {{ e.dues_total }}. Comptes rendus actuels, {{ e.meetings }} {{ e.meetings > 1 ? 'réunions corrigées' : 'réunion corrigée' }} sur {{ corrigeCount() }}.</p>
                } @else if (u.eval; as e) {
                  <p class="value">{{ percent(extra(e)) }} <span class="unit">en trop</span></p>
                  <p class="sub">Oubliés {{ percent(missed(e)) }}, échéances justes {{ e.dues_ok }} sur {{ e.dues_total }}. Rapport de <code>npm run eval</code>, prompt {{ e.prompt_version }}, {{ measured(e.measured_at) }}.</p>
                } @else {
                  <p class="value">Pas mesurée</p>
                  <p class="sub">Aucun rapport de <code>npm run eval</code>.</p>
                }
              </div>
            </section>

            <section class="block" aria-labelledby="model-title">
              <h2 id="model-title">Modèle des analyses</h2>
              <p class="lead">
                Le modèle choisi sert aux analyses suivantes. La relance refait les {{ u.totals.meetings }} réunions : elle remplace
                les lignes proposées par le modèle et garde celles qu’une personne a corrigées, ajoutées ou partagées.
              </p>
              <div class="model-grid">
                <div class="choices" role="radiogroup" aria-labelledby="model-title">
                  @for (m of u.models; track m.id) {
                    <app-choice name="modele" [value]="m.id" [label]="m.label" [detail]="modelDetail(m)"
                      [checked]="m.id === u.current_model" [disabled]="!m.available || busy()" (picked)="choose($event)" />
                  }
                </div>
                <div class="relaunch">
                  <p class="estimate">{{ estimateText() }}</p>
                  <button appButton="primary" type="button" [disabled]="busy() || inProgress()" (click)="relaunch()">
                    {{ inProgress() ? 'Relance en cours…' : 'Relancer les ' + u.totals.meetings + ' analyses' }}
                  </button>
                  <p class="sub" role="status">{{ modelMessage() }}</p>
                </div>
              </div>
            </section>

            <section class="block" aria-labelledby="runs-title">
              <h2 id="runs-title">Comparer les modèles</h2>
              <p class="lead">
                Une ligne par modèle et version du prompt : la dernière analyse de chaque réunion avec ce modèle. La qualité est
                mesurée par le worker sur les trois réunions qui ont un corrigé. Les écarts se lisent par rapport à la première ligne.
              </p>
              <div class="table-wrap" role="region" aria-labelledby="runs-title" tabindex="0">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Modèle et prompt</th>
                      <th scope="col" class="num">Analyses</th>
                      <th scope="col" class="num">Tokens lus</th>
                      <th scope="col" class="num">Tokens écrits</th>
                      <th scope="col" class="num">Coût</th>
                      <th scope="col" class="num">Appel moyen</th>
                      <th scope="col" class="num">En trop</th>
                      <th scope="col" class="num">Oubliés</th>
                      <th scope="col" class="num">Échéances justes</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (run of u.runs; track run.profile + run.prompt_version; let first = $first) {
                      <tr>
                        <th scope="row">
                          {{ run.label }}<span class="cell-note">prompt {{ run.prompt_version }}{{ run.profile === u.current_model ? ', modèle choisi' : '' }}</span>
                        </th>
                        <td class="num">{{ run.analyses }}</td>
                        <td class="num">{{ tokens(run.tokens_in) }}</td>
                        <td class="num">{{ tokens(run.tokens_out) }}<span class="cell-note">{{ first ? '' : ratio(run.tokens_out, u.runs[0]!.tokens_out) }}</span></td>
                        <td class="num">{{ eurosColumn(run.cost_eur) }}<span class="cell-note">{{ first ? '' : ratio(run.cost_eur, u.runs[0]!.cost_eur) }}</span></td>
                        <td class="num">
                          @if (run.avg_call_ms !== null) {
                            {{ seconds(run.avg_call_ms) }}<span class="cell-note">{{ first ? '' : ratio(run.avg_call_ms, u.runs[0]!.avg_call_ms) }}</span>
                          } @else {
                            <span class="soft">non mesuré</span>
                          }
                        </td>
                        @if (run.eval; as e) {
                          <td class="num">{{ percent(extra(e)) }}<span class="cell-note">{{ first ? '' : points(extra(e), u.runs[0]!.eval && extra(u.runs[0]!.eval)) }}</span></td>
                          <td class="num">{{ percent(missed(e)) }}<span class="cell-note">{{ first ? '' : points(missed(e), u.runs[0]!.eval && missed(u.runs[0]!.eval)) }}</span></td>
                          <td class="num">{{ e.dues_ok }} sur {{ e.dues_total }}</td>
                        } @else {
                          <td colspan="3" class="missing">Pas encore mesuré : aucune réunion corrigée n’est analysée avec ce réglage</td>
                        }
                      </tr>
                    } @empty {
                      <tr><td colspan="9" class="missing">Aucune analyse finie pour l’instant.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
              @if (u.runs.length === 1) {
                <p class="sub after-table">Choisissez un autre modèle et relancez : sa ligne viendra se comparer à celle-ci.</p>
              }
              <div class="defs">
                <h3 id="defs-title">Lire ces mesures</h3>
                <dl aria-labelledby="defs-title">
                  <div>
                    <dt>En trop</dt>
                    <dd>Parmi les éléments proposés par le modèle, la part qui n’est pas dans le corrigé. Une personne doit les écarter.</dd>
                  </div>
                  <div>
                    <dt>Oubliés</dt>
                    <dd>Parmi les éléments du corrigé, la part que le modèle n’a pas proposée. Une personne doit les ajouter.</dd>
                  </div>
                  <div>
                    <dt>Échéances justes</dt>
                    <dd>Parmi les actions trouvées dont le corrigé fixe l’échéance, celles qui ont exactement la bonne date. Quand le corrigé n’en prévoit pas, le modèle ne doit pas en inventer.</dd>
                  </div>
                </dl>
                <p class="sub">
                  Pour « En trop » et « Oubliés », plus c’est bas, mieux c’est. Un élément proposé est trouvé quand le corrigé en a un du même type (action ou
                  décision), avec le même responsable pour une action, et au moins une ligne de preuve en commun. Le titre ne compte pas.
                </p>
                <p class="sub">
                  Mesuré sur les {{ corrigeCount() }} réunions corrigées à la main, qui ne servent jamais à régler le prompt. « × 4,7 » veut dire
                  4,7 fois la première ligne ; « −8 pts, mieux », 8 points de pourcentage de moins.
                </p>
              </div>
            </section>

            <section class="block" aria-labelledby="orgs-title">
              <h2 id="orgs-title">Par organisation</h2>
              <ul class="orgs">
                @for (org of u.orgs; track org.id) {
                  <li>
                    <div class="org-text">
                      <p class="org-name">{{ org.name }}</p>
                      <p class="sub">{{ org.done }} analyses sur {{ org.meetings }}, {{ tokens(org.tokens_in) }} tokens lus, {{ tokens(org.tokens_out) }} écrits</p>
                    </div>
                    <div class="meter" aria-hidden="true"><span [style.width.%]="share(org.cost_eur)"></span></div>
                    <div class="org-figure">
                      <p class="org-cost">{{ euros(org.cost_eur) }}</p>
                      <p class="sub">{{ percent(share(org.cost_eur)) }} du coût</p>
                    </div>
                  </li>
                }
              </ul>
            </section>

            <section class="block" aria-labelledby="meetings-title">
              <h2 id="meetings-title">Par réunion</h2>
              <div class="table-wrap" role="region" aria-labelledby="meetings-title" tabindex="0">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Réunion</th>
                      <th scope="col">Statut</th>
                      <th scope="col" class="num">Durée</th>
                      <th scope="col" class="num">Prises de parole</th>
                      <th scope="col">Tokens lus</th>
                      <th scope="col" class="num">Tokens écrits</th>
                      <th scope="col" class="num">Appel au modèle</th>
                      <th scope="col" class="num">Analyse ici</th>
                      <th scope="col" class="num">Coût</th>
                      <th scope="col" class="num">En trop, oubliés</th>
                    </tr>
                  </thead>
                  @for (group of groups(); track group.id) {
                  <tbody>
                    <tr class="group">
                      <th scope="colgroup" colspan="10">{{ group.name }}</th>
                    </tr>
                    @for (m of group.meetings; track m.id) {
                      <tr>
                        <th scope="row" class="id">{{ m.id }}</th>
                        <td>
                          <span [class]="'status ' + (m.status ?? 'none')">
                            @switch (m.status) {
                              @case ('done') {
                                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                              }
                              @case ('failed') {
                                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
                              }
                              @case ('running') {
                                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="20 8" /></svg>
                              }
                              @default {
                                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6" /><path d="M8 5v3.2l2 1.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
                              }
                            }
                            {{ statusText(m) }}
                          </span>
                        </td>
                        <td class="num">{{ hoursMinutes(m.duration_minutes) }}</td>
                        <td class="num">{{ m.turns }}</td>
                        @if (m.status === 'done') {
                          <td>
                            @if (m.tokens_in !== null) {
                              <span class="bar-cell">
                                <span class="bar" aria-hidden="true"><span [style.width.%]="(m.tokens_in / maxTokensIn()) * 100"></span></span>
                                <span class="num">{{ tokens(m.tokens_in) }}</span>
                              </span>
                            } @else {
                              <span class="soft">non mesuré</span>
                            }
                          </td>
                          <td class="num">{{ m.tokens_out !== null ? tokens(m.tokens_out) : '' }}<span class="soft">{{ m.tokens_out === null ? 'non mesuré' : '' }}</span></td>
                          <td class="num">{{ m.call_ms !== null ? seconds(m.call_ms) : '' }}<span class="soft">{{ m.call_ms === null ? 'non mesuré' : '' }}</span></td>
                          <td class="num">{{ m.analysis_ms !== null ? seconds(m.analysis_ms) : '' }}<span class="soft">{{ m.analysis_ms === null ? 'non mesuré' : '' }}</span></td>
                          <td class="num">{{ m.cost_eur !== null ? eurosColumn(m.cost_eur) : '' }}<span class="soft">{{ m.cost_eur === null ? 'prix inconnu' : '' }}</span></td>
                        } @else {
                          <!-- Une seule cellule : pourquoi les chiffres manquent, plutôt que cinq cases vides -->
                          <td colspan="5" class="missing">{{ missingText(m) }}</td>
                        }
                        <td class="num">
                          @if (m.eval; as e) {
                            {{ percent(extra(e)) }}, {{ percent(missed(e)) }}
                          } @else {
                            <span class="soft">{{ evalMissingText(m) }}</span>
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                  }
                  <tfoot>
                    <tr>
                      <th scope="row">Total</th>
                      <td>{{ u.totals.done }} prêtes</td>
                      <td class="num">{{ hoursMinutes(totalMinutes()) }}</td>
                      <td class="num">{{ totalTurns() }}</td>
                      <td class="num left">{{ tokens(u.totals.tokens_in) }}</td>
                      <td class="num">{{ tokens(u.totals.tokens_out) }}</td>
                      <td class="num">
                        @if (u.totals.avg_call_ms !== null) {
                          {{ seconds(u.totals.avg_call_ms) }}<span class="cell-note">en moyenne</span>
                        }
                      </td>
                      <td class="num">
                        @if (u.totals.avg_analysis_ms !== null) {
                          {{ seconds(u.totals.avg_analysis_ms) }}<span class="cell-note">en moyenne</span>
                        }
                      </td>
                      <td class="num">{{ eurosColumn(u.totals.cost_eur) }}</td>
                      <td class="num">{{ u.current_eval ? percent(extra(u.current_eval)) + ', ' + percent(missed(u.current_eval)) : '' }}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            <section class="notes" aria-label="Comment lire ces chiffres">
              <p>
                Prix de {{ u.prices.model }} : {{ euroPerMillion(u.prices.input_eur_per_million) }} par million de tokens lus,
                {{ euroPerMillion(u.prices.output_eur_per_million) }} par million écrits, d’après
                <a [href]="u.prices.url" target="_blank" rel="noopener">la fiche du modèle chez Mistral</a>, relevée le {{ measured(u.prices.checked_on) }}.
              </p>
              <p>
                Le coût d’une réunion est celui de l’appel qui a produit sa réponse. Avec des réponses enregistrées, cet appel date de
                l’enregistrement : ce lancement a payé {{ euros(u.totals.paid_eur) }}. « Appel au modèle » est la durée de cet appel,
                « Analyse ici » celle du traitement complet sur cette machine.
              </p>
              <p>
                Seule la dernière analyse réussie de chaque réunion est comptée. Les appels d’une analyse en échec, ou d’une
                analyse refaite, ne le sont pas : le coût réel peut être un peu plus haut.
              </p>
              <p>La qualité vient du dernier rapport de <code>npm run eval</code>, sur les trois réunions qui ont un corrigé.</p>
            </section>
          }
        }
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      /* Dans la colonne flexible du cadre : sans ça, le tableau élargit la page au lieu de défiler */
      min-width: 0;
    }
    .top {
      background: var(--dark);
      color: var(--light);
      padding: 36px clamp(20px, 4.5vw, 72px) 34px;
      border-left: 1px solid var(--dark-surface-2);
    }
    .head {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px 24px;
    }
    .eyebrow {
      margin: 0;
      font-size: 14px;
      color: var(--accent-on-dark);
    }
    h1 {
      margin: 6px 0 0;
      font-size: clamp(32px, 3.6vw, 50px);
      line-height: 1.06;
      letter-spacing: -1px;
    }
    .hero {
      margin-top: 30px;
    }
    .hero-label {
      margin: 0;
      font-size: 15px;
      color: var(--dark-text-2);
    }
    .hero-value {
      margin: 2px 0 0;
      font-size: clamp(48px, 6vw, 72px);
      line-height: 1.05;
      font-weight: 600;
      letter-spacing: -1.5px;
    }
    .hero-sub {
      margin: 8px 0 0;
      font-size: 17px;
      color: var(--dark-text-2);
    }
    .hero-sub strong {
      color: var(--accent-on-dark);
      font-weight: 600;
    }
    .facts {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 40px;
      margin: 26px 0 0;
    }
    .facts dt {
      font-size: 13px;
      color: var(--dark-text-2);
    }
    .facts dd {
      margin: 0;
      font-weight: 600;
    }
    .worker {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 22px 0 0;
      font-size: 14px;
      color: var(--dark-text-2);
    }
    .pulse {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      background: var(--accent-on-dark);
      box-shadow: 0 0 0 4px rgba(156, 255, 255, 0.18);
    }
    .pulse.off {
      background: #767985;
      box-shadow: none;
    }
    .body {
      padding: 36px clamp(20px, 4.5vw, 72px) 72px;
    }
    .soft {
      color: var(--text-2);
    }
    .intro {
      max-width: 640px;
    }
    .intro h2,
    .block h2 {
      margin: 0 0 12px;
      font-size: 24px;
      line-height: 1.2;
      letter-spacing: -0.4px;
    }
    .intro p {
      margin: 0 0 12px;
    }
    .intro button {
      margin-top: 8px;
    }
    .kpis {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
      gap: 16px;
    }
    .tile {
      box-sizing: border-box;
      padding: 20px 22px;
      border: 1px solid var(--rule);
      border-radius: 16px;
      background: var(--card);
    }
    .tile p {
      margin: 0;
    }
    .label {
      font-size: 14px;
      color: var(--text-2);
    }
    .value {
      margin-top: 4px !important;
      font-size: 32px;
      line-height: 1.2;
      font-weight: 600;
      letter-spacing: -0.5px;
    }
    .unit {
      font-size: 16px;
      font-weight: 500;
      letter-spacing: 0;
      color: var(--text-2);
    }
    .sub {
      margin-top: 4px !important;
      font-size: 14px;
      line-height: 1.5;
      color: var(--text-2);
    }
    .sub.after-table {
      margin-top: 12px !important;
    }
    .block {
      margin-top: 44px;
    }
    .orgs {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .orgs li {
      display: grid;
      grid-template-columns: minmax(0, 1.4fr) minmax(120px, 1fr) auto;
      align-items: center;
      gap: 8px 24px;
      padding: 14px 0;
      border-top: 1px solid var(--rule);
    }
    .org-text p {
      margin: 0;
    }
    .org-name {
      font-weight: 600;
    }
    /* Mesure : la piste est un ton plus clair du même bleu */
    .meter {
      height: 8px;
      border-radius: 999px;
      background: var(--selected);
      overflow: hidden;
    }
    .meter span {
      display: block;
      height: 100%;
      border-radius: 999px;
      background: var(--primary);
    }
    .org-figure {
      min-width: 120px;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .org-figure p {
      margin: 0;
    }
    .org-cost {
      font-weight: 600;
    }
    .table-wrap {
      overflow-x: auto;
      border: 1px solid var(--rule);
      border-radius: 16px;
      background: var(--card);
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 15px;
    }
    th,
    td {
      padding: 12px 16px;
      text-align: left;
      white-space: nowrap;
      border-top: 1px solid var(--rule);
    }
    thead th {
      border-top: 0;
      font-size: 13px;
      font-weight: 600;
      line-height: 1.3;
      color: var(--text-2);
      white-space: normal;
      vertical-align: bottom;
    }
    .group th {
      padding-top: 18px;
      font-size: 13px;
      font-weight: 600;
      color: var(--text-2);
      background: var(--footer);
    }
    .cell-note {
      display: block;
      font-size: 13px;
      font-weight: 400;
      color: var(--text-2);
    }
    tbody tr:not(.group):hover {
      background: var(--hover);
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .num.left {
      text-align: left;
    }
    .id {
      font-weight: 600;
    }
    tfoot th,
    tfoot td {
      font-weight: 600;
      background: var(--footer);
      border-top: 1px solid var(--border);
    }
    .status {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 500;
    }
    .status.done {
      color: var(--success);
    }
    .status.failed {
      color: var(--error);
    }
    .status.running {
      color: var(--primary);
    }
    .status.pending,
    .status.none {
      color: var(--text-2);
    }
    .missing {
      color: var(--text-2);
      white-space: normal;
    }
    .lead {
      margin: -4px 0 16px;
      max-width: 820px;
      color: var(--text-2);
    }
    .defs {
      margin-top: 24px;
      max-width: 820px;
    }
    .defs h3 {
      margin: 0 0 8px;
      font-size: 16px;
      font-weight: 600;
    }
    .defs dl {
      display: grid;
      gap: 8px;
      margin: 0 0 8px;
    }
    .defs dt {
      display: inline;
      font-weight: 600;
    }
    .defs dt::after {
      content: ' : ';
    }
    .defs dd {
      display: inline;
      margin: 0;
      color: var(--text-2);
    }
    .model-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
      gap: 16px 32px;
      align-items: start;
    }
    .choices {
      display: flex;
      flex-direction: column;
    }
    .relaunch {
      padding-top: 8px;
    }
    .estimate {
      margin: 0 0 14px;
    }
    @media (max-width: 900px) {
      .model-grid {
        grid-template-columns: 1fr;
      }
    }
    .bar-cell {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .bar {
      flex: 0 0 72px;
      height: 6px;
      border-radius: 999px;
      overflow: hidden;
    }
    .bar span {
      display: block;
      height: 100%;
      min-width: 2px;
      border-radius: 0 999px 999px 0;
      background: var(--primary);
    }
    .notes {
      margin-top: 28px;
      max-width: 820px;
      font-size: 14px;
      color: var(--text-2);
    }
    .notes p {
      margin: 0 0 8px;
    }
    @media (max-width: 700px) {
      .orgs li {
        grid-template-columns: 1fr;
      }
      .org-figure {
        text-align: left;
      }
    }
  `,
})
export class ConsolePage implements OnInit {
  readonly #api = inject(ConsoleApi);
  readonly #destroy = inject(DestroyRef);

  protected readonly state = signal<State>('loading');
  protected readonly usage = signal<Usage | null>(null);
  protected readonly now = signal(Date.now());
  #timer: ReturnType<typeof setInterval> | undefined;

  protected readonly euros = euros;
  protected readonly eurosColumn = eurosColumn;
  protected readonly tokens = tokens;
  protected readonly seconds = seconds;
  protected readonly hoursMinutes = hoursMinutes;
  protected readonly percent = percent;

  constructor() {
    this.#destroy.onDestroy(() => clearInterval(this.#timer));
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    try {
      this.usage.set(await this.#api.usage());
      this.state.set('open');
      this.#poll();
    } catch (error) {
      clearInterval(this.#timer);
      this.state.set(error instanceof HttpErrorResponse && error.status === 404 ? 'closed' : 'unreachable');
    }
  }

  protected async open(): Promise<void> {
    try {
      await this.#api.open();
      await this.load();
    } catch {
      this.state.set('unreachable');
    }
  }

  protected readonly busy = signal(false);
  protected readonly modelMessage = signal('');

  /** Une relance demandée ou des analyses qui tournent : on n'en empile pas une autre. */
  protected readonly inProgress = computed(() => {
    const u = this.usage();
    return !!u && (u.relaunch_pending || u.totals.pending + u.totals.running > 0);
  });

  protected readonly estimateText = computed(() => {
    const u = this.usage();
    if (!u) return '';
    const model = u.models.find((m) => m.id === u.current_model);
    if (!model) return '';
    if (u.worker?.source !== 'mistral') return 'Sans clé, la relance relit les réponses enregistrées : rien n’est payé.';
    const reuse = ' Une réunion déjà analysée avec ce réglage reprend sa réponse, sans nouvel appel.';
    const run = u.runs.find((r) => r.profile === model.id && r.analyses > 0);
    if (run) {
      const cost = (run.cost_eur / run.analyses) * u.totals.meetings;
      const call = run.avg_call_ms === null ? '' : `, environ ${seconds(run.avg_call_ms)} par appel`;
      return `Avec ${model.label}, environ ${euros(cost)} pour ${u.totals.meetings} réunions${call}, d’après ses analyses déjà faites.${reuse}`;
    }
    const cost = (u.totals.tokens_in * model.input_eur_per_million + u.totals.tokens_out * model.output_eur_per_million) / 1_000_000;
    const reasoning = model.reasoning_effort === 'none' ? '' : ' Son raisonnement ajoute des tokens écrits, donc du coût et de l’attente.';
    return `Avec ${model.label}, au moins ${euros(cost)}, d’après les tokens de la dernière analyse.${reasoning}${reuse}`;
  });

  protected modelDetail(m: ModelOption): string {
    const price = `${this.euroPerMillion(m.input_eur_per_million)} lus, ${this.euroPerMillion(m.output_eur_per_million)} écrits par million de tokens`;
    if (!m.available) return `${price}. Indisponible sans clé : aucune réponse enregistrée pour ce modèle.`;
    const notes = [price];
    if (m.reasoning_effort === 'none') notes.push('Sans raisonnement');
    if (m.reasoning_effort === null) notes.push('Raisonnement réglé par Mistral');
    if (m.preview) notes.push('Préversion publique, encore susceptible de changer');
    const run = this.usage()?.runs.find((r) => r.profile === m.id && r.avg_call_ms !== null);
    if (run) notes.push(`Mesuré ici : ${seconds(run.avg_call_ms!)} par appel`);
    return `${notes.join('. ')}.`;
  }

  protected async choose(model: string): Promise<void> {
    this.busy.set(true);
    try {
      await this.#api.chooseModel(model);
      this.usage.set(await this.#api.usage());
      const label = this.usage()?.models.find((m) => m.id === model)?.label ?? model;
      this.modelMessage.set(`Les prochaines analyses utiliseront ${label}.`);
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? (error.error as { error?: string } | null)?.error : undefined;
      this.modelMessage.set(code === 'cle_absente'
        ? 'Ce modèle demande une clé Mistral : mettez MISTRAL_API_KEY dans .env, puis relancez Docker.'
        : 'Le choix n’a pas abouti. Réessayez.');
      this.usage.set(await this.#api.usage().catch(() => this.usage()));
    } finally {
      this.busy.set(false);
    }
  }

  protected async relaunch(): Promise<void> {
    this.busy.set(true);
    try {
      await this.#api.relaunch();
      this.usage.set(await this.#api.usage());
      this.modelMessage.set('Relance demandée : le worker la prend dans quelques secondes.');
    } catch {
      this.modelMessage.set('La relance n’a pas abouti. Réessayez.');
    } finally {
      this.busy.set(false);
    }
  }

  /** « × 4,7 » : combien de fois la première ligne. */
  protected ratio(value: number | null, base: number | null | undefined): string {
    if (value === null || base === null || base === undefined || base === 0) return '';
    return `× ${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value / base)}`;
  }

  /** La part des éléments proposés qui ne sont pas dans le corrigé. */
  protected extra(e: EvalScore): number {
    return 100 - e.precision;
  }

  /** La part des éléments du corrigé que le modèle n'a pas proposés. */
  protected missed(e: EvalScore): number {
    return 100 - e.recall;
  }

  /** « −8 pts, mieux » : l'écart d'une part en trop ou oubliée avec la première ligne. Plus bas est mieux. */
  protected points(value: number, base: number | null | undefined): string {
    if (base === null || base === undefined) return '';
    const diff = value - base;
    if (diff === 0) return 'égal';
    return `${diff > 0 ? '+' : '−'}${Math.abs(diff)} pts, ${diff < 0 ? 'mieux' : 'moins bien'}`;
  }

  protected async close(): Promise<void> {
    clearInterval(this.#timer);
    await this.#api.close().catch(() => undefined);
    this.usage.set(null);
    this.state.set('closed');
  }

  /** Relu toutes les trois secondes : la file avance sous les yeux, et l'âge de l'instantané aussi. */
  #poll(): void {
    clearInterval(this.#timer);
    this.#timer = setInterval(() => {
      this.now.set(Date.now());
      this.#api.usage().then((u) => this.usage.set(u), () => undefined);
    }, POLL_MS);
  }

  protected readonly stale = computed(() => {
    const worker = this.usage()?.worker;
    return worker === null || worker === undefined || this.now() - new Date(worker.written_at).getTime() > STALE_MS;
  });

  protected readonly workerText = computed(() => {
    const worker = this.usage()?.worker;
    if (!worker) return 'Aucun instantané du worker : il ne tourne pas, ou pas encore.';
    const source = worker.source === 'replay'
      ? 'Réponses enregistrées : rien n’est payé pendant cette démo.'
      : 'Mistral en direct : chaque analyse est payée.';
    const when = ago(worker.written_at, this.now());
    return this.stale() ? `Worker muet, dernier instantané ${when}. ${source}` : `Worker actif, instantané ${when}. ${source}`;
  });

  protected readonly perThousandHours = computed(() => {
    const perHour = this.usage()?.totals.cost_per_hour_eur;
    return perHour === null || perHour === undefined ? null : euros(perHour * 1000);
  });

  protected readonly queueText = computed(() => {
    const t = this.usage()?.totals;
    if (!t) return '';
    const parts = [
      t.running > 0 ? `${t.running} en cours` : null,
      t.pending > 0 ? `${t.pending} en attente` : null,
      `${t.failed} ${t.failed > 1 ? 'échecs' : 'échec'}`,
      `${t.attempts} ${t.attempts > 1 ? 'tentatives' : 'tentative'}`,
    ];
    return parts.filter(Boolean).join(', ');
  });

  protected readonly durationText = computed(() => {
    const t = this.usage()?.totals;
    if (!t) return '';
    if (t.avg_call_ms === null || t.avg_analysis_ms === null) return 'Toute l’analyse : appel, validation et enregistrement.';
    if (this.usage()?.worker?.source === 'mistral') return `Appels faits en direct à Mistral. Toute l’analyse ici : ${seconds(t.avg_analysis_ms)} en moyenne.`;
    return `Mesurée à l’enregistrement. Ici, ${seconds(t.avg_analysis_ms)} par analyse, réponse relue.`;
  });

  /** Les réunions sous leur organisation : une colonne de moins dans le tableau. */
  protected readonly groups = computed(() => {
    const u = this.usage();
    if (!u) return [];
    return u.orgs.map((org) => ({ id: org.id, name: org.name, meetings: u.meetings.filter((m) => m.org_id === org.id) }));
  });

  /** Le modèle et la version du prompt des analyses, tous s'il y en a plusieurs. */
  protected readonly models = computed(() => {
    const u = this.usage();
    return distinct(u?.meetings.map((m) => u.models.find((p) => p.id === m.profile)?.label ?? m.model));
  });
  protected readonly corrigeCount = computed(() => (this.usage()?.meetings ?? []).filter((m) => m.has_corrige).length);
  protected readonly prompts = computed(() => distinct(this.usage()?.meetings.map((m) => m.prompt_version)));

  protected readonly maxTokensIn = computed(() => Math.max(1, ...(this.usage()?.meetings ?? []).map((m) => m.tokens_in ?? 0)));
  /** Sommes de colonne, toutes réunions comprises (le héros, lui, ne compte que les analyses prêtes). */
  protected readonly totalTurns = computed(() => (this.usage()?.meetings ?? []).reduce((n, m) => n + m.turns, 0));
  protected readonly totalMinutes = computed(() => (this.usage()?.meetings ?? []).reduce((n, m) => n + m.duration_minutes, 0));

  /** Part d'une organisation dans le coût total, en pour cent entier. */
  protected share(cost: number): number {
    const total = this.usage()?.totals.cost_eur ?? 0;
    return total === 0 ? 0 : Math.round((cost / total) * 100);
  }

  protected statusText(m: MeetingUsage): string {
    switch (m.status) {
      case 'done': return m.attempts > 1 ? `Prête, en ${m.attempts} tentatives` : 'Prête';
      case 'running': return m.stage === 'validation' ? 'Vérification' : 'Analyse en cours';
      case 'pending': return m.attempts > 0 ? `Nouvelle tentative (${m.attempts})` : 'En attente';
      case 'failed': return m.error_code ? `Échec : ${m.error_code}` : 'Échec';
      default: return 'Pas d’analyse';
    }
  }

  /** Pourquoi une réunion n'a pas de mesure de qualité. */
  protected evalMissingText(m: MeetingUsage): string {
    if (!m.has_corrige) return 'pas de corrigé';
    return m.status === 'done' ? 'non mesurée' : 'à la fin de l’analyse';
  }

  protected missingText(m: MeetingUsage): string {
    switch (m.status) {
      case 'failed': return 'Pas de chiffres pour une analyse en échec.';
      case null: return 'Pas encore d’analyse.';
      default: return 'Chiffres à la fin de l’analyse.';
    }
  }

  protected euroPerMillion(value: number): string {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 4 }).format(value);
  }

  /** « 19 décembre » pour une date ou un instant. */
  protected measured(at: string): string {
    const date = at.length === 10 ? new Date(`${at}T12:00:00Z`) : new Date(at);
    return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' }).format(date);
  }
}

function distinct(values: (string | null)[] | undefined): string {
  const unique = [...new Set((values ?? []).filter((v): v is string => v !== null))];
  return unique.length === 0 ? 'pas encore' : unique.join(', ');
}

