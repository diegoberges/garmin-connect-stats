import { describe, expect, it } from 'vitest';
import {
  activityLabel,
  DASH,
  dayLabel,
  duration,
  hoursMinutes,
  hrvStatus,
  int,
  km,
  pace,
  shortDate,
  speed,
  trainingEffect,
} from './format';

describe('format', () => {
  it('formatea distancias, enteros, velocidad, ritmos y duraciones', () => {
    expect(km()).toBe(DASH);
    expect(km(10.25, 1)).toBe('10,3');
    expect(speed(28.34)).toBe('28,3');

    expect(int()).toBe(DASH);
    expect(int(1234.6)).toBe('1235');

    expect(pace()).toBe(DASH);
    expect(pace(Number.NaN)).toBe(DASH);
    expect(pace(325)).toBe('5:25');

    expect(duration()).toBe(DASH);
    expect(duration(1500)).toBe('25:00');
    expect(duration(3725)).toBe('1:02:05');

    expect(hoursMinutes()).toBe(DASH);
    expect(hoursMinutes(45 * 60)).toBe('45 min');
    expect(hoursMinutes(27000)).toBe('7 h 30 min');
  });

  it('formatea fechas, etiquetas de actividad, VFC y efecto del entrenamiento', () => {
    expect(dayLabel('2026-11-21')).toContain('21');
    expect(shortDate('2026-11-21')).toContain('21');

    expect(activityLabel('running')).toBe('Carrera');
    expect(activityLabel('strength_training')).toBe('Fuerza');
    expect(activityLabel('custom_sport_v2')).toBe('Custom sport');

    expect(hrvStatus()).toBe(DASH);
    expect(hrvStatus('BALANCED')).toBe('Equilibrado');
    expect(hrvStatus('UNKNOWN')).toBe('UNKNOWN');

    expect(trainingEffect()).toBe(DASH);
    expect(trainingEffect('TEMPO')).toBe('Tempo');
    expect(trainingEffect('OTHER')).toBe('OTHER');
  });
});
