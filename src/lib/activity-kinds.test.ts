import { describe, expect, it } from 'vitest';
import { kindOf, mapStyleFor, speedValue, OTHERS_KEY, typeSlots } from './activity-kinds';
import { activityLabel } from './format';

describe('kindOf', () => {
  it('clasifica los tipos de Garmin por familia', () => {
    expect(kindOf('trail_running')).toBe('foot');
    expect(kindOf('walking')).toBe('foot');
    expect(kindOf('hiking')).toBe('foot');
    expect(kindOf('road_biking')).toBe('cycling');
    expect(kindOf('virtual_ride')).toBe('cycling');
    expect(kindOf('lap_swimming')).toBe('swim');
    expect(kindOf('strength_training')).toBe('other');
    expect(kindOf('indoor_rowing')).toBe('other');
  });
});

describe('speedValue', () => {
  it('ritmo s/km a pie, km/h en bici, s/100 m nadando', () => {
    expect(speedValue('foot', 10, 3000)).toBe(300);
    expect(speedValue('cycling', 30, 3600)).toBe(30);
    expect(speedValue('swim', 1, 1200)).toBe(120);
    expect(speedValue('other', 5, 1000)).toBeUndefined();
    expect(speedValue('foot', 0, 1000)).toBeUndefined();
  });
});

describe('activityLabel', () => {
  it('traduce los conocidos y humaniza el resto', () => {
    expect(activityLabel('strength_training')).toBe('Fuerza');
    expect(activityLabel('whitewater_rafting_v2')).toBe('Whitewater rafting');
  });
});

describe('mapStyleFor', () => {
  it('topográfico en montaña, callejero en ciudad', () => {
    expect(mapStyleFor('trail_running')).toBe('topo');
    expect(mapStyleFor('hiking')).toBe('topo');
    expect(mapStyleFor('mountain_biking')).toBe('topo');
    expect(mapStyleFor('running')).toBe('street');
    expect(mapStyleFor('walking')).toBe('street');
    expect(mapStyleFor('road_biking')).toBe('street');
  });
});

describe('color fijo por tipo', () => {
  it('carrera azul, caminar naranja, fuerza aqua y trail amarillo, sea cual sea el orden', () => {
    const a = typeSlots(['walking', 'running', 'strength_training', 'trail_running']);
    const b = typeSlots(['running', 'trail_running', 'walking', 'strength_training']);
    for (const m of [a, b]) {
      expect(m.get('running')).toBe(1);
      expect(m.get('walking')).toBe(2);
      expect(m.get('strength_training')).toBe(3);
      expect(m.get('trail_running')).toBe(4);
    }
  });
  it('los tipos sin color propio y "Otras" toman los libres, sin repetir', () => {
    const m = typeSlots(['cycling', 'running', OTHERS_KEY]);
    expect(m.get('running')).toBe(1);
    expect(new Set(m.values()).size).toBe(3);
    expect(m.get(OTHERS_KEY)).not.toBe(m.get('cycling'));
  });
  it('dos tipos de carrera: el segundo toma otro color', () => {
    const m = typeSlots(['running', 'treadmill_running']);
    expect(m.get('running')).toBe(1);
    expect(m.get('treadmill_running')).not.toBe(1);
  });
});
