import type { AstroCookies } from 'astro';
import { describe, expect, it } from 'vitest';
import {
  isActivityMemo,
  isActivityUrl,
  REFRESH_COOKIE,
  REFRESH_COOLDOWN_MS,
  readRefresh,
  requestRefresh,
  staleSince,
} from './refresh';

function fakeCookies() {
  const store = new Map<string, string>();
  const cookies = {
    get: (name: string) => (store.has(name) ? { value: store.get(name)! } : undefined),
    set: (name: string, value: string) => store.set(name, value),
    delete: (name: string) => store.delete(name),
  } as unknown as AstroCookies;
  return { cookies, store };
}

describe('volver a revisar las actividades', () => {
  it('solo afecta a los listados y al detalle de actividades y a sus resultados procesados', () => {
    expect(isActivityUrl('https://x/activitylist-service/activities/search/activities?start=0')).toBe(true);
    expect(isActivityUrl('https://x/activity-service/activity/123')).toBe(true);
    expect(isActivityUrl('https://x/download-service/files/activity/123')).toBe(false);
    expect(isActivityUrl('https://x/usersummary-service/v2/dailysummaries')).toBe(false);
    expect(isActivityMemo('all-activities')).toBe(true);
    expect(isActivityMemo('races')).toBe(true);
    expect(isActivityMemo('track:v2:1')).toBe(false);
  });

  it('staleSince: sin revisión pedida nada caduca; con ella, lo anterior sí', () => {
    expect(staleSince(1000, undefined)).toBe(false);
    expect(staleSince(1000, 2000)).toBe(true);
    expect(staleSince(3000, 2000)).toBe(false);
  });

  it('guarda la hora, respeta la pausa mínima y vuelve a dejar pasado ese tiempo', () => {
    const { cookies, store } = fakeCookies();
    const t0 = Date.now() - 10 * 60_000;
    expect(requestRefresh(cookies, true, t0)).toBe(0);
    expect(store.get(REFRESH_COOKIE)).toBe(String(t0));
    expect(requestRefresh(cookies, true, t0 + 20_000)).toBe(40);
    expect(store.get(REFRESH_COOKIE)).toBe(String(t0));
    expect(requestRefresh(cookies, true, t0 + REFRESH_COOLDOWN_MS)).toBe(0);
    expect(store.get(REFRESH_COOKIE)).toBe(String(t0 + REFRESH_COOLDOWN_MS));
  });

  it('readRefresh ignora valores raros o del futuro', () => {
    const { cookies, store } = fakeCookies();
    expect(readRefresh(cookies)).toBeUndefined();
    store.set(REFRESH_COOKIE, 'abc');
    expect(readRefresh(cookies)).toBeUndefined();
    store.set(REFRESH_COOKIE, String(Date.now() + 10 * 60_000));
    expect(readRefresh(cookies)).toBeUndefined();
    const now = Date.now();
    store.set(REFRESH_COOKIE, String(now));
    expect(readRefresh(cookies)).toBe(now);
  });
});
