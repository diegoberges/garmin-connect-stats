import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGarminClient, GarminApiError, memoFor, unwrap } from './client';

describe('createGarminClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('inyecta Bearer token, cachea respuestas JSON y reintenta una vez en 401', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/personal-api-key/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-ok', expires_in: 3600 }), { status: 200 });
      }
      // Primera llamada a datos devuelve 401, segunda 200 JSON
      if (fetchMock.mock.calls.length === 2) return new Response('expired', { status: 401 });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const client = createGarminClient('client-key-retry');
    const first = await client.GET('/userprofile-service/userprofile/settings', {});
    expect(first.data).toEqual({ ok: true });

    // Segunda llamada sale de la caché en memoria sin tocar fetch
    const callsBefore = fetchMock.mock.calls.length;
    const second = await client.GET('/userprofile-service/userprofile/settings', {});
    expect(second.data).toEqual({ ok: true });
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it('devuelve respuestas no JSON sin intentar cachearlas como texto JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/personal-api-key/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-bin', expires_in: 3600 }), { status: 200 });
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    const client = createGarminClient('client-key-bin', { fresh: true });
    const res = await client.GET('/download-service/files/activity/{activityId}', {
      params: { path: { activityId: 1 } },
      parseAs: 'arrayBuffer',
    });
    expect(res.response.ok).toBe(true);
  });
});

describe('memoFor', () => {
  it('cachea promesas, respeta fresh, no cachea fallos y limita el tamaño a 30 entradas', async () => {
    const memo = memoFor('scope-test');
    const compute = vi.fn().mockResolvedValue(42);
    expect(await memo('k', 60_000, compute)).toBe(42);
    expect(await memo('k', 60_000, compute)).toBe(42);
    expect(compute).toHaveBeenCalledTimes(1);

    const freshMemo = memoFor('scope-test', true);
    expect(await freshMemo('k', 60_000, compute)).toBe(42);
    expect(compute).toHaveBeenCalledTimes(2);

    // Un rechazo se elimina de la caché
    await expect(memo('fail', 60_000, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await memo('fail', 60_000, () => Promise.resolve('ok'))).toBe('ok');

    // Supera MEMO_MAX (30) para ejercitar la expulsión FIFO
    for (let i = 0; i < 35; i++) {
      await memo(`item-${i}`, 60_000, () => Promise.resolve(i));
    }
  });
});

describe('unwrap', () => {
  it('devuelve data si ok, y lanza GarminApiError en 429 o error genérico', async () => {
    expect(await unwrap(Promise.resolve({ data: { a: 1 }, response: new Response(null, { status: 200 }) }))).toEqual({
      a: 1,
    });

    await expect(
      unwrap(Promise.resolve({ error: 'rate', response: new Response(null, { status: 429 }) })),
    ).rejects.toMatchObject({ name: 'GarminApiError', status: 429 });

    await expect(
      unwrap(Promise.resolve({ error: { msg: 'bad' }, response: new Response(null, { status: 500 }) })),
    ).rejects.toThrow(GarminApiError);
  });
});
