import { describe, expect, it, vi } from 'vitest';
import type { GarminClient } from './client';
import { getFitnessAge, pickFitnessAge } from './fitness-age';

const ok = <T>(data: T) => Promise.resolve({ data, response: new Response(null, { status: 200 }) });

describe('pickFitnessAge', () => {
  it('acepta tanto objeto suelto como lista y descarta valores inválidos', () => {
    expect(pickFitnessAge({ fitnessAge: 30 })).toEqual({ fitnessAge: 30 });
    expect(pickFitnessAge([{ fitnessAge: 32 }, { fitnessAge: 31 }])).toEqual({ fitnessAge: 31 });
    expect(pickFitnessAge(null)).toBeUndefined();
    expect(pickFitnessAge([])).toBeUndefined();
  });
});

describe('getFitnessAge', () => {
  it('mapea palancas conocidas, humaniza las desconocidas y ordena por prioridad', async () => {
    const client = {
      GET: vi.fn(() =>
        ok({
          chronologicalAge: 36,
          fitnessAge: 31,
          achievableFitnessAge: 29,
          previousFitnessAge: 32,
          components: {
            custom_metric: { value: 10, targetValue: 12, potentialAge: 30, priority: 2, stale: true },
            rhr: { value: 48, targetValue: 46, potentialAge: 29.5, priority: 1, stale: false },
            camelLever: { value: 5 },
          },
        }),
      ),
    } as unknown as GarminClient;

    const fa = await getFitnessAge(client);
    expect(fa).toEqual({
      age: 36,
      fitnessAge: 31,
      achievable: 29,
      previous: 32,
      levers: [
        { key: 'rhr', label: 'FC en reposo', value: 48, target: 46, potentialAge: 29.5, priority: 1, stale: false },
        {
          key: 'custom_metric',
          label: 'Custom metric',
          value: 10,
          target: 12,
          potentialAge: 30,
          priority: 2,
          stale: true,
        },
        {
          key: 'camelLever',
          label: 'Camel lever',
          value: 5,
          target: undefined,
          potentialAge: undefined,
          priority: undefined,
          stale: false,
        },
      ],
    });
  });

  it('devuelve undefined si Garmin marca invalidReason', async () => {
    const client = {
      GET: vi.fn(() => ok({ invalidReason: 'NO_DATA' })),
    } as unknown as GarminClient;

    expect(await getFitnessAge(client)).toBeUndefined();
  });
});
