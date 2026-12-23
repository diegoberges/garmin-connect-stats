import { describe, expect, it } from 'vitest';
import {
  deltaTrend,
  hrvAdaptation,
  hrvTrend,
  median,
  RHR_ALERT_BPM,
  RHR_MIN_ALERT_BPM,
  rhrAlertThreshold,
  rhrTrend,
  sleepRange,
  todayStatus,
  weeklyIntensity,
} from './baseline';
import { addDays } from './dates';
import type { DayHealth } from './garmin/types';

/** n días consecutivos terminando en 2026-11-22, con valores por defecto estables. */
function series(n: number, f: (i: number) => Partial<DayHealth> = () => ({})): DayHealth[] {
  return Array.from({ length: n }, (_, i) => ({
    date: addDays('2026-11-22', i - n + 1),
    hrvLastNight: 60 + (i % 3) - 1,
    restingHr: 50,
    sleepRespiration: 14,
    sleepS: 8 * 3600,
    sleepNeedS: 8 * 3600,
    ...f(i),
  }));
}
const fmt = { ms: (v: number) => `${Math.round(v)} ms`, hm: (s: number) => `${Math.round(s / 60)} min` };

describe('median', () => {
  it('par e impar', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeUndefined();
  });
});

describe('hrvTrend', () => {
  it('no da banda hasta tener 21 noches previas', () => {
    const t = hrvTrend(series(15));
    expect(t.at(-1)!.low).toBeUndefined();
    expect(t.at(-1)!.nights).toBe(14);
  });
  it('banda alrededor de la media geométrica y media de 7 días dentro', () => {
    const p = hrvTrend(series(70)).at(-1)!;
    expect(p.low!).toBeLessThan(60);
    expect(p.high!).toBeGreaterThan(59);
    expect(p.avg7!).toBeGreaterThan(p.low!);
    expect(p.avg7!).toBeLessThan(p.high!);
  });

  it('calcula cv7 de ln(VFC) y clasifica la matriz Media × CV (Plews/Altini)', () => {
    const stable = series(70, (i) => ({ hrvLastNight: 60 + (i % 2 ? 1 : -1) }));
    const last = hrvTrend(stable).at(-1)!;
    expect(last.cv7).toBeGreaterThan(0);
    expect(last.cvBase).toBeDefined();
    expect(last.cvHigh).toBeDefined();
    expect(hrvAdaptation(last)?.state).toBe('ok');
    expect(hrvAdaptation(last)?.label).toMatch(/Estable/);

    // VFC baja e inestable → fatiga/estrés
    const fatigued = series(70, (i) => (i >= 63 ? { hrvLastNight: i % 2 ? 32 : 58 } : { hrvLastNight: 65 }));
    const fLast = hrvTrend(fatigued).at(-1)!;
    expect(fLast.avg7!).toBeLessThan(fLast.low!);
    expect(hrvAdaptation(fLast)).toMatchObject({ state: 'warn', cvElevated: true });

    // VFC alta e inestable → posible sobrecompensación
    const over = series(70, (i) => (i >= 63 ? { hrvLastNight: i % 2 ? 70 : 140 } : { hrvLastNight: 65 }));
    const oLast = hrvTrend(over).at(-1)!;
    expect(oLast.avg7!).toBeGreaterThan(oLast.high!);
    expect(hrvAdaptation(oLast)?.state).toBe('warn');
  });
});

describe('deltaTrend', () => {
  it('diferencia frente a la mediana de los días previos', () => {
    const days = series(40, (i) => ({ restingHr: i === 39 ? 57 : 50 }));
    const last = deltaTrend(days, (d) => d.restingHr, 60).at(-1)!;
    expect(last.base).toBe(50);
    expect(last.delta).toBe(7);
  });
});

describe('sleepRange', () => {
  it('media ± 1 DE de los 60 días previos, con un suelo de 45 min', () => {
    const r = sleepRange(
      series(61, () => ({ sleepS: 7 * 3600 })),
      '2026-11-22',
    )!;
    expect(r.low).toBe(7 * 3600 - 45 * 60);
    expect(r.high).toBe(7 * 3600 + 45 * 60);
    const wide = sleepRange(
      series(61, (i) => ({ sleepS: (i % 2 ? 5 : 9) * 3600 })),
      '2026-11-22',
    )!;
    expect(wide.low / 3600).toBeCloseTo(5, 1);
  });

  it('no cuenta la propia noche y calibra con menos de 21', () => {
    const r = sleepRange(
      series(61, (i) => ({ sleepS: i === 60 ? 3600 : 7 * 3600 })),
      '2026-11-22',
    )!;
    expect(r.low).toBe(7 * 3600 - 45 * 60);
    expect(
      sleepRange(
        series(21, () => ({ sleepS: 7 * 3600 })),
        '2026-11-22',
      ),
    ).toBeUndefined();
    expect(
      sleepRange(
        series(22, () => ({ sleepS: 7 * 3600 })),
        '2026-11-22',
      ),
    ).toBeDefined();
  });
});

describe('todayStatus', () => {
  it('normal cuando todo está en rango', () => {
    expect(todayStatus(series(70), fmt).state).toBe('normal');
  });
  it('alerta con FC alta, respiración alta y HRV baja', () => {
    const days = series(70, (i) => (i >= 63 ? { restingHr: 58, sleepRespiration: 16, hrvLastNight: 40 } : {}));
    const s = todayStatus(days, fmt);
    expect(s.warns).toBe(3);
    expect(s.state).toBe('alert');
  });
  it('calibrando sin historial', () => {
    expect(todayStatus(series(5), fmt).state).toBe('calibrating');
  });

  it('umbral adaptativo de FC en reposo entre 3 y 5 ppm según la variabilidad personal', () => {
    expect(rhrAlertThreshold(Array(40).fill(45), 45)).toBe(RHR_MIN_ALERT_BPM);
    const noisy = Array.from({ length: 40 }, (_, i) => 45 + (i % 2 ? 4 : -4));
    expect(rhrAlertThreshold(noisy, 45)).toBe(RHR_ALERT_BPM);
    // Corredor estable (base 45, MAD 1 → 2×1,4826 = 3,0 ppm): +3,5 ppm ya avisa
    const stable = series(70, (i) => ({ restingHr: i === 69 ? 49 : 45 + ((i % 3) - 1) }));
    const last = rhrTrend(stable).at(-1)!;
    expect(last.threshold).toBe(3);
    expect(todayStatus(stable, fmt).signals.find((s) => s.key === 'rhr')?.state).toBe('warn');
  });
});

describe('weeklyIntensity', () => {
  it('suma moderados y vigorosos ×2 por semana de lunes a domingo', () => {
    const days: DayHealth[] = [
      { date: '2026-11-16', intensityModerate: 30, intensityVigorous: 10 }, // lunes
      { date: '2026-11-22', intensityModerate: 20, intensityVigorous: 0 }, // domingo misma semana
      { date: '2026-11-15', intensityModerate: 100, intensityVigorous: 0 }, // semana anterior
    ];
    const w = weeklyIntensity(days, 2, '2026-11-22');
    expect(w.map((x) => x.total)).toEqual([100, 70]);
    expect(w[1].vigorousX2).toBe(20);
  });

  it('si Garmin da 0, usa las zonas de FC de las actividades (Z2–Z3 moderados, Z4–Z5 vigorosos)', () => {
    const days: DayHealth[] = [{ date: '2026-11-21', intensityModerate: 0, intensityVigorous: 0 }];
    const acts = [{ date: '2026-11-21', hrZonesS: [300, 600, 1200, 600, 0] }]; // 10+20 min mod., 10 min vig.
    const w = weeklyIntensity(days, 1, '2026-11-22', acts);
    expect(w[0].moderate).toBe(30);
    expect(w[0].vigorousX2).toBe(20);
    expect(w[0].total).toBe(50);
  });

  it('cada día toma lo mayor entre Garmin y las actividades, sin sumar los dos', () => {
    const days: DayHealth[] = [{ date: '2026-11-17', intensityModerate: 45, intensityVigorous: 1 }];
    const acts = [{ date: '2026-11-17', hrZonesS: [0, 600, 0, 300, 0] }]; // 10 min mod., 5 min vig.
    const w = weeklyIntensity(days, 1, '2026-11-22', acts);
    expect(w[0].moderate).toBe(45);
    expect(w[0].vigorousX2).toBe(10);
  });
});
