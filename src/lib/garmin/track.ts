/**
 * Recorrido y series de una actividad a partir de su archivo original.
 * La API JSON no trae GPS ni datos por segundo: solo están en el .FIT, que Garmin entrega
 * dentro de un ZIP en /download-service/files/activity/{id}. Se decodifica con el SDK oficial.
 */
import { Decoder, Stream, type DeviceInfoMesg, type EventMesg, type LapMesg, type RecordMesg } from '@garmin/fitsdk';
import { unzipSync } from 'fflate';
import type { GarminClient } from './client';
import { GarminApiError } from './client';
import type { HrSource } from './types';
import { gradeFactor } from '../efficiency';
import { rrStats, type RrStats } from '../rr';

/** Punto ya agregado para gráficas (x = distancia en km, o minutos si no hay distancia). */
export interface SeriesPoint {
  x: number;
  hr?: number;
  /** velocidad media del tramo, m/s */
  speed?: number;
  /** velocidad ajustada por pendiente (Minetti), m/s */
  gapSpeed?: number;
  alt?: number;
  cadence?: number;
  /** respiraciones/min (si el reloj las registra) */
  resp?: number;
  /** tiempo de contacto con el suelo, ms (dinámica de carrera: banda o sensor compatible) */
  gct?: number;
  /** oscilación vertical, cm (dinámica de carrera) */
  vo?: number;
  /** [lat, lon] al final del tramo, para marcar en el mapa el punto bajo el cursor de las gráficas */
  pos?: [number, number];
}

export interface KmSplit {
  /** número de km (el último puede ser parcial) */
  index: number;
  distanceM: number;
  timeS: number;
  avgHr?: number;
  elevGainM: number;
  elevLossM: number;
  /** Distancia "en llano equivalente" del parcial (m), para su ritmo ajustado por pendiente */
  gapDistanceM?: number;
}

export type LapKind = 'warmup' | 'active' | 'rest' | 'cooldown' | 'other';

export interface TrackLap {
  index: number;
  kind: LapKind;
  distanceM: number;
  timeS: number;
  avgSpeedMs?: number;
  avgGapSpeedMs?: number;
  avgHr?: number;
  maxHr?: number;
  avgPower?: number;
  elevGainM?: number;
  trigger?: string;
}

export interface CadenceLockInfo {
  pct: number;
  minutes: number;
  suspected: boolean;
}

export type PacingStyle = 'Negativo' | 'Uniforme' | 'Positivo';

export interface PacingSummary {
  style: PacingStyle;
  firstHalfPaceS: number;
  secondHalfPaceS: number;
  splitRatio: number;
  gapCvPct?: number;
}

export interface ActivityTrack {
  /** [lat, lon] simplificado para el mapa */
  route: [number, number][];
  series: SeriesPoint[];
  /** eje x de las series */
  xUnit: 'km' | 'min';
  splits: KmSplit[];
  /** mejor km completo (s) */
  fastestSplitS?: number;
  /** distancia "en llano equivalente" (m) y tiempo activo (s), para el ritmo ajustado por pendiente */
  gapDistanceM?: number;
  activeS?: number;
  /** Desacoplamiento (caída de la eficiencia de la 1.ª a la 2.ª mitad, %), FC media (ppm) y velocidad ajustada
   * por pendiente (m/s) de cada mitad, más el instante (`onsetS`/`onsetKm`) en que empieza el drift sostenido ≥ 5 %. */
  decoupling?: {
    pct: number;
    durationS: number;
    hr1: number;
    hr2: number;
    speed1: number;
    speed2: number;
    onsetS?: number;
    onsetKm?: number;
  };
  /** Segundos por velocidad ajustada por pendiente, en tramos de GAP_BUCKET m/s (para zonas de ritmo) */
  gapTimeBySpeed?: number[];
  /** VFC intra-sesión con los intervalos RR del FIT (si los hay) */
  rr?: RrStats;
  /** Vueltas del reloj (`lapMesgs`) cuando hay al menos 2 */
  laps?: TrackLap[];
  /** Sensor de FC detectado en `deviceInfoMesgs` */
  hrSource?: HrSource;
  /** FC de recuperación registrada en eventos del FIT */
  recoveryHrBpm?: number;
  /** Sospecha de acoplamiento FC–cadencia en el FIT */
  cadenceLock?: CadenceLockInfo;
  /** Estrategia de ritmo (split negativo/uniforme/positivo y variabilidad GAP) */
  pacing?: PacingSummary;
}

/** Anchura de cada tramo de `gapTimeBySpeed` (m/s). */
export const GAP_BUCKET = 0.05;

interface Sample {
  /** segundos de tiempo activo (sin pausas) */
  t: number;
  /** distancia acumulada ajustada por pendiente (m) */
  gd?: number;
  d?: number;
  lat?: number;
  lon?: number;
  hr?: number;
  alt?: number;
  cadence?: number;
  resp?: number;
  gct?: number;
  /** mm, como viene en el FIT */
  vo?: number;
}

const SEMI_TO_DEG = 180 / 2 ** 31;
const ROUTE_POINTS = 800;
const SERIES_POINTS = 200;
const TTL_MS = 60 * 60 * 1000; // una actividad terminada no cambia
/**
 * Versión del procesado: súbela al cambiar lo que sale de `parseActivityFile`, para que la caché en memoria
 * (que en desarrollo sobrevive a los cambios de código) no sirva recorridos calculados con la versión anterior.
 */
const TRACK_VERSION = 4;

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const positive = (v: number | undefined) => (v !== undefined && v > 0 ? v : undefined);

/** Recorrido de la actividad, o undefined si el archivo no tiene datos utilizables. */
export function getActivityTrack(client: GarminClient, id: number): Promise<ActivityTrack | undefined> {
  return client.memo(`track:v${TRACK_VERSION}:${id}`, TTL_MS, async () => {
    const { data, response } = await client.GET('/download-service/files/activity/{activityId}', {
      params: { path: { activityId: id } },
      parseAs: 'arrayBuffer',
    });
    if (!response.ok || !data)
      throw new GarminApiError(`Garmin respondió ${response.status} al descargar la actividad`, response.status);
    return parseActivityFile(new Uint8Array(data as ArrayBuffer));
  });
}

/** ZIP (o FIT suelto) → recorrido. Exportado para tests. */
export function parseActivityFile(bytes: Uint8Array): ActivityTrack | undefined {
  const fit = isZip(bytes) ? Object.entries(unzipSync(bytes)).find(([name]) => /\.fit$/i.test(name))?.[1] : bytes;
  if (!fit) return undefined;
  const { messages } = new Decoder(Stream.fromByteArray(fit)).read();
  const samples = toSamples(messages.recordMesgs ?? [], messages.eventMesgs ?? []);
  if (samples.length < 2) return undefined;
  addGradeAdjusted(samples);
  const last = samples.at(-1)!;
  const splitsRes = buildSplits(samples);
  const hrSource = detectHrSource(messages.deviceInfoMesgs ?? []);
  return {
    route: simplifyRoute(samples),
    ...buildSeries(samples),
    ...splitsRes,
    gapDistanceM: last.gd,
    activeS: last.t,
    decoupling: decoupling(samples),
    gapTimeBySpeed: gapHistogram(samples),
    rr: rrStats(rrIntervals(messages.hrvMesgs ?? [])),
    laps: parseLaps(messages.lapMesgs ?? []),
    hrSource,
    recoveryHrBpm: extractRecoveryHr(messages.eventMesgs ?? []),
    cadenceLock: detectCadenceLock(samples, hrSource),
    pacing: computePacing(splitsRes.splits),
  };
}

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b;

/** Intervalos en pausa: entre un 'stop' del temporizador y el siguiente 'start'. */
function timerPauses(events: EventMesg[]): [number, number][] {
  const pauses: [number, number][] = [];
  let stoppedAt: number | undefined;
  for (const e of events) {
    if (e.event !== 'timer' || !(e.timestamp instanceof Date)) continue;
    const ts = e.timestamp.getTime();
    if (String(e.eventType).startsWith('stop')) stoppedAt ??= ts;
    else if (e.eventType === 'start' && stoppedAt !== undefined) {
      pauses.push([stoppedAt, ts]);
      stoppedAt = undefined;
    }
  }
  return pauses;
}

/** Milisegundos en pausa antes del instante `ts`. */
function pausedBefore(pauses: [number, number][], ts: number): number {
  let total = 0;
  for (const [from, to] of pauses) {
    if (ts >= to) total += to - from;
    else if (ts > from) total += ts - from;
  }
  return total;
}

/** Un registro del FIT como muestra, con `t` ya calculado. */
function recordToSample(r: RecordMesg, t: number): Sample {
  const lat = n(r.positionLat);
  const lon = n(r.positionLong);
  const hasPosition = lat !== undefined && lon !== undefined;
  const cadence = n(r.cadence);
  return {
    t,
    d: n(r.distance),
    lat: hasPosition ? lat * SEMI_TO_DEG : undefined,
    lon: hasPosition ? lon * SEMI_TO_DEG : undefined,
    hr: n(r.heartRate),
    alt: n(r.enhancedAltitude) ?? n(r.altitude),
    cadence: cadence === undefined ? undefined : cadence + (n(r.fractionalCadence) ?? 0),
    resp: n((r as { enhancedRespirationRate?: unknown }).enhancedRespirationRate),
    // Parado, el reloj puede marcar 0: no es un contacto real
    gct: positive(n(r.stanceTime)),
    vo: positive(n(r.verticalOscillation)),
  };
}

/** Registros del FIT → muestras con tiempo activo (descontando pausas del cronómetro). */
function toSamples(records: RecordMesg[], events: EventMesg[]): Sample[] {
  const pauses = timerPauses(events);
  const out: Sample[] = [];
  let t0: number | undefined;
  for (const r of records) {
    if (!(r.timestamp instanceof Date)) continue;
    const ts = r.timestamp.getTime();
    t0 ??= ts;
    out.push(recordToSample(r, (ts - t0 - pausedBefore(pauses, ts)) / 1000));
  }
  return out;
}

/** Submuestreo uniforme del recorrido (suficiente para dibujarlo; conserva inicio y fin). */
function simplifyRoute(samples: Sample[]): [number, number][] {
  const gps = samples.filter((s) => s.lat !== undefined && s.lon !== undefined && (s.lat !== 0 || s.lon !== 0));
  if (gps.length < 2) return [];
  const step = Math.max(1, Math.ceil(gps.length / ROUTE_POINTS));
  const pts = gps.filter((_, i) => i % step === 0 || i === gps.length - 1);
  return pts.map((s) => [Math.round(s.lat! * 1e6) / 1e6, Math.round(s.lon! * 1e6) / 1e6]);
}

const avg = (xs: (number | undefined)[]) => {
  const v = xs.filter((x): x is number => x !== undefined);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
};

/** Agrupa en ~200 tramos iguales del eje x y promedia; la velocidad sale de Δdistancia/Δtiempo del tramo. */
function buildSeries(samples: Sample[]): Pick<ActivityTrack, 'series' | 'xUnit'> {
  const last = samples.at(-1)!;
  const byDistance = (last.d ?? 0) > 200;
  const xOf = (s: Sample) => (byDistance ? (s.d ?? 0) / 1000 : s.t / 60);
  const xMax = xOf(last);
  if (xMax <= 0) return { series: [], xUnit: byDistance ? 'km' : 'min' };
  const bins = Math.min(SERIES_POINTS, samples.length);
  const width = xMax / bins;
  const groups: Sample[][] = Array.from({ length: bins }, () => []);
  for (const s of samples) groups[Math.min(bins - 1, Math.floor(xOf(s) / width))].push(s);

  const series: SeriesPoint[] = [];
  let prev: Sample | undefined;
  for (const [i, g] of groups.entries()) {
    if (!g.length) continue;
    const first = prev ?? g[0];
    const end = g.at(-1)!;
    const dt = end.t - first.t;
    const dd = (end.d ?? 0) - (first.d ?? 0);
    const dgd = (end.gd ?? 0) - (first.gd ?? 0);
    series.push({
      x: Math.round((i + 0.5) * width * 100) / 100,
      hr: round(avg(g.map((s) => s.hr))),
      speed: byDistance && dt > 0 && dd >= 0 ? dd / dt : undefined,
      gapSpeed: byDistance && dt > 0 && dgd >= 0 && end.gd !== undefined ? dgd / dt : undefined,
      alt: round(avg(g.map((s) => s.alt)), 1),
      cadence: round(avg(g.map((s) => s.cadence))),
      resp: round(avg(g.map((s) => s.resp))),
      gct: round(avg(g.map((s) => s.gct))),
      vo: round(avg(g.map((s) => (s.vo === undefined ? undefined : s.vo / 10))), 1),
      pos: lastPosition(g),
    });
    prev = end;
  }
  return { series, xUnit: byDistance ? 'km' : 'min' };
}

/** Última posición GPS válida de un tramo (ni ausente ni 0,0), redondeada a ~1 m. */
function lastPosition(g: Sample[]): [number, number] | undefined {
  const s = g.findLast((x) => x.lat !== undefined && x.lon !== undefined && (x.lat !== 0 || x.lon !== 0));
  return s ? [round(s.lat, 5)!, round(s.lon, 5)!] : undefined;
}

const round = (v: number | undefined, digits = 0) =>
  v === undefined ? undefined : Math.round(v * 10 ** digits) / 10 ** digits;

/** Tramo de km en curso: lo que se acumula hasta cerrar el parcial. */
interface OpenSplit {
  startT: number;
  startD: number;
  /** distancia ajustada por pendiente al empezar el parcial */
  startGd?: number;
  hrs: number[];
  gain: number;
  loss: number;
}

const closeSplit = (seg: OpenSplit, index: number, distanceM: number, timeS: number, endGd?: number): KmSplit => ({
  index,
  distanceM,
  timeS,
  avgHr: round(avg(seg.hrs)),
  elevGainM: Math.round(seg.gain),
  elevLossM: Math.round(seg.loss),
  gapDistanceM: endGd !== undefined && seg.startGd !== undefined ? endGd - seg.startGd : undefined,
});

/** Distancia ajustada por pendiente en la marca `mark` entre dos muestras (interpolada). */
function gdAt(a: Sample, b: Sample, mark: number): number | undefined {
  if (a.gd === undefined || b.gd === undefined) return undefined;
  const f = b.d === a.d ? 1 : (mark - a.d!) / (b.d! - a.d!);
  return a.gd + f * (b.gd - a.gd);
}

/** Instante (s) en que se alcanza la distancia `mark` entre dos muestras, por interpolación lineal. */
function timeAt(a: Sample, b: Sample, mark: number): number {
  const da = a.d!;
  const db = b.d!;
  const f = db === da ? 1 : (mark - da) / (db - da);
  return a.t + f * (b.t - a.t);
}

/** Suma la FC y el desnivel de una muestra al tramo abierto; devuelve la altitud para la siguiente. */
function accumulate(seg: OpenSplit, s: Sample, prevAlt: number | undefined): number | undefined {
  if (s.hr !== undefined) seg.hrs.push(s.hr);
  if (s.alt === undefined) return prevAlt;
  const diff = prevAlt === undefined ? 0 : s.alt - prevAlt;
  if (diff > 0) seg.gain += diff;
  else seg.loss -= diff;
  return s.alt;
}

/** Parciales por kilómetro (interpolando el instante exacto de cada km) y el más rápido. */
function buildSplits(samples: Sample[]): Pick<ActivityTrack, 'splits' | 'fastestSplitS'> {
  const withD = samples.filter((s) => s.d !== undefined);
  const total = withD.at(-1)?.d ?? 0;
  if (total < 500) return { splits: [] };

  const splits: KmSplit[] = [];
  // La actividad empieza en el km 0 aunque el primer registro marque unos metros
  let seg: OpenSplit = { startT: withD[0].t, startD: 0, startGd: 0, hrs: [], gain: 0, loss: 0 };
  let prevAlt: number | undefined;
  let mark = 1000;

  for (let i = 1; i < withD.length; i++) {
    const b = withD[i];
    prevAlt = accumulate(seg, b, prevAlt);
    while (b.d! >= mark) {
      const tAt = timeAt(withD[i - 1], b, mark);
      const gAt = gdAt(withD[i - 1], b, mark);
      splits.push(closeSplit(seg, splits.length + 1, mark - seg.startD, tAt - seg.startT, gAt));
      seg = { startT: tAt, startD: mark, startGd: gAt, hrs: [], gain: 0, loss: 0 };
      mark += 1000;
    }
  }
  const rest = total - seg.startD;
  if (rest >= 50) {
    const end = withD.at(-1)!;
    splits.push(closeSplit(seg, splits.length + 1, rest, end.t - seg.startT, end.gd));
  }
  const full = splits.filter((s) => s.distanceM >= 999 && s.timeS > 0);
  return { splits, fastestSplitS: full.length ? Math.min(...full.map((s) => s.timeS)) : undefined };
}

/**
 * Distancia acumulada "en llano equivalente": cada tramo se multiplica por el factor de coste de Minetti
 * según la pendiente, medida sobre ≥ 20 m de recorrido con la altitud suavizada (el barómetro tiene ruido).
 */
function addGradeAdjusted(samples: Sample[]) {
  const alt = samples.map((_, i) => avg(samples.slice(Math.max(0, i - 5), i + 6).map((s) => s.alt)));
  let gd = 0;
  let j = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.d === undefined) continue;
    const prev = samples[i - 1];
    const dd = prev?.d !== undefined ? Math.max(0, s.d - prev.d) : 0;
    while (j < i && samples[j].d !== undefined && s.d - samples[j].d! > 20) j++;
    const k = Math.max(0, j - 1);
    const run = samples[k].d !== undefined ? s.d - samples[k].d! : 0;
    const grade = run >= 20 && alt[i] !== undefined && alt[k] !== undefined ? (alt[i]! - alt[k]!) / run : 0;
    gd += dd * gradeFactor(grade);
    s.gd = gd;
  }
}

/** Velocidad ajustada y FC media ponderada por tiempo en movimiento (evita sesgo del Smart Recording). */
function segmentStats(part: Sample[]): { hr: number; speed: number; ef: number } | undefined {
  let dist = 0;
  let moving = 0;
  let hrSum = 0;
  let hrTime = 0;
  for (let i = 1; i < part.length; i++) {
    const a = part[i - 1];
    const b = part[i];
    const dt = b.t - a.t;
    const dd = b.gd! - a.gd!;
    if (dt <= 0 || dt > 10 || dd / dt < 0.5) continue;
    dist += dd;
    moving += dt;
    if (a.hr !== undefined && b.hr !== undefined) {
      hrSum += ((a.hr + b.hr) / 2) * dt;
      hrTime += dt;
    } else if (b.hr !== undefined) {
      hrSum += b.hr * dt;
      hrTime += dt;
    }
  }
  const hr = hrTime > 0 ? hrSum / hrTime : avg(part.map((s) => s.hr));
  return hr && moving > 0 ? { hr, speed: dist / moving, ef: dist / moving / hr } : undefined;
}

/** Instante y km en que el EF cae ≥ 5 % frente a los 20 min de referencia durante al menos dos ventanas seguidas. */
function findDriftOnset(body: Sample[], warmup: number): { onsetS?: number; onsetKm?: number } {
  const lastT = body.at(-1)!.t;
  if (lastT - warmup < 35 * 60) return {};
  const ref = segmentStats(body.filter((s) => s.t >= warmup && s.t <= warmup + 20 * 60));
  if (!ref?.ef) return {};
  const dropAt = (t: number) => {
    const win = segmentStats(body.filter((s) => s.t >= t - 600 && s.t <= t));
    return win?.ef ? ((ref.ef - win.ef) / ref.ef) * 100 : undefined;
  };
  for (let t = warmup + 30 * 60; t + 120 <= lastT; t += 120) {
    const d1 = dropAt(t);
    const d2 = dropAt(t + 120);
    if (d1 !== undefined && d2 !== undefined && d1 >= 5 && d2 >= 5) {
      const sample = body.find((s) => s.t >= t);
      return {
        onsetS: Math.round(t),
        onsetKm: sample?.d !== undefined ? sample.d / 1000 : undefined,
      };
    }
  }
  return {};
}

/** EF (velocidad ajustada ÷ FC) en la 1.ª frente a la 2.ª mitad del tiempo activo, sin calentamiento. */
function decoupling(samples: Sample[]): ActivityTrack['decoupling'] {
  const last = samples.at(-1)!;
  const warmup = last.t > 40 * 60 ? 10 * 60 : 0;
  const body = samples.filter((s) => s.t >= warmup && s.gd !== undefined);
  if (body.length < 10 || last.t - warmup < 20 * 60) return undefined;
  const mid = (body[0].t + body.at(-1)!.t) / 2;
  const h1 = segmentStats(body.filter((s) => s.t <= mid));
  const h2 = segmentStats(body.filter((s) => s.t >= mid));
  if (!h1?.ef || !h2?.ef) return undefined;
  return {
    pct: ((h1.ef - h2.ef) / h1.ef) * 100,
    durationS: body.at(-1)!.t - body[0].t,
    hr1: h1.hr,
    hr2: h2.hr,
    speed1: h1.speed,
    speed2: h2.speed,
    ...findDriftOnset(body, warmup),
  };
}

/**
 * Tiempo (s) por velocidad ajustada por pendiente, en tramos de GAP_BUCKET m/s. Sin paradas (< 0,5 m/s)
 * ni huecos de más de 10 s entre registros. Solo con distancia.
 */
function gapHistogram(samples: Sample[]): number[] | undefined {
  const out: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const dt = b.t - a.t;
    if (a.gd === undefined || b.gd === undefined || dt <= 0 || dt > 10) continue;
    const v = (b.gd - a.gd) / dt;
    if (v < 0.5 || v > 10) continue;
    const k = Math.floor(v / GAP_BUCKET);
    out[k] = (out[k] ?? 0) + dt;
  }
  return out.length ? Array.from(out, (x) => x ?? 0) : undefined;
}

/** Intervalos RR (s) de los mensajes `hrv` del FIT, en orden (cada mensaje trae hasta 5). */
function rrIntervals(hrv: { time?: (number | null)[] }[]): number[] {
  return hrv.flatMap((m) => (m.time ?? []).filter((t): t is number => typeof t === 'number' && Number.isFinite(t)));
}

function lapKindOf(intensity: unknown): LapKind {
  if (intensity === 'warmup') return 'warmup';
  if (intensity === 'cooldown') return 'cooldown';
  if (intensity === 'rest' || intensity === 'recovery') return 'rest';
  if (intensity === 'active' || intensity === 'interval' || intensity === undefined) return 'active';
  return 'other';
}

function parseLaps(raw: LapMesg[]): TrackLap[] | undefined {
  const out: TrackLap[] = [];
  for (const l of raw) {
    const timeS = n(l.totalTimerTime) ?? n(l.totalElapsedTime) ?? 0;
    const distanceM = n(l.totalDistance) ?? 0;
    if (timeS <= 0 && distanceM <= 0) continue;
    const avgSpeedMs =
      n(l.enhancedAvgSpeed) ?? n(l.avgSpeed) ?? (timeS > 0 && distanceM > 0 ? distanceM / timeS : undefined);
    out.push({
      index: out.length + 1,
      kind: lapKindOf(l.intensity),
      distanceM,
      timeS,
      avgSpeedMs,
      avgGapSpeedMs: n(l.avgGradeAdjustedSpeed),
      avgHr: n(l.avgHeartRate),
      maxHr: n(l.maxHeartRate),
      avgPower: n(l.avgPower),
      elevGainM: n(l.totalAscent),
      trigger: typeof l.lapTrigger === 'string' ? l.lapTrigger : undefined,
    });
  }
  return out.length >= 2 ? out : undefined;
}

function detectHrSource(devices: DeviceInfoMesg[]): HrSource | undefined {
  if (devices.some((d) => d.antplusDeviceType === 'heartRate' || d.bleDeviceType === 'heartRate')) return 'strap';
  if (devices.some((d) => d.localDeviceType === 'whr')) return 'wrist';
  return undefined;
}

function extractRecoveryHr(events: EventMesg[]): number | undefined {
  for (const e of events) {
    if (e.event !== 'recoveryHr') continue;
    const hr = n(e.data) ?? n(e.data16);
    if (hr !== undefined && hr >= 30 && hr <= 230) return Math.round(hr);
  }
  return undefined;
}

function detectCadenceLock(samples: Sample[], hrSource?: HrSource): CadenceLockInfo | undefined {
  let validTimeS = 0;
  let lockedTimeS = 0;
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    const { hr, cadence } = samples[i];
    if (dt <= 0 || dt > 10 || hr === undefined || cadence === undefined || cadence <= 20) continue;
    validTimeS += dt;
    if (Math.abs(hr - cadence * 2) <= 3) lockedTimeS += dt;
  }
  if (validTimeS < 10 * 60) return undefined;
  const pct = Math.round((lockedTimeS / validTimeS) * 100);
  return { pct, minutes: Math.round(lockedTimeS / 60), suspected: pct >= 25 && hrSource !== 'strap' };
}

function splitPaceS(sp: KmSplit): number {
  if (sp.gapDistanceM && sp.gapDistanceM > 0) return sp.timeS / (sp.gapDistanceM / 1000);
  return sp.timeS / (sp.distanceM / 1000);
}

function computePacing(splits: KmSplit[]): PacingSummary | undefined {
  const full = splits.filter((s) => s.distanceM >= 950 && s.timeS > 0);
  if (full.length < 4) return undefined;
  const half = Math.floor(full.length / 2);
  const paceOf = (part: KmSplit[]) => {
    const time = part.reduce((s, p) => s + p.timeS, 0);
    const distKm = part.reduce((s, p) => s + p.distanceM, 0) / 1000;
    return time / distKm;
  };
  const firstHalfPaceS = paceOf(full.slice(0, half));
  const secondHalfPaceS = paceOf(full.slice(half));
  const splitRatio = secondHalfPaceS / firstHalfPaceS;
  let style: PacingStyle = 'Uniforme';
  if (splitRatio <= 0.985) style = 'Negativo';
  else if (splitRatio >= 1.015) style = 'Positivo';

  const paces = full.map(splitPaceS);
  const meanP = paces.reduce((a, b) => a + b, 0) / paces.length;
  const sdP = Math.sqrt(paces.reduce((a, b) => a + (b - meanP) ** 2, 0) / paces.length);
  return {
    style,
    firstHalfPaceS,
    secondHalfPaceS,
    splitRatio,
    gapCvPct: meanP > 0 ? Math.round((sdP / meanP) * 100 * 10) / 10 : undefined,
  };
}
