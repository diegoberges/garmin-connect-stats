import { describe, expect, it, vi } from 'vitest';
import type { GarminClient } from './client';
import { getDailyHealth, getHeartHistory, getWeights } from './wellness';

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
              movement: { steps: { value: 9500, goal: 10000 } },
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
            sleepScores: { overall: { value: 84 } },
            averageRespirationValue: 13.5,
            avgSleepStress: 14,
            sleepNeed: { actual: 460, baseline: 450 },
            sleepStartTimestampLocal: 1793487600000,
            sleepEndTimestampLocal: 1793514600000,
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
            { calendarDate: '2026-11-01', lastNightAvg: 65, weeklyAvg: 62, status: 'BALANCED' },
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
      sleepScore: 84,
      sleepNeedS: 460 * 60,
      hrvLastNight: 65,
      hrvStatus: 'BALANCED',
    });
    expect(days[1].sleepNeedS).toBe(450 * 60);
    expect(days[1].steps).toBeUndefined();
  });
});

describe('getHeartHistory', () => {
  it('pide solo resúmenes y VFC usando memo', async () => {
    const client = mockClient({
      '/usersummary-service/v2/dailysummaries': () =>
        ok({ data: [{ calendarDate: '2026-11-01', heartRate: { restingValue: 47 } }] }),
      '/hrv-service/hrv/daily/{fromDate}/{toDate}': () =>
        ok({ hrvSummaries: [{ calendarDate: '2026-11-01', lastNightAvg: 68 }] }),
    });

    const days = await getHeartHistory(client, '2026-11-01', '2026-11-02');
    expect(days).toEqual([{ date: '2026-11-01', restingHr: 47, hrvLastNight: 68 }, { date: '2026-11-02' }]);
  });
});

describe('getWeights', () => {
  it('convierte gramos a kg, respeta valores ya en kg, filtra inválidos y ordena por fecha', async () => {
    const client = mockClient({
      '/weight-service/weight/range/{startDate}/{endDate}': () =>
        ok({
          dailyWeightSummaries: [
            { summaryDate: '2026-11-03', latestWeight: { weight: 71500 } },
            { summaryDate: '2026-11-01', latestWeight: { weight: 72.1 } },
            { summaryDate: '2026-11-02', latestWeight: { weight: 0 } },
            { summaryDate: '2026-11-04', latestWeight: null },
          ],
        }),
    });

    const weights = await getWeights(client, '2026-11-01', '2026-11-04');
    expect(weights).toEqual([
      { date: '2026-11-01', kg: 72.1 },
      { date: '2026-11-03', kg: 71.5 },
    ]);
  });
});
