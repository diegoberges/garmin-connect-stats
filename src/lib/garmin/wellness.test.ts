import { describe, expect, it, vi } from 'vitest';
import type { GarminClient } from './client';
import { getDailyHealth, getHeartHistory, getNightRawData, getSedentaryHistory, getWeights } from './wellness';

const ok = <T>(data: T) => Promise.resolve({ data, response: new Response(null, { status: 200 }) });

function mockClient(handlers: Record<string, (opts?: unknown) => Promise<unknown>>): GarminClient {
  return {
    GET: vi.fn((path: string, opts?: unknown) => {
      const fn = handlers[path];
      if (!fn) throw new Error(`Ruta no mockeada: ${path}`);
      return fn(opts);
    }),
    memo: vi.fn((_k: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
  } as unknown as GarminClient;
}

describe('getDailyHealth', () => {
  it('combina resúmenes, sueño y VFC por fecha y respeta la necesidad de sueño', async () => {
    const client = mockClient({
      '/usersummary-service/v2/dailysummaries': () =>
        ok({
          data: [
            {
              calendarDate: '2026-11-01',
              movement: { steps: { value: 9500, goal: 10000 }, floorsAscended: { value: 8 } },
              heartRate: { restingValue: 48 },
              stress: { avgLevel: 25 },
              bodyBattery: { minValue: 20, maxValue: 95, chargedValue: 75, drainedValue: 60 },
              intensityMinutes: { moderate: 30, vigorous: 15 },
            },
            { calendarDate: '2026-10-01', movement: { steps: { value: 100 } } }, // fuera de rango
          ],
        }),
      '/sleep-service/sleep/dailySleepSummariesByDate': () =>
        ok([
          {
            calendarDate: '2026-11-01',
            sleepTimeSeconds: 27000,
            deepSleepSeconds: 5000,
            lightSleepSeconds: 16000,
            remSleepSeconds: 6000,
            awakeSleepSeconds: 600,
            awakeCount: 2,
            avgHeartRate: 51,
            napTimeSeconds: 1200,
            sleepScores: { overall: { value: 84 } },
            averageRespirationValue: 13.5,
            avgSleepStress: 14,
            sleepNeed: { actual: 460, baseline: 450 },
            sleepStartTimestampLocal: 1793487600000,
            sleepEndTimestampLocal: 1793514600000,
            sleepStartTimestampGMT: 1793484000000,
            sleepEndTimestampGMT: 1793511000000,
          },
          {
            calendarDate: '2026-11-02',
            sleepTimeSeconds: 25200,
            sleepNeed: { baseline: 450 },
          },
        ]),
      '/hrv-service/hrv/daily/{fromDate}/{toDate}': () =>
        ok({
          hrvSummaries: [
            { calendarDate: '2026-11-01', lastNightAvg: 65, weeklyAvg: 62, lastNight5MinHigh: 94, status: 'BALANCED' },
            { calendarDate: '2026-10-01', lastNightAvg: 50 },
          ],
        }),
    });

    const days = await getDailyHealth(client, '2026-11-01', '2026-11-02');
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({
      date: '2026-11-01',
      steps: 9500,
      stepGoal: 10000,
      restingHr: 48,
      stressAvg: 25,
      bodyBatteryMax: 95,
      intensityModerate: 30,
      intensityVigorous: 15,
      sleepS: 27000,
      awakeCount: 2,
      sleepAvgHr: 51,
      napS: 1200,
      floorsAscended: 8,
      sleepScore: 84,
      sleepNeedS: 460 * 60,
      hrvLastNight: 65,
      hrvPeak5m: 94,
      hrvStatus: 'BALANCED',
    });
    expect(days[1].sleepNeedS).toBe(450 * 60);
    expect(days[1].steps).toBeUndefined();
  });
});

describe('getHeartHistory', () => {
  it('combina resúmenes (FC reposo, pasos, intensidad), VFC y sueño usando memo', async () => {
    const client = mockClient({
      '/usersummary-service/v2/dailysummaries': () =>
        ok({
          data: [
            {
              calendarDate: '2026-11-01',
              heartRate: { restingValue: 47 },
              movement: { steps: { value: 9200 } },
              intensityMinutes: { moderate: 20, vigorous: 10 },
            },
          ],
        }),
      '/hrv-service/hrv/daily/{fromDate}/{toDate}': () =>
        ok({ hrvSummaries: [{ calendarDate: '2026-11-01', lastNightAvg: 68 }] }),
      '/sleep-service/sleep/dailySleepSummariesByDate': () =>
        ok([{ calendarDate: '2026-11-01', sleepTimeSeconds: 26400, awakeSleepSeconds: 900 }]),
    });

    const days = await getHeartHistory(client, '2026-11-01', '2026-11-02');
    expect(days).toEqual([
      {
        date: '2026-11-01',
        restingHr: 47,
        steps: 9200,
        intensityModerate: 20,
        intensityVigorous: 10,
        hrvLastNight: 68,
        sleepS: 26400,
        awakeS: 900,
      },
      { date: '2026-11-02' },
    ]);
  });
});

describe('getWeights', () => {
  it('convierte gramos a kg, mapea grasa/músculo, filtra inválidos y ordena por fecha', async () => {
    const client = mockClient({
      '/weight-service/weight/range/{startDate}/{endDate}': () =>
        ok({
          dailyWeightSummaries: [
            { summaryDate: '2026-11-03', latestWeight: { weight: 71500, bodyFat: 14.2, muscleMass: 35000 } },
            { summaryDate: '2026-11-01', latestWeight: { weight: 72.1 } },
            { summaryDate: '2026-11-02', latestWeight: { weight: 0 } },
            { summaryDate: '2026-11-04', latestWeight: null },
          ],
        }),
    });

    const weights = await getWeights(client, '2026-11-01', '2026-11-04');
    expect(weights).toEqual([
      { date: '2026-11-01', kg: 72.1 },
      { date: '2026-11-03', kg: 71.5, bodyFatPct: 14.2, muscleMassKg: 35 },
    ]);
  });
});

describe('getSedentaryHistory y getNightRawData', () => {
  it('obtiene sedentarismo por día ignorando fallos puntuales', async () => {
    const client = mockClient({
      '/usersummary-service/usersummary/daily': (opts) => {
        const d = (opts as { params: { query: { calendarDate: string } } }).params.query.calendarDate;
        if (d === '2026-11-02') return Promise.reject(new Error('404'));
        return ok({ calendarDate: d, sedentarySeconds: 32000, activeSeconds: 3600, highlyActiveSeconds: 1800 });
      },
    });
    const out = await getSedentaryHistory(client, '2026-11-01', '2026-11-02');
    expect(out).toEqual([{ date: '2026-11-01', sedentaryS: 32000, activeS: 3600, highlyActiveS: 1800 }]);
  });

  it('alinea muestras nocturnas de FC (UTC → local) y lecturas de VFC 5-min', async () => {
    const startGmt = Date.parse('2026-11-01T22:30:00Z');
    const endGmt = Date.parse('2026-11-02T06:00:00Z');
    const startLocal = startGmt + 3_600_000;
    const client = mockClient({
      '/hrv-service/hrv/{calendarDate}': () =>
        ok({
          hrvReadings: [{ hrvValue: 74, readingTimeLocal: '2026-11-02T01:00:00.000' }],
        }),
      '/wellness-service/wellness/dailyHeartRate': (opts) => {
        const d = (opts as { params: { query: { date: string } } }).params.query.date;
        if (d === '2026-11-01')
          return ok({
            heartRateValues: [
              [startGmt + 600_000, 52],
              [startGmt - 600_000, 75],
            ],
          });
        return ok({
          heartRateValues: [
            [endGmt - 600_000, 48],
            [endGmt + 600_000, 70],
          ],
        });
      },
    });
    const raw = await getNightRawData(client, {
      date: '2026-11-02',
      sleepStartGmt: startGmt,
      sleepEndGmt: endGmt,
      sleepStartLocal: startLocal,
    });
    expect(raw?.hrSamples).toEqual([
      { tLocalMs: startGmt + 600_000 + 3_600_000, bpm: 52 },
      { tLocalMs: endGmt - 600_000 + 3_600_000, bpm: 48 },
    ]);
    expect(raw?.hrvSamples).toEqual([{ tLocalMs: Date.parse('2026-11-02T01:00:00.000Z'), ms: 74 }]);
  });
});
