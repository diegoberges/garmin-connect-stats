/**
 * Análisis de series e intervalos a partir de las vueltas (`lapMesgs`) del archivo .FIT.
 * Permite separar calentamiento, repeticiones activas, descansos y enfriamiento, así como
 * medir la deriva de ritmo y pulso y la recuperación entre series.
 */
import type { TrackLap } from './garmin/track';

export interface IntervalRep {
  index: number;
  distanceM: number;
  timeS: number;
  paceSPerKm?: number;
  gapPaceSPerKm?: number;
  avgHr?: number;
  maxHr?: number;
  avgPower?: number;
  recoveryTimeS?: number;
  recoveryDropBpm?: number;
}

export interface IntervalSummary {
  reps: IntervalRep[];
  warmup?: TrackLap;
  cooldown?: TrackLap;
  avgActivePaceS?: number;
  avgActiveHr?: number;
  avgRecoveryDropBpm?: number;
  /** Cambio en % del ritmo entre la 2.ª y la 1.ª mitad de las series (+ = más lento al final) */
  paceDriftPct?: number;
  /** Cambio en ppm de la FC media entre la 2.ª y la 1.ª mitad de las series */
  hrDriftBpm?: number;
}

const paceOf = (distM: number, timeS: number) => (distM > 50 && timeS > 0 ? timeS / (distM / 1000) : undefined);

/** Determina si la lista de vueltas corresponde a una sesión de series/estructura real y no a autolaps de 1 km. */
export function isStructuredWorkout(laps: TrackLap[]): boolean {
  const active = laps.filter((l) => l.kind === 'active');
  if (active.length < 2) return false;
  if (laps.some((l) => l.kind === 'rest' || l.kind === 'warmup' || l.kind === 'cooldown')) return true;
  const full = active.slice(0, -1);
  const allPlainAutolap = full.every((l) => l.distanceM >= 960 && l.distanceM <= 1040 && l.trigger === 'distance');
  if (allPlainAutolap) return false;
  return laps.some(
    (l) => l.trigger === 'manual' || l.trigger === 'workoutStep' || l.distanceM < 900 || l.distanceM > 1100,
  );
}

function buildRep(lap: TrackLap, nextLap: TrackLap | undefined, repIndex: number): IntervalRep {
  const gapPaceSPerKm = lap.avgGapSpeedMs && lap.avgGapSpeedMs > 0 ? 1000 / lap.avgGapSpeedMs : undefined;
  const speedPace = lap.avgSpeedMs && lap.avgSpeedMs > 0 ? 1000 / lap.avgSpeedMs : undefined;
  let recoveryTimeS: number | undefined;
  let recoveryDropBpm: number | undefined;
  if (nextLap?.kind === 'rest') {
    recoveryTimeS = nextLap.timeS;
    const peak = lap.maxHr ?? lap.avgHr;
    if (peak !== undefined && nextLap.avgHr !== undefined) {
      recoveryDropBpm = Math.round(peak - nextLap.avgHr);
    }
  }
  return {
    index: repIndex,
    distanceM: lap.distanceM,
    timeS: lap.timeS,
    paceSPerKm: paceOf(lap.distanceM, lap.timeS) ?? speedPace,
    gapPaceSPerKm,
    avgHr: lap.avgHr,
    maxHr: lap.maxHr,
    avgPower: lap.avgPower,
    recoveryTimeS,
    recoveryDropBpm,
  };
}

function weightedMeanHr(items: { avgHr?: number; timeS: number }[]): number | undefined {
  let num = 0;
  let den = 0;
  for (const r of items) {
    if (r.avgHr === undefined || r.timeS <= 0) continue;
    num += r.avgHr * r.timeS;
    den += r.timeS;
  }
  return den > 0 ? num / den : undefined;
}

function weightedPace(items: { distanceM: number; timeS: number }[]): number | undefined {
  const distKm = items.reduce((s, r) => s + r.distanceM, 0) / 1000;
  const timeS = items.reduce((s, r) => s + r.timeS, 0);
  return distKm > 0.05 && timeS > 0 ? timeS / distKm : undefined;
}

/** Resume repeticiones activas, descansos, deriva de ritmo/FC y caída media de pulso en recuperaciones. */
export function analyzeIntervals(laps: TrackLap[]): IntervalSummary | undefined {
  if (!isStructuredWorkout(laps)) return undefined;
  const reps: IntervalRep[] = [];
  for (let i = 0; i < laps.length; i++) {
    if (laps[i].kind !== 'active') continue;
    reps.push(buildRep(laps[i], laps[i + 1], reps.length + 1));
  }
  if (!reps.length) return undefined;

  const drops = reps.map((r) => r.recoveryDropBpm).filter((v): v is number => v !== undefined);
  const avgRecoveryDropBpm = drops.length ? drops.reduce((a, b) => a + b, 0) / drops.length : undefined;

  let paceDriftPct: number | undefined;
  let hrDriftBpm: number | undefined;
  if (reps.length >= 4) {
    const half = Math.floor(reps.length / 2);
    const p1 = weightedPace(reps.slice(0, half));
    const p2 = weightedPace(reps.slice(half));
    if (p1 && p2) paceDriftPct = ((p2 - p1) / p1) * 100;
    const h1 = weightedMeanHr(reps.slice(0, half));
    const h2 = weightedMeanHr(reps.slice(half));
    if (h1 !== undefined && h2 !== undefined) hrDriftBpm = h2 - h1;
  }

  return {
    reps,
    warmup: laps.find((l) => l.kind === 'warmup'),
    cooldown: laps.findLast((l) => l.kind === 'cooldown'),
    avgActivePaceS: weightedPace(reps),
    avgActiveHr: weightedMeanHr(reps),
    avgRecoveryDropBpm,
    paceDriftPct,
    hrDriftBpm,
  };
}
