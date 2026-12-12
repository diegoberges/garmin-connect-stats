/**
 * El access token de Garmin en una cookie cifrada (como los ajustes), para no pedir uno nuevo en cada
 * instancia de Vercel, despliegue o reinicio del servidor: Garmin limita cuántos tokens se piden.
 * La cookie va ligada al hash de la key: si cambia la key, el token guardado no vale.
 */
import type { AstroCookies } from 'astro';
import { seal, unseal } from '../settings';
import { type CachedToken, currentToken, getToken, keyId, primeToken } from './auth';

export const TOKEN_COOKIE = 'gcs_token';
/** Los navegadores descartan cookies de más de ~4 KB: si el token no cabe, solo se guarda en memoria. */
const MAX_COOKIE_CHARS = 3800;
/** Basta con distinguir keys: no hace falta el hash entero. */
const KEY_TAG_CHARS = 16;

interface StoredToken {
  /** Hash (recortado) de la key a la que pertenece. */
  k: string;
  t: string;
  e: number;
}

const keyTag = (apiKey: string) => keyId(apiKey).slice(0, KEY_TAG_CHARS);

/** Token guardado en la cookie para esta key (aunque haya caducado), o undefined. */
export function readTokenCookie(cookies: AstroCookies, apiKey: string): CachedToken | undefined {
  const value = cookies.get(TOKEN_COOKIE)?.value;
  const stored = value ? unseal<StoredToken>(value) : undefined;
  if (stored?.k !== keyTag(apiKey) || typeof stored.t !== 'string' || !Number.isFinite(stored.e)) return undefined;
  return { accessToken: stored.t, expiresAt: stored.e };
}

/** Guarda el token hasta que caduca. Devuelve false si no cabe en una cookie. */
export function writeTokenCookie(cookies: AstroCookies, apiKey: string, token: CachedToken, secure: boolean): boolean {
  const value = seal({ k: keyTag(apiKey), t: token.accessToken, e: token.expiresAt } satisfies StoredToken);
  if (value.length > MAX_COOKIE_CHARS) return false;
  const maxAge = Math.floor((token.expiresAt - Date.now()) / 1000);
  if (maxAge <= 0) return false;
  cookies.set(TOKEN_COOKIE, value, { httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge });
  return true;
}

export function clearTokenCookie(cookies: AstroCookies): void {
  cookies.delete(TOKEN_COOKIE, { path: '/' });
}

/**
 * Antes de pintar la página: recupera el token de la cookie o, si no vale, pide uno (una sola vez para
 * toda la página) y lo guarda. Si falla (key mala, 429…), no hace nada: la página mostrará el error.
 */
export async function ensureToken(cookies: AstroCookies, apiKey: string, secure: boolean): Promise<void> {
  const stored = readTokenCookie(cookies, apiKey);
  if (stored) primeToken(apiKey, stored);
  try {
    const token = currentToken(apiKey) ?? (await getToken(apiKey));
    if (token.accessToken !== stored?.accessToken) writeTokenCookie(cookies, apiKey, token, secure);
  } catch {
    // la página vuelve a intentarlo (sin repetir la petición si Garmin acaba de limitar) y muestra el error
  }
}
