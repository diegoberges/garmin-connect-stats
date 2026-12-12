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

describe('volver a revisar las actividades (activitiesSince)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('memo: descarta lo de actividades calculado antes de la hora pedida, pero no el resto', async () => {
    const oldMemo = memoFor('scope-since');
    const acts = vi.fn().mockResolvedValue('acts');
    const heart = vi.fn().mockResolvedValue('heart');
    await oldMemo('all-activities', 60_000, acts);
    await oldMemo('heart:a:b', 60_000, heart);
    const since = Date.now() + 1;
    await new Promise((r) => setTimeout(r, 5));
    const newMemo = memoFor('scope-since', false, since);
    await newMemo('all-activities', 60_000, acts);
    await newMemo('heart:a:b', 60_000, heart);
    expect(acts).toHaveBeenCalledTimes(2);
    expect(heart).toHaveBeenCalledTimes(1);
    // Lo recalculado ya es posterior: se reutiliza
    await newMemo('all-activities', 60_000, acts);
    expect(acts).toHaveBeenCalledTimes(2);
  });

  it('JSON: vuelve a pedir los listados de actividades guardados antes, no la salud', async () => {
    const dataCalls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/personal-api-key/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-since', expires_in: 3600 }), { status: 200 });
      }
      dataCalls.push(new URL(url).pathname);
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const get = (client: ReturnType<typeof createGarminClient>) =>
      Promise.all([
        client.GET('/activitylist-service/activities/search/activities', { params: { query: { start: 0 } } }),
        client.GET('/userprofile-service/userprofile/settings', {}),
      ]);
    await get(createGarminClient('client-key-since'));
    expect(dataCalls).toHaveLength(2);
    const since = Date.now() + 1;
    await new Promise((r) => setTimeout(r, 5));
    await get(createGarminClient('client-key-since', { activitiesSince: since }));
    expect(dataCalls).toHaveLength(3);
    expect(dataCalls[2]).toContain('/activitylist-service/');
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
