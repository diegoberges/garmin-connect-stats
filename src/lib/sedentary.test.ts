import { describe, expect, it } from 'vitest';
import type { DayHealth, SedentaryDay } from './garmin/types';
import { analyzeSedentary } from './sedentary';

const sed = (date: string, hours: number): SedentaryDay => ({
  date,
  sedentaryS: hours * 3600,
  activeS: 3600,
  highlyActiveS: 1800,
});

describe('sedentarismo frente a AFMV (Ekelund 2020)', () => {
  it('pide al menos 3 días con dato', () => {
    expect(analyzeSedentary([sed('2026-11-01', 8), sed('2026-11-02', 8)], [])).toBeUndefined();
  });

  it('≥ 9,5 h sentado compensado con ≥ 35 min/día de AFMV queda en ok', () => {
    const s = [sed('2026-11-01', 10), sed('2026-11-02', 10.5), sed('2026-11-03', 9.5)];
    const h: DayHealth[] = [
      { date: '2026-11-01', intensityModerate: 20, intensityVigorous: 20 },
      { date: '2026-11-02', intensityModerate: 0, intensityVigorous: 0 },
      { date: '2026-11-03', intensityModerate: 40, intensityVigorous: 0 },
    ];
    // El día 2 usa las zonas de FC de la actividad (Z2–Z5 sin ×2 = 45 min)
    const acts = [{ date: '2026-11-02', hrZonesS: [300, 1200, 900, 600, 0] }];
    const res = analyzeSedentary(s, h, acts)!;
    expect(res.avgSedentaryH).toBeCloseTo(10, 5);
    expect(res.avgMvpaMin).toBeCloseTo((40 + 45 + 40) / 3, 1);
    expect(res.tone).toBe('ok');
    expect(res.label).toMatch(/compensadas/);
  });

  it('≥ 9,5 h sentado sin suficiente actividad avisa en ámbar', () => {
    const s = [sed('2026-11-01', 10.5), sed('2026-11-02', 11), sed('2026-11-03', 10)];
    const res = analyzeSedentary(s, [{ date: '2026-11-01', intensityModerate: 15 }])!;
    expect(res.tone).toBe('warn');
  });
});
