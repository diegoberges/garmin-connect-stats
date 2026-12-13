import { describe, expect, it } from 'vitest';
import { predictTime, vdot } from './efficiency';
import type { Activity } from './garmin/types';
import {
  formVerdict,
  calibrateRaces,
  formOffset,
  analyzeRace,
  isVo2Candidate,
  predictionTrend,
  vo2At,
  vo2AtSpeed,
  vo2FromRun,
  vo2Trend,
  vo2AxisRange,
} from './progression';
import { raceTime } from './races';

const run = (date: string, over: Partial<Activity> = {}): Activity => ({
  id: Number(date.replaceAll('-', '')),
  name: 'x',
  typeKey: 'running',
  startLocal: `${date} 08:00:00`,
  date,
  distanceKm: 10,
  durationS: 3000,
  movingS: 3000,
  avgHr: 150,
  hrZonesS: [0, 0, 0, 0, 0],
  bestEfforts: {},
  isPr: false,
  ...over,
});

describe('VO2máx estimado por sesión', () => {
  it('coste de oxígeno a 200 m/min (5:00 /km) ≈ 36,0 ml/kg/min', () => {
    expect(vo2AtSpeed(200)).toBeCloseTo(36.01, 1);
  });

  it('coste del ritmo / fracción de VO2máx: Swain %FCmáx sin reposo y Swain & Leutholtz %HRR con reposo', () => {
    // Sin restingHr → Swain 1994: 10 km en 50 min = 200 m/min → 36,0; 150/192 = 78,1 % → 64,3 % VO2máx
    expect(vo2FromRun(run('2026-11-01'), 192)).toBeCloseTo(36.01 / ((150 / 192 - 0.37) / 0.64), 1);
    // Con restingHr=45 → %HRR = (150 − 45)/(192 − 45) = 0,7143 → 3,5 + (36,01 − 3,5)/0,7143 ≈ 49,0
    expect(vo2FromRun(run('2026-11-01'), 192, 45)).toBeCloseTo(3.5 + (36.01 - 3.5) / ((150 - 45) / (192 - 45)), 1);
    // Usa avgGapSpeedMs cuando está presente (4 m/s = 240 m/min → ~45,1 ml/kg/min)
    expect(vo2FromRun(run('2026-11-01', { avgGapSpeedMs: 4 }), 192, 45)).toBeCloseTo(
      3.5 + (vo2AtSpeed(240) - 3.5) / ((150 - 45) / (192 - 45)),
      1,
    );
  });

  it('descarta FC fuera de rango útil (65–95 % máx o 55–92 % HRR)', () => {
    expect(vo2FromRun(run('2026-11-01', { avgHr: 110 }), 192)).toBeUndefined();
    expect(vo2FromRun(run('2026-11-01', { avgHr: 188 }), 192)).toBeUndefined();
    expect(vo2FromRun(run('2026-11-01', { avgHr: 120 }), 192, 45)).toBeUndefined(); // HRR 51 %
    expect(vo2FromRun(run('2026-11-01', { avgHr: 185 }), 192, 45)).toBeUndefined(); // HRR 95 %
  });

  it('solo carreras continuas de asfalto o cinta, de 20 a 150 min y poco desnivel', () => {
    expect(isVo2Candidate(run('2026-11-01'))).toBe(true);
    expect(isVo2Candidate(run('2026-11-01', { typeKey: 'trail_running' }))).toBe(false);
    expect(isVo2Candidate(run('2026-11-01', { movingS: 900 }))).toBe(false);
    expect(isVo2Candidate(run('2026-11-01', { elevationGainM: 300 }))).toBe(false);
    expect(isVo2Candidate(run('2026-11-01', { avgHr: undefined }))).toBe(false);
    expect(isVo2Candidate(run('2026-11-01', { anaerobicTE: 2.5 }))).toBe(false);
    expect(isVo2Candidate(run('2026-11-01', { trainingEffectLabel: 'ANAEROBIC_CAPACITY' }))).toBe(false);
    expect(isVo2Candidate(run('2026-11-01', { trainingEffectLabel: 'SPEED' }))).toBe(false);
  });

  it('media móvil de 28 días y valor en una fecha', () => {
    const t = vo2Trend([run('2026-10-01'), run('2026-10-10'), run('2026-11-20')], 192);
    expect(t[0].avg28).toBeUndefined();
    expect(t[1].avg28).toBeCloseTo(t[0].value, 5);
    expect(t[2].avg28).toBeUndefined();
    expect(vo2At(t, '2026-11-25')).toBeCloseTo(t[1].avg28!, 5);
    expect(vo2At(t, '2026-09-01')).toBeUndefined();
  });
});

describe('pronósticos a lo largo del tiempo', () => {
  it('cada semana usa el VO2máx estimado (media de 28 días) como VDOT', () => {
    const trend = vo2Trend(
      [run('2026-10-20'), run('2026-10-27'), run('2026-11-10', { movingS: 2800 }), run('2026-11-17')],
      192,
    );
    const p = predictionTrend(trend, 14, '2026-11-22');
    const last = p.at(-1)!;
    expect(last.vdot).toBeCloseTo(vo2At(trend, '2026-11-22')!, 5);
    expect(last.t10k).toBeCloseTo(predictTime(last.vdot!, 10000), 5);
    expect(last.tHalf!).toBeGreaterThan(last.t10k!);
    // Con una carrera más rápida la previsión cambia de una semana a otra (no queda plana)
    const vdots = p.map((x) => x.vdot).filter((x) => x !== undefined);
    expect(new Set(vdots.map((x) => x!.toFixed(3))).size).toBeGreaterThan(1);
    // Antes de tener dos estimaciones no hay pronóstico
    expect(p[0].vdot).toBeUndefined();
  });

  it('sin estimaciones en los 28 días anteriores, no hay pronóstico', () => {
    const trend = vo2Trend([run('2026-08-01'), run('2026-08-05')], 192);
    expect(predictionTrend(trend, 2, '2026-11-22').every((x) => x.vdot === undefined)).toBe(true);
  });
});

describe('competiciones', () => {
  it('tiempo total con pausas si lo hay', () => {
    expect(raceTime({ elapsedS: 3100, durationS: 3000 })).toBe(3100);
    expect(raceTime({ durationS: 3000 })).toBe(3000);
  });

  it('VDOT de la carrera frente a la forma estimada estrictamente previa (sin incluir el mismo día ni >28 d)', () => {
    const trend = vo2Trend([run('2026-10-01'), run('2026-10-10'), run('2026-10-12', { movingS: 2000 })], 192);
    const race = run('2026-10-12', { distanceKm: 10, elapsedS: 2643 });
    const a = analyzeRace(race, trend);
    expect(a.raceVdot).toBeCloseTo(vdot(10000, 2643), 5);
    expect(a.shape).toBeCloseTo(trend[1].avg28!, 5); // ignora el punto del mismo 2026-10-12
    expect(a.diff).toBeCloseTo(a.raceVdot! - a.shape!, 5);
    expect(analyzeRace(run('2026-12-01', { distanceKm: 10, elapsedS: 2643 }), trend).shape).toBeUndefined();
    expect(analyzeRace(run('2026-10-12', { typeKey: 'cycling' }), trend).raceVdot).toBeUndefined();
    expect(analyzeRace(run('2026-10-12', { typeKey: 'trail_running' }), trend).raceVdot).toBeUndefined();
  });
});

describe('carrera frente a la forma, en palabras', () => {
  it('por encima, en línea o por debajo con un margen de 1 de VDOT', () => {
    expect(formVerdict(1.2).dir).toBe('above');
    expect(formVerdict(0.6).dir).toBe('inline');
    expect(formVerdict(-0.9).dir).toBe('inline');
    expect(formVerdict(-3.2)).toEqual({ dir: 'below', arrow: '↓', text: 'por debajo de tu forma' });
  });
});

describe('vo2AxisRange', () => {
  it('se centra en Garmin, su margen y la media, sin que una carrera suelta abra el eje', () => {
    // Garmin 52,5 con margen 49,9–55,1; media 47–50; carreras de 39,5 (suelta) a 53
    const runs = [39.5, 45.5, 46, 47, 48, 48.7, 49, 50, 51, 51.9, 53];
    const r = vo2AxisRange([49.9, 55.1, 52.5, 47, 50], runs)!;
    expect(r).toEqual({ min: 44, max: 56, ticks: 6 });
  });

  it('con datos casi planos abre al menos 3 intervalos; sin datos, nada', () => {
    expect(vo2AxisRange([52.4, 52.5], [])).toEqual({ min: 48, max: 56, ticks: 4 });
    expect(vo2AxisRange([], [])).toBeUndefined();
  });
});

describe('calibración de la forma en carrera', () => {
  it('formOffset: mediana con 3 carreras o más; si no, 0', () => {
    expect(formOffset([-4, -3, -5])).toBe(-4);
    expect(formOffset([-4, -2])).toBe(0);
  });
  it('calibrateRaces descuenta la diferencia habitual', () => {
    const m = new Map([
      [1, { raceVdot: 45, shape: 49, diff: -4 }],
      [2, { raceVdot: 44, shape: 49, diff: -5 }],
      [3, { raceVdot: 47, shape: 49, diff: -2 }],
      [4, { raceVdot: undefined, shape: 49, diff: undefined }],
    ]);
    const { offset, analyses } = calibrateRaces(m);
    expect(offset).toBe(-4);
    expect(analyses.get(1)!.diff).toBe(0);
    expect(analyses.get(3)!.diff).toBe(2);
    expect(analyses.get(4)!.diff).toBeUndefined();
  });
});
