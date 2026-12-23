/**
 * Líneas base personales: cada señal diaria se compara contigo mismo, no con valores absolutos.
 * Criterios (ver reports/Métricas de salud y rendimiento.md):
 *  - HRV: media de 7 días de ln(HRV nocturna) frente a una banda de 60 días (μ ± 0,75·σ).
 *    Protocolo de Plews/Altini; el multiplicador 0,75 está en el rango usado (0,5–1) y es heurístico.
 *  - FC en reposo y respiración: diferencia frente a la mediana de los 60 / 30 días previos.
 * Los umbrales de "fuera de rango" son heurísticos (no validados) y están aquí, en un solo sitio.
 */
import { addDays, weekStart } from './dates';
import type { Activity, DayHealth } from './garmin/types';

export const HRV_WINDOW = 60;
export const HRV_MIN_NIGHTS = 21;
export const HRV_CV_MIN_POINTS = 21;
export const HRV_SD_FACTOR = 0.75;
export const RHR_WINDOW = 60;
/** Umbral adaptativo de FC en reposo: entre 3 y 5 ppm según tu variabilidad personal (2 × DE robusta). */
export const RHR_MIN_ALERT_BPM = 3;
export const RHR_ALERT_BPM = 5;
export const RESP_WINDOW = 30;
export const RESP_ALERT_RPM = 1.5;
export const SLEEP_WINDOW = 60;
export const SLEEP_MIN_NIGHTS = 21;
/** Suelo de la DE del sueño (45 min, el mismo que la disposición): quien duerme muy regular no sale en ámbar por poco. */
export const SLEEP_RANGE_SD_FLOOR_S = 45 * 60;

const defined = (xs: (number | undefined)[]) => xs.filter((x): x is number => x !== undefined && Number.isFinite(x));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
export function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = xs.toSorted((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface HrvPoint {
  date: string;
  daily?: number;
  /** media geométrica de 7 días (exp de la media de ln) */
  avg7?: number;
  /** coeficiente de variación (%) de ln(VFC) en la ventana de 7 días */
  cv7?: number;
  /** mediana de cv7 en los 60 días previos */
  cvBase?: number;
  /** límite superior habitual de cv7 (media + 1 DE en 60 días previos) */
  cvHigh?: number;
  low?: number;
  high?: number;
  /** noches válidas en la ventana de la banda */
  nights: number;
}

/** Serie de HRV con su media de 7 días, su estabilidad (CV de ln) y la banda de los 60 días anteriores. */
export function hrvTrend(days: DayHealth[]): HrvPoint[] {
  const ln = days.map((d) => (d.hrvLastNight && d.hrvLastNight > 0 ? Math.log(d.hrvLastNight) : undefined));
  const points: HrvPoint[] = days.map((d, i) => {
    const week = defined(ln.slice(Math.max(0, i - 6), i + 1));
    const window = defined(ln.slice(Math.max(0, i - HRV_WINDOW), i));
    const weekMean = week.length >= 4 ? mean(week) : undefined;
    const point: HrvPoint = {
      date: d.date,
      daily: d.hrvLastNight,
      avg7: weekMean !== undefined ? Math.exp(weekMean) : undefined,
      cv7: weekMean !== undefined && weekMean > 0 ? (sd(week) / weekMean) * 100 : undefined,
      nights: window.length,
    };
    if (window.length >= HRV_MIN_NIGHTS) {
      const m = mean(window);
      const s = sd(window) * HRV_SD_FACTOR;
      point.low = Math.exp(m - s);
      point.high = Math.exp(m + s);
    }
    return point;
  });
  return points.map((p, i) => {
    const prevCvs = defined(points.slice(Math.max(0, i - HRV_WINDOW), i).map((q) => q.cv7));
    if (prevCvs.length < HRV_CV_MIN_POINTS) return p;
    return { ...p, cvBase: median(prevCvs), cvHigh: mean(prevCvs) + sd(prevCvs) };
  });
}

export interface HrvAdaptation {
  state: 'ok' | 'warn';
  label: string;
  detail: string;
  cvElevated: boolean;
}

/** Lectura combinada Media 7 d × CV 7 d de ln(VFC) según Plews / Altini / Flatt. */
export function hrvAdaptation(p: HrvPoint): HrvAdaptation | undefined {
  if (p.avg7 === undefined || p.low === undefined || p.high === undefined || p.cv7 === undefined) return undefined;
  const cvElevated = p.cvHigh !== undefined && p.cv7 > p.cvHigh;
  if (p.avg7 < p.low) {
    return cvElevated
      ? {
          state: 'warn',
          label: 'Fatiga acumulada o estrés',
          detail: 'Media 7 d por debajo de tu rango con alta variabilidad entre noches.',
          cvElevated: true,
        }
      : {
          state: 'warn',
          label: 'Baja sostenida · prioriza recuperar',
          detail: 'Media 7 d por debajo de tu rango; conviene bajar intensidad.',
          cvElevated: false,
        };
  }
  if (p.avg7 > p.high) {
    return cvElevated
      ? {
          state: 'warn',
          label: 'Alta e inestable · posible sobrecompensación',
          detail: 'VFC por encima de tu rango con oscilaciones fuertes entre noches.',
          cvElevated: true,
        }
      : {
          state: 'ok',
          label: 'Por encima de tu rango · estable',
          detail: 'VFC alta sin saltos bruscos; buena disponibilidad autonómica.',
          cvElevated: false,
        };
  }
  return cvElevated
    ? {
        state: 'warn',
        label: 'Inestable · variación diaria alta',
        detail: 'La media sigue en rango, pero la VFC oscila mucho de una noche a otra.',
        cvElevated: true,
      }
    : {
        state: 'ok',
        label: 'Estable · buena asimilación',
        detail: 'Media en tu rango y poca variación nocturna: asimilas bien la carga.',
        cvElevated: false,
      };
}

export interface DeltaPoint {
  date: string;
  value?: number;
  /** mediana de la ventana anterior (sin incluir el día) */
  base?: number;
  delta?: number;
  /** umbral adaptativo calculado con la variabilidad previa */
  threshold?: number;
}

/** Umbral adaptativo de FC en reposo: max(3, min(5, 2 × DE robusta vía MAD)) en ppm. */
export function rhrAlertThreshold(prev: number[], base: number): number {
  const mad = median(prev.map((x) => Math.abs(x - base))) ?? 0;
  const sigma = 1.4826 * mad;
  return Math.min(RHR_ALERT_BPM, Math.max(RHR_MIN_ALERT_BPM, Math.round(2 * sigma * 10) / 10));
}

/** Serie diaria de FC en reposo frente a la mediana de 60 días y con umbral adaptativo por variabilidad. */
export function rhrTrend(days: DayHealth[]): DeltaPoint[] {
  const vals = days.map((d) => d.restingHr);
  return days.map((d, i) => {
    const prev = defined(vals.slice(Math.max(0, i - RHR_WINDOW), i));
    const base = prev.length >= Math.ceil(RHR_WINDOW / 3) ? median(prev) : undefined;
    const value = vals[i];
    return {
      date: d.date,
      value,
      base,
      delta: value !== undefined && base !== undefined ? value - base : undefined,
      threshold: base !== undefined ? rhrAlertThreshold(prev, base) : undefined,
    };
  });
}

/** Valor del día frente a la mediana de los `window` días anteriores (mín. 1/3 de la ventana con datos). */
export function deltaTrend(
  days: DayHealth[],
  pick: (d: DayHealth) => number | undefined,
  window: number,
): DeltaPoint[] {
  const vals = days.map(pick);
  return days.map((d, i) => {
    const prev = defined(vals.slice(Math.max(0, i - window), i));
    const base = prev.length >= Math.ceil(window / 3) ? median(prev) : undefined;
    const value = vals[i];
    return { date: d.date, value, base, delta: value !== undefined && base !== undefined ? value - base : undefined };
  });
}

export type SignalState = 'ok' | 'warn' | 'high' | 'calibrating' | 'nodata';
export interface Signal {
  key: 'hrv' | 'rhr' | 'resp' | 'sleep';
  label: string;
  state: SignalState;
  value: string;
  detail: string;
}
export type DayState = 'normal' | 'attention' | 'alert' | 'calibrating';

/** Último elemento con valor (la noche de hoy puede no haberse sincronizado aún). */
const lastWith = <T>(xs: T[], has: (x: T) => boolean) => xs.findLast(has);

type Fmt = { ms: (v: number) => string; hm: (s: number) => string };

/** Signo de una diferencia, con "±" para el cero. */
function signOf(v: number): string {
  if (v > 0) return '+';
  if (v < 0) return '−';
  return '±';
}

function hrvSignal(days: DayHealth[], fmt: Fmt): Signal {
  const base = { key: 'hrv', label: 'VFC (7 días)' } as const;
  const hrv = lastWith(hrvTrend(days), (p) => p.avg7 !== undefined);
  if (!hrv) return { ...base, state: 'nodata', value: '—', detail: 'Sin datos de VFC nocturna' };
  const value = fmt.ms(hrv.avg7!);
  if (hrv.low === undefined || hrv.high === undefined) {
    return {
      ...base,
      state: 'calibrating',
      value,
      detail: `Calibrando tu rango (${hrv.nights}/${HRV_MIN_NIGHTS} noches)`,
    };
  }
  const adapt = hrvAdaptation(hrv);
  // El CV en cifras está en Recuperación; aquí solo se dice si llama la atención
  const cvPart = adapt?.cvElevated ? ' · muy variable estos días' : '';
  const range = `rango ${Math.round(hrv.low)}–${fmt.ms(hrv.high)}`;
  if (hrv.avg7! < hrv.low) return { ...base, state: 'warn', value, detail: `Por debajo de tu ${range}${cvPart}` };
  if (hrv.avg7! > hrv.high) return { ...base, state: 'high', value, detail: `Por encima de tu ${range}${cvPart}` };
  return { ...base, state: 'ok', value, detail: `Dentro de tu ${range}${cvPart}` };
}

function restingHrSignal(days: DayHealth[]): Signal {
  const base = { key: 'rhr', label: 'FC en reposo' } as const;
  const rhr = lastWith(rhrTrend(days), (p) => p.delta !== undefined);
  if (!rhr) return { ...base, state: 'nodata', value: '—', detail: 'Sin línea base todavía' };
  const delta = rhr.delta!;
  const threshold = rhr.threshold ?? RHR_ALERT_BPM;
  const thText = (Math.round(threshold * 10) / 10).toLocaleString('es-ES');
  const alertText = delta >= threshold ? `; avisa desde +${thText}` : '';
  return {
    ...base,
    state: delta >= threshold ? 'warn' : 'ok',
    value: `${Math.round(rhr.value!)} ppm`,
    detail: `${signOf(delta)}${Math.abs(Math.round(delta))} ppm frente a tu habitual (${Math.round(rhr.base!)}${alertText})`,
  };
}

function respirationSignal(days: DayHealth[]): Signal | undefined {
  const resp = lastWith(
    deltaTrend(days, (d) => d.sleepRespiration, RESP_WINDOW),
    (p) => p.delta !== undefined,
  );
  if (!resp) return undefined;
  const d = Math.round(resp.delta! * 10) / 10;
  const val1 = (Math.round(resp.value! * 10) / 10).toLocaleString('es-ES');
  return {
    key: 'resp',
    label: 'Respiración nocturna',
    state: resp.delta! >= RESP_ALERT_RPM ? 'warn' : 'ok',
    value: `${val1} rpm`,
    detail: `${signOf(d)}${Math.abs(d).toLocaleString('es-ES')} rpm frente a tu habitual`,
  };
}

export interface SleepRange {
  /** segundos */
  low: number;
  high: number;
}

/** Lo que sueles dormir: media ± 1 DE (mín. 45 min) de los 60 días anteriores a `date`, con 21 noches o más. */
export function sleepRange(days: DayHealth[], date: string): SleepRange | undefined {
  const from = addDays(date, -SLEEP_WINDOW);
  const base = defined(days.filter((d) => d.date >= from && d.date < date).map((d) => d.sleepS));
  if (base.length < SLEEP_MIN_NIGHTS) return undefined;
  const spread = Math.max(sd(base), SLEEP_RANGE_SD_FLOOR_S);
  return { low: mean(base) - spread, high: mean(base) + spread };
}

/** 0–1 señales fuera de rango: normal; 2: atención; ≥3: alerta. Con menos de 2 señales útiles, calibrando. */
function dayState(signals: Signal[]): DayState {
  const usable = signals.filter((s) => s.state === 'ok' || s.state === 'warn' || s.state === 'high').length;
  if (usable < 2) return 'calibrating';
  const warns = signals.filter((s) => s.state === 'warn').length;
  if (warns >= 3) return 'alert';
  if (warns === 2) return 'attention';
  return 'normal';
}

/**
 * Estado de hoy a partir de cuántas señales se salen de su rango: 0–1 normal, 2 atención, ≥3 alerta.
 * La HRV por encima del rango se muestra pero no suma (puede ser buena o reflejar sobrecarga).
 */
export function todayStatus(days: DayHealth[], fmt: Fmt) {
  const signals = [hrvSignal(days, fmt), restingHrSignal(days), respirationSignal(days)].filter(
    (x): x is Signal => x !== undefined,
  );
  return { state: dayState(signals), warns: signals.filter((x) => x.state === 'warn').length, signals };
}

export interface WeekIntensity {
  week: string;
  moderate: number;
  /** vigorosos ya multiplicados ×2, como los cuenta Garmin y la OMS */
  vigorousX2: number;
  total: number;
}

/**
 * Zonas de FC (1–5, las de Garmin) que cuentan como minutos moderados y vigorosos al calcularlos desde las
 * actividades. Con las zonas por defecto (% FC máx.) Z2–Z3 ≈ 60–80 % y Z4–Z5 ≥ 80 %, cerca de los cortes del
 * ACSM (moderado 64–76 %, vigoroso ≥ 77 %). Orientativo.
 */
export const INTENSITY_ZONES = { moderate: [2, 3], vigorous: [4, 5] } as const;

/** Minutos moderados y vigorosos de una actividad según su tiempo en cada zona de FC. */
export function activityIntensity(hrZonesS: number[]): { moderate: number; vigorous: number } {
  const sum = (zones: readonly number[]) => zones.reduce((t, z) => t + (hrZonesS[z - 1] ?? 0), 0) / 60;
  return { moderate: sum(INTENSITY_ZONES.moderate), vigorous: sum(INTENSITY_ZONES.vigorous) };
}

/**
 * Minutos de intensidad por semana (lunes–domingo) para las `weeks` semanas que terminan en la de `today`.
 * La API de Garmin devuelve a menudo 0 en el resumen diario aunque haya entrenos; por eso, cada día se toma
 * lo mayor entre el dato de Garmin y lo calculado con las zonas de FC de las actividades de ese día.
 */
export function weeklyIntensity(
  days: DayHealth[],
  weeks: number,
  today: string,
  activities: Pick<Activity, 'date' | 'hrZonesS'>[] = [],
): WeekIntensity[] {
  const current = weekStart(today);
  const out: WeekIntensity[] = [];
  for (let i = weeks - 1; i >= 0; i--)
    out.push({ week: addDays(current, -7 * i), moderate: 0, vigorousX2: 0, total: 0 });
  const byWeek = new Map(out.map((w) => [w.week, w]));

  const fromActs = new Map<string, { moderate: number; vigorous: number }>();
  for (const a of activities) {
    const acc = fromActs.get(a.date) ?? { moderate: 0, vigorous: 0 };
    const m = activityIntensity(a.hrZonesS);
    acc.moderate += m.moderate;
    acc.vigorous += m.vigorous;
    fromActs.set(a.date, acc);
  }
  const dates = new Set([...days.map((d) => d.date), ...fromActs.keys()]);
  const garmin = new Map(days.map((d) => [d.date, d]));
  for (const date of dates) {
    const w = byWeek.get(weekStart(date));
    if (!w) continue;
    const g = garmin.get(date);
    const act = fromActs.get(date);
    w.moderate += Math.round(Math.max(g?.intensityModerate ?? 0, act?.moderate ?? 0));
    w.vigorousX2 += 2 * Math.round(Math.max(g?.intensityVigorous ?? 0, act?.vigorous ?? 0));
  }
  for (const w of out) w.total = w.moderate + w.vigorousX2;
  return out;
}

/** Meta de pasos por edad (Paluch 2022: el beneficio se aplana en 8.000–10.000 < 60 años y 6.000–8.000 ≥ 60). */
export const stepTarget = (age?: number) => (age !== undefined && age >= 60 ? 7000 : 8000);
