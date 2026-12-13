import { describe, expect, it } from 'vitest';
import { dataIssues } from './data-quality';
import type { Activity } from './garmin/types';

function act(partial: Partial<Activity>): Activity {
  return {
    id: 1,
    name: 'Rodaje',
    typeKey: 'running',
    startLocal: '2026-10-01 08:00:00',
    date: '2026-10-01',
    distanceKm: 10,
    durationS: 3000,
    movingS: 3000,
    hrZonesS: [0, 0, 0, 0, 0],
    bestEfforts: {},
    isPr: false,
    ...partial,
  };
}

describe('dataIssues', () => {
  it('detecta posible bloqueo de cadencia en carreras de ≥ 20 min con FC alta coincidente con la cadencia', () => {
    const suspect = act({ id: 10, movingS: 40 * 60, avgHr: 171, cadenceSpm: 172 });
    const normal = act({ id: 11, movingS: 40 * 60, avgHr: 146, cadenceSpm: 172 });
    const shortRun = act({ id: 12, movingS: 10 * 60, avgHr: 171, cadenceSpm: 172 });
    const issues = dataIssues([suspect, normal, shortRun]);
    expect(issues.filter((i) => i.kind === 'cadence_lock').map((i) => i.activity.id)).toEqual([10]);
  });

  it('mantiene avisos de duplicada, GPS y FC imposible', () => {
    const badHr = act({ id: 20, maxHr: 235 });
    const dupA = act({ id: 21, startLocal: '2026-10-02 08:00:00', date: '2026-10-02', distanceKm: 8 });
    const dupB = act({ id: 22, startLocal: '2026-10-02 08:02:00', date: '2026-10-02', distanceKm: 8.1 });
    const badGps = act({ id: 23, distanceKm: 0, movingS: 20 * 60 });
    const kinds = new Set(dataIssues([badHr, dupA, dupB, badGps]).map((i) => i.kind));
    expect(kinds).toEqual(new Set(['hr', 'duplicate', 'gps']));
  });
});
