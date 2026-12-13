import { describe, expect, it } from 'vitest';
import { buildRaceSplits, parseTargetTime, simulateTaper, trainingPaceZones } from './planner';

describe('planner', () => {
  it('calcula las 5 zonas de ritmo de Daniels ordenadas de más lenta a más rápida', () => {
    const zones = trainingPaceZones(50);
    expect(zones).toHaveLength(5);
    for (const z of zones) {
      expect(z.slowPaceS).toBeGreaterThan(z.fastPaceS);
    }
    expect(zones[0].fastPaceS).toBeGreaterThan(zones[3].fastPaceS);
  });

  it('construye parciales cuya suma coincide exactamente con el tiempo objetivo', () => {
    const even = buildRaceSplits(10, 2700, 'even');
    expect(even).toHaveLength(10);
    expect(even.at(-1)?.cumS).toBe(2700);
    expect(even[0].splitS).toBe(270);

    const neg = buildRaceSplits(21.0975, 5700, 'negative');
    expect(neg).toHaveLength(22);
    expect(neg.at(-1)?.cumS).toBe(5700);
    expect(neg[0].paceSPerKm).toBeGreaterThan(neg[20].paceSPerKm);
  });

  it('simula escenarios de tapering exponencial aumentando la frescura al recortar carga', () => {
    const scenarios = simulateTaper(50, 62, 55, '2026-11-01', 14, [40, 50, 60]);
    expect(scenarios).toHaveLength(3);
    expect(scenarios[2].finalFormPct).toBeGreaterThan(scenarios[0].finalFormPct);
    expect(scenarios[1].dates).toEqual(expect.arrayContaining(['2026-11-02', '2026-11-15']));
    expect(scenarios[0].finalFormPct).toBeGreaterThan(-10);
  });

  it('parsea objetivos MM:SS y H:MM:SS ignorando entradas inválidas', () => {
    expect(parseTargetTime('44:30')).toBe(2670);
    expect(parseTargetTime('1:35:00')).toBe(5700);
    expect(parseTargetTime('abc')).toBeUndefined();
    expect(parseTargetTime('1:99:00')).toBeUndefined();
  });
});
