import { describe, expect, it } from 'vitest';
import { raceReadiness, volumeAdjustedTime } from './race-readiness';

describe('predicción ajustada por volumen y preparación específica', () => {
  it('no penaliza 10K y ajusta media y maratón cuando el volumen semanal es bajo', () => {
    const tenK = volumeAdjustedTime(50, 10_000, 25);
    expect(tenK.penaltyPct).toBe(0);
    expect(tenK.adjustedS).toBe(tenK.vdotS);

    const halfLow = volumeAdjustedTime(50, 21_097.5, 25);
    const halfHigh = volumeAdjustedTime(50, 21_097.5, 60);
    expect(halfLow.penaltyPct).toBeGreaterThan(2);
    expect(halfLow.adjustedS).toBeGreaterThan(halfLow.vdotS);
    expect(halfHigh.penaltyPct).toBe(0);

    const marLow = volumeAdjustedTime(50, 42_195, 35);
    expect(marLow.penaltyPct).toBeCloseTo(8, 1);
    expect(marLow.adjustedS - marLow.vdotS).toBeGreaterThan(10 * 60);
  });

  it('evalúa la preparación específica con 12 semanas de volumen y 4 tiradas más largas', () => {
    // 48 carreras de 10 km en 12 semanas = 40 km/sem + 4 tiradas de 20 km → ~480+80... -> 46,7 km/sem
    const runs = [
      ...Array.from({ length: 44 }, (_, i) => ({
        date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
        distanceKm: 10,
      })),
      { date: '2026-11-01', distanceKm: 20 },
      { date: '2026-11-08', distanceKm: 20 },
      { date: '2026-11-15', distanceKm: 20 },
      { date: '2026-11-22', distanceKm: 20 },
    ];
    const r = raceReadiness(runs, '2026-11-25');
    expect(r.weeklyKm12).toBeCloseTo((440 + 80) / 12, 1);
    expect(r.avgTopLongKm).toBe(20);
    expect(r.distances.find((d) => d.label === '10K')?.status).toBe('ready');
    expect(r.distances.find((d) => d.label === 'Media maratón')?.status).toBe('ready');
    expect(r.distances.find((d) => d.label === 'Maratón')?.status).toBe('building');
  });
});
