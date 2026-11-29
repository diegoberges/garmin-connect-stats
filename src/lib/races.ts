/**
 * Competiciones: categoría por distancia oficial (con margen para la medición del GPS) y mejor marca en cada una.
 * Trails y distancias no estándar quedan como "Otra" y no compiten por "mejor marca".
 */
import type { Activity } from './garmin/types';

export type RaceCategory = '5K' | '10K' | 'Media' | 'Maratón' | 'Otra';

const RANGES: [RaceCategory, number, number][] = [
  ['5K', 4.8, 5.35],
  ['10K', 9.6, 10.6],
  ['Media', 20.7, 21.7],
  ['Maratón', 41.5, 43.2],
];

/** Solo carreras de asfalto/cinta/pista: en trail la distancia no es comparable. */
export function raceCategory(a: Pick<Activity, 'distanceKm' | 'typeKey'>): RaceCategory {
  if (!/run/.test(a.typeKey) || /trail|ultra/.test(a.typeKey)) return 'Otra';
  return RANGES.find(([, lo, hi]) => a.distanceKm >= lo && a.distanceKm <= hi)?.[0] ?? 'Otra';
}

/** Tiempo de una competición: el total con pausas (como Strava); si falta, el del temporizador. */
export const raceTime = (a: Pick<Activity, 'elapsedS' | 'durationS'>) => a.elapsedS ?? a.durationS;

/** Id de la mejor competición (menor tiempo) en cada categoría estándar. */
export function bestRaceIds(races: Activity[]): Set<number> {
  const best = new Map<RaceCategory, Activity>();
  for (const r of races) {
    const c = raceCategory(r);
    if (c === 'Otra' || !raceTime(r)) continue;
    const cur = best.get(c);
    if (!cur || raceTime(r) < raceTime(cur)) best.set(c, r);
  }
  return new Set([...best.values()].map((r) => r.id));
}

/** Distancia estándar en la URL (?distancia=10k) y su categoría. */
export const CATEGORY_SLUG: Record<Exclude<RaceCategory, 'Otra'>, string> = {
  '5K': '5k',
  '10K': '10k',
  Media: 'media',
  Maratón: 'maraton',
};

export interface CategoryProgress {
  best: Activity;
  /** la mejor marca que tenías antes de la actual (si la había) */
  previousBest?: Activity;
  /** segundos que bajaste respecto a esa marca anterior */
  improvementS?: number;
  count: number;
}

/** Tu mejor marca en una distancia y cuánto bajaste respecto a la mejor que tenías antes de conseguirla. */
export function categoryProgress(races: Activity[], cat: RaceCategory): CategoryProgress | undefined {
  const inCat = races
    .filter((r) => raceCategory(r) === cat && raceTime(r) > 0)
    .toSorted((a, b) => a.startLocal.localeCompare(b.startLocal));
  if (!inCat.length) return undefined;
  const fastest = (xs: Activity[]) => xs.reduce((a, b) => (raceTime(b) < raceTime(a) ? b : a), xs[0]);
  const best = fastest(inCat);
  const before = inCat.filter((r) => r.startLocal < best.startLocal);
  const previousBest = before.length ? fastest(before) : undefined;
  return {
    best,
    previousBest,
    improvementS: previousBest ? raceTime(previousBest) - raceTime(best) : undefined,
    count: inCat.length,
  };
}
