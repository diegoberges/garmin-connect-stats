import { describe, expect, it } from 'vitest';
import {
  YEAR_DAYS,
  dailyCumulative,
  dayIndex,
  monthlyQuality,
  pctVs,
  volumeDir,
  cumulative,
  monthlyTotals,
  yearSummary,
  yearToDate,
} from './compare';
import type { Activity } from './garmin/types';

const a = (date: string, km: number, movingS = 3000, avgHr?: number): Activity =>
  ({
    id: 1,
    name: 'x',
    typeKey: 'running',
    startLocal: `${date} 08:00:00`,
    date,
    distanceKm: km,
    durationS: movingS,
    movingS,
    avgHr,
    hrZonesS: [0, 0, 0, 0, 0],
    bestEfforts: {},
    isPr: false,
  }) as Activity;

const acts = [
  a('2025-01-10', 10),
  a('2025-01-20', 5),
  a('2025-03-01', 21, 7200, 150),
  a('2026-01-05', 8),
  a('2026-11-30', 12),
];

describe('comparador', () => {
  it('totales por mes del año pedido', () => {
    const m = monthlyTotals(acts, 2025);
    expect(m[0]).toEqual({ km: 15, movingS: 6000, sessions: 2 });
    expect(m[2].km).toBe(21);
    expect(m[1].sessions).toBe(0);
  });
  it('acumulado con meses futuros a null', () => {
    expect(cumulative([1, 2, 3, 4], 3)).toEqual([1, 3, 6, null]);
  });
  it('resumen anual con mejor mes y FC ponderada', () => {
    const s = yearSummary(acts, 2025, true);
    expect(s.sessions).toBe(3);
    expect(s.km).toBe(36);
    expect(s.bestMonth).toBe(2);
    expect(s.avgHr).toBe(150);
  });
  it('año hasta la fecha', () => {
    expect(yearToDate(acts, 2026, '11-22').km).toBe(8);
    expect(yearToDate(acts, 2025, '11-22').km).toBe(36);
  });
});

describe('comparador: frente a otro año', () => {
  it('porcentaje y dirección sin juicio (±1 % es igual)', () => {
    expect(pctVs(118, 100)).toBeCloseTo(18, 5);
    expect(pctVs(5, 0)).toBeUndefined();
    expect(volumeDir(18)).toBe('more');
    expect(volumeDir(-0.5)).toBe('same');
    expect(volumeDir(-12)).toBe('less');
  });
});

describe('comparador: acumulado diario', () => {
  const a = (date: string, km: number) =>
    ({ date, distanceKm: km }) as unknown as Parameters<typeof dailyCumulative>[0][number];

  it('365 días; el 29 de febrero cuenta con el 28', () => {
    expect(YEAR_DAYS).toHaveLength(365);
    expect(dayIndex('02-29')).toBe(dayIndex('02-28'));
    expect(dayIndex('12-31')).toBe(364);
  });

  it('acumula por día y corta el año en curso en hoy', () => {
    const acts = [a('2026-01-02', 5), a('2026-01-02', 3), a('2026-01-05', 10), a('2025-01-03', 99)];
    const c = dailyCumulative(acts, 2026, (x) => x.distanceKm, '01-04');
    expect(c[0]).toBe(0);
    expect(c[1]).toBe(8);
    expect(c[3]).toBe(8);
    expect(c[4]).toBeNull();
    expect(dailyCumulative(acts, 2026, (x) => x.distanceKm).at(-1)).toBe(18);
  });
});

describe('comparador: calidad mensual y carga', () => {
  it('calcula ritmo a FC fija, VO2máx estimado y carga TRIMP por mes', () => {
    const q = monthlyQuality(
      [
        { ...a('2025-03-01', 10, 3000, 150), trainingEffectLabel: 'AEROBIC_BASE' },
        { ...a('2025-03-10', 10, 2900, 150), trainingEffectLabel: 'AEROBIC_BASE' },
      ],
      2025,
      { restingHr: 45, maxHr: 190 },
      150,
    );
    expect(q[2].comparableRuns).toBe(2);
    expect(q[2].paceAtRefHr).toBeCloseTo(295, 0);
    expect(q[2].vo2).toBeGreaterThan(40);
    expect(q[2].load).toBeGreaterThan(0);
    expect(q[0].comparableRuns).toBe(0);
    expect(q[0].paceAtRefHr).toBeUndefined();
  });
});
