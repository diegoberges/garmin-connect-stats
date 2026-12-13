/**
 * Estado de forma de hoy: frescura, forma física y fatiga, y los indicadores de carga que piden atención
 * (ratio agudo:crónico, rampa, monotonía y subida de la carga semanal). Se pinta en Salud (tarjeta
 * «Estado de forma · hoy») y alimenta la disposición y «¿Estás mejorando?» de Rendimiento, siempre con
 * todas las actividades y la ventana fija de `todayModel`: no cambia con el periodo ni con el filtro de carga.
 */
import type { Activity } from './garmin/types';
import {
  type AcwrZone,
  acwr,
  acwrZone,
  formZone,
  type FormZone,
  type HrParams,
  MONOTONY_HIGH,
  monotonyStrain,
  type PmcPoint,
  RAMP_ALERT,
  RAMP_WATCH,
  rampRate,
  todayModel,
  WEEKLY_SPIKE_PCT,
  weeklyChange,
  weeklyLoad,
  type WeekLoad,
} from './load';
import { int, km } from './format';
import { pctChange } from './progress';

export interface FormStatus {
  /** Serie diaria del modelo de hoy (365 días más el calentamiento) */
  points: PmcPoint[];
  now?: PmcPoint;
  /** Zona de la frescura; sin ella, el modelo aún está calibrando */
  zone?: { zone: FormZone; label: string; text: string };
  /** Cambio de la forma física en 7 días (puntos) */
  fitnessChange7?: number;
  /** Cambio de la forma física frente a hace 6 semanas (%, redondeado), el mismo de «¿Estás mejorando?» */
  fitnessChange42Pct?: number;
  /** Forma física de hace 6 semanas */
  fitnessBefore42?: number;
  ratio?: number;
  ratioZone?: { zone: AcwrZone; label: string };
  ramp?: number;
  mono?: { monotony: number; strain: number; total: number };
  weekly?: { last: WeekLoad; avg4: number; pct?: number };
  /** La última semana completa sube más de WEEKLY_SPIKE_PCT % sobre la media de las 4 anteriores */
  spike: boolean;
  /** Días de fuerza por semana (media de las 4 últimas completas) */
  strengthPerWeek: number;
  /** Indicadores que piden atención, en texto, para decirlos fuera del plegable */
  warnings: string[];
}

const roundOrUndef = (x: number | undefined) => (x === undefined ? undefined : Math.round(x));
const signedNum = (x: number, digits: number) => `${x >= 0 ? '+' : '−'}${km(Math.abs(x), digits)}`;

/**
 * Cambio de la forma física frente a hace 6 semanas, en texto. Más de +200 % (partías de casi cero) se lee mejor
 * con el valor de partida que con un porcentaje enorme. Lo usan Salud y «¿Estás mejorando?», para que digan lo mismo.
 */
export function fitnessChangeText(pct: number | undefined, before: number | undefined): string {
  if (pct === undefined) return 'calibrando';
  if (pct > 200 && before !== undefined) return `desde ${int(before)} hace 6 semanas`;
  return `${signedNum(pct, 0)} % en 6 semanas`;
}

/** Tendencia corta (7 días) de la forma física: lo que explica un ↑ a 6 semanas con un ↓ esta semana. */
export function fitnessWeekText(change7: number | undefined): string | undefined {
  if (change7 === undefined) return undefined;
  if (change7 <= -0.5) return `bajando esta semana (${signedNum(change7, 1)})`;
  if (change7 >= 0.5) return `subiendo esta semana (${signedNum(change7, 1)})`;
  return 'estable esta semana';
}

/**
 * «Muy descansado» dice «puedes estar perdiendo forma» solo si la forma física baja esta semana; si no, se
 * contradecía con un «Forma física ↑ Mejor» en Rendimiento.
 */
export function zoneWithTrend<Z extends { zone: FormZone; text: string }>(z: Z, change7: number): Z {
  if (z.zone !== 'transition' || change7 < 0) return z;
  return { ...z, text: 'Llevas unos días con poca carga: estás fresco y tu forma física aún no baja.' };
}

export function rampText(r: number): string {
  if (r > RAMP_ALERT) return `Sube demasiado rápido (> ${RAMP_ALERT})`;
  if (r > RAMP_WATCH) return `Vigilar (> ${RAMP_WATCH})`;
  return r < 0 ? 'Bajando' : 'Subida sostenible';
}

function warningsFor(s: Omit<FormStatus, 'warnings'>): string[] {
  const out: string[] = [];
  if (s.ratio !== undefined && (s.ratioZone?.zone === 'elevated' || s.ratioZone?.zone === 'risk'))
    out.push(`ratio agudo:crónico ${km(s.ratio, 2)} (${s.ratioZone.label.toLowerCase()})`);
  if (s.ramp !== undefined && s.ramp > RAMP_WATCH) out.push(`rampa +${km(s.ramp)} (${rampText(s.ramp).toLowerCase()})`);
  if (s.mono && s.mono.monotony > MONOTONY_HIGH) out.push(`monotonía ${km(s.mono.monotony, 2)} (poca variedad)`);
  if (s.spike && s.weekly?.pct !== undefined) out.push(`carga semanal +${Math.round(s.weekly.pct)} % (subida brusca)`);
  return out;
}

export function formStatus(activities: Activity[], today: string, hr: HrParams): FormStatus {
  const points = todayModel(activities, today, hr);
  const now = points.at(-1);
  const weekAgo = points.at(-8);
  const before42 = points.at(-43)?.fitness;
  const ready = now?.formPct !== undefined;
  const ratio = ready ? acwr(now) : undefined;
  const weekly = weeklyChange(weeklyLoad(activities, 6, today, hr));
  const strength =
    weeklyLoad(activities, 5, today, hr)
      .slice(0, -1)
      .reduce((a, w) => a + w.strengthDays, 0) / 4;
  const base: Omit<FormStatus, 'warnings'> = {
    points,
    now,
    zone: ready ? zoneWithTrend(formZone(now.formPct!), now.fitness - (weekAgo?.fitness ?? now.fitness)) : undefined,
    fitnessChange7: now && weekAgo ? now.fitness - weekAgo.fitness : undefined,
    fitnessChange42Pct: ready ? roundOrUndef(pctChange(now.fitness, before42)) : undefined,
    fitnessBefore42: before42,
    ratio,
    ratioZone: ratio === undefined ? undefined : acwrZone(ratio),
    ramp: rampRate(points),
    mono: monotonyStrain(points),
    weekly,
    spike: weekly?.pct !== undefined && weekly.pct >= WEEKLY_SPIKE_PCT,
    strengthPerWeek: strength,
  };
  return { ...base, warnings: warningsFor(base) };
}

/** Frescura (forma, TSB) de cada día del modelo, para la disposición de Salud. */
export function freshnessByDate(points: PmcPoint[]): Map<string, number> {
  return new Map(points.filter((p) => p.formPct !== undefined).map((p) => [p.date, p.form]));
}
