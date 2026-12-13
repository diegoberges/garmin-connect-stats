import { describe, expect, it } from 'vitest';
import type { Activity } from './garmin/types';
import { frequentRoutes } from './routes';

const run = (id: number, date: string, over: Partial<Activity> = {}): Activity => ({
  id,
  name: `Circuito ${id}`,
  typeKey: 'running',
  startLocal: `${date} 08:00:00`,
  date,
  distanceKm: 10,
  durationS: 3000,
  movingS: 3000,
  avgHr: 150,
  elevationGainM: 40,
  startLat: 41.65,
  startLon: -0.89,
  endLat: 41.65,
  endLon: -0.89,
  hrZonesS: [0, 0, 0, 0, 0],
  bestEfforts: {},
  isPr: false,
  ...over,
});

describe('circuitos de control automáticos', () => {
  it('agrupa rutas frecuentes, ordena por repeticiones y calcula tendencia de ritmo a FC fija', () => {
    const acts: Activity[] = [
      run(1, '2026-09-01', { movingS: 3200, avgHr: 152, name: 'Parque 10K' }),
      run(2, '2026-09-15', { movingS: 3100, avgHr: 150, name: 'Parque 10K' }),
      run(3, '2026-10-01', { movingS: 3000, avgHr: 149, name: 'Parque 10K' }),
      run(4, '2026-10-15', { movingS: 2900, avgHr: 148, name: 'Parque 10K' }),
      // Series anaeróbicas en la misma ruta: se excluyen
      run(5, '2026-10-20', { movingS: 2600, anaerobicTE: 3.2, trainingEffectLabel: 'ANAEROBIC_CAPACITY' }),
      // Otro circuito distinto (solo 2 veces < minRuns 3)
      run(6, '2026-10-22', { distanceKm: 6, startLat: 41.7 }),
      run(7, '2026-10-25', { distanceKm: 6, startLat: 41.7 }),
    ];
    const routes = frequentRoutes(acts);
    expect(routes).toHaveLength(1);
    expect(routes[0].count).toBe(4);
    expect(routes[0].name).toBe('Parque 10K');
    expect(routes[0].refHr).toBe(150);
    expect(routes[0].changePct!).toBeGreaterThan(5);
    expect(routes[0].paceDiffS!).toBeLessThan(-15); // más rápido en s/km
  });

  it('separa circuitos distintos y respeta maxRoutes', () => {
    const acts: Activity[] = [
      run(1, '2026-09-01', { distanceKm: 8, startLat: 41.65 }),
      run(2, '2026-09-08', { distanceKm: 8, startLat: 41.65 }),
      run(3, '2026-09-15', { distanceKm: 8, startLat: 41.65 }),
      run(4, '2026-09-20', { distanceKm: 14, startLat: 41.68 }),
      run(5, '2026-09-27', { distanceKm: 14, startLat: 41.68 }),
      run(6, '2026-10-04', { distanceKm: 14, startLat: 41.68 }),
      run(7, '2026-10-11', { distanceKm: 14, startLat: 41.68 }),
    ];
    const routes = frequentRoutes(acts);
    expect(routes).toHaveLength(2);
    expect(routes[0].count).toBe(4);
    expect(routes[1].count).toBe(3);
  });
});
