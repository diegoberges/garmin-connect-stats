/**
 * Progresión (fase 3 del informe del dashboard):
 *  - VO2máx estimado por sesión: el coste de oxígeno del ritmo (fórmula de Daniels, usando GAP si está
 *    disponible) convertido con Swain & Leutholtz (1997: %VO2R ≈ %HRR usando FC en reposo y máxima) o, sin FC
 *    en reposo, Swain (1994). Solo en carreras continuas de asfalto/cinta con poco desnivel, sin sesiones
 *    anaeróbicas/series ni FC muy baja o muy alta. Es una estimación ruidosa: se usa su media móvil de 28 días.
 *  - Pronósticos a lo largo del tiempo: el VO2máx estimado de cada semana (media de 28 días) usado como VDOT.
 *    Se mueve con la forma; con la mejor marca de 90 días salía plano durante meses.
 *  - Competiciones: VDOT de la carrera (con el tiempo total) frente al VO2máx estimado de ese momento.
 */
import { addDays, weekStart } from './dates';
import { predictTime, vdot } from './efficiency';
import type { Activity } from './garmin/types';
import { raceTime } from './races';

const ROAD = /^(running|treadmill_running|street_running|track_running|indoor_running)$/;
const VO2_REST = 3.5;
/** Días máximos de antigüedad de una estimación de VO2máx para considerarla vigente. */
export const VO2_MAX_STALE_DAYS = 28;

/** Carreras en las que la estimación por FC tiene sentido (excluye trail y sesiones anaeróbicas/series). */
export function isVo2Candidate(a: Activity): boolean {
  if (!ROAD.test(a.typeKey) || !a.avgHr) return false;
  if (a.distanceKm < 3 || a.movingS < 20 * 60 || a.movingS > 150 * 60) return false;
  if (a.trainingEffectLabel && /ANAEROBIC|SPEED|SPRINT/i.test(a.trainingEffectLabel)) return false;
  if (a.anaerobicTE !== undefined && a.anaerobicTE >= 2.5) return false;
  return (a.elevationGainM ?? 0) / a.distanceKm <= 15;
}

/** Coste de oxígeno (ml/kg/min) de correr a `v` m/min (Daniels/Gilbert). */
export const vo2AtSpeed = (v: number) => -4.6 + 0.182258 * v + 0.000104 * v * v;

/**
 * VO2máx estimado de una sesión con Swain & Leutholtz (%HRR = %VO2R cuando hay FC en reposo) o Swain (%FCmáx).
 * Usa el ritmo ajustado por pendiente de Garmin si existe; undefined si la FC queda fuera del rango útil.
 */
export function vo2FromRun(
  a: Pick<Activity, 'distanceKm' | 'movingS' | 'avgHr' | 'avgGapSpeedMs'>,
  maxHr: number,
  restingHr?: number,
): number | undefined {
  if (!a.avgHr || a.movingS <= 0 || a.distanceKm <= 0 || maxHr <= 0) return undefined;
  const vMin = a.avgGapSpeedMs && a.avgGapSpeedMs > 0 ? a.avgGapSpeedMs * 60 : (a.distanceKm * 1000) / (a.movingS / 60);
  const vo2 = vo2AtSpeed(vMin);
  if (restingHr !== undefined && restingHr > 0 && maxHr > restingHr) {
    const hrr = (a.avgHr - restingHr) / (maxHr - restingHr);
    if (hrr < 0.55 || hrr > 0.92 || vo2 <= VO2_REST) return undefined;
    return VO2_REST + (vo2 - VO2_REST) / hrr;
  }
  const pctHr = a.avgHr / maxHr;
  if (pctHr < 0.65 || pctHr > 0.95) return undefined;
  const pctVo2 = (pctHr - 0.37) / 0.64;
  return vo2 / pctVo2;
}

export interface Vo2EstimatePoint {
  date: string;
  id: number;
  value: number;
  /** media de las estimaciones de los 28 días previos (incluida esta), con al menos 2 */
  avg28?: number;
}

export function vo2Trend(runs: Activity[], maxHr: number, restingHr?: number): Vo2EstimatePoint[] {
  const pts = runs
    .filter(isVo2Candidate)
    .map((a) => ({ date: a.date, id: a.id, value: vo2FromRun(a, maxHr, restingHr) }))
    .filter((p): p is { date: string; id: number; value: number } => p.value !== undefined)
    .sort((a, b) => a.date.localeCompare(b.date));
  return pts.map((p) => {
    const from = addDays(p.date, -27);
    const win = pts.filter((q) => q.date >= from && q.date <= p.date);
    return { ...p, avg28: win.length >= 2 ? win.reduce((s, q) => s + q.value, 0) / win.length : undefined };
  });
}

/** Último valor de la media móvil en o antes de `date` (con opción de excluir el mismo día y caducidad). */
export function vo2At(
  trend: Vo2EstimatePoint[],
  date: string,
  opts?: { strictBefore?: boolean; maxAgeDays?: number },
): number | undefined {
  const last = trend.findLast((p) => (opts?.strictBefore ? p.date < date : p.date <= date) && p.avg28 !== undefined);
  if (!last) return undefined;
  if (opts?.maxAgeDays !== undefined && last.date < addDays(date, -opts.maxAgeDays)) return undefined;
  return last.avg28;
}

export interface PredictionPoint {
  week: string;
  vdot?: number;
  /** segundos */
  t10k?: number;
  tHalf?: number;
}

/** Mejores marcas a considerar: las de 5 km o más (las cortas sobrestiman la resistencia). */
const PREDICT_FROM = [5000, 10000, 21098, 42195] as const;

/** Mayor VDOT de las mejores marcas (≥ 5 km) de las carreras entre dos fechas. */
export function bestVdot(runs: Activity[], from: string, to: string): number | undefined {
  let best: number | undefined;
  for (const r of runs) {
    if (r.date < from || r.date > to) continue;
    for (const d of PREDICT_FROM) {
      const t = r.bestEfforts[d];
      if (t && t > 0) best = Math.max(best ?? 0, vdot(d, t));
    }
  }
  return best;
}

/**
 * Pronóstico de 10K y media semana a semana: el VO2máx estimado al final de cada semana (media móvil de
 * 28 días de `vo2Trend`) tomado como VDOT. Si la última estimación tiene más de 28 días, no hay pronóstico:
 * sin carreras recientes no sabemos cómo estás.
 */
export function predictionTrend(trend: Vo2EstimatePoint[], weeks: number, today: string): PredictionPoint[] {
  const current = weekStart(today);
  const out: PredictionPoint[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const week = addDays(current, -7 * i);
    const end = i === 0 ? today : addDays(week, 6);
    const last = trend.findLast((p) => p.date <= end && p.avg28 !== undefined);
    const value = last && last.date >= addDays(end, -27) ? last.avg28 : undefined;
    out.push(
      value === undefined
        ? { week }
        : { week, vdot: value, t10k: predictTime(value, 10000), tHalf: predictTime(value, 21097.5) },
    );
  }
  return out;
}

export interface RaceAnalysis {
  /** VDOT que da la marca de la carrera */
  raceVdot?: number;
  /** VO2máx estimado (media de 28 días) de ese momento */
  shape?: number;
  /** raceVdot − shape: positivo = rendiste por encima de lo que indicaba tu forma */
  diff?: number;
}

export function analyzeRace(race: Activity, trend: Vo2EstimatePoint[]): RaceAnalysis {
  const t = raceTime(race);
  // En trail o ultra la marca depende del terreno: el VDOT no es comparable
  const isRun = /run/.test(race.typeKey) && !/trail|ultra/.test(race.typeKey);
  const raceVdot = isRun && race.distanceKm >= 3 && t > 0 ? vdot(race.distanceKm * 1000, t) : undefined;
  const shape = vo2At(trend, race.date, { strictBefore: true, maxAgeDays: VO2_MAX_STALE_DAYS });
  return { raceVdot, shape, diff: raceVdot !== undefined && shape !== undefined ? raceVdot - shape : undefined };
}

/** Carreras con comparación necesarias para calibrar la diferencia habitual entre tus marcas y tu estimado. */
export const FORM_OFFSET_MIN_RACES = 3;

/**
 * Diferencia habitual entre el VDOT de tus carreras y tu VO2máx estimado (mediana). El estimado por FC (Swain) suele
 * salir por encima del VDOT de las marcas, así que sin descontarla casi todas las carreras salían «por debajo de tu
 * forma». Con menos de FORM_OFFSET_MIN_RACES carreras no se calibra (0).
 */
export function formOffset(diffs: number[]): number {
  if (diffs.length < FORM_OFFSET_MIN_RACES) return 0;
  const s = diffs.toSorted((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Cada carrera frente a tu forma, descontando la diferencia habitual (`formOffset`). */
export function calibrateRaces<K>(analyses: Map<K, RaceAnalysis>): { offset: number; analyses: Map<K, RaceAnalysis> } {
  const diffs = [...analyses.values()].map((a) => a.diff).filter((d): d is number => d !== undefined);
  const offset = formOffset(diffs);
  const out = new Map<K, RaceAnalysis>();
  for (const [k, a] of analyses) out.set(k, a.diff === undefined ? a : { ...a, diff: a.diff - offset });
  return { offset, analyses: out };
}

/** Margen de VDOT para decir "en línea con tu forma" (por debajo, la diferencia está dentro del ruido). */
export const FORM_MARGIN = 1;

export type FormVerdict = { dir: 'above' | 'inline' | 'below'; arrow: string; text: string };

/** La carrera frente a tu forma, en palabras: "por encima", "en línea" o "por debajo" (±1 de VDOT). */
export function formVerdict(diff: number): FormVerdict {
  if (diff >= FORM_MARGIN) return { dir: 'above', arrow: '↑', text: 'por encima de tu forma' };
  if (diff <= -FORM_MARGIN) return { dir: 'below', arrow: '↓', text: 'por debajo de tu forma' };
  return { dir: 'inline', arrow: '≈', text: 'en línea con tu forma' };
}

/**
 * Eje Y de la gráfica de VO2máx centrado en lo que se lee: el de Garmin, su margen y la media estimada (`core`)
 * más el 80 % central de las estimaciones de cada carrera (`spread`), que son muy ruidosas. Así una carrera
 * suelta no aplasta el resto; las que quedan fuera siguen en la tabla. Extremos en múltiplos de `step`.
 */
export function vo2AxisRange(
  core: number[],
  spread: number[],
  step = 2,
): { min: number; max: number; ticks: number } | undefined {
  const sorted = spread.filter(Number.isFinite).toSorted((a, b) => a - b);
  const q = (p: number) => sorted[Math.round(p * (sorted.length - 1))];
  const values = [...core.filter(Number.isFinite), ...(sorted.length ? [q(0.1), q(0.9)] : [])];
  if (!values.length) return undefined;
  let min = Math.floor((Math.min(...values) - 0.5) / step) * step;
  let max = Math.ceil((Math.max(...values) + 0.5) / step) * step;
  // Al menos 3 intervalos, para que un VO2máx estable no parezca una gran subida
  while ((max - min) / step < 3) {
    min -= step;
    max += step;
  }
  return { min, max, ticks: (max - min) / step };
}
