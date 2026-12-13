/**
 * «Circuitos de control» automáticos (test submáximo continuo en tus rutas frecuentes).
 * Basado en Buchheit y Lamberts/Capostagno: la respuesta cardiaca a carga externa repetida (mismo circuito,
 * distancia y desnivel) tiene mejor fiabilidad día a día (~3 % CV) que medidas aisladas en reposo y
 * rastrea mejoras aeróbicas reales sobre el asfalto habitual.
 */
import { sameRoute } from './activity-analysis';
import { efficiencyFactor, paceAtHr } from './efficiency';
import type { Activity } from './garmin/types';

export interface ControlRoutePoint {
  date: string;
  id: number;
  ef: number;
  paceAtRefHr: number;
  avgHr: number;
  paceSPerKm: number;
}

export interface ControlRoute {
  id: number;
  name: string;
  distanceKm: number;
  elevationGainM?: number;
  count: number;
  refHr: number;
  points: ControlRoutePoint[];
  /** Cambio en % del EF entre los últimos k y primeros k rodajes del circuito */
  changePct?: number;
  /** Cambio en s/km al ritmo de `refHr` (negativo = más rápido) */
  paceDiffS?: number;
}

const median = (xs: number[]): number => {
  const s = xs.toSorted((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function isControlCandidate(r: Activity): boolean {
  if (r.startLat === undefined || r.startLon === undefined || r.avgHr === undefined) return false;
  if (r.distanceKm < 3 || r.movingS < 15 * 60) return false;
  if (r.trainingEffectLabel && /ANAEROBIC|SPEED|SPRINT/i.test(r.trainingEffectLabel)) return false;
  if (r.anaerobicTE !== undefined && r.anaerobicTE >= 2.5) return false;
  return efficiencyFactor(r) !== undefined;
}

function summarizeGroup(group: Activity[]): ControlRoute {
  const sorted = group.toSorted((a, b) => a.startLocal.localeCompare(b.startLocal));
  const latest = sorted.at(-1)!;
  const hrs = sorted.map((r) => r.avgHr!);
  const refHr = Math.round(median(hrs) / 5) * 5;
  const elevs = sorted.map((r) => r.elevationGainM).filter((x): x is number => x !== undefined);
  const points: ControlRoutePoint[] = sorted.map((r) => {
    const ef = efficiencyFactor(r)!;
    return {
      date: r.date,
      id: r.id,
      ef,
      paceAtRefHr: paceAtHr(ef, refHr),
      avgHr: r.avgHr!,
      paceSPerKm: r.paceSPerKm ?? r.movingS / r.distanceKm,
    };
  });

  const k = Math.min(3, Math.floor(points.length / 2));
  let changePct: number | undefined;
  let paceDiffS: number | undefined;
  if (k >= 1) {
    const firstEf = mean(points.slice(0, k).map((p) => p.ef));
    const lastEf = mean(points.slice(-k).map((p) => p.ef));
    const firstPace = mean(points.slice(0, k).map((p) => p.paceAtRefHr));
    const lastPace = mean(points.slice(-k).map((p) => p.paceAtRefHr));
    changePct = ((lastEf - firstEf) / firstEf) * 100;
    paceDiffS = lastPace - firstPace;
  }

  return {
    id: latest.id,
    name: latest.name,
    distanceKm: median(sorted.map((r) => r.distanceKm)),
    ...(elevs.length ? { elevationGainM: Math.round(median(elevs)) } : {}),
    count: points.length,
    refHr,
    points,
    changePct,
    paceDiffS,
  };
}

/** Agrupa tus recorridos más repetidos (≥ minRuns) en circuitos comparables de control. */
export function frequentRoutes(runs: Activity[], opts?: { minRuns?: number; maxRoutes?: number }): ControlRoute[] {
  const minRuns = opts?.minRuns ?? 3;
  const maxRoutes = opts?.maxRoutes ?? 4;
  let remaining = runs.filter(isControlCandidate).toSorted((a, b) => b.startLocal.localeCompare(a.startLocal));
  const out: ControlRoute[] = [];

  while (out.length < maxRoutes && remaining.length >= minRuns) {
    let bestGroup: Activity[] = [];
    for (const seed of remaining) {
      const grp = sameRoute(seed, remaining);
      if (grp.length > bestGroup.length) bestGroup = grp;
    }
    if (bestGroup.length < minRuns) break;
    out.push(summarizeGroup(bestGroup));
    const used = new Set(bestGroup.map((a) => a.id));
    remaining = remaining.filter((a) => !used.has(a.id));
  }

  return out;
}
