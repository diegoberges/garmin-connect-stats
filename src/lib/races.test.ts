import { describe, expect, it } from 'vitest';
import { categoryProgress, bestRaceIds, raceCategory } from './races';
import type { Activity } from './garmin/types';

const race = (id: number, distanceKm: number, durationS: number, typeKey = 'running') =>
  ({ id, distanceKm, durationS, typeKey }) as Activity;

describe('competiciones', () => {
  it('clasifica por distancia con margen de GPS y deja el trail aparte', () => {
    expect(raceCategory(race(1, 5.08, 0))).toBe('5K');
    expect(raceCategory(race(1, 10.21, 0))).toBe('10K');
    expect(raceCategory(race(1, 21.3, 0))).toBe('Media');
    expect(raceCategory(race(1, 42.6, 0))).toBe('Maratón');
    expect(raceCategory(race(1, 15, 0))).toBe('Otra');
    expect(raceCategory(race(1, 21.1, 0, 'trail_running'))).toBe('Otra');
  });
  it('marca la mejor de cada categoría', () => {
    const ids = bestRaceIds([race(1, 10.1, 2700), race(2, 10.0, 2600), race(3, 5.0, 1300), race(4, 15, 100)]);
    expect([...ids].sort()).toEqual([2, 3]);
  });
});

describe('progresión por distancia', () => {
  const r10 = (id: number, day: string, s: number) =>
    ({
      id,
      typeKey: 'running',
      distanceKm: 10,
      startLocal: `${day} 09:00:00`,
      date: day,
      elapsedS: s,
      durationS: s,
    }) as unknown as Parameters<typeof categoryProgress>[0][number];

  it('mejor marca y cuánto bajaste respecto a la mejor anterior', () => {
    const p = categoryProgress(
      [r10(1, '2024-03-01', 3000), r10(2, '2024-10-01', 2950), r10(3, '2025-04-01', 2880), r10(4, '2025-09-01', 2990)],
      '10K',
    )!;
    expect(p.best.id).toBe(3);
    expect(p.previousBest?.id).toBe(2);
    expect(p.improvementS).toBe(70);
    expect(p.count).toBe(4);
  });

  it('una sola competición: sin marca anterior; sin ninguna, nada', () => {
    expect(categoryProgress([r10(1, '2024-03-01', 3000)], '10K')!.previousBest).toBeUndefined();
    expect(categoryProgress([], '5K')).toBeUndefined();
  });
});
