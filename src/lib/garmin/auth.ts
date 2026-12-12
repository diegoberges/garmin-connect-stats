/**
 * Intercambio Personal API Key -> access token (OAuth2, ~24 h, sin refresh token).
 * Doc: https://developer.garmin.com/gc-developer-program/personal/personal-api/
 * Los tokens se cachean en memoria por hash de la key (nunca la key en claro como clave) y, para que
 * sobrevivan a instancias nuevas de Vercel y reinicios, también en una cookie cifrada (token-cookie.ts).
 * Garmin limita las peticiones de token (~100 por ventana): por eso se agrupan las simultáneas y, tras
 * un 429, no se vuelve a pedir hasta que pasa el tiempo que indica Garmin.
 */
import { createHash } from 'node:crypto';

const TOKEN_URL = 'https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token';

/** Margen para renovar antes de que caduque. */
const SAFETY_MS = 5 * 60 * 1000;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export interface CachedToken {
  accessToken: string;
  /** Epoch ms. */
  expiresAt: number;
}

const tokens = new Map<string, CachedToken>();
/** Peticiones de token en curso por key: las simultáneas esperan a la misma. */
const pending = new Map<string, Promise<CachedToken>>();
/** Tras un 429, hasta cuándo no se pide otro token (epoch ms) por key. */
const blockedUntil = new Map<string, number>();
/** Tokens que Garmin ya rechazó (401): no se recuperan de la cookie. Solo hashes, pocos. */
const revoked = new Set<string>();
const REVOKED_MAX = 50;
/** Espera tras un 429 si Garmin no dice cuánto. */
const DEFAULT_RETRY_S = 60;

export class GarminAuthError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** Segundos que pide Garmin esperar (solo en 429). */
    readonly retryInSeconds?: number,
  ) {
    super(message);
    this.name = 'GarminAuthError';
  }
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
export const keyId = (apiKey: string) => sha256(apiKey);

const isFresh = (t: CachedToken | undefined): t is CachedToken => Boolean(t && t.expiresAt - SAFETY_MS > Date.now());

/** Segundos de espera de un 429 de Garmin ({"retryInSeconds":21,…}); por defecto, 60. */
export function retryAfterSeconds(detail: string, header?: string | null): number {
  try {
    const v = Number((JSON.parse(detail) as { retryInSeconds?: unknown }).retryInSeconds);
    if (Number.isFinite(v) && v > 0) return Math.ceil(v);
  } catch {
    // no es JSON: se mira la cabecera
  }
  const h = Number(header);
  return Number.isFinite(h) && h > 0 ? Math.ceil(h) : DEFAULT_RETRY_S;
}

function rateLimited(seconds: number): GarminAuthError {
  return new GarminAuthError(`Garmin limita las conexiones nuevas: vuelve a intentarlo en ${seconds} s.`, 429, seconds);
}

/** Extrae token y caducidad tolerando distintas formas de respuesta (por confirmar con el Swagger). */
function parseTokenResponse(body: unknown): CachedToken {
  const b = (body ?? {}) as Record<string, unknown>;
  const accessToken = (b.access_token ?? b.accessToken ?? b.token) as string | undefined;
  if (!accessToken || typeof accessToken !== 'string') {
    throw new GarminAuthError('Respuesta de token inesperada de Garmin');
  }
  const expiresIn = Number(b.expires_in ?? b.expiresIn);
  const ttl = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : DEFAULT_TTL_MS;
  return { accessToken, expiresAt: Date.now() + ttl };
}

async function requestToken(apiKey: string, id: string): Promise<CachedToken> {
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { Authorization: `ApiKey ${apiKey}` },
    });
  } catch (err) {
    throw new GarminAuthError(`No se pudo contactar con Garmin: ${(err as Error).message}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new GarminAuthError('La API key no es válida o ha caducado', res.status);
  }
  if (res.status === 429) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    const seconds = retryAfterSeconds(detail, res.headers.get('retry-after'));
    blockedUntil.set(id, Date.now() + seconds * 1000);
    console.error(`[garmin] token 429: ${detail}`);
    throw rateLimited(seconds);
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    console.error(`[garmin] token ${res.status} ${res.headers.get('content-type') ?? ''}: ${detail}`);
    const suffix = detail ? `: ${detail}` : '';
    throw new GarminAuthError(`Error al obtener el token (${res.status})${suffix}`, res.status);
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = { access_token: text.trim() }; // por si devuelve el token en texto plano
  }
  return parseTokenResponse(body);
}

/** Token vigente de la key con su caducidad (pidiéndolo a Garmin si hace falta). */
export async function getToken(apiKey: string, { force = false } = {}): Promise<CachedToken> {
  const id = keyId(apiKey);
  const cached = tokens.get(id);
  if (!force && isFresh(cached)) return cached;
  const inFlight = pending.get(id);
  if (inFlight) return inFlight;
  const until = blockedUntil.get(id) ?? 0;
  if (until > Date.now()) throw rateLimited(Math.ceil((until - Date.now()) / 1000));
  const request = requestToken(apiKey, id)
    .then((fresh) => {
      tokens.set(id, fresh);
      blockedUntil.delete(id);
      return fresh;
    })
    .finally(() => pending.delete(id));
  pending.set(id, request);
  return request;
}

export async function getAccessToken(apiKey: string, options: { force?: boolean } = {}): Promise<string> {
  return (await getToken(apiKey, options)).accessToken;
}

/** Token en memoria de la key si aún vale. */
export function currentToken(apiKey: string): CachedToken | undefined {
  const t = tokens.get(keyId(apiKey));
  return isFresh(t) ? t : undefined;
}

/**
 * Recupera un token guardado fuera (la cookie) si sigue vigente, Garmin no lo ha rechazado y caduca
 * más tarde que el que hay en memoria. Devuelve si se ha usado.
 */
export function primeToken(apiKey: string, token: CachedToken): boolean {
  if (!isFresh(token) || revoked.has(sha256(token.accessToken))) return false;
  const id = keyId(apiKey);
  const cached = tokens.get(id);
  if (isFresh(cached) && cached.expiresAt >= token.expiresAt) return false;
  tokens.set(id, token);
  return true;
}

/**
 * Olvida el token de la key (Garmin lo rechazó o se quitó la key) y no deja recuperarlo de la cookie.
 * Con `rejected`, solo si sigue siendo ese: si otra petición ya lo renovó, el nuevo se conserva.
 */
export function forgetToken(apiKey: string, rejected?: string): void {
  const id = keyId(apiKey);
  const cached = tokens.get(id);
  if (rejected) revoked.add(sha256(rejected));
  if (rejected && cached && cached.accessToken !== rejected) return;
  if (cached) {
    revoked.add(sha256(cached.accessToken));
    while (revoked.size > REVOKED_MAX) revoked.delete(revoked.values().next().value!);
  }
  tokens.delete(id);
}
