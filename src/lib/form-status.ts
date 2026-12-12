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
import { km } from './format';

export interface FormStatus {
  /** Serie diaria del modelo de hoy (365 días más el calentamiento) */
  points: PmcPoint[];
  now?: PmcPoint;
  /** Zona de la frescura; sin ella, el modelo aún está calibrando */
  zone?: { zone: FormZone; label: string; text: string };
  /** Cambio de la forma física en 7 días */
  fitnessChange7?: number;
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
    zone: ready ? formZone(now.formPct!) : undefined,
    fitnessChange7: now && weekAgo ? now.fitness - weekAgo.fitness : undefined,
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
