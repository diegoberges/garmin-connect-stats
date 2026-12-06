import { describe, expect, it, vi } from 'vitest';
import type { GarminClient } from './client';
import { getProfile } from './profile';

const ok = <T>(data: T) => Promise.resolve({ data, response: new Response(null, { status: 200 }) });

describe('getProfile', () => {
  it('combina ajustes de perfil y última actividad', async () => {
    const client = {
      GET: vi.fn((path: string) => {
        if (path.includes('userprofile')) return ok({ displayName: ' Diego ', timeZone: 'Europe/Madrid' });
        return ok([
          {
            ownerDisplayName: 'fallback',
            ownerFullName: 'Diego Berges',
            ownerProfileImageUrlMedium: 'https://cdn.example/avatar.jpg',
          },
        ]);
      }),
    } as unknown as GarminClient;

    expect(await getProfile(client)).toEqual({
      displayName: 'Diego',
      fullName: 'Diego Berges',
      imageUrl: 'https://cdn.example/avatar.jpg',
      timeZone: 'Europe/Madrid',
      connectionError: undefined,
    });
  });

  it('tolera fallos parciales y expone connectionError si fallan los ajustes', async () => {
    const client = {
      GET: vi.fn((path: string) => {
        if (path.includes('userprofile')) return Promise.reject(new Error('Token caducado'));
        return ok([{ ownerDisplayName: 'diego', ownerProfileImageUrlSmall: 'https://cdn.example/small.jpg' }]);
      }),
    } as unknown as GarminClient;

    expect(await getProfile(client)).toEqual({
      displayName: 'diego',
      fullName: undefined,
      imageUrl: 'https://cdn.example/small.jpg',
      timeZone: undefined,
      connectionError: 'Token caducado',
    });
  });
});
