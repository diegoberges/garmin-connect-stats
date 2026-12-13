/**
 * Procesado del FIT: tests sintéticos (corren siempre en CI) y comprobaciones con la captura real de
 * .data/raw cuando existe en local.
 */
import { existsSync, readFileSync } from 'node:fs';
import { Encoder, Profile } from '@garmin/fitsdk';
import { zipSync } from 'fflate';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GarminApiError, type GarminClient } from './client';
import { type ActivityTrack, GAP_BUCKET, getActivityTrack, parseActivityFile } from './track';

const DEG_TO_SEMI = 2 ** 31 / 180;

/** Genera un archivo .FIT sintético con registros, pausas de cronómetro e intervalos RR. */
function makeSyntheticFit(opts: {
  points: number;
  stepS?: number;
  speedMs?: number;
  withGps?: boolean;
  withPauseAt?: number;
  withHrv?: boolean;
}): Uint8Array {
  const { points, stepS = 10, speedMs = 3.5, withGps = true, withPauseAt, withHrv = true } = opts;
  const encoder = new Encoder();
  const write = (mesg: Record<string, unknown>) => encoder.writeMesg(mesg as never);
  const baseMs = Date.UTC(2026, 10, 1, 8, 0, 0);
  write({
    mesgNum: Profile.MesgNum.FILE_ID,
    type: 'activity',
    manufacturer: 'garmin',
    timeCreated: new Date(baseMs),
  });

  let pauseOffsetS = 0;
  for (let i = 0; i < points; i++) {
    if (withPauseAt !== undefined && i === withPauseAt) {
      const stopDate = new Date(baseMs + i * stepS * 1000);
      pauseOffsetS = 60;
      const startDate = new Date(baseMs + (i * stepS + pauseOffsetS) * 1000);
      write({ mesgNum: Profile.MesgNum.EVENT, timestamp: stopDate, event: 'timer', eventType: 'stop' });
      write({ mesgNum: Profile.MesgNum.EVENT, timestamp: startDate, event: 'timer', eventType: 'start' });
    }
    const ts = new Date(baseMs + (i * stepS + pauseOffsetS) * 1000);
    const dist = speedMs > 0 ? i * stepS * speedMs : undefined;
    // Altitud con ligera subida en la primera mitad y bajada en la segunda
    const alt = 100 + Math.sin((i / Math.max(1, points)) * Math.PI) * 30;
    const hr = 140 + Math.floor((i / Math.max(1, points)) * 20);
    write({
      mesgNum: Profile.MesgNum.RECORD,
      timestamp: ts,
      distance: dist,
      heartRate: hr,
      enhancedAltitude: alt,
      cadence: 86,
      fractionalCadence: 0.5,
      // Dinámica de carrera; el primer registro, parado, a 0 (no debe contar)
      stanceTime: i === 0 ? 0 : 250,
      verticalOscillation: i === 0 ? 0 : 85,
      ...(withGps
        ? {
            positionLat: Math.round((40.4 + i * 0.0001) * DEG_TO_SEMI),
            positionLong: Math.round((-3.7 + i * 0.0001) * DEG_TO_SEMI),
          }
        : {}),
    });
  }

  if (withHrv) {
    // 30 mensajes × 5 intervalos = 150 intervalos RR (mínimo 120 en rrStats)
    for (let i = 0; i < 30; i++) {
      write({
        mesgNum: Profile.MesgNum.HRV,
        time: [0.8, 0.82, 0.79, 0.81, 0.8],
      });
    }
  }

  return encoder.close();
}

describe('parseActivityFile (sintético)', () => {
  it('dinámica de carrera en las series: contacto con el suelo en ms y oscilación vertical en cm, sin ceros', () => {
    const track = parseActivityFile(makeSyntheticFit({ points: 60 }))!;
    const gct = track.series.map((p) => p.gct).filter((v) => v !== undefined);
    const vo = track.series.map((p) => p.vo).filter((v) => v !== undefined);
    expect(gct.length).toBeGreaterThan(0);
    expect(new Set(gct)).toEqual(new Set([250]));
    expect(new Set(vo)).toEqual(new Set([8.5]));
  });

  it('cada punto de las series lleva su posición GPS (para el cursor en el mapa), y ninguno sin GPS', () => {
    const withGps = parseActivityFile(makeSyntheticFit({ points: 60 }))!;
    expect(withGps.series.every((p) => p.pos !== undefined)).toBe(true);
    const [lat, lon] = withGps.series.at(-1)!.pos!;
    expect(lat).toBeCloseTo(40.4 + 59 * 0.0001, 4);
    expect(lon).toBeCloseTo(-3.7 + 59 * 0.0001, 4);
    const noGps = parseActivityFile(makeSyntheticFit({ points: 60, withGps: false }))!;
    expect(noGps.series.some((p) => p.pos !== undefined)).toBe(false);
  });

  it('decodifica un ZIP con FIT completo: ruta, series, parciales, pausa, GAP, desacoplamiento y RR', () => {
    // 260 puntos × 10 s = 2600 s (~43 min, > 40 min para aplicar calentamiento en desacoplamiento) y ~9,1 km
    const fit = makeSyntheticFit({ points: 260, stepS: 10, speedMs: 3.5, withGps: true, withPauseAt: 50 });
    const zip = zipSync({ 'activity.fit': fit });
    const track = parseActivityFile(zip)!;

    expect(track).toBeDefined();
    expect(track.xUnit).toBe('km');
    expect(track.route.length).toBeGreaterThan(2);
    expect(track.series.length).toBeGreaterThan(10);
    // 259 × 10 s de tiempo activo (los 60 s de pausa quedan descontados)
    expect(track.activeS).toBeCloseTo(2590, 0);
    // 9 km completos + resto > 50 m
    expect(track.splits.length).toBe(10);
    expect(track.fastestSplitS).toBeDefined();
    expect(track.gapDistanceM).toBeGreaterThan(8000);
    expect(track.decoupling).toBeDefined();
    expect(track.decoupling!.durationS).toBeGreaterThan(20 * 60);
    expect(track.decoupling!.hr1).toBeGreaterThan(0);
    expect(track.decoupling!.speed2).toBeGreaterThan(0);
    expect(track.gapTimeBySpeed).toBeDefined();
    expect(track.rr?.count).toBe(150);
    expect(GAP_BUCKET).toBe(0.05);
  });

  it('detecta drift onset sostenido en tirada larga con deriva y ninguno si el pulso es estable', () => {
    const buildLongRun = (withDrift: boolean) => {
      const encoder = new Encoder();
      const write = (mesg: Record<string, unknown>) => encoder.writeMesg(mesg as never);
      const baseMs = Date.UTC(2026, 10, 1, 8, 0, 0);
      write({
        mesgNum: Profile.MesgNum.FILE_ID,
        type: 'activity',
        manufacturer: 'garmin',
        timeCreated: new Date(baseMs),
      });
      // 90 min con paso cada 10 s (540 puntos) a 3,3 m/s en llano
      for (let i = 0; i <= 540; i++) {
        const t = i * 10;
        const hr = withDrift && t >= 42 * 60 ? 156 : 140; // +11 % de FC desde el min 42
        write({
          mesgNum: Profile.MesgNum.RECORD,
          timestamp: new Date(baseMs + t * 1000),
          distance: t * 3.3,
          heartRate: hr,
          enhancedAltitude: 100,
        });
      }
      return encoder.close();
    };
    const drifted = parseActivityFile(buildLongRun(true))!;
    expect(drifted.decoupling?.onsetS).toBeDefined();
    expect(drifted.decoupling!.onsetS!).toBeGreaterThanOrEqual(42 * 60);
    expect(drifted.decoupling?.onsetKm).toBeGreaterThan(8);

    const steady = parseActivityFile(buildLongRun(false))!;
    expect(steady.decoupling?.pct).toBeCloseTo(0, 1);
    expect(steady.decoupling?.onsetS).toBeUndefined();
  });

  it('extrae laps, recoveryHr, fuente de FC, cadenceLock (óptico vs banda) y estrategia de ritmo', () => {
    const buildRich = (withStrap: boolean) => {
      const encoder = new Encoder();
      const write = (mesg: Record<string, unknown>) => encoder.writeMesg(mesg as never);
      const baseMs = Date.UTC(2026, 10, 1, 8, 0, 0);
      write({
        mesgNum: Profile.MesgNum.FILE_ID,
        type: 'activity',
        manufacturer: 'garmin',
        timeCreated: new Date(baseMs),
      });
      write({
        mesgNum: Profile.MesgNum.DEVICE_INFO,
        timestamp: new Date(baseMs),
        sourceType: 'local',
        deviceType: 10,
      });
      if (withStrap) {
        write({
          mesgNum: Profile.MesgNum.DEVICE_INFO,
          timestamp: new Date(baseMs),
          sourceType: 'antplus',
          deviceType: 120,
        });
      }
      // 180 puntos × 10 s = 30 min; FC acoplada a la cadencia (174 vs 172) y acelerando la 2.ª mitad (negativo)
      for (let i = 0; i <= 180; i++) {
        const t = i * 10;
        const prevDist = i < 90 ? t * 3.2 : 900 * 3.2 + (t - 900) * 3.6;
        write({
          mesgNum: Profile.MesgNum.RECORD,
          timestamp: new Date(baseMs + t * 1000),
          distance: prevDist,
          heartRate: 174,
          cadence: 86,
          enhancedAltitude: 100,
        });
      }
      write({
        mesgNum: Profile.MesgNum.LAP,
        timestamp: new Date(baseMs + 900_000),
        totalTimerTime: 900,
        totalDistance: 2880,
        intensity: 'warmup',
        avgHeartRate: 140,
      });
      write({
        mesgNum: Profile.MesgNum.LAP,
        timestamp: new Date(baseMs + 1_200_000),
        totalTimerTime: 240,
        totalDistance: 1000,
        intensity: 'active',
        avgHeartRate: 172,
        maxHeartRate: 180,
      });
      write({
        mesgNum: Profile.MesgNum.LAP,
        timestamp: new Date(baseMs + 1_290_000),
        totalTimerTime: 90,
        totalDistance: 200,
        intensity: 'rest',
        avgHeartRate: 138,
      });
      write({
        mesgNum: Profile.MesgNum.EVENT,
        timestamp: new Date(baseMs + 1_920_000),
        event: 'recoveryHr',
        data: 132,
      });
      return encoder.close();
    };

    const wrist = parseActivityFile(buildRich(false))!;
    expect(wrist.hrSource).toBe('wrist');
    expect(wrist.recoveryHrBpm).toBe(132);
    expect(wrist.laps).toHaveLength(3);
    expect(wrist.laps![1].kind).toBe('active');
    expect(wrist.cadenceLock?.suspected).toBe(true);
    expect(wrist.cadenceLock?.pct).toBeGreaterThanOrEqual(90);
    expect(wrist.pacing?.style).toBe('Negativo');

    const strap = parseActivityFile(buildRich(true))!;
    expect(strap.hrSource).toBe('strap');
    expect(strap.cadenceLock?.suspected).toBe(false);
  });

  it('funciona con FIT suelto sin GPS ni distancia (eje en minutos y sin parciales)', () => {
    const fit = makeSyntheticFit({ points: 10, stepS: 10, speedMs: 0, withGps: false, withHrv: false });
    const track = parseActivityFile(fit)!;

    expect(track).toBeDefined();
    expect(track.xUnit).toBe('min');
    expect(track.route).toEqual([]);
    expect(track.splits).toEqual([]);
    expect(track.decoupling).toBeUndefined();
    expect(track.gapTimeBySpeed).toBeUndefined();
    expect(track.rr).toBeUndefined();
  });

  it('devuelve undefined si el ZIP no contiene ningún .fit o hay menos de 2 registros', () => {
    const emptyZip = zipSync({ 'readme.txt': new Uint8Array([65, 66]) });
    expect(parseActivityFile(emptyZip)).toBeUndefined();

    const tinyFit = makeSyntheticFit({ points: 1 });
    expect(parseActivityFile(tinyFit)).toBeUndefined();
  });
});

describe('getActivityTrack', () => {
  it('descarga y cachea el recorrido con memo, y lanza GarminApiError si falla', async () => {
    const fit = makeSyntheticFit({ points: 10, stepS: 10, speedMs: 3 });
    const zip = zipSync({ '123.fit': fit });
    const memo = vi.fn((_k: string, _ttl: number, fn: () => Promise<unknown>) => fn());
    const okClient = {
      memo,
      GET: vi.fn().mockResolvedValue({ data: zip.buffer, response: new Response(null, { status: 200 }) }),
    } as unknown as GarminClient;

    const track = await getActivityTrack(okClient, 123);
    expect(track?.route.length).toBe(10);
    expect(memo).toHaveBeenCalledWith(expect.stringMatching(/^track:v\d+:123$/), 60 * 60 * 1000, expect.any(Function));

    const errClient = {
      memo,
      GET: vi.fn().mockResolvedValue({ data: undefined, response: new Response(null, { status: 404 }) }),
    } as unknown as GarminClient;
    await expect(getActivityTrack(errClient, 404)).rejects.toThrow(GarminApiError);
  });
});

const FIT = '.data/raw/activity-fit.zip';

describe.skipIf(!existsSync(FIT))('FIT real', () => {
  // Se lee aquí y no en el cuerpo del describe: ese cuerpo se ejecuta aunque se salte (y en CI no hay captura)
  let track: ActivityTrack;
  beforeAll(() => {
    track = parseActivityFile(new Uint8Array(readFileSync(FIT)))!;
  });

  it('parciales por km con su distancia ajustada por pendiente', () => {
    const full = track.splits.filter((s) => s.distanceM >= 999);
    expect(full.length).toBeGreaterThan(0);
    for (const s of full) {
      expect(s.gapDistanceM).toBeDefined();
      // El ajuste por pendiente no cambia un km más de un 40 %
      expect(s.gapDistanceM! / s.distanceM).toBeGreaterThan(0.6);
      expect(s.gapDistanceM! / s.distanceM).toBeLessThan(1.4);
    }
    const sum = track.splits.reduce((a, s) => a + (s.gapDistanceM ?? 0), 0);
    expect(sum).toBeCloseTo(track.gapDistanceM!, -1);
  });

  it('tiempo por velocidad ajustada: cubre casi todo el tiempo activo', () => {
    const total = track.gapTimeBySpeed!.reduce((a, b) => a + b, 0);
    expect(total / track.activeS!).toBeGreaterThan(0.8);
    expect(total / track.activeS!).toBeLessThanOrEqual(1.001);
    expect(GAP_BUCKET).toBe(0.05);
  });

  it('VFC intra-sesión con los intervalos RR y respiración en las series', () => {
    expect(track.rr).toBeDefined();
    expect(track.rr!.count).toBeGreaterThan(1000);
    expect(track.rr!.rmssd).toBeGreaterThan(1);
    expect(track.rr!.rmssd).toBeLessThan(200);
    expect(track.series.some((p) => p.resp !== undefined)).toBe(true);
  });
});
