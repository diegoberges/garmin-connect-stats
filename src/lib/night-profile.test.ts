import { describe, expect, it } from 'vitest';
import { buildNightProfile } from './night-profile';

const t = (iso: string) => Date.parse(`${iso}Z`);

describe('perfil cardiovascular intra-noche', () => {
  it('detecta nadir temprano cuando el mínimo de FC ocurre en la primera mitad de la noche', () => {
    const startGmt = t('2026-11-01T22:00:00');
    const endGmt = t('2026-11-02T06:00:00');
    const offsetMs = 3_600_000;
    // Muestras cada 15 min; mínimo a las 01:00 local (00:00 GMT, ~25 % de la noche)
    const hrSamples = Array.from({ length: 32 }, (_, i) => {
      const gmt = startGmt + i * 15 * 60_000;
      const bpm = i === 8 || i === 9 ? 43 : 50 + Math.abs(i - 8) * 0.4;
      return { tLocalMs: gmt + offsetMs, bpm };
    });
    const p = buildNightProfile({
      date: '2026-11-02',
      sleepStartGmt: startGmt,
      sleepEndGmt: endGmt,
      offsetMs,
      hrSamples,
      hrvSamples: [
        { tLocalMs: startGmt + offsetMs + 30 * 60_000, ms: 60 },
        { tLocalMs: startGmt + offsetMs + 90 * 60_000, ms: 65 },
        { tLocalMs: startGmt + offsetMs + 270 * 60_000, ms: 80 },
        { tLocalMs: startGmt + offsetMs + 330 * 60_000, ms: 85 },
      ],
    })!;
    expect(p.hrBins).toHaveLength(32);
    expect(p.nadir?.timing).toBe('early');
    expect(p.nadir?.bpm).toBe(43);
    expect(p.nadir?.timeLabel).toBe('01:00');
    expect(p.hrvBins).toHaveLength(4);
    expect(p.hrvSplit?.secondHalfMs).toBeGreaterThan(p.hrvSplit!.firstHalfMs);
  });

  it('marca nadir tardío cuando el mínimo cae en el último cuarto de la noche', () => {
    const startGmt = t('2026-11-01T23:00:00');
    const endGmt = t('2026-11-02T07:00:00');
    const hrSamples = Array.from({ length: 16 }, (_, i) => ({
      tLocalMs: startGmt + i * 30 * 60_000,
      bpm: 64 - i, // sigue bajando hasta la última muestra
    }));
    const p = buildNightProfile({
      date: '2026-11-02',
      sleepStartGmt: startGmt,
      sleepEndGmt: endGmt,
      offsetMs: 0,
      hrSamples,
      hrvSamples: [],
    })!;
    expect(p.nadir?.timing).toBe('late');
  });

  it('sin lecturas suficientes de FC no inventa nadir', () => {
    const p = buildNightProfile({
      date: '2026-11-02',
      offsetMs: 0,
      hrSamples: [{ tLocalMs: t('2026-11-02T02:00:00'), bpm: 50 }],
      hrvSamples: [],
    })!;
    expect(p.hrBins).toHaveLength(1);
    expect(p.nadir).toBeUndefined();
  });
});
