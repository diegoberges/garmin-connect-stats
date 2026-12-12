import type { AstroCookies } from 'astro';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { currentToken, forgetToken } from './auth';
import { ensureToken, readTokenCookie, TOKEN_COOKIE, writeTokenCookie } from './token-cookie';

function fakeCookies() {
  const store = new Map<string, string>();
  const cookies = {
    get: (name: string) => (store.has(name) ? { value: store.get(name)! } : undefined),
    set: (name: string, value: string) => store.set(name, value),
    delete: (name: string) => store.delete(name),
  } as unknown as AstroCookies;
  return { cookies, store };
}

beforeAll(() => {
  process.env.APP_SECRET = 'test-secret-solo-para-vitest-32-chars';
});

afterEach(() => {
  vi.restoreAllMocks();
});

const okToken = (t: string) => new Response(JSON.stringify({ access_token: t, expires_in: 3600 }), { status: 200 });

describe('token en cookie cifrada', () => {
  it('se guarda cifrado, ligado a la key y no vale para otra', () => {
    const { cookies, store } = fakeCookies();
    const token = { accessToken: 'tok-secreto', expiresAt: Date.now() + 3_600_000 };
    expect(writeTokenCookie(cookies, 'key-a', token, true)).toBe(true);
    expect(store.get(TOKEN_COOKIE)).not.toContain('tok-secreto');
    expect(readTokenCookie(cookies, 'key-a')).toEqual(token);
    expect(readTokenCookie(cookies, 'key-b')).toBeUndefined();
    store.set(TOKEN_COOKIE, 'manipulada');
    expect(readTokenCookie(cookies, 'key-a')).toBeUndefined();
  });

  it('no guarda un token caducado ni uno que no cabe en una cookie', () => {
    const { cookies, store } = fakeCookies();
    expect(writeTokenCookie(cookies, 'k', { accessToken: 't', expiresAt: Date.now() - 1 }, true)).toBe(false);
    expect(writeTokenCookie(cookies, 'k', { accessToken: 'x'.repeat(4000), expiresAt: Date.now() + 1e6 }, true)).toBe(
      false,
    );
    expect(store.size).toBe(0);
  });

  it('ensureToken: con cookie vigente no llama a Garmin; sin ella pide uno y lo guarda', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(okToken('tok-nuevo'));

    const withCookie = fakeCookies();
    writeTokenCookie(
      withCookie.cookies,
      'k-ens',
      { accessToken: 'tok-guardado', expiresAt: Date.now() + 3_600_000 },
      true,
    );
    await ensureToken(withCookie.cookies, 'k-ens', true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentToken('k-ens')?.accessToken).toBe('tok-guardado');

    // Garmin lo rechazó: la cookie ya no vale y se pide otro
    forgetToken('k-ens', 'tok-guardado');
    await ensureToken(withCookie.cookies, 'k-ens', true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readTokenCookie(withCookie.cookies, 'k-ens')?.accessToken).toBe('tok-nuevo');
  });

  it('ensureToken no lanza si Garmin falla', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"retryInSeconds":5}', { status: 429 }));
    const { cookies, store } = fakeCookies();
    await expect(ensureToken(cookies, 'k-fail', true)).resolves.toBeUndefined();
    expect(store.size).toBe(0);
  });
});
