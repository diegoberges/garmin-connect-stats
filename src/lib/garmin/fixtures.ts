/**
 * SOLO DESARROLLO: cliente que sirve las capturas de .data/raw/ (ver /dev/capture) en vez de llamar
 * a Garmin. Se activa con GARMIN_FIXTURES=1 para revisar la UI sin key. Los filtros de fecha se ignoran.
 */
import createClient from 'openapi-fetch';
import { existsSync, readFileSync } from 'node:fs';
import type { paths } from './schema';
import { memoFor } from './client';
import { addDays } from '../dates';

const ROUTES: [RegExp, string][] = [
  [/\/activities\/search\/activities$/, 'activities-running'],
  [/\/activity-service\/activity\/\d+$/, 'activity-detail'],
  [/\/heartRateZones\//, 'hr-zones'],
  [/\/maxmet\/daily\//, 'vo2max-30d'],
  [/\/v2\/dailysummaries$/, 'daily-summaries-7d'],
  [/\/usersummary\/daily$/, 'daily-summary'],
  [/\/dailySleepSummariesByDate$/, 'sleep-7d'],
  [/\/sleep\/dailySleep$/, 'sleep-today'],
  [/\/hrv\/daily\//, 'hrv-7d'],
  [/\/wellness\/dailyHeartRate$/, 'heart-rate-yesterday'],
  [/\/userprofile\/settings$/, 'profile'],
  [/\/fitnessage\/v2\//, 'fitness-age'],
];

/** Rango [desde, hasta] de una petición diaria, por query (startDate/endDate) o por ruta (/{from}/{to}). */
function dailyRange(pathname: string, q: URLSearchParams): [string, string] | undefined {
  const from = q.get('startDate');
  const to = q.get('endDate');
  if (from && to) return [from, to];
  const m = /(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/.exec(pathname);
  return m ? [m[1], m[2]] : undefined;
}

/** Repite los elementos capturados en cada día del rango, con su fecha (y marcas horarias de sueño) reescritas. */
function spread<T extends { calendarDate: string }>(items: T[], [from, to]: [string, string]): T[] {
  if (!items.length) return [];
  const out: T[] = [];
  for (let d = from, i = 0; d <= to; d = addDays(d, 1), i++) {
    const src = items[i % items.length] as Record<string, unknown>;
    const deltaDays = Math.round(
      (Date.parse(`${d}T12:00:00Z`) - Date.parse(`${src.calendarDate}T12:00:00Z`)) / 86_400_000,
    );
    const deltaMs = deltaDays * 86_400_000;
    const shiftNum = (k: string) => (typeof src[k] === 'number' ? (src[k] as number) + deltaMs : src[k]);
    out.push({
      ...src,
      calendarDate: d,
      ...(src.sleepStartTimestampLocal !== undefined
        ? {
            sleepStartTimestampLocal: shiftNum('sleepStartTimestampLocal'),
            sleepEndTimestampLocal: shiftNum('sleepEndTimestampLocal'),
            sleepStartTimestampGMT: shiftNum('sleepStartTimestampGMT'),
            sleepEndTimestampGMT: shiftNum('sleepEndTimestampGMT'),
          }
        : {}),
    } as T);
  }
  return out;
}

/** Desplaza `days` días una fecha "YYYY-MM-DD…" conservando el resto (la hora). */
const shiftDate = (v: unknown, days: number) =>
  typeof v === 'string' && v.length >= 10 ? `${addDays(v.slice(0, 10), days)}${v.slice(10)}` : v;

/** Copias de la captura desplazadas en bloques de semanas completas hasta cubrir [from, to], más recientes primero. */
function repeatActivities(base: Record<string, unknown>[], from: string, to: string): Record<string, unknown>[] {
  const dates = base.map((a) => String(a.startTimeLocal).slice(0, 10)).sort((a, b) => a.localeCompare(b));
  if (!dates.length) return [];
  const span = Math.round((Date.parse(dates.at(-1)!) - Date.parse(dates[0])) / 86_400_000) + 1;
  const block = Math.ceil(span / 7) * 7;
  const out: Record<string, unknown>[] = [];
  for (let k = 0; addDays(dates.at(-1)!, -block * k) >= from; k++) {
    for (const a of base) {
      const copy = {
        ...a,
        activityId: Number(a.activityId) - k,
        startTimeLocal: shiftDate(a.startTimeLocal, -block * k),
        startTimeGMT: shiftDate(a.startTimeGMT, -block * k),
      };
      const d = String(copy.startTimeLocal).slice(0, 10);
      if (d >= from && d <= to) out.push(copy);
    }
  }
  return out.sort((a, b) => String(b.startTimeLocal).localeCompare(String(a.startTimeLocal)));
}

export const fixturesEnabled = () => import.meta.env.DEV && process.env.GARMIN_FIXTURES === '1';

/** Búsquedas de actividades: historial completo y periodos (las capturas se repiten para cubrirlos). */
function serveActivitySearch(file: string, searchParams: URLSearchParams): Response | undefined {
  const page = (items: unknown[]) => {
    const start = Number(searchParams.get('start') ?? 0);
    const limit = Number(searchParams.get('limit') ?? 100);
    return new Response(JSON.stringify(items.slice(start, start + limit)), {
      headers: { 'Content-Type': 'application/json' },
    });
  };
  // Historial completo (comparador): la captura + copias de 1 y 2 años antes, paginado como la API
  if (file === 'activities-30d' && searchParams.get('startDate') === '2000-01-01') {
    const base = JSON.parse(readFileSync('.data/raw/activities-30d.json', 'utf8')) as Record<string, unknown>[];
    const shift = (a: Record<string, unknown>, years: number, f: number) => {
      const st = String(a.startTimeLocal);
      return {
        ...a,
        activityId: Number(a.activityId) + years,
        startTimeLocal: `${Number(st.slice(0, 4)) - years}${st.slice(4)}`,
        distance: Number(a.distance) * f,
      };
    };
    // Las capturas no traen competiciones: las carreras de 9,5 km o más hacen de competición, para que
    // /competiciones y los récords tengan contenido en desarrollo
    const asRace = (a: Record<string, unknown>) =>
      /run/.test(String((a.activityType as { typeKey?: string } | undefined)?.typeKey)) && Number(a.distance) >= 9_500
        ? { ...a, eventType: { typeKey: 'race' } }
        : a;
    const history = [...base, ...base.map((a) => shift(a, 1, 0.85)), ...base.map((a) => shift(a, 2, 0.7))].map(asRace);
    if (searchParams.get('eventType') === 'race')
      return page(history.filter((a) => (a.eventType as { typeKey?: string } | undefined)?.typeKey === 'race'));
    return page(history);
  }
  // Búsqueda por periodo: la captura (~30 días) se repite hacia atrás en bloques de semanas completas
  // para cubrir el rango pedido (así la carga de 42 días y los históricos tienen datos)
  const startDate = searchParams.get('startDate');
  const endDate = searchParams.get('endDate');
  const periodSearch = startDate && endDate && startDate !== '2000-01-01';
  if ((file === 'activities-30d' || file === 'activities-running') && periodSearch) {
    const base = JSON.parse(readFileSync(`.data/raw/${file}.json`, 'utf8')) as Record<string, unknown>[];
    return page(repeatActivities(base, startDate!, endDate!));
  }
  return undefined;
}

/** Respuesta de la captura correspondiente a la petición (o 404 si no hay). */
function serveFixture(req: Request): Response {
  const { pathname, searchParams } = new URL(req.url);
  let file = ROUTES.find(([re]) => re.test(pathname))?.[1];
  // Búsqueda sin filtro de tipo → la captura con todos los tipos
  if (file === 'activities-running' && !searchParams.has('activityType')) file = 'activities-30d';
  const search = file && serveActivitySearch(file, searchParams);
  if (search) return search;
  // Cualquier descarga de actividad sirve el mismo FIT capturado
  if (/\/download-service\/files\/activity\//.test(pathname)) {
    if (!existsSync('.data/raw/activity-fit.zip')) return new Response(null, { status: 404 });
    return new Response(readFileSync('.data/raw/activity-fit.zip'), {
      headers: { 'Content-Type': 'application/x-zip-compressed' },
    });
  }
  if (!file || !existsSync(`.data/raw/${file}.json`))
    return new Response('"sin captura"', { status: 404, headers: { 'Content-Type': 'application/json' } });
  const body = readFileSync(`.data/raw/${file}.json`, 'utf8');
  const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
  // Series diarias: las capturas tienen 7 días; se repiten desplazando la fecha para cubrir el rango pedido
  const range = dailyRange(pathname, searchParams);
  if (range && file === 'daily-summaries-7d') {
    const src = JSON.parse(body) as { data: { calendarDate: string }[] };
    return json({ ...src, data: spread(src.data, range) });
  }
  if (range && file === 'sleep-7d') return json(spread(JSON.parse(body), range));
  if (range && file === 'hrv-7d') {
    const src = JSON.parse(body) as { hrvSummaries: { calendarDate: string }[] };
    return json({ ...src, hrvSummaries: spread(src.hrvSummaries, range) });
  }
  if (file === 'daily-summary' && searchParams.get('calendarDate')) {
    const src = JSON.parse(body) as Record<string, unknown>;
    return json({ ...src, calendarDate: searchParams.get('calendarDate') });
  }
  if (file === 'heart-rate-yesterday' && searchParams.get('date')) {
    const target = searchParams.get('date')!;
    const src = JSON.parse(body) as {
      calendarDate?: string;
      startTimestampGMT?: string;
      heartRateValues?: [number, number | null][];
    };
    const baseDate = src.calendarDate ?? src.startTimestampGMT?.slice(0, 10);
    const deltaMs = baseDate ? Date.parse(`${target}T12:00:00Z`) - Date.parse(`${baseDate}T12:00:00Z`) : 0;
    const heartRateValues = (src.heartRateValues ?? []).map(([t, v]) => [t + deltaMs, v]);
    return json({ ...src, calendarDate: target, heartRateValues });
  }
  return new Response(body, { headers: { 'Content-Type': 'application/json' } });
}

export function createFixtureClient() {
  const client = createClient<paths>({
    baseUrl: 'https://personal.connectapi.garmin.com',
    // La API real es asíncrona; aquí todo es local
    fetch: (req: Request) => Promise.resolve(serveFixture(req)),
  });
  return Object.assign(client, { memo: memoFor('fixtures') });
}
