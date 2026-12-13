import { describe, expect, it } from 'vitest';
import { cardiacDrift, decouplingTone } from './drift';

describe('deriva cardiaca', () => {
  it('a ritmo parecido, la subida de FC es deriva', () => {
    const d = cardiacDrift({ pct: 3, hr1: 145, hr2: 153, speed1: 3.0, speed2: 2.95 })!;
    expect(d.hrDelta).toBe(8);
    expect(d.speedChangePct).toBeCloseTo(-1.67, 1);
    expect(d.steady).toBe(true);
    expect(d.tone.word).toBe('buena base');
  });

  it('si el ritmo cambia más de un 5 %, no es comparable', () => {
    expect(cardiacDrift({ pct: 12, hr1: 140, hr2: 150, speed1: 3.0, speed2: 2.7 })!.steady).toBe(false);
  });

  it('sin datos válidos, nada', () => {
    expect(cardiacDrift({ pct: 3, hr1: 0, hr2: 150, speed1: 3, speed2: 3 })).toBeUndefined();
  });

  it('tono del desacoplamiento: < 5 % buena base, < 10 % vigilar, si no, alto', () => {
    expect(decouplingTone(4.9).word).toBe('buena base');
    expect(decouplingTone(7).word).toBe('vigilar');
    expect(decouplingTone(10).word).toBe('alto');
  });
});
