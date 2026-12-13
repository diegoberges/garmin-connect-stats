/**
 * Autopsia de bloque pre-competición: resume las 12 semanas previas a una carrera
 * (volumen semanal, tiradas largas, fuerza, % Z1–Z2, pico de CTL, recorte del taper y eficiencia).
 */
import { addDays } from './dates';
import { efficiencyFactor, isComparableRun, paceAtHr } from './efficiency';
import type { Activity } from './garmin/types';
import { dailyLoad, pmc, sessionLoad, type HrParams } from './load';
import { sportGroup } from './volume';

export interface BlockWeek {
  week: string;
  label: string;
  km: number;
  sessions: number;
  load: number;
  longRuns: number;
  strengthSessions: number;
}

export interface RaceBlockSummary {
  race: Activity;
  weeksCount: number;
  weeks: BlockWeek[];
  totalKm: number;
  avgWeeklyKm: number;
  peakWeeklyKm: number;
  longRunsCount: number;
  strengthCount: number;
  lowZonePct?: number;
  peakCtl: number;
  raceCtl?: number;
  raceTsbPct?: number;
  /** Recorte en % en las últimas 2 semanas frente a las 4 anteriores (positivo = se redujo volumen) */
  taperDropPct?: number;
  efStartPaceS?: number;
  efEndPaceS?: number;
  efDiffS?: number;
  refHr?: number;
}

const DAY_MS = 86_400_000;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function blockEfChange(
  activities: Activity[],
  from: string,
  to: string,
): { efStartPaceS?: number; efEndPaceS?: number; efDiffS?: number; refHr?: number } {
  const runs = activities
    .filter((a) => a.date >= from && a.date <= to && /run/.test(a.typeKey) && isComparableRun(a))
    .toSorted((a, b) => a.startLocal.localeCompare(b.startLocal));
  if (runs.length < 4) return {};

  const hrs = runs.map((r) => r.avgHr!).toSorted((a, b) => a - b);
  const mid = hrs[Math.floor(hrs.length / 2)];
  const refHr = Math.round(mid / 5) * 5;
  const efs = runs.map((r) => efficiencyFactor(r)).filter((x): x is number => x !== undefined);
  if (efs.length < 4) return {};

  const k = Math.min(3, Math.floor(efs.length / 2));
  const efStartPaceS = paceAtHr(mean(efs.slice(0, k)), refHr);
  const efEndPaceS = paceAtHr(mean(efs.slice(-k)), refHr);
  return {
    refHr,
    efStartPaceS,
    efEndPaceS,
    efDiffS: efEndPaceS - efStartPaceS,
  };
}

function blockTaperDrop(weeks: BlockWeek[]): number | undefined {
  if (weeks.length < 6) return undefined;
  const prev4 = mean(weeks.slice(-6, -2).map((w) => w.km));
  if (prev4 <= 0) return undefined;
  const last2 = mean(weeks.slice(-2).map((w) => w.km));
  return ((prev4 - last2) / prev4) * 100;
}

/** Analiza el bloque de `weeksCount` semanas estrictamente anteriores a la fecha de `race`. */
export function analyzeRaceBlock(
  race: Activity,
  activities: Activity[],
  hr: HrParams,
  weeksCount = 12,
): RaceBlockSummary {
  const to = addDays(race.date, -1);
  const from = addDays(race.date, -weeksCount * 7);
  const fromMs = Date.parse(`${from}T00:00:00Z`);

  const weeks: BlockWeek[] = Array.from({ length: weeksCount }, (_, i) => ({
    week: addDays(from, i * 7),
    label: `S-${weeksCount - i}`,
    km: 0,
    sessions: 0,
    load: 0,
    longRuns: 0,
    strengthSessions: 0,
  }));

  let zLow = 0;
  let zTotal = 0;
  for (const a of activities) {
    if (a.id === race.id || a.date < from || a.date > to) continue;
    const idx = Math.floor((Date.parse(`${a.date}T00:00:00Z`) - fromMs) / (7 * DAY_MS));
    if (idx < 0 || idx >= weeksCount) continue;
    const w = weeks[idx];
    w.load += sessionLoad(a, hr);
    const group = sportGroup(a.typeKey);
    if (group === 'run') {
      w.km += a.distanceKm;
      w.sessions += 1;
      if (a.distanceKm >= 15 || a.movingS >= 75 * 60) w.longRuns += 1;
      zLow += (a.hrZonesS[0] ?? 0) + (a.hrZonesS[1] ?? 0);
      zTotal += a.hrZonesS.reduce((s, x) => s + x, 0);
    } else if (group === 'strength') {
      w.strengthSessions += 1;
    }
  }

  const preActs = activities.filter((a) => a.id !== race.id && a.date < race.date);
  const pmcPts = pmc(dailyLoad(preActs, addDays(from, -84), to, hr)).filter((p) => p.date >= from);
  const peakCtl = pmcPts.length ? Math.max(...pmcPts.map((p) => p.fitness)) : 0;
  const lastPt = pmcPts.at(-1);

  const totalKm = weeks.reduce((s, w) => s + w.km, 0);
  const peakWeeklyKm = weeks.length ? Math.max(...weeks.map((w) => w.km)) : 0;

  return {
    race,
    weeksCount,
    weeks,
    totalKm,
    avgWeeklyKm: totalKm / weeksCount,
    peakWeeklyKm,
    longRunsCount: weeks.reduce((s, w) => s + w.longRuns, 0),
    strengthCount: weeks.reduce((s, w) => s + w.strengthSessions, 0),
    lowZonePct: zTotal > 0 ? Math.round((zLow / zTotal) * 100) : undefined,
    peakCtl,
    raceCtl: lastPt?.fitness,
    raceTsbPct: lastPt?.formPct,
    taperDropPct: blockTaperDrop(weeks),
    ...blockEfChange(activities, from, to),
  };
}
