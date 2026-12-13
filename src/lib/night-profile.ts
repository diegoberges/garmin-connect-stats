/**
 * Perfil cardiovascular intra-noche (FC cada 15 min, nadir nocturno y curva de VFC cada 15 min si está disponible).
 * Fisiología autonómica nocturna: en una noche reparadora la FC desciende pronto y alcanza su mínimo (nadir)
 * en la primera mitad o tercio medio de la noche; un nadir tardío suele reflejar activación simpática
 * (cena copiosa o tardía, alcohol, entreno nocturno o estrés).
 */
import type { NightRawData } from './garmin/types';

export type NadirTiming = 'early' | 'mid' | 'late';

export interface NightBin {
  label: string;
  value: number;
  tMs: number;
}

export interface NightNadir {
  bpm: number;
  timeLabel: string;
  pctOfNight: number;
  timing: NadirTiming;
  label: string;
  detail: string;
}

export interface NightProfile {
  date: string;
  hrBins: { label: string; bpm: number }[];
  hrvBins: { label: string; ms: number }[];
  nadir?: NightNadir;
  hrvSplit?: { firstHalfMs: number; secondHalfMs: number };
}

const BIN_MS = 15 * 60_000;
const MIN_HR_BINS = 4;
const MIN_HRV_SAMPLES = 4;

const clockUtc = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

function binSamples(samples: { tLocalMs: number; v: number }[], geometric = false): NightBin[] {
  const grouped = new Map<number, number[]>();
  for (const s of samples) {
    const key = Math.floor(s.tLocalMs / BIN_MS) * BIN_MS;
    const list = grouped.get(key) ?? [];
    list.push(geometric ? Math.log(s.v) : s.v);
    grouped.set(key, list);
  }
  return [...grouped.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([tMs, xs]) => {
      const m = xs.reduce((a, b) => a + b, 0) / xs.length;
      return { tMs, label: clockUtc(tMs), value: geometric ? Math.exp(m) : m };
    });
}

function classifyNadir(pctOfNight: number): Pick<NightNadir, 'timing' | 'label' | 'detail'> {
  if (pctOfNight < 55) {
    return {
      timing: 'early',
      label: 'Temprano',
      detail: 'Bajada rápida en la primera mitad de la noche: buena activación parasimpática.',
    };
  }
  if (pctOfNight <= 75) {
    return {
      timing: 'mid',
      label: 'A mitad de la noche',
      detail: 'Patrón habitual de recuperación nocturna.',
    };
  }
  return {
    timing: 'late',
    label: 'Tardío',
    detail: 'Bajada lenta hacia la madrugada: puede reflejar cena tardía, alcohol, estrés o fatiga.',
  };
}

function computeNadir(hrBins: NightBin[], raw: NightRawData): NightNadir | undefined {
  if (hrBins.length < MIN_HR_BINS) return undefined;
  let best = hrBins[0];
  for (const b of hrBins) if (b.value < best.value) best = b;
  const startMs = raw.sleepStartGmt !== undefined ? raw.sleepStartGmt + raw.offsetMs : hrBins[0].tMs;
  const endMs = raw.sleepEndGmt !== undefined ? raw.sleepEndGmt + raw.offsetMs : hrBins.at(-1)!.tMs + BIN_MS;
  const span = Math.max(BIN_MS, endMs - startMs);
  const pct = Math.min(100, Math.max(0, Math.round(((best.tMs + BIN_MS / 2 - startMs) / span) * 100)));
  return {
    bpm: Math.round(best.value),
    timeLabel: best.label,
    pctOfNight: pct,
    ...classifyNadir(pct),
  };
}

function computeHrvSplit(samples: { tLocalMs: number; ms: number }[]): NightProfile['hrvSplit'] {
  if (samples.length < MIN_HRV_SAMPLES) return undefined;
  const mid = (samples[0].tLocalMs + samples.at(-1)!.tLocalMs) / 2;
  const first = samples.filter((s) => s.tLocalMs <= mid).map((s) => Math.log(s.ms));
  const second = samples.filter((s) => s.tLocalMs > mid).map((s) => Math.log(s.ms));
  if (!first.length || !second.length) return undefined;
  const gmean = (xs: number[]) => Math.exp(xs.reduce((a, b) => a + b, 0) / xs.length);
  return { firstHalfMs: gmean(first), secondHalfMs: gmean(second) };
}

/** Construye la curva nocturna de FC (bloques de 15 min), su nadir y la curva de VFC si está disponible. */
export function buildNightProfile(raw: NightRawData): NightProfile | undefined {
  const hrRaw = binSamples(raw.hrSamples.map((s) => ({ tLocalMs: s.tLocalMs, v: s.bpm })));
  const hrvRaw = binSamples(
    raw.hrvSamples.map((s) => ({ tLocalMs: s.tLocalMs, v: s.ms })),
    true,
  );
  if (!hrRaw.length && !hrvRaw.length) return undefined;
  return {
    date: raw.date,
    hrBins: hrRaw.map((b) => ({ label: b.label, bpm: Math.round(b.value) })),
    hrvBins: hrvRaw.map((b) => ({ label: b.label, ms: Math.round(b.value) })),
    nadir: computeNadir(hrRaw, raw),
    hrvSplit: computeHrvSplit(raw.hrvSamples),
  };
}
