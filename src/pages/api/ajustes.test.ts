import type { APIContext, AstroCookies } from 'astro';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { takeFlash } from '../../lib/flash';
import * as auth from '../../lib/garmin/auth';
import { readTokenCookie, TOKEN_COOKIE } from '../../lib/garmin/token-cookie';
import { readSettings, type UserSettings } from '../../lib/settings';
import { POST } from './ajustes';

beforeAll(() => {
  process.env.APP_SECRET = 'test-secret-solo-para-vitest-32-chars';
});

function fakeCookies() {
  const store = new Map<string, string>();
  const cookies = {
    get: (name: string) => (store.has(name) ? { value: store.get(name)! } : undefined),
    set: (name: string, value: string) => store.set(name, value),
    delete: (name: string) => store.delete(name),
  } as unknown as AstroCookies;
  return { cookies, store };
}

async function callPost(fields: Record<string, string>, settings: UserSettings = {}) {
  const { cookies } = fakeCookies();
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const request = new Request('https://app.example/api/ajustes', { method: 'POST', body: form });
  let redirectedTo = '';
  let status = 0;
  const res = await POST({
    request,
    cookies,
    locals: { settings },
    url: new URL('https://app.example/api/ajustes'),
    redirect: (path: string, code = 302) => {
      redirectedTo = path;
      status = code;
      return new Response(null, { status: code, headers: { Location: path } });
    },
  } as unknown as APIContext);
  return { res, redirectedTo, status, cookies, flash: takeFlash(cookies), saved: readSettings(cookies) };
}

describe('POST /api/ajustes', () => {
  it('rechaza acciones desconocidas y protege contra redirecciones abiertas', async () => {
    const out = await callPost({ action: 'constructor', redirect: '//evil.example' });
    expect(out.status).toBe(303);
    expect(out.redirectedTo).toBe('/#perfil');
    expect(out.flash?.type).toBe('error');
  });

  it('save: valida la key contra Garmin, maneja vacía y errores de auth', async () => {
    const empty = await callPost({ action: 'save', garminApiKey: '   ', redirect: '/salud' });
    expect(empty.flash?.type).toBe('error');
    expect(empty.redirectedTo).toBe('/salud#perfil');

    const expiresAt = Date.now() + 3_600_000;
    vi.spyOn(auth, 'getToken').mockResolvedValueOnce({ accessToken: 'tok-ok', expiresAt });
    const ok = await callPost({ action: 'save', garminApiKey: 'my-key-9999', redirect: '/salud' });
    expect(ok.flash?.type).toBe('success');
    expect(ok.saved.garminApiKey).toBe('my-key-9999');
    // El token de la validación se guarda para no pedir otro en la siguiente página
    expect(readTokenCookie(ok.cookies, 'my-key-9999')).toEqual({ accessToken: 'tok-ok', expiresAt });

    vi.spyOn(auth, 'getToken').mockRejectedValueOnce(new auth.GarminAuthError('Key inválida', 401));
    const authErr = await callPost({ action: 'save', garminApiKey: 'bad-key' });
    expect(authErr.flash).toEqual({ type: 'error', text: 'Key inválida' });

    vi.spyOn(auth, 'getToken').mockRejectedValueOnce(new Error('boom'));
    const unkErr = await callPost({ action: 'save', garminApiKey: 'bad-key' });
    expect(unkErr.flash?.text).toContain('Error inesperado');
  });

  it('save-sex: guarda sexo y altura, valida rango y limpia vacíos', async () => {
    const bad = await callPost({ action: 'save-sex', sex: 'male', heightCm: '90' });
    expect(bad.flash?.type).toBe('error');

    const ok = await callPost({ action: 'save-sex', sex: 'female', heightCm: '168,4' });
    expect(ok.flash?.type).toBe('success');
    expect(ok.saved).toEqual({ sex: 'female', heightCm: 168 });

    const cleared = await callPost({ action: 'save-sex', sex: '', heightCm: '' }, { sex: 'male', heightCm: 180 });
    expect(cleared.saved).toEqual({});
  });

  it('save-alert y reset-alert: valida rangos y restablece umbrales', async () => {
    const bad = await callPost({ action: 'save-alert', lastNightH: '99' });
    expect(bad.flash?.type).toBe('error');

    const ok = await callPost({ action: 'save-alert', lastNightH: '6,5', minShortNights: '3' });
    expect(ok.flash?.type).toBe('success');
    expect(ok.saved.alert).toEqual({ lastNightH: 6.5, minShortNights: 3 });

    const cleared = await callPost({ action: 'save-alert' }, { alert: { lastNightH: 6.5 } });
    expect(cleared.saved).toEqual({});

    const reset = await callPost({ action: 'reset-alert' }, { alert: { lastNightH: 6.5 }, sex: 'male' });
    expect(reset.flash?.type).toBe('success');
    expect(reset.saved).toEqual({ sex: 'male' });
  });

  it('save-prefs: guarda sexo, altura y umbrales a la vez de forma atómica', async () => {
    const bad = await callPost(
      { action: 'save-prefs', sex: 'male', heightCm: '180', lastNightH: '99' },
      { sex: 'female', heightCm: 165 },
    );
    expect(bad.flash?.type).toBe('error');
    expect(bad.saved).toEqual({});

    const ok = await callPost({ action: 'save-prefs', sex: 'male', heightCm: '178', lastNightH: '6,5' });
    expect(ok.flash?.type).toBe('success');
    expect(ok.saved).toEqual({ sex: 'male', heightCm: 178, alert: { lastNightH: 6.5 } });
  });

  it('remove: borra la key y olvida el token', async () => {
    const forgetSpy = vi.spyOn(auth, 'forgetToken');
    const out = await callPost({ action: 'remove' }, { garminApiKey: 'old-key', sex: 'male' });
    expect(forgetSpy).toHaveBeenCalledWith('old-key');
    expect(out.cookies.get(TOKEN_COOKIE)).toBeUndefined();
    expect(out.flash?.type).toBe('success');
    expect(out.saved).toEqual({ sex: 'male' });
  });
});
