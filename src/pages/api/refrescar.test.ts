import type { APIContext, AstroCookies } from 'astro';
import { describe, expect, it } from 'vitest';
import { takeFlash } from '../../lib/flash';
import { REFRESH_COOKIE } from '../../lib/garmin/refresh';
import type { UserSettings } from '../../lib/settings';
import { POST } from './refrescar';

function fakeCookies(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const cookies = {
    get: (name: string) => (store.has(name) ? { value: store.get(name)! } : undefined),
    set: (name: string, value: string) => store.set(name, value),
    delete: (name: string) => store.delete(name),
  } as unknown as AstroCookies;
  return { cookies, store };
}

async function callPost(settings: UserSettings, redirectTo: string, initial: Record<string, string> = {}) {
  const { cookies, store } = fakeCookies(initial);
  const form = new FormData();
  form.set('redirect', redirectTo);
  let location = '';
  const res = await POST({
    request: new Request('https://app.example/api/refrescar', { method: 'POST', body: form }),
    cookies,
    locals: { settings },
    url: new URL('https://app.example/api/refrescar'),
    redirect: (path: string, code = 302) => {
      location = path;
      return new Response(null, { status: code, headers: { Location: path } });
    },
  } as unknown as APIContext);
  return { res, location, store, flash: takeFlash(cookies) };
}

describe('POST /api/refrescar', () => {
  it('con key: guarda la hora y vuelve a la página con un aviso; sin redirección abierta', async () => {
    const out = await callPost({ garminApiKey: 'k' }, '/calidad');
    expect(out.res.status).toBe(303);
    expect(out.location).toBe('/calidad');
    expect(Number(out.store.get(REFRESH_COOKIE))).toBeGreaterThan(0);
    expect(out.flash?.type).toBe('success');
    expect((await callPost({ garminApiKey: 'k' }, '//evil.example')).location).toBe('/');
  });

  it('dentro de la pausa mínima no vuelve a pedir y avisa; sin key, error', async () => {
    const recent = String(Date.now() - 5_000);
    const out = await callPost({ garminApiKey: 'k' }, '/calidad', { [REFRESH_COOKIE]: recent });
    expect(out.store.get(REFRESH_COOKIE)).toBe(recent);
    expect(out.flash?.type).toBe('error');
    expect(out.flash?.text).toContain('espera');
    const noKey = await callPost({}, '/calidad');
    expect(noKey.store.has(REFRESH_COOKIE)).toBe(false);
    expect(noKey.flash?.type).toBe('error');
  });
});
