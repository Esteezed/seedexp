// Logs structurés, une ligne JSON par événement.
// Règle 10 : aucun contenu de réunion dans les logs, messages d'erreur compris.
// Les champs sont fixés par le type : identifiants, durées, compteurs et codes. Pas de texte libre.

export type LogFields = {
  /** Code fixe de l'événement, écrit dans le code, jamais construit à partir d'une donnée. */
  event: string;
  meeting_id?: string;
  job_id?: number;
  org_id?: string;
  duration_ms?: number;
  count?: number;
  turns?: number;
  tokens_in?: number;
  tokens_out?: number;
  status?: number;
  /** Code d'erreur : SQLSTATE, code interne ou nom de l'erreur. Jamais son message. */
  code?: string;
};

type Level = 'info' | 'warn' | 'error';
type Sink = (line: string) => void;

const defaultSink: Sink = (line) => process.stdout.write(line + '\n');
let sink: Sink = defaultSink;

/** Pour les tests : capter les lignes écrites. null rétablit la sortie standard. */
export function setLogSink(fn: Sink | null): void {
  sink = fn ?? defaultSink;
}

function write(level: Level, fields: LogFields): void {
  sink(JSON.stringify({ time: new Date().toISOString(), level, ...fields }));
}

export const log = {
  info: (fields: LogFields) => write('info', fields),
  warn: (fields: LogFields) => write('warn', fields),
  error: (fields: LogFields) => write('error', fields),
};

/** Code d'une erreur, sans jamais son message ni son détail (qui peuvent recopier des données). */
export function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(code)) return code;
    if (typeof name === 'string' && /^[A-Za-z]{1,64}$/.test(name)) return name;
  }
  return 'inconnu';
}
