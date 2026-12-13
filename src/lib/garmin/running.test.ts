import { describe, expect, it, vi } from 'vitest';
import type { GarminClient } from './client';
import {
  getActivities,
  getActivity,
  getAllActivities,
  getAllRuns,
  getHrReference,
  getHrZones,
  getRaces,
  getRuns,
  getVo2Max,
  isRace,
  mapActivity,
} from './running';
import type { ApiActivity } from './types';

const ok = <T>(data: T) => Promise.resolve({ data, response: new Response(null, { status: 200 }) });

const api = (eventType: unknown) =>
  ({ activityId: 1, startTimeLocal: '2026-11-08 09:00:00', distance: 10000, eventType }) as unknown as ApiActivity;

describe('competiciones', () => {
  it('lee el tipo de evento, GAP y coordenadas de salida y llegada', () => {
    expect(mapActivity(api({ typeId: 1, typeKey: 'race' })).eventTypeKey).toBe('race');
    expect(mapActivity(api(null)).eventTypeKey).toBeUndefined();
    const mapped = mapActivity({
      activityId: 9,
      startTimeLocal: '2026-11-08 09:00:00',
      distance: 10000,
      avgGradeAdjustedSpeed: 3.6,
      startLatitude: 41.65,
      startLongitude: -0.89,
      endLatitude: 41.66,
      endLongitude: -0.88,
    } as unknown as ApiActivity);
    expect(mapped.avgGapSpeedMs).toBe(3.6);
    expect(mapped.endLat).toBe(41.66);
    expect(mapped.endLon).toBe(-0.88);
  });

  it('solo cuenta como competición lo marcado como race (la API puede ignorar el filtro)', () => {
    expect(isRace(mapActivity(api({ typeKey: 'race' })))).toBe(true);
    expect(isRace(mapActivity(api({ typeKey: 'uncategorized' })))).toBe(false);
    expect(isRace(mapActivity(api(undefined)))).toBe(false);
  });
});

describe('getActivities y derivados', () => {
  it('pagina de 100 en 100 y ordena de más reciente a más antigua', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      activityId: i + 1,
      startTimeLocal: `2026-10-01 08:${String(i % 60).padStart(2, '0')}:00`,
      distance: 5000,
      duration: 1500,
    }));
    const page2 = [{ activityId: 101, startTimeLocal: '2026-11-10 09:00:00', distance: 10000, duration: 3000 }];
    const GET = vi
      .fn()
      .mockResolvedValueOnce(await ok(page1))
      .mockResolvedValueOnce(await ok(page2));
    const client = {
      GET,
      memo: vi.fn((_k: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
    } as unknown as GarminClient;

    const list = await getActivities(client, '2026-01-01', '2026-12-31', 'running');
    expect(list).toHaveLength(101);
    expect(list[0].id).toBe(101);
    expect(GET).toHaveBeenCalledTimes(2);
  });

  it('getRuns, getAllRuns, getAllActivities y getRaces delegan y filtran competiciones', async () => {
    const GET = vi.fn(() =>
      ok([
        api({ typeKey: 'race' }),
        { activityId: 2, startTimeLocal: '2026-11-09 09:00:00', distance: 5000, eventType: { typeKey: 'training' } },
      ]),
    );
    const memo = vi.fn((_k: string, _ttl: number, fn: () => Promise<unknown>) => fn());
    const client = { GET, memo } as unknown as GarminClient;

    expect(await getRuns(client, '2026-11-01', '2026-11-10')).toHaveLength(2);
    expect(await getAllRuns(client, '2026-11-10')).toHaveLength(2);
    expect(await getAllActivities(client, '2026-11-10')).toHaveLength(2);
    const races = await getRaces(client, '2026-11-10');
    expect(races).toHaveLength(1);
    expect(races[0].id).toBe(1);
  });
});

describe('getActivity', () => {
  it('combina el detalle (extra y personalRecord) con el listado del día', async () => {
    const client = {
      GET: vi.fn((path: string) => {
        if (path.includes('/activity/{activityId}')) {
          return ok({
            metadataDTO: { personalRecord: true },
            summaryDTO: {
              startTimeLocal: '2026-11-08 09:00:00',
              elevationLoss: 42,
              directWorkoutRpe: 70,
              directWorkoutFeel: 75,
              averagePower: 280,
            },
          });
        }
        return ok([{ activityId: 42, startTimeLocal: '2026-11-08 09:00:00', distance: 10000, duration: 2800 }]);
      }),
    } as unknown as GarminClient;

    const act = await getActivity(client, 42);
    expect(act?.isPr).toBe(true);
    expect(act?.extra.elevationLossM).toBe(42);
    expect(act?.extra.rpe).toBe(7);
    expect(act?.extra.avgPower).toBe(280);
  });

  it('devuelve undefined si falta el resumen o no aparece en el día', async () => {
    const emptyClient = { GET: vi.fn(() => ok({})) } as unknown as GarminClient;
    expect(await getActivity(emptyClient, 1)).toBeUndefined();

    const notFoundClient = {
      GET: vi.fn((path: string) =>
        path.includes('/activity/{activityId}')
          ? ok({ summaryDTO: { startTimeLocal: '2026-11-08 09:00:00' } })
          : ok([]),
      ),
    } as unknown as GarminClient;
    expect(await getActivity(notFoundClient, 99)).toBeUndefined();
  });
});

describe('getHrZones, getHrReference y getVo2Max', () => {
  it('elige las zonas del deporte o DEFAULT, y extrae referencia válida', async () => {
    const client = {
      GET: vi.fn(() =>
        ok([
          {
            sport: 'DEFAULT',
            zone1Floor: 100,
            zone2Floor: 120,
            zone3Floor: 140,
            zone4Floor: 160,
            zone5Floor: 180,
            maxHeartRateUsed: 190,
            restingHeartRateUsed: 50,
            trainingMethod: 'HR_RESERVE',
            lactateThresholdHeartRateUsed: 171,
          },
          {
            sport: 'RUNNING',
            zone1Floor: 110,
            zone2Floor: 130,
            zone3Floor: 150,
            zone4Floor: 165,
            zone5Floor: 182,
            maxHeartRateUsed: 192,
            restingHeartRateUsed: 48,
            trainingMethod: 'LACTATE_THRESHOLD',
            lactateThresholdHeartRateUsed: 172,
          },
        ]),
      ),
    } as unknown as GarminClient;

    expect(await getHrZones(client, 'RUNNING')).toEqual({
      floors: [110, 130, 150, 165, 182],
      maxHr: 192,
      restingHr: 48,
      trainingMethod: 'LACTATE_THRESHOLD',
      lthr: 172,
    });
    expect(await getHrZones(client, 'SWIMMING')).toEqual({
      floors: [100, 120, 140, 160, 180],
      maxHr: 190,
      restingHr: 50,
      trainingMethod: 'HR_RESERVE',
      lthr: 171,
    });
    expect(await getHrReference(client)).toEqual({
      restingHr: 50,
      maxHr: 190,
      floors: [100, 120, 140, 160, 180],
      trainingMethod: 'HR_RESERVE',
      lthr: 171,
    });

    const invalidFloors = {
      GET: vi.fn(() =>
        ok([{ sport: 'DEFAULT', zone1Floor: 120, zone2Floor: 110, maxHeartRateUsed: 190, restingHeartRateUsed: 50 }]),
      ),
    } as unknown as GarminClient;
    expect(await getHrReference(invalidFloors)).toEqual({ restingHr: 50, maxHr: 190 });

    const empty = { GET: vi.fn(() => ok([])) } as unknown as GarminClient;
    expect(await getHrZones(empty)).toBeUndefined();
    expect(await getHrReference(empty)).toBeUndefined();
  });

  it('mapea puntos de VO2máx priorizando el valor preciso', async () => {
    const client = {
      GET: vi.fn(() =>
        ok([
          { generic: { calendarDate: '2026-11-01', vo2MaxPreciseValue: 53.4, vo2MaxValue: 53 } },
          { generic: { calendarDate: '2026-11-02', vo2MaxValue: 54 } },
          { generic: { calendarDate: '2026-11-03' } },
        ]),
      ),
    } as unknown as GarminClient;

    expect(await getVo2Max(client, '2026-11-01', '2026-11-03')).toEqual([
      { date: '2026-11-01', value: 53.4 },
      { date: '2026-11-02', value: 54 },
    ]);
  });
});
