/**
 * "Volver a revisar las actividades": tras borrar o corregir actividades en Garmin Connect, el usuario pulsa un botón
 * (POST /api/refrescar) que guarda la hora en la cookie `gcs_refresco`. Lo cacheado de actividades antes de esa hora
 * deja de valer (respuestas JSON, mock en disco y resultados procesados), así que se vuelve a pedir a Garmin.
 *
 * Va en una cookie, y no en memoria, porque en Vercel hay varias instancias: cada petición lleva su hora.
 * Solo afecta a las actividades (listados, detalle e historial): la salud diaria y los FIT no cambian al limpiar
 * actividades y así no se gastan peticiones (Garmin limita).
 */
import type { AstroCookies } from 'astro';

export const REFRESH_COOKIE = 'gcs_refresco';
/** Pausa mínima entre dos revisiones: el historial completo son ~20 peticiones a Garmin. */
export const REFRESH_COOLDOWN_MS = 60 * 1000;
const ONE_YEAR_S = 60 * 60 * 24 * 365;

/** URLs de la API con datos de actividades (listados y detalle; no el FIT, que no cambia). */
const ACTIVITY_URL = /\/(activitylist-service|activity-service)\//;
export const isActivityUrl = (url: string) => ACTIVITY_URL.test(url);

/** Resultados procesados (memo) que salen de los listados de actividades. */
const ACTIVITY_MEMOS = new Set(['all-runs', 'all-activities', 'races']);
export const isActivityMemo = (key: string) => ACTIVITY_MEMOS.has(key);

/** ¿Hay que descartar algo guardado en `savedAt` (epoch ms) si la revisión se pidió en `since`? */
export const staleSince = (savedAt: number, since: number | undefined) => since !== undefined && savedAt < since;

/** Hora de la última revisión pedida (epoch ms), o undefined. */
export function readRefresh(cookies: AstroCookies): number | undefined {
  const v = Number(cookies.get(REFRESH_COOKIE)?.value);
  return Number.isFinite(v) && v > 0 && v <= Date.now() + 60_000 ? v : undefined;
}

/**
 * Guarda una revisión nueva si ha pasado la pausa mínima. Devuelve los segundos que faltan si aún no toca
 * (0 si se ha guardado).
 */
export function requestRefresh(cookies: AstroCookies, secure: boolean, now = Date.now()): number {
  const last = readRefresh(cookies);
  if (last !== undefined && now - last < REFRESH_COOLDOWN_MS) {
    return Math.ceil((REFRESH_COOLDOWN_MS - (now - last)) / 1000);
  }
  cookies.set(REFRESH_COOKIE, String(now), {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    path: '/',
    maxAge: ONE_YEAR_S,
  });
  return 0;
}
