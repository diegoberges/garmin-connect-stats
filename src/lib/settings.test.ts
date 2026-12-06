import type { AstroCookies } from 'astro';
import { beforeAll, describe, expect, it } from 'vitest';
import { clearSettings, maskKey, readSettings, SETTINGS_COOKIE, secretConfigured, writeSettings } from './settings';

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

describe('settings (cookie cifrada AES-256-GCM)', () => {
  it('cifra al escribir, descifra al leer y no expone el contenido en claro', () => {
    const { cookies, store } = fakeCookies();
    expect(secretConfigured()).toBe(true);

    writeSettings(cookies, { garminApiKey: 'secret-key-1234', sex: 'male', heightCm: 178 }, true);
    const raw = store.get(SETTINGS_COOKIE)!;
    expect(raw).toBeDefined();
    expect(raw).not.toContain('secret-key-1234');

    expect(readSettings(cookies)).toEqual({ garminApiKey: 'secret-key-1234', sex: 'male', heightCm: 178 });

    clearSettings(cookies);
    expect(readSettings(cookies)).toEqual({});
  });

  it('devuelve objeto vacío si la cookie está manipulada o corrupta', () => {
    const { cookies, store } = fakeCookies();
    store.set(SETTINGS_COOKIE, 'cookie-corrupta-no-valida');
    expect(readSettings(cookies)).toEqual({});
  });

  it('enmascara la API key dejando solo los 4 últimos caracteres', () => {
    expect(maskKey('abcd')).toBe('••••');
    expect(maskKey('1234567890ab12')).toBe('••••••ab12');
  });
});
