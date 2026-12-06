import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetToken, GarminAuthError, getAccessToken } from './auth';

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
