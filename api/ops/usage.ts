// Ce que coûtent les analyses, calculé à partir de l'instantané du worker. Fonction pure.
import { EVAL_MEETINGS } from '../../shared/eval-meetings.ts';
import { DEFAULT_MODEL, MODELS, modelProfile, PRICES_CHECKED_ON, profileOf, type ReasoningEffort } from '../../shared/models.ts';
import type { OpsSnapshot, SnapshotJob } from '../../shared/ops-snapshot.ts';
import type { EvalScore, EvalSummary, Recording } from './sources.ts';

export type MeetingUsage = {
  id: string;
  org_id: string;
  status: SnapshotJob['status'] | null;
  stage: SnapshotJob['stage'];
  attempts: number;
  error_code: string | null;
  model: string | null;
  /** Le profil de la console : le modèle et son raisonnement. */
  profile: string | null;
  prompt_version: string | null;
  response_source: SnapshotJob['response_source'];
  tokens_in: number | null;
  tokens_out: number | null;
  /** Toute l'analyse, telle qu'elle a tourné ici. */
  analysis_ms: number | null;
  /** L'appel au modèle qui a produit la réponse : en direct, ou lors de l'enregistrement. */
  call_ms: number | null;
  duration_minutes: number;
  turns: number;
  /** Ce qu'a coûté l'appel qui a produit la réponse, qu'il date d'aujourd'hui ou de l'enregistrement. */
  cost_eur: number | null;
  /** Ce qui a été payé pendant ce lancement : seulement les appels faits en direct. */
  paid_eur: number;
  /** La réunion a un corrigé dans eval/attendu/ : sa qualité se mesure à la fin de l'analyse. */
  has_corrige: boolean;
  eval: EvalScore | null;
};

export type OrgUsage = { id: string; name: string; meetings: number; done: number; tokens_in: number; tokens_out: number; cost_eur: number };

/** Une ligne de la comparaison : un profil et une version du prompt, la dernière analyse de chaque réunion. */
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
  /** Additionnée sur les réunions qui ont un corrigé, comme le rapport de `npm run eval`. */
  eval: (EvalScore & { meetings: number }) | null;
};

export type ModelOption = {
  id: string;
  model: string;
  label: string;
  reasoning_effort: ReasoningEffort | null;
  preview: boolean;
  input_eur_per_million: number;
  output_eur_per_million: number;
  card: string;
  /** Sans clé, seul le modèle des réponses enregistrées peut servir. */
  available: boolean;
};

export type Usage = {
  worker: { written_at: string; source: OpsSnapshot['source'] } | null;
  /** Prix du modèle choisi, et d'où ils viennent. */
  prices: { model: string; input_eur_per_million: number; output_eur_per_million: number; url: string; checked_on: string };
  models: ModelOption[];
  current_model: string;
  relaunch_pending: boolean;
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
  runs: RunUsage[];
  /** La qualité des comptes rendus actuels, mesurée par le worker sur les réunions corrigées. */
  current_eval: (EvalScore & { meetings: number }) | null;
  /** Le dernier rapport de `npm run eval`. */
  eval: Omit<EvalSummary, 'meetings'> | null;
};

export type OperatorState = { currentModel: string; relaunchPending: boolean };

/** Le prix ne dépend que du modèle, pas du raisonnement : celui-ci se paie en tokens écrits. */
export function costEur(model: string | null, tokensIn: number | null, tokensOut: number | null): number | null {
  const price = MODELS.find((m) => m.model === model);
  if (price === undefined || tokensIn === null || tokensOut === null) return null;
  return (tokensIn * price.input_eur_per_million + tokensOut * price.output_eur_per_million) / 1_000_000;
}

const mean = (values: number[]) => (values.length === 0 ? null : Math.round(values.reduce((a, b) => a + b, 0) / values.length));
const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));

type Counts = { found: number; missed: number; extra: number; dues_ok: number; dues_total: number };

/** La mesure gardée sur le job par le worker, ou null pour une réunion sans corrigé. */
function jobCounts(job: SnapshotJob): Counts | null {
  const { eval_found: found, eval_missed: missed, eval_extra: extra, eval_dues_ok: duesOk, eval_dues_total: duesTotal } = job;
  if (found === null || missed === null || extra === null || duesOk === null || duesTotal === null) return null;
  return { found, missed, extra, dues_ok: duesOk, dues_total: duesTotal };
}

/** Précision et rappel en pour cent : on additionne avant de diviser. */
function score(counts: Counts[]): EvalScore | null {
  if (counts.length === 0) return null;
  const sum = (key: keyof Counts) => counts.reduce((n, c) => n + c[key], 0);
  const found = sum('found');
  return {
    precision: percent(found, found + sum('extra')),
    recall: percent(found, found + sum('missed')),
    dues_ok: sum('dues_ok'),
    dues_total: sum('dues_total'),
  };
}

/**
 * L'appel au modèle. La réponse enregistrée garde la durée du sien. Une réponse reprise (même
 * modèle, même raisonnement, même prompt, même réunion) garde celle de l'analyse qui l'a obtenue.
 */
function callMs(job: SnapshotJob, recordings: Map<string, Recording>, jobs: SnapshotJob[]): number | null {
  if (job.response_source === 'replay') return recordings.get(job.meeting_id)?.duration_ms ?? null;
  if (job.response_source === 'mistral') return job.call_ms;
  const origin = jobs.findLast((j) =>
    j.id < job.id && j.status === 'done' && j.meeting_id === job.meeting_id && j.model === job.model
    && j.reasoning_effort === job.reasoning_effort && j.prompt_version === job.prompt_version
    && (j.response_source === 'replay' || j.response_source === 'mistral'));
  return origin === undefined ? null : callMs(origin, recordings, jobs);
}

export function buildUsage(
  snapshot: OpsSnapshot | null,
  recordings: Map<string, Recording>,
  evaluation: EvalSummary | null,
  operator: OperatorState = { currentModel: DEFAULT_MODEL, relaunchPending: false },
): Usage {
  const live = snapshot?.source === 'mistral';
  const current = modelProfile(operator.currentModel) ?? modelProfile(DEFAULT_MODEL)!;
  const prices = {
    model: current.id, input_eur_per_million: current.input_eur_per_million,
    output_eur_per_million: current.output_eur_per_million, url: current.card, checked_on: PRICES_CHECKED_ON,
  };
  const { meetings: reportMeetings, ...reportTotals } = evaluation ?? { meetings: {} };
  const jobs = snapshot?.jobs ?? [];
  const meetings: MeetingUsage[] = [];
  const currentCounts: Counts[] = [];

  for (const meeting of snapshot?.meetings ?? []) {
    // La dernière analyse de la réunion : c'est elle qui a écrit le compte rendu, ou qui est en cours
    const job = jobs.filter((j) => j.meeting_id === meeting.id).at(-1);
    const done = job?.status === 'done';
    const cost = done ? costEur(job.model, job.tokens_in, job.tokens_out) : null;
    // La mesure du worker ; à défaut, le rapport de npm run eval s'il porte sur le même modèle et le même prompt
    const counts = done ? jobCounts(job) : null;
    if (counts !== null) currentCounts.push(counts);
    const report = (reportMeetings as Record<string, EvalScore>)[meeting.id];
    const sameAsReport = done && evaluation !== null && job.model === evaluation.model && job.prompt_version === evaluation.prompt_version;
    meetings.push({
      id: meeting.id,
      org_id: meeting.org_id,
      status: job?.status ?? null,
      stage: job?.stage ?? null,
      attempts: job?.attempts ?? 0,
      error_code: job?.error_code ?? null,
      model: job?.model ?? null,
      profile: job ? (profileOf(job.model, job.reasoning_effort)?.id ?? null) : null,
      prompt_version: job?.prompt_version ?? null,
      response_source: job?.response_source ?? null,
      tokens_in: done ? job.tokens_in : null,
      tokens_out: done ? job.tokens_out : null,
      analysis_ms: done ? job.duration_ms : null,
      call_ms: done ? callMs(job, recordings, jobs) : null,
      duration_minutes: meeting.duration_minutes,
      turns: meeting.turns,
      cost_eur: cost,
      paid_eur: done && job.response_source === 'mistral' ? (cost ?? 0) : 0,
      has_corrige: EVAL_MEETINGS.includes(meeting.id),
      eval: counts !== null ? score([counts]) : sameAsReport && report !== undefined ? report : null,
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
    models: MODELS.map((m) => ({
      id: m.id, model: m.model, label: m.label, reasoning_effort: m.reasoning_effort, preview: m.preview,
      input_eur_per_million: m.input_eur_per_million, output_eur_per_million: m.output_eur_per_million,
      card: m.card, available: live || m.id === DEFAULT_MODEL,
    })),
    current_model: current.id,
    relaunch_pending: operator.relaunchPending,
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
    runs: buildRuns(jobs, recordings),
    current_eval: withMeetings(currentCounts),
    eval: evaluation === null ? null : (reportTotals as Omit<EvalSummary, 'meetings'>),
  };
}

function withMeetings(counts: Counts[]): (EvalScore & { meetings: number }) | null {
  const total = score(counts);
  return total === null ? null : { ...total, meetings: counts.length };
}

/** Une ligne par profil et version du prompt, dans l'ordre où ils ont servi la première fois. */
function buildRuns(jobs: SnapshotJob[], recordings: Map<string, Recording>): RunUsage[] {
  const latest = new Map<string, Map<string, SnapshotJob>>();
  for (const job of jobs) {
    if (job.status !== 'done' || job.model === null || job.prompt_version === null) continue;
    const key = `${job.model}\u0000${job.reasoning_effort}\u0000${job.prompt_version}`;
    if (!latest.has(key)) latest.set(key, new Map());
    latest.get(key)!.set(job.meeting_id, job);
  }
  return [...latest.values()].map((byMeeting) => {
    const runJobs = [...byMeeting.values()];
    const first = runJobs[0]!;
    const total = (pick: (j: SnapshotJob) => number | null) => runJobs.reduce((n, j) => n + (pick(j) ?? 0), 0);
    const counts = runJobs.map(jobCounts).filter((c): c is Counts => c !== null);
    const profile = profileOf(first.model, first.reasoning_effort);
    return {
      // Un profil retiré du catalogue garde sa ligne, sous son nom d'API
      profile: profile?.id ?? `${first.model}:${first.reasoning_effort ?? 'défaut'}`,
      model: first.model!,
      label: profile?.label ?? first.model!,
      prompt_version: first.prompt_version!,
      analyses: runJobs.length,
      tokens_in: total((j) => j.tokens_in),
      tokens_out: total((j) => j.tokens_out),
      cost_eur: total((j) => costEur(j.model, j.tokens_in, j.tokens_out)),
      avg_call_ms: mean(runJobs.flatMap((j) => {
        const ms = callMs(j, recordings, jobs);
        return ms === null ? [] : [ms];
      })),
      eval: withMeetings(counts),
    };
  });
}
