// Ce que coûtent les analyses, calculé à partir de l'instantané du worker. Fonction pure.
import type { OpsSnapshot, SnapshotJob } from '../../shared/ops-snapshot.ts';
import type { EvalScore, EvalSummary, Recording } from './sources.ts';

/**
 * Prix de Mistral, en euros par million de tokens. Relevés sur la fiche du modèle, dans la
 * documentation officielle. À revoir quand le modèle ou ses prix changent.
 */
export const PRICES = {
  'mistral-small-2603': { input: 0.1275, output: 0.51 },
} as const satisfies Record<string, { input: number; output: number }>;
export const PRICES_SOURCE = {
  url: 'https://docs.mistral.ai/models/model-cards/mistral-small-4-0-26-03',
  checked_on: '2026-12-20',
};

export type MeetingUsage = {
  id: string;
  org_id: string;
  status: SnapshotJob['status'] | null;
  stage: SnapshotJob['stage'];
  attempts: number;
  error_code: string | null;
  model: string | null;
  prompt_version: string | null;
  response_source: SnapshotJob['response_source'];
  tokens_in: number | null;
  tokens_out: number | null;
  /** Toute l'analyse, telle qu'elle a tourné ici. */
  analysis_ms: number | null;
  /** L'appel à Mistral qui a produit la réponse enregistrée, quand elle est relue. */
  call_ms: number | null;
  duration_minutes: number;
  turns: number;
  /** Ce qu'a coûté l'appel qui a produit la réponse, qu'il date d'aujourd'hui ou de l'enregistrement. */
  cost_eur: number | null;
  /** Ce qui a été payé pendant ce lancement : seulement les appels faits en direct. */
  paid_eur: number;
  eval: EvalScore | null;
};

export type OrgUsage = { id: string; name: string; meetings: number; done: number; tokens_in: number; tokens_out: number; cost_eur: number };

export type Usage = {
  worker: { written_at: string; source: OpsSnapshot['source'] } | null;
  prices: { model: string; input_eur_per_million: number; output_eur_per_million: number; url: string; checked_on: string };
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
  orgs: OrgUsage[];
  meetings: MeetingUsage[];
  eval: Omit<EvalSummary, 'meetings'> | null;
};

const MODEL = 'mistral-small-2603';

export function costEur(model: string | null, tokensIn: number | null, tokensOut: number | null): number | null {
  const price = model === null ? undefined : (PRICES as Record<string, { input: number; output: number }>)[model];
  if (price === undefined || tokensIn === null || tokensOut === null) return null;
  return (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
}

const mean = (values: number[]) => (values.length === 0 ? null : Math.round(values.reduce((a, b) => a + b, 0) / values.length));

export function buildUsage(snapshot: OpsSnapshot | null, recordings: Map<string, Recording>, evaluation: EvalSummary | null): Usage {
  const price = PRICES[MODEL];
  const prices = { model: MODEL, input_eur_per_million: price.input, output_eur_per_million: price.output, ...PRICES_SOURCE };
  const { meetings: evalMeetings, ...evalTotals } = evaluation ?? { meetings: {} };
  const meetings: MeetingUsage[] = [];

  for (const meeting of snapshot?.meetings ?? []) {
    // La dernière analyse de la réunion : c'est elle qui a écrit le compte rendu, ou qui est en cours
    const job = snapshot!.jobs.filter((j) => j.meeting_id === meeting.id).at(-1);
    const done = job?.status === 'done';
    const cost = done ? costEur(job.model, job.tokens_in, job.tokens_out) : null;
    const recording = job?.response_source === 'replay' ? recordings.get(meeting.id) : undefined;
    meetings.push({
      id: meeting.id,
      org_id: meeting.org_id,
      status: job?.status ?? null,
      stage: job?.stage ?? null,
      attempts: job?.attempts ?? 0,
      error_code: job?.error_code ?? null,
      model: job?.model ?? null,
      prompt_version: job?.prompt_version ?? null,
      response_source: job?.response_source ?? null,
      tokens_in: done ? job.tokens_in : null,
      tokens_out: done ? job.tokens_out : null,
      analysis_ms: done ? job.duration_ms : null,
      call_ms: recording?.duration_ms ?? null,
      duration_minutes: meeting.duration_minutes,
      turns: meeting.turns,
      cost_eur: cost,
      paid_eur: done && job.response_source === 'mistral' ? (cost ?? 0) : 0,
      eval: (evalMeetings as Record<string, EvalScore>)[meeting.id] ?? null,
    });
  }

  const finished = meetings.filter((m) => m.status === 'done');
  const sum = (rows: MeetingUsage[], pick: (m: MeetingUsage) => number | null) => rows.reduce((a, m) => a + (pick(m) ?? 0), 0);
  const cost = sum(finished, (m) => m.cost_eur);
  const minutes = sum(finished, (m) => m.duration_minutes);
  const count = (status: SnapshotJob['status']) => meetings.filter((m) => m.status === status).length;

  return {
    worker: snapshot === null ? null : { written_at: snapshot.written_at, source: snapshot.source },
    prices,
    totals: {
      meetings: meetings.length,
      pending: count('pending'),
      running: count('running'),
      done: finished.length,
      failed: count('failed'),
      attempts: sum(meetings, (m) => m.attempts),
      tokens_in: sum(finished, (m) => m.tokens_in),
      tokens_out: sum(finished, (m) => m.tokens_out),
      cost_eur: cost,
      paid_eur: sum(meetings, (m) => m.paid_eur),
      avg_analysis_ms: mean(finished.flatMap((m) => (m.analysis_ms === null ? [] : [m.analysis_ms]))),
      avg_call_ms: mean(finished.flatMap((m) => (m.call_ms === null ? [] : [m.call_ms]))),
      meeting_minutes: minutes,
      cost_per_hour_eur: minutes === 0 ? null : (cost / minutes) * 60,
    },
    orgs: (snapshot?.orgs ?? []).map((org) => {
      const rows = meetings.filter((m) => m.org_id === org.id);
      const ended = rows.filter((m) => m.status === 'done');
      return {
        id: org.id,
        name: org.name,
        meetings: rows.length,
        done: ended.length,
        tokens_in: sum(ended, (m) => m.tokens_in),
        tokens_out: sum(ended, (m) => m.tokens_out),
        cost_eur: sum(ended, (m) => m.cost_eur),
      };
    }),
    meetings,
    eval: evaluation === null ? null : (evalTotals as Omit<EvalSummary, 'meetings'>),
  };
}
