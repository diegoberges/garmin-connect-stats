/**
 * Deriva cardiaca de una tirada larga: cuánto sube la FC de la 1.ª a la 2.ª mitad y si el ritmo (ajustado por
 * pendiente) se mantuvo, junto al desacoplamiento (caída de la eficiencia, ritmo ÷ FC). Solo tiene sentido en
 * tiradas continuas largas: en series, fartlek o con paradas, la FC sube por el propio entreno.
 * Umbrales heurísticos (orientativos), centralizados aquí.
 */

/** Duración mínima en movimiento para leer la deriva (s). */
export const DRIFT_MIN_S = 60 * 60;
/** Diferencia máxima de ritmo entre mitades para llamarla «a ritmo parecido» (%). */
export const DRIFT_STEADY_PCT = 5;

export interface DecouplingTone {
  word: string;
  cls: string;
}

/** El desacoplamiento en palabra y color (nunca solo color): < 5 % buena base, < 10 % vigilar, si no, alto. */
export function decouplingTone(pct: number): DecouplingTone {
  if (pct < 5) return { word: 'buena base', cls: 'text-green-400' };
  if (pct < 10) return { word: 'vigilar', cls: 'text-amber-300' };
  return { word: 'alto', cls: 'text-red-400' };
}

export interface CardiacDrift {
  /** FC de la 2.ª mitad − la de la 1.ª (ppm) */
  hrDelta: number;
  /** Cambio del ritmo ajustado por pendiente de la 1.ª a la 2.ª mitad (%; negativo = más lento) */
  speedChangePct: number;
  /** El ritmo se mantuvo (±DRIFT_STEADY_PCT): la subida de FC es deriva y no un cambio de ritmo */
  steady: boolean;
  decouplingPct: number;
  tone: DecouplingTone;
}

export function cardiacDrift(d: {
  pct: number;
  hr1: number;
  hr2: number;
  speed1: number;
  speed2: number;
}): CardiacDrift | undefined {
  if (!(d.hr1 > 0 && d.hr2 > 0 && d.speed1 > 0 && d.speed2 > 0)) return undefined;
  const speedChangePct = ((d.speed2 - d.speed1) / d.speed1) * 100;
  return {
    // Con las FC ya redondeadas, como se muestran: «155 → 166» y «subió 11», no 10
    hrDelta: Math.round(d.hr2) - Math.round(d.hr1),
    speedChangePct,
    steady: Math.abs(speedChangePct) <= DRIFT_STEADY_PCT,
    decouplingPct: d.pct,
    tone: decouplingTone(d.pct),
  };
}
