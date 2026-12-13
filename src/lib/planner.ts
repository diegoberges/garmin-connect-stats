/**
 * Planificador de carrera y tapering:
 *  - Zonas de ritmo de entrenamiento de Daniels desde el VDOT actual.
 *  - Estrategia de parciales por km (uniforme o negative split conservador, con pendiente opcional).
 *  - Simulador de tapering exponencial de Bosquet et al. (2007): recorte de volumen de 41–60 % en
 *    14–21 días manteniendo intensidad y frecuencia para maximizar frescura (+5 a +15 % CTL) sin perder forma.
 */
import { danielsSpeed } from './activity-analysis';
import { addDays } from './dates';
import { gradeFactor } from './efficiency';
import { FATIGUE_DAYS, FITNESS_DAYS } from './load';

export interface TrainingPaceZone {
  key: 'easy' | 'marathon' | 'threshold' | 'interval' | 'repetition';
  label: string;
  description: string;
  /** Ritmo más rápido de la zona (s/km) */
  fastPaceS: number;
  /** Ritmo más lento de la zona (s/km) */
  slowPaceS: number;
}

const ZONE_DEFS: {
  key: TrainingPaceZone['key'];
  label: string;
  description: string;
  minPct: number;
  maxPct: number;
}[] = [
  { key: 'easy', label: 'E · Suave', description: 'Rodajes aeróbicos y recuperación', minPct: 0.59, maxPct: 0.74 },
  {
    key: 'marathon',
    label: 'M · Maratón',
    description: 'Ritmo sostenido aeróbico / tiradas largas',
    minPct: 0.75,
    maxPct: 0.84,
  },
  {
    key: 'threshold',
    label: 'T · Umbral',
    description: 'Tempo continuo e intervalos largos',
    minPct: 0.85,
    maxPct: 0.88,
  },
  {
    key: 'interval',
    label: 'I · Intervalos (VO2máx)',
    description: 'Series de 3–5 min al ~95–100 %',
    minPct: 0.94,
    maxPct: 1.0,
  },
  {
    key: 'repetition',
    label: 'R · Repeticiones',
    description: 'Economía y velocidad en tramos cortos',
    minPct: 1.03,
    maxPct: 1.12,
  },
];

/** Calcula las 5 zonas de ritmo de Daniels (s/km) a partir del `vdotValue` actual. */
export function trainingPaceZones(vdotValue: number): TrainingPaceZone[] {
  return ZONE_DEFS.map((z) => ({
    key: z.key,
    label: z.label,
    description: z.description,
    fastPaceS: 1000 / danielsSpeed(vdotValue, z.maxPct),
    slowPaceS: 1000 / danielsSpeed(vdotValue, z.minPct),
  }));
}

export type PacingStrategy = 'even' | 'negative';

export interface RaceSplitPlan {
  index: number;
  label: string;
  distanceKm: number;
  cumKm: number;
  splitS: number;
  cumS: number;
  paceSPerKm: number;
}

/**
 * Parciales por km exactos cuya suma equivale al `targetTimeS` indicado.
 * `negative` aplica un arranque ~1,5 % más conservador que progresa hacia un final ~1,5 % más rápido.
 */
export function buildRaceSplits(
  distanceKm: number,
  targetTimeS: number,
  strategy: PacingStrategy,
  avgGradePct = 0,
): RaceSplitPlan[] {
  if (distanceKm <= 0 || targetTimeS <= 0) return [];
  const rawSegments: { distanceKm: number; label: string }[] = [];
  const fullKms = Math.floor(distanceKm);
  for (let i = 1; i <= fullKms; i++) {
    rawSegments.push({ distanceKm: 1, label: `Km ${i}` });
  }
  const remKm = distanceKm - fullKms;
  if (remKm > 0.01) {
    rawSegments.push({ distanceKm: remKm, label: `Meta (+${Math.round(remKm * 1000)} m)` });
  }
  if (!rawSegments.length) return [];

  const gradeMult = gradeFactor(avgGradePct / 100);
  const weights = rawSegments.map((seg, i) => {
    const progress = rawSegments.length > 1 ? i / (rawSegments.length - 1) : 0.5;
    const pacingMult = strategy === 'negative' ? 1.015 - 0.03 * progress : 1;
    return seg.distanceKm * pacingMult * gradeMult;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const roundedTarget = Math.round(targetTimeS);
  const splitSecs = weights.map((w) => Math.max(1, Math.round((w / totalWeight) * roundedTarget)));
  const diff = roundedTarget - splitSecs.reduce((a, b) => a + b, 0);
  if (diff !== 0) {
    const adjustIdx = splitSecs.length - 1;
    splitSecs[adjustIdx] = Math.max(1, splitSecs[adjustIdx] + diff);
  }

  let cumKm = 0;
  let cumS = 0;
  return rawSegments.map((seg, i) => {
    cumKm += seg.distanceKm;
    const splitS = splitSecs[i];
    cumS += splitS;
    return {
      index: i + 1,
      label: seg.label,
      distanceKm: seg.distanceKm,
      cumKm,
      splitS,
      cumS,
      paceSPerKm: splitS / seg.distanceKm,
    };
  });
}

export interface TaperScenario {
  cutPct: number;
  dates: string[];
  formPctSeries: number[];
  finalCtl: number;
  finalAtl: number;
  finalFormPct: number;
  ctlChangePct: number;
  inSweetSpot: boolean;
}

/** Curva exponencial de carga diaria cuya reducción media en `days` días coincide con `cutPct`. */
function exponentialCutFactors(days: number, cutPct: number): number[] {
  const targetMean = Math.max(0.05, Math.min(1, 1 - cutPct / 100));
  if (days <= 1 || targetMean >= 0.999) return Array.from({ length: days }, () => targetMean);

  let lo = 0;
  let hi = 10;
  for (let iter = 0; iter < 30; iter++) {
    const mid = (lo + hi) / 2;
    let sum = 0;
    for (let i = 0; i < days; i++) sum += Math.exp((-mid * (i + 1)) / days);
    if (sum / days > targetMean) lo = mid;
    else hi = mid;
  }
  const lambda = (lo + hi) / 2;
  return Array.from({ length: days }, (_, i) => Math.exp((-lambda * (i + 1)) / days));
}

/**
 * Proyecta los próximos `days` días (14 o 21) para distintos recortes de carga (`cuts`)
 * propagando el modelo EWMA CTL/ATL actual con el patrón exponencial de Bosquet (2007).
 */
export function simulateTaper(
  currentCtl: number,
  currentAtl: number,
  dailyAvgLoad: number,
  startDate: string,
  days = 14,
  cuts: number[] = [40, 50, 60],
): TaperScenario[] {
  const dates = Array.from({ length: days }, (_, i) => addDays(startDate, i + 1));
  return cuts.map((cutPct) => {
    const factors = exponentialCutFactors(days, cutPct);
    let ctl = currentCtl;
    let atl = currentAtl;
    const formPctSeries = factors.map((f) => {
      const load = dailyAvgLoad * f;
      ctl += (load - ctl) / FITNESS_DAYS;
      atl += (load - atl) / FATIGUE_DAYS;
      const pct = ctl >= 1 ? ((ctl - atl) / ctl) * 100 : 0;
      return Math.round(pct * 10) / 10;
    });
    const finalFormPct = formPctSeries.at(-1) ?? 0;
    const ctlChangePct = currentCtl >= 1 ? ((ctl - currentCtl) / currentCtl) * 100 : 0;
    return {
      cutPct,
      dates,
      formPctSeries,
      finalCtl: ctl,
      finalAtl: atl,
      finalFormPct,
      ctlChangePct,
      inSweetSpot: finalFormPct >= 5 && finalFormPct <= 15,
    };
  });
}

/** Parsea un tiempo objetivo en formato "MM:SS" o "H:MM:SS" a segundos. */
export function parseTargetTime(raw?: string | null): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const parts = trimmed.split(':').map(Number);
  if (parts.some((x) => !Number.isInteger(x) || x < 0)) return undefined;
  if (parts.length === 2 && parts[1] < 60) return parts[0] * 60 + parts[1];
  if (parts.length === 3 && parts[1] < 60 && parts[2] < 60) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}
