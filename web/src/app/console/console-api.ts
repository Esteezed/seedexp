import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

// Ce que l'API renvoie pour la console de l'opérateur (api/ops/usage.ts). Aucun contenu de réunion.

export type JobStatus = 'pending' | 'running' | 'done' | 'failed';
export type EvalScore = { precision: number; recall: number; dues_ok: number; dues_total: number };

export type MeetingUsage = {
  id: string;
  org_id: string;
  status: JobStatus | null;
  stage: 'analysis' | 'validation' | null;
  attempts: number;
  error_code: string | null;
  model: string | null;
  profile: string | null;
  prompt_version: string | null;
  response_source: 'mistral' | 'replay' | 'stored' | null;
  tokens_in: number | null;
  tokens_out: number | null;
  analysis_ms: number | null;
  call_ms: number | null;
  duration_minutes: number;
  turns: number;
  cost_eur: number | null;
  paid_eur: number;
  has_corrige: boolean;
  eval: EvalScore | null;
};

export type ModelOption = {
  id: string;
  model: string;
  label: string;
  reasoning_effort: 'none' | 'low' | 'medium' | 'high' | null;
  preview: boolean;
  input_eur_per_million: number;
  output_eur_per_million: number;
  card: string;
  available: boolean;
};

export type RunUsage = {
  profile: string;
  model: string;
  label: string;
  prompt_version: string;
  analyses: number;
  tokens_in: number;
  tokens_out: number;
  cost_eur: number;
  avg_call_ms: number | null;
  eval: (EvalScore & { meetings: number }) | null;
};

export type Usage = {
  worker: { written_at: string; source: 'mistral' | 'replay' } | null;
  prices: { model: string; input_eur_per_million: number; output_eur_per_million: number; url: string; checked_on: string };
  models: ModelOption[];
  current_model: string;
  relaunch_pending: boolean;
  runs: RunUsage[];
  totals: {
    meetings: number;
    pending: number;
    running: number;
    done: number;
    failed: number;
    attempts: number;
    tokens_in: number;
    tokens_out: number;
    cost_eur: number;
    paid_eur: number;
    avg_analysis_ms: number | null;
    avg_call_ms: number | null;
    meeting_minutes: number;
    cost_per_hour_eur: number | null;
  };
  orgs: { id: string; name: string; meetings: number; done: number; tokens_in: number; tokens_out: number; cost_eur: number }[];
  meetings: MeetingUsage[];
  current_eval: (EvalScore & { meetings: number }) | null;
  eval: (EvalScore & { report: string; measured_at: string; model: string; prompt_version: string }) | null;
};

@Injectable({ providedIn: 'root' })
export class ConsoleApi {
  readonly #http = inject(HttpClient);

  open() {
    return firstValueFrom(this.#http.post<{ operator: string }>('/api/ops/session', {}));
  }

  close() {
    return firstValueFrom(this.#http.delete<void>('/api/ops/session'));
  }

  usage() {
    return firstValueFrom(this.#http.get<Usage>('/api/ops/usage'));
  }

  chooseModel(model: string) {
    return firstValueFrom(this.#http.post<{ model: string }>('/api/ops/model', { model }));
  }

  relaunch() {
    return firstValueFrom(this.#http.post<{ requested: boolean }>('/api/ops/relaunch', {}));
  }
}
