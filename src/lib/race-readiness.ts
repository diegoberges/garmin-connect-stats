/**
 * Predicción ajustada por volumen semanal y preparación específica por distancia:
 *  - Vickers & Vertosick (2016, PLOS ONE, n = 2.303) y Emig & Peltonen (2020, ~14.000 corredores):
 *    el VDOT predice bien hasta 10K, pero en media maratón y maratón los corredores con bajo volumen
 *    semanal rinden por debajo de la proyección teórica por falta de resistencia muscular y metabólica.
 *  - Preparación específica (12 semanas): combina volumen semanal medio (60 %) y las 4 tiradas más
 *    largas del ciclo (40 %) frente a referencias orientativas por distancia.
 */
import { addDays } from './dates';
import { predictTime } from './efficiency';
import type { Activity } from './garmin/types';

export type ReadinessTier = 'ready' | 'building' | 'low';

export interface DistanceReadiness {
  label: string;
  distanceM: number;
  pct: number;
  weeklyKm12: number;
  targetWeeklyKm: number;
  avgTopLongKm: number;
  targetLongKm: number;
  status: ReadinessTier;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Tiempo estimado ajustado según el volumen semanal reciente (`weeklyKm`, km/semana en 8–12 semanas).
 * Hasta 10K no penaliza; en media y maratón aplica un ajuste lineal progresivo por déficit de volumen.
 */
export function volumeAdjustedTime(
  vdotValue: number,
  targetDistanceM: number,
  weeklyKm: number,
): { vdotS: number; adjustedS: number; penaltyPct: number } {
  const vdotS = predictTime(vdotValue, targetDistanceM);
  if (targetDistanceM <= 10_000) return { vdotS, adjustedS: vdotS, penaltyPct: 0 };
  const penaltyPct =
    targetDistanceM < 30_000 ? clamp((55 - weeklyKm) / 40, 0, 1) * 4 : clamp((75 - weeklyKm) / 55, 0, 1) * 11;
  return { vdotS, adjustedS: vdotS * (1 + penaltyPct / 100), penaltyPct };
}

const TARGETS = [
  { label: '10K', distanceM: 10_000, targetWeeklyKm: 30, targetLongKm: 12 },
  { label: 'Media maratón', distanceM: 21_097.5, targetWeeklyKm: 45, targetLongKm: 18 },
  { label: 'Maratón', distanceM: 42_195, targetWeeklyKm: 65, targetLongKm: 28 },
] as const;

function tierOf(pct: number): ReadinessTier {
  if (pct >= 80) return 'ready';
  if (pct >= 50) return 'building';
  return 'low';
}

/** Preparación específica en las últimas 12 semanas (volumen semanal + 4 tiradas más largas). */
export function raceReadiness(
  runs: Pick<Activity, 'date' | 'distanceKm'>[],
  today: string,
): { weeklyKm12: number; avgTopLongKm: number; distances: DistanceReadiness[] } {
  const from = addDays(today, -83);
  const recent = runs.filter((r) => r.date >= from && r.date <= today);
  const weeklyKm12 = recent.reduce((s, r) => s + r.distanceKm, 0) / 12;
  const top4 = recent
    .map((r) => r.distanceKm)
    .toSorted((a, b) => b - a)
    .slice(0, 4);
  const avgTopLongKm = top4.length ? top4.reduce((a, b) => a + b, 0) / top4.length : 0;

  const distances: DistanceReadiness[] = TARGETS.map((t) => {
    const volRatio = Math.min(1, weeklyKm12 / t.targetWeeklyKm);
    const longRatio = Math.min(1, avgTopLongKm / t.targetLongKm);
    const pct = Math.round(Math.min(1, 0.6 * volRatio + 0.4 * longRatio) * 100);
    return {
      ...t,
      pct,
      weeklyKm12,
      avgTopLongKm,
      status: tierOf(pct),
    };
  });

  return { weeklyKm12, avgTopLongKm, distances };
}
