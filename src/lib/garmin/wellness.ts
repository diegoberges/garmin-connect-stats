import { addDays, chunkRange, dateRange } from '../dates';
import { unwrap, type GarminClient } from './client';
import type { ApiDailySummaries, ApiHrv, ApiSleep, DayHealth, NightRawData, SedentaryDay, WeightEntry } from './types';

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Ventana por petición. Garmin no documenta el máximo; 28 días es prudente y probado con 7. */
const CHUNK_DAYS = 28;

async function inChunks<T>(from: string, to: string, fn: (s: string, e: string) => Promise<T[]>): Promise<T[]> {
  const parts = await Promise.all(chunkRange(from, to, CHUNK_DAYS).map(([s, e]) => fn(s, e)));
  return parts.flat();
}

const fetchSummaries = (client: GarminClient, from: string, to: string) =>
  inChunks(from, to, async (startDate, endDate) => {
    const res = (await unwrap(
      client.GET('/usersummary-service/v2/dailysummaries', { params: { query: { startDate, endDate } } }),
    )) as ApiDailySummaries;
    return res?.data ?? [];
  });

const fetchSleeps = (client: GarminClient, from: string, to: string) =>
  inChunks(from, to, async (startDate, endDate) => {
    const res = await unwrap(
      client.GET('/sleep-service/sleep/dailySleepSummariesByDate', { params: { query: { startDate, endDate } } }),
    );
    return (Array.isArray(res) ? res : []) as ApiSleep[];
  });

const fetchHrvs = (client: GarminClient, from: string, to: string) =>
  inChunks(from, to, async (fromDate, toDate) => {
    const res = (await unwrap(
      client.GET('/hrv-service/hrv/daily/{fromDate}/{toDate}', { params: { path: { fromDate, toDate } } }),
    )) as ApiHrv;
    return res?.hrvSummaries ?? [];
  });

/** Salud diaria combinando resúmenes (pasos, FC reposo, estrés, Body Battery), sueño y HRV. */
export async function getDailyHealth(client: GarminClient, from: string, to: string): Promise<DayHealth[]> {
  const [summaries, sleeps, hrvs] = await Promise.all([
    fetchSummaries(client, from, to),
    fetchSleeps(client, from, to),
    fetchHrvs(client, from, to),
  ]);

  const byDate = new Map<string, DayHealth>(dateRange(from, to).map((d) => [d, { date: d }]));

  for (const s of summaries) {
    const day = s.calendarDate && byDate.get(s.calendarDate);
    if (!day) continue;
    day.steps = num(s.movement?.steps?.value);
    day.stepGoal = num(s.movement?.steps?.goal);
    day.floorsAscended = num(s.movement?.floorsAscended?.value);
    day.restingHr = num(s.heartRate?.restingValue);
    day.stressAvg = num(s.stress?.avgLevel);
    day.bodyBatteryMin = num(s.bodyBattery?.minValue);
    day.bodyBatteryMax = num(s.bodyBattery?.maxValue);
    day.bodyBatteryCharged = num(s.bodyBattery?.chargedValue);
    day.bodyBatteryDrained = num(s.bodyBattery?.drainedValue);
    day.intensityModerate = num(s.intensityMinutes?.moderate);
    day.intensityVigorous = num(s.intensityMinutes?.vigorous);
  }
  for (const s of sleeps) {
    const day = s.calendarDate && byDate.get(s.calendarDate);
    if (!day) continue;
    day.sleepS = num(s.sleepTimeSeconds);
    day.deepS = num(s.deepSleepSeconds);
    day.lightS = num(s.lightSleepSeconds);
    day.remS = num(s.remSleepSeconds);
    day.awakeS = num(s.awakeSleepSeconds);
    day.awakeCount = num(s.awakeCount);
    day.sleepAvgHr = num(s.avgHeartRate);
    const nap = num(s.napTimeSeconds);
    day.napS = nap !== undefined && nap > 0 ? nap : undefined;
    day.sleepScore = num(s.sleepScores?.overall?.value);
    day.sleepRespiration = num(s.averageRespirationValue);
    day.sleepStress = num(s.avgSleepStress);
    const needMin = num(s.sleepNeed?.actual) ?? num(s.sleepNeed?.baseline);
    day.sleepNeedS = needMin !== undefined ? needMin * 60 : undefined;
    // La spec dice string; la API real devuelve epoch ms (ver types.ts)
    day.sleepStartLocal = num(s.sleepStartTimestampLocal as unknown);
    day.sleepEndLocal = num(s.sleepEndTimestampLocal as unknown);
    day.sleepStartGmt = num(s.sleepStartTimestampGMT as unknown);
    day.sleepEndGmt = num(s.sleepEndTimestampGMT as unknown);
  }
  for (const h of hrvs) {
    const day = h.calendarDate && byDate.get(h.calendarDate);
    if (!day) continue;
    day.hrvLastNight = num(h.lastNightAvg);
    day.hrvWeeklyAvg = num(h.weeklyAvg);
    day.hrvPeak5m = num(h.lastNight5MinHigh);
    day.hrvStatus = h.status ?? undefined;
  }

  return [...byDate.values()];
}

const HISTORY_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Historial de 12 meses para las gráficas anuales: resúmenes (FC reposo, pasos, intensidad), VFC y sueño
 * (duración/eficiencia). Se guarda 6 h en memoria por usuario.
 */
export function getHeartHistory(client: GarminClient, from: string, to: string): Promise<DayHealth[]> {
  return client.memo(`heart:${from}:${to}`, HISTORY_TTL_MS, async () => {
    const [summaries, hrvs, sleeps] = await Promise.all([
      fetchSummaries(client, from, to),
      fetchHrvs(client, from, to),
      fetchSleeps(client, from, to).catch(() => []),
    ]);
    const byDate = new Map<string, DayHealth>(dateRange(from, to).map((d) => [d, { date: d }]));
    for (const s of summaries) {
      const day = s.calendarDate && byDate.get(s.calendarDate);
      if (!day) continue;
      day.restingHr = num(s.heartRate?.restingValue);
      day.steps = num(s.movement?.steps?.value);
      day.intensityModerate = num(s.intensityMinutes?.moderate);
      day.intensityVigorous = num(s.intensityMinutes?.vigorous);
    }
    for (const h of hrvs) {
      const day = h.calendarDate && byDate.get(h.calendarDate);
      if (day) day.hrvLastNight = num(h.lastNightAvg);
    }
    for (const sl of sleeps) {
      const day = sl.calendarDate && byDate.get(sl.calendarDate);
      if (!day) continue;
      day.sleepS = num(sl.sleepTimeSeconds);
      day.awakeS = num(sl.awakeSleepSeconds);
    }
    return [...byDate.values()];
  });
}

const toKg = (w: number) => (w > 500 ? w / 1000 : w);

/** Peso y composición corporal diaria (kg). Garmin lo da en gramos; si ya parece kg, se respeta. */
export async function getWeights(client: GarminClient, from: string, to: string): Promise<WeightEntry[]> {
  const res = (await unwrap(
    client.GET('/weight-service/weight/range/{startDate}/{endDate}', {
      params: { path: { startDate: from, endDate: to } },
    }),
  )) as
    | {
        dailyWeightSummaries?: {
          summaryDate?: string;
          latestWeight?: { weight?: number; bodyFat?: number; muscleMass?: number } | null;
        }[];
      }
    | undefined;
  return (res?.dailyWeightSummaries ?? [])
    .map((d): WeightEntry | undefined => {
      const lw = d.latestWeight;
      const w = num(lw?.weight);
      if (!d.summaryDate || w === undefined || w <= 0) return undefined;
      const fat = num(lw?.bodyFat);
      const muscle = num(lw?.muscleMass);
      return {
        date: d.summaryDate,
        kg: toKg(w),
        ...(fat !== undefined && fat > 0 && fat < 100 ? { bodyFatPct: fat } : {}),
        ...(muscle !== undefined && muscle > 0 ? { muscleMassKg: toKg(muscle) } : {}),
      };
    })
    .filter((x): x is WeightEntry => x !== undefined)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Tiempo sedentario y activo por día (endpoint v1 `/usersummary/daily`), cacheado 6 h. */
export function getSedentaryHistory(client: GarminClient, from: string, to: string): Promise<SedentaryDay[]> {
  return client.memo(`sedentary:${from}:${to}`, HISTORY_TTL_MS, async () => {
    const dates = dateRange(from, to);
    const items = await Promise.all(
      dates.map(async (calendarDate): Promise<SedentaryDay | undefined> => {
        const res = await unwrap(
          client.GET('/usersummary-service/usersummary/daily', { params: { query: { calendarDate } } }),
        ).catch(() => undefined);
        const sed = num(res?.sedentarySeconds);
        if (sed === undefined) return undefined;
        return {
          date: calendarDate,
          sedentaryS: sed,
          activeS: num(res?.activeSeconds) ?? 0,
          highlyActiveS: num(res?.highlyActiveSeconds) ?? 0,
          ...(num(res?.sleepingSeconds) !== undefined ? { sleepingS: num(res?.sleepingSeconds) } : {}),
        };
      }),
    );
    return items.filter((x): x is SedentaryDay => x !== undefined);
  });
}

function parseGarminStamp(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const iso = /[Z+-]\d*$/.test(s) ? s : `${s}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Curvas intranoche (FC cada 2 min y VFC cada 5 min) para la última noche sincronizada. */
export async function getNightRawData(
  client: GarminClient,
  night: Pick<DayHealth, 'date' | 'sleepStartGmt' | 'sleepEndGmt' | 'sleepStartLocal'>,
): Promise<NightRawData | undefined> {
  const { date, sleepStartGmt, sleepEndGmt, sleepStartLocal } = night;
  const offsetMs = sleepStartLocal !== undefined && sleepStartGmt !== undefined ? sleepStartLocal - sleepStartGmt : 0;

  const hrDates = [date];
  if (sleepStartGmt !== undefined) {
    const startUtcDate = new Date(sleepStartGmt).toISOString().slice(0, 10);
    if (startUtcDate < date) hrDates.unshift(addDays(date, -1));
  }

  const [hrvRes, ...hrDays] = await Promise.all([
    unwrap(client.GET('/hrv-service/hrv/{calendarDate}', { params: { path: { calendarDate: date } } })).catch(
      () => undefined,
    ),
    ...(sleepStartGmt !== undefined && sleepEndGmt !== undefined
      ? hrDates.map((d) =>
          unwrap(client.GET('/wellness-service/wellness/dailyHeartRate', { params: { query: { date: d } } })).catch(
            () => undefined,
          ),
        )
      : []),
  ]);

  const hrvSamples: NightRawData['hrvSamples'] = [];
  for (const r of hrvRes?.hrvReadings ?? []) {
    const ms = num(r.hrvValue);
    if (ms === undefined || ms <= 0) continue;
    const localMs = parseGarminStamp(r.readingTimeLocal);
    const gmtMs = parseGarminStamp(r.readingTimeGMT);
    const tLocalMs = localMs ?? (gmtMs !== undefined ? gmtMs + offsetMs : undefined);
    if (tLocalMs !== undefined) hrvSamples.push({ tLocalMs, ms });
  }
  hrvSamples.sort((a, b) => a.tLocalMs - b.tLocalMs);

  const hrByTime = new Map<number, number>();
  if (sleepStartGmt !== undefined && sleepEndGmt !== undefined) {
    for (const dayHr of hrDays) {
      const tuples = (dayHr?.heartRateValues ?? []) as unknown as [unknown, unknown][];
      for (const pair of tuples) {
        if (!Array.isArray(pair)) continue;
        const gmtMs = num(pair[0]);
        const bpm = num(pair[1]);
        if (gmtMs === undefined || bpm === undefined || bpm <= 0) continue;
        if (gmtMs >= sleepStartGmt && gmtMs <= sleepEndGmt) hrByTime.set(gmtMs + offsetMs, bpm);
      }
    }
  }
  const hrSamples = [...hrByTime.entries()].sort((a, b) => a[0] - b[0]).map(([tLocalMs, bpm]) => ({ tLocalMs, bpm }));

  if (!hrSamples.length && !hrvSamples.length) return undefined;
  return { date, sleepStartGmt, sleepEndGmt, offsetMs, hrSamples, hrvSamples };
}
