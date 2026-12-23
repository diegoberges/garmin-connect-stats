import { addDays } from './dates';

/**
 * Rendimiento: "¿Estás mejorando?". Reúne en una lectura cuatro señales de progreso que la página ya calcula,
 * cada una frente a hace 6 semanas (o a tu histórico, en las marcas):
 *  - eficiencia (ritmo a tu FC habitual de rodaje): ±1 % se considera estable;
 *  - VO2máx estimado (media de 28 días): ±0,5 ml/kg/min estable (por debajo del ruido de la estimación);
 *  - marcas: cuántas de tus mejores marcas históricas son de los últimos 12 meses;
 *  - forma física (carga media de 42 días): ±5 % estable.
 * Cuentan para el veredicto la eficiencia y el VO2máx, y solo con rodajes suficientes y recientes (`runEvidence`).
 * Umbrales orientativos; el veredicto solo cuenta señales a favor y en contra, no las pondera.
 */
export const PROGRESS_THRESHOLDS = { efficiencyPct: 1, vo2: 0.5, fitnessPct: 5 } as const;

/** Rodajes mínimos en cada ventana de 6 semanas para decir si mejoras: con 1–3, un solo día cambia el signo. */
export const MIN_WINDOW_RUNS = 4;
/** Sin un rodaje en estas 4 semanas, la tendencia habla del pasado y no de hoy. */
export const STALE_AFTER_DAYS = 28;
export const TREND_WINDOW_DAYS = 42;

export interface RunEvidence {
  /** Rodajes en las 6 semanas que acaban en el último. */
  recent: number;
  /** Rodajes en las 6 semanas anteriores a esas. */
  previous: number;
  last?: string;
  /** `stale`: el último es de hace más de 4 semanas; `few`: menos de 4 en alguna ventana. */
  state: 'ok' | 'few' | 'stale';
}

/** ¿Hay rodajes para comparar dos ventanas de 6 semanas? Se ancla en el último rodaje, como la media de la gráfica. */
export function runEvidence(dates: string[], today: string): RunEvidence {
  const last = dates
    .filter((d) => d <= today)
    .toSorted((a, b) => a.localeCompare(b))
    .at(-1);
  if (!last) return { recent: 0, previous: 0, state: 'few' };
  const mid = addDays(last, -TREND_WINDOW_DAYS);
  const start = addDays(mid, -TREND_WINDOW_DAYS);
  const recent = dates.filter((d) => d > mid && d <= last).length;
  const previous = dates.filter((d) => d > start && d <= mid).length;
  let state: RunEvidence['state'] = 'ok';
  if (last < addDays(today, -STALE_AFTER_DAYS)) state = 'stale';
  else if (Math.min(recent, previous) < MIN_WINDOW_RUNS) state = 'few';
  return { recent, previous, last, state };
}

export type ProgressDir = 'better' | 'same' | 'worse';

/** Dirección de un cambio: dentro de ±umbral, estable. `higherIsBetter` false para lo que mejora al bajar. */
export function trendDir(
  change: number | undefined,
  threshold: number,
  higherIsBetter = true,
): ProgressDir | undefined {
  if (change === undefined || !Number.isFinite(change)) return undefined;
  if (Math.abs(change) < threshold) return 'same';
  return change > 0 === higherIsBetter ? 'better' : 'worse';
}

/** Cambio relativo en % (undefined si falta alguno o la base es 0). */
export function pctChange(now: number | undefined, before: number | undefined): number | undefined {
  if (now === undefined || before === undefined || before === 0) return undefined;
  return ((now - before) / before) * 100;
}

/** Marcas de los últimos 12 meses que igualan o superan la mejor histórica en su distancia. */
export function recordsThisYear(rows: { period?: { timeS: number }; best?: { timeS: number } }[]): {
  count: number;
  total: number;
} {
  const withBest = rows.filter((r) => r.best);
  const count = withBest.filter((r) => r.period && r.period.timeS <= r.best!.timeS).length;
  return { count, total: withBest.length };
}

export type ProgressVerdict = { title: string; tone: 'ok' | 'warn' | 'muted' };

/** Veredicto a partir de las direcciones disponibles (al menos 2); si faltan, dice por qué. */
export function progressVerdict(dirs: (ProgressDir | undefined)[], evidence?: RunEvidence['state']): ProgressVerdict {
  const known = dirs.filter((d): d is ProgressDir => d !== undefined);
  if (known.length < 2 && evidence === 'stale') return { title: 'Sin rodajes recientes para saberlo', tone: 'muted' };
  if (known.length < 2) return { title: 'Aún no hay datos para saberlo', tone: 'muted' };
  const better = known.filter((d) => d === 'better').length;
  const worse = known.filter((d) => d === 'worse').length;
  if (better >= 2 && worse === 0) return { title: 'Sí, estás mejorando', tone: 'ok' };
  if (worse >= 2 && better === 0) return { title: 'Vas a menos', tone: 'warn' };
  if (better === 1 && worse === 0) return { title: 'Tendencia positiva (1 señal a favor)', tone: 'muted' };
  if (worse === 1 && better === 0) return { title: 'Ligero retroceso (1 señal en contra)', tone: 'muted' };
  if (better === 0 && worse === 0) return { title: 'Estable: ni mejoras ni empeoras', tone: 'muted' };
  return { title: `Señales mixtas: ${better} a favor y ${worse} en contra`, tone: 'muted' };
}
