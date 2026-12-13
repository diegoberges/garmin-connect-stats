import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import type { Activity } from './garmin/types';
import { analyzeRaceBlock } from './race-block';

function makeRun(id: number, date: string, km: number, hr = 148, speedMs = 3.2): Activity {
  const movingS = Math.round((km * 1000) / speedMs);
  return {
    id,
    name: `Carrera ${date}`,
    typeKey: 'running',
    startLocal: `${date} 08:00:00`,
    date,
    distanceKm: km,
    durationS: movingS,
    movingS,
    avgHr: hr,
    hrZonesS: [movingS * 0.5, movingS * 0.35, movingS * 0.15, 0, 0],
    bestEfforts: {},
    isPr: false,
  };
}

describe('analyzeRaceBlock', () => {
  it('resume volumen, tiradas largas, fuerza, taper y evolución de eficiencia en las 12 semanas previas', () => {
    const race = makeRun(999, '2026-11-22', 21.1, 174, 4.1);
    const acts: Activity[] = [race];
    let id = 1;
    // 16 semanas previas para cebar la CTL y medir el recorte de las 2 últimas semanas
    for (let d = 140; d >= 1; d -= 2) {
      const date = addDays(race.date, -d);
      const isTaper = d <= 14;
      const isWeekendLong = d % 14 === 0 && !isTaper;
      const km = isTaper ? 6 : isWeekendLong ? 18 : 10;
      const speed = d <= 42 ? 3.4 : 3.15;
      acts.push(makeRun(id++, date, km, 148, speed));
      if (!isTaper && d % 14 === 2) {
        acts.push({
          ...makeRun(id++, date, 0, 115, 1),
          typeKey: 'strength_training',
          movingS: 2700,
          durationS: 2700,
        });
      }
    }

    const block = analyzeRaceBlock(race, acts, { restingHr: 48, maxHr: 190 }, 12);
    expect(block.weeks).toHaveLength(12);
    expect(block.totalKm).toBeGreaterThan(250);
    expect(block.longRunsCount).toBeGreaterThanOrEqual(4);
    expect(block.strengthCount).toBeGreaterThanOrEqual(4);
    expect(block.lowZonePct).toBe(85);
    expect(block.taperDropPct!).toBeGreaterThan(25);
    expect(block.raceCtl).toBeGreaterThan(0);
    expect(block.efDiffS!).toBeLessThan(-10);
  });
});
