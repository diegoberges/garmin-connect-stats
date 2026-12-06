import type { AstroCookies } from 'astro';
import { describe, expect, it } from 'vitest';
import { setFlash, takeFlash } from './flash';

function fakeCookies() {
  const store = new Map<string, string>();
  const cookies = {
    get: (name: string) => (store.has(name) ? { value: store.get(name)! } : undefined),
    set: (name: string, value: string) => store.set(name, value),
    delete: (name: string) => store.delete(name),
  } as unknown as AstroCookies;
  return { cookies, store };
}

describe('flash', () => {
  it('guarda y consume el mensaje una sola vez', () => {
    const { cookies } = fakeCookies();
    expect(takeFlash(cookies)).toBeUndefined();

    setFlash(cookies, { type: 'success', text: 'Guardado' }, true);
    expect(takeFlash(cookies)).toEqual({ type: 'success', text: 'Guardado' });
    expect(takeFlash(cookies)).toBeUndefined();
  });

  it('ignora cookies con JSON inválido o tipo desconocido', () => {
    const { cookies, store } = fakeCookies();
    store.set('gcs_flash', 'no-json');
    expect(takeFlash(cookies)).toBeUndefined();

    store.set('gcs_flash', JSON.stringify({ type: 'other', text: 'x' }));
    expect(takeFlash(cookies)).toBeUndefined();
  });
});
