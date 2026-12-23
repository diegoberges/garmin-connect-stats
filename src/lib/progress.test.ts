import { describe, expect, it } from 'vitest';
import { pctChange, progressVerdict, recordsThisYear, trendDir, runEvidence } from './progress';

describe('¿Estás mejorando?', () => {
  it('dirección con umbral y sentido', () => {
    expect(trendDir(2, 1)).toBe('better');
    expect(trendDir(-0.5, 1)).toBe('same');
    expect(trendDir(-3, 1)).toBe('worse');
    expect(trendDir(-3, 1, false)).toBe('better');
    expect(trendDir(undefined, 1)).toBeUndefined();
  });

  it('cambio relativo', () => {
    expect(pctChange(110, 100)).toBeCloseTo(10, 5);
    expect(pctChange(1, 0)).toBeUndefined();
    expect(pctChange(undefined, 3)).toBeUndefined();
  });

  it('marcas del año que igualan o superan el histórico', () => {
    const rows = [
      { period: { timeS: 1200 }, best: { timeS: 1200 } },
      { period: { timeS: 2600 }, best: { timeS: 2500 } },
      { best: { timeS: 5500 } },
      { period: { timeS: 300 } },
    ];
    expect(recordsThisYear(rows)).toEqual({ count: 1, total: 3 });
  });

  it('evidencia: hacen falta 4 rodajes por ventana y uno en las últimas 4 semanas', () => {
    const recent = ['2026-12-20', '2026-12-15', '2026-12-08', '2026-12-01'];
    const previous = ['2026-11-05', '2026-10-30', '2026-10-20', '2026-10-12'];
    const all = [...previous, ...recent];
    expect(runEvidence(all, '2026-12-23')).toEqual({ recent: 4, previous: 4, last: '2026-12-20', state: 'ok' });
    expect(runEvidence(all.slice(1), '2026-12-23').state).toBe('few');
    expect(runEvidence(recent.slice(0, 2), '2026-12-23')).toMatchObject({ recent: 2, previous: 0, state: 'few' });
    // Límite: 28 días después aún vale; 29, no
    expect(runEvidence(all, '2027-01-17').state).toBe('ok');
    expect(runEvidence(all, '2027-01-18').state).toBe('stale');
    expect(runEvidence([], '2026-12-23')).toEqual({ recent: 0, previous: 0, state: 'few' });
    expect(progressVerdict([undefined, undefined], 'stale')).toEqual({
      title: 'Sin rodajes recientes para saberlo',
      tone: 'muted',
    });
  });

  it('veredicto', () => {
    expect(progressVerdict(['better', 'better', 'same']).tone).toBe('ok');
    expect(progressVerdict(['worse', 'worse', undefined]).title).toBe('Vas a menos');
    expect(progressVerdict(['better', 'same']).title).toBe('Tendencia positiva (1 señal a favor)');
    expect(progressVerdict(['worse', 'same']).title).toBe('Ligero retroceso (1 señal en contra)');
    expect(progressVerdict(['same', 'same']).title).toMatch(/^Estable/);
    expect(progressVerdict(['better', 'worse', 'same']).title).toBe('Señales mixtas: 1 a favor y 1 en contra');
    expect(progressVerdict(['better', undefined]).tone).toBe('muted');
  });
});
