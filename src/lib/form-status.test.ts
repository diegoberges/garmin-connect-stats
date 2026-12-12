import { describe, expect, it } from 'vitest';
import type { Activity } from './garmin/types';
import { formStatus, freshnessByDate, rampText } from './form-status';
import type { HrParams } from './load';

const act = (date: string, over: Partial<Activity> = {}): Activity => ({
  id: 1,
  name: 'x',
  typeKey: 'running',
  startLocal: `${date} 08:00:00`,
  date,
  distanceKm: 10,
  durationS: 3000,
  movingS: 3000,
  hrZonesS: [600, 1200, 600, 600, 0],
  bestEfforts: {},
  isPr: false,
  avgHr: 150,
  ...over,
});
const HR: HrParams = { restingHr: 43, maxHr: 192 };
const today = '2026-11-27';
const daysAgo = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

describe('estado de forma de hoy', () => {
  it('sin historial suficiente está calibrando: sin zona ni avisos', () => {
    const s = formStatus([act(daysAgo(2))], today, HR);
    expect(s.zone).toBeUndefined();
    expect(s.ratio).toBeUndefined();
    expect(s.warnings).toEqual([]);
  });

  it('con carga estable: zona, cambio en 7 días y frescura por día', () => {
    const acts = Array.from({ length: 120 }, (_, i) => act(daysAgo(i * 2)));
    const s = formStatus(acts, today, HR);
    expect(s.zone).toBeDefined();
    expect(s.fitnessChange7).toBeDefined();
    expect(s.now!.date).toBe(today);
    expect(freshnessByDate(s.points).get(today)).toBeCloseTo(s.now!.form, 10);
  });

  it('un bloque brusco tras semanas suaves pide atención (ratio, rampa y subida semanal)', () => {
    const easy = Array.from({ length: 60 }, (_, i) => act(daysAgo(20 + i * 3), { movingS: 1800 }));
    const hard = Array.from({ length: 14 }, (_, i) => act(daysAgo(i + 1), { movingS: 7200, avgHr: 170 }));
    const s = formStatus([...hard, ...easy], today, HR);
    expect(s.warnings.join(' ')).toMatch(/ratio agudo:crónico/);
    expect(s.warnings.join(' ')).toMatch(/rampa/);
  });

  it('texto de la rampa', () => {
    expect(rampText(9)).toMatch(/demasiado rápido/);
    expect(rampText(6)).toMatch(/Vigilar/);
    expect(rampText(-1)).toBe('Bajando');
    expect(rampText(2)).toBe('Subida sostenible');
  });
});
