import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentToken, forgetToken, GarminAuthError, getAccessToken, primeToken, retryAfterSeconds } from './auth';

describe('getAccessToken', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('intercambia la API key por un token JSON, lo cachea y permite forzar renovación o borrarlo', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'tok-2', expiresIn: 7200 }), { status: 200 }))
      .mockResolvedValueOnce(new Response('tok-plain', { status: 200 }));

    const key = 'test-key-cache';
    expect(await getAccessToken(key)).toBe('tok-1');
    // Hit en caché: no vuelve a llamar a fetch
    expect(await getAccessToken(key)).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Con force=true renueva
    expect(await getAccessToken(key, { force: true })).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // forgetToken borra la caché y acepta token en texto plano
    forgetToken(key);
    expect(await getAccessToken(key)).toBe('tok-plain');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('lanza GarminAuthError en 401/403, errores HTTP, fallo de red o respuesta sin token', async () => {
    const spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('denied', { status: 401 }));
    await expect(getAccessToken('k-401')).rejects.toMatchObject({ name: 'GarminAuthError', status: 401 });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('boom', { status: 500 }));
    await expect(getAccessToken('k-500')).rejects.toMatchObject({ name: 'GarminAuthError', status: 500 });
    expect(spyErr).toHaveBeenCalled();

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(getAccessToken('k-net')).rejects.toThrow(GarminAuthError);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));
    await expect(getAccessToken('k-bad')).rejects.toThrow('Respuesta de token inesperada');
  });
});

describe('límite de tokens de Garmin', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const okToken = (t: string) => new Response(JSON.stringify({ access_token: t, expires_in: 3600 }), { status: 200 });

  it('agrupa las peticiones simultáneas de token en una sola', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(okToken('tok-group'));
    const tokens = await Promise.all(Array.from({ length: 8 }, () => getAccessToken('k-group')));
    expect(new Set(tokens)).toEqual(new Set(['tok-group']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('tras un 429 no vuelve a pedir token hasta que pasa la espera de Garmin', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ count: 196, limit: 100, retryInSeconds: 21, rateLimitMetaData: 1 }), {
        status: 429,
      }),
    );
    await expect(getAccessToken('k-429')).rejects.toMatchObject({ status: 429, retryInSeconds: 21 });
    await expect(getAccessToken('k-429')).rejects.toThrow('vuelve a intentarlo en');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.useFakeTimers({ now: Date.now() + 22_000, toFake: ['Date'] });
    fetchMock.mockResolvedValue(okToken('tok-after'));
    expect(await getAccessToken('k-429')).toBe('tok-after');
    vi.useRealTimers();
  });

  it('retryAfterSeconds lee el cuerpo de Garmin, la cabecera o usa 60 s', () => {
    expect(retryAfterSeconds('{"retryInSeconds":20.2}')).toBe(21);
    expect(retryAfterSeconds('no json', '30')).toBe(30);
    expect(retryAfterSeconds('')).toBe(60);
  });

  it('primeToken usa un token guardado vigente, pero no uno caducado ni uno rechazado', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const later = Date.now() + 3_600_000;
    expect(primeToken('k-prime', { accessToken: 'tok-old', expiresAt: Date.now() - 1 })).toBe(false);
    expect(primeToken('k-prime', { accessToken: 'tok-cookie', expiresAt: later })).toBe(true);
    expect(currentToken('k-prime')?.accessToken).toBe('tok-cookie');
    expect(await getAccessToken('k-prime')).toBe('tok-cookie');
    expect(fetchMock).not.toHaveBeenCalled();

    forgetToken('k-prime', 'tok-cookie');
    expect(currentToken('k-prime')).toBeUndefined();
    expect(primeToken('k-prime', { accessToken: 'tok-cookie', expiresAt: later })).toBe(false);
  });

  it('forgetToken con el token rechazado no borra uno ya renovado', () => {
    const later = Date.now() + 3_600_000;
    primeToken('k-renew', { accessToken: 'tok-new', expiresAt: later });
    forgetToken('k-renew', 'tok-stale');
    expect(currentToken('k-renew')?.accessToken).toBe('tok-new');
  });
});
