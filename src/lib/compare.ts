/**
 * Comparación entre años: totales por mes, acumulado y resumen anual de un conjunto de actividades.
 * Funciones puras sobre actividades ya filtradas por tipo.
 */
import { efficiencyFactor, isComparableRun, paceAtHr } from './efficiency';
import type { Activity } from './garmin/types';
import { sessionLoad, type HrParams } from './load';
import { isVo2Candidate, vo2FromRun } from './progression';

export const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

export interface MonthTotal {
  km: number;
  movingS: number;
  sessions: number;
}

/** 12 meses del año con km, tiempo y sesiones. */
export function monthlyTotals(activities: Activity[], year: number): MonthTotal[] {
  const out = Array.from({ length: 12 }, () => ({ km: 0, movingS: 0, sessions: 0 }));
  for (const a of activities) {
    if (Number(a.date.slice(0, 4)) !== year) continue;
    const m = out[Number(a.date.slice(5, 7)) - 1];
    m.km += a.distanceKm;
    m.movingS += a.movingS;
    m.sessions += 1;
  }
  return out;
}

/** Acumulado mes a mes; los meses futuros del año en curso quedan en null para no pintar una línea plana. */
export function cumulative(values: number[], lastMonth = 12): (number | null)[] {
  let acc = 0;
  return values.map((v, i) => {
    if (i >= lastMonth) return null;
    acc += v;
    return acc;
  });
}

export interface YearSummary {
  year: number;
  sessions: number;
  km: number;
  movingS: number;
  elevationGainM: number;
  /** FC media ponderada por tiempo */
  avgHr?: number;
  /** mes con más volumen (0–11) según la métrica principal */
  bestMonth?: number;
}

export function yearSummary(activities: Activity[], year: number, byDistance: boolean): YearSummary {
  const inYear = activities.filter((a) => Number(a.date.slice(0, 4)) === year);
  let hrW = 0;
  let hrT = 0;
  for (const a of inYear)
    if (a.avgHr) {
      hrW += a.avgHr * a.movingS;
      hrT += a.movingS;
    }
  const months = monthlyTotals(inYear, year);
  const metric = months.map((m) => (byDistance ? m.km : m.movingS));
  const max = Math.max(...metric);
  return {
    year,
    sessions: inYear.length,
    km: inYear.reduce((s, a) => s + a.distanceKm, 0),
    movingS: inYear.reduce((s, a) => s + a.movingS, 0),
    elevationGainM: inYear.reduce((s, a) => s + (a.elevationGainM ?? 0), 0),
    avgHr: hrT ? hrW / hrT : undefined,
    bestMonth: max > 0 ? metric.indexOf(max) : undefined,
  };
}

/** Totales desde el 1 de enero hasta el mismo día/mes (`mmdd` = "MM-DD") de cada año. */
export function yearToDate(activities: Activity[], year: number, mmdd: string): MonthTotal {
  const end = `${year}-${mmdd}`;
  const start = `${year}-01-01`;
  const sel = activities.filter((a) => a.date >= start && a.date <= end);
  return {
    km: sel.reduce((s, a) => s + a.distanceKm, 0),
    movingS: sel.reduce((s, a) => s + a.movingS, 0),
    sessions: sel.length,
  };
}

/** Diferencia en % entre dos volúmenes (undefined si la referencia es 0). */
export const pctVs = (cur: number, ref: number) => (ref > 0 ? ((cur - ref) / ref) * 100 : undefined);

export type VolumeDir = 'more' | 'same' | 'less';

/** "Más", "igual" (±1 %) o "menos" volumen que la referencia. Sin juicio: entrenar menos no es una alerta. */
export function volumeDir(pct: number): VolumeDir {
  if (Math.abs(pct) < 1) return 'same';
  return pct > 0 ? 'more' : 'less';
}

/** Los 365 días de un año como "MM-DD" (el 29 de febrero se cuenta con el 28, para comparar años). */
export const YEAR_DAYS: string[] = (() => {
  const out: string[] = [];
  for (let t = Date.UTC(2025, 0, 1); t < Date.UTC(2026, 0, 1); t += 86_400_000)
    out.push(new Date(t).toISOString().slice(5, 10));
  return out;
})();

/** "MM-DD" → índice 0–364 en YEAR_DAYS (el 29 de febrero, el del 28). */
export const dayIndex = (mmdd: string) => YEAR_DAYS.indexOf(mmdd === '02-29' ? '02-28' : mmdd);

/**
 * Acumulado día a día de un año con `value` por actividad (km, segundos o 1 por sesión). Con `untilMmdd` (el año en
 * curso), los días posteriores quedan en null para no pintar una línea plana hacia el futuro.
 */
export function dailyCumulative(
  activities: Activity[],
  year: number,
  value: (a: Activity) => number,
  untilMmdd?: string,
): (number | null)[] {
  const perDay = YEAR_DAYS.map(() => 0);
  for (const a of activities) {
    if (Number(a.date.slice(0, 4)) !== year) continue;
    const i = dayIndex(a.date.slice(5, 10));
    if (i >= 0) perDay[i] += value(a);
  }
  const last = untilMmdd ? dayIndex(untilMmdd) : YEAR_DAYS.length - 1;
  let acc = 0;
  return perDay.map((v, i) => {
    if (i > last) return null;
    acc += v;
    return Math.round(acc * 10) / 10;
  });
}

export interface MonthQuality {
  paceAtRefHr?: number;
  vo2?: number;
  load: number;
  comparableRuns: number;
}

/** Evolución mensual de calidad (ritmo a `refHr`, VO2máx estimado) y carga TRIMP en `year` para comparar estaciones. */
export function monthlyQuality(activities: Activity[], year: number, hr: HrParams, refHr?: number): MonthQuality[] {
  const buckets = Array.from({ length: 12 }, () => ({ efs: [] as number[], vo2s: [] as number[], load: 0 }));
  for (const a of activities) {
    if (Number(a.date.slice(0, 4)) !== year) continue;
    const b = buckets[Number(a.date.slice(5, 7)) - 1];
    b.load += sessionLoad(a, hr);
    if (isComparableRun(a)) {
      const ef = efficiencyFactor(a);
      if (ef !== undefined) b.efs.push(ef);
    }
    if (isVo2Candidate(a)) {
      const v = vo2FromRun(a, hr.maxHr, hr.restingHr);
      if (v !== undefined) b.vo2s.push(v);
    }
  }
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  return buckets.map((b) => ({
    load: b.load,
    comparableRuns: b.efs.length,
    paceAtRefHr: refHr && b.efs.length ? paceAtHr(mean(b.efs), refHr) : undefined,
    vo2: b.vo2s.length ? mean(b.vo2s) : undefined,
  }));
}
