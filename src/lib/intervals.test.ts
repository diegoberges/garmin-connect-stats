import { describe, expect, it } from 'vitest';
import type { TrackLap } from './garmin/track';
import { analyzeIntervals, isStructuredWorkout } from './intervals';

const autolap1km: TrackLap[] = Array.from({ length: 5 }, (_, i) => ({
  index: i + 1,
  kind: 'active',
  distanceM: i < 4 ? 1000 : 400,
  timeS: i < 4 ? 300 : 120,
  trigger: 'distance',
}));

const workoutLaps: TrackLap[] = [
  { index: 1, kind: 'warmup', distanceM: 2000, timeS: 660, avgHr: 138, trigger: 'workoutStep' },
  { index: 2, kind: 'active', distanceM: 1000, timeS: 240, avgHr: 168, maxHr: 175, trigger: 'workoutStep' },
  { index: 3, kind: 'rest', distanceM: 200, timeS: 90, avgHr: 135, trigger: 'workoutStep' },
  { index: 4, kind: 'active', distanceM: 1000, timeS: 242, avgHr: 170, maxHr: 178, trigger: 'workoutStep' },
  { index: 5, kind: 'rest', distanceM: 200, timeS: 90, avgHr: 138, trigger: 'workoutStep' },
  { index: 6, kind: 'active', distanceM: 1000, timeS: 246, avgHr: 173, maxHr: 181, trigger: 'workoutStep' },
  { index: 7, kind: 'rest', distanceM: 200, timeS: 90, avgHr: 141, trigger: 'workoutStep' },
  { index: 8, kind: 'active', distanceM: 1000, timeS: 248, avgHr: 175, maxHr: 184, trigger: 'workoutStep' },
  { index: 9, kind: 'cooldown', distanceM: 1500, timeS: 510, avgHr: 142, trigger: 'workoutStep' },
];

describe('intervals', () => {
  it('no confunde autolaps uniformes de 1 km con una sesión de series', () => {
    expect(isStructuredWorkout(autolap1km)).toBe(false);
    expect(analyzeIntervals(autolap1km)).toBeUndefined();
  });

  it('separa calentamiento, repeticiones, recuperaciones y calcula deriva de ritmo y FC', () => {
    expect(isStructuredWorkout(workoutLaps)).toBe(true);
    const s = analyzeIntervals(workoutLaps)!;
    expect(s.warmup?.distanceM).toBe(2000);
    expect(s.cooldown?.distanceM).toBe(1500);
    expect(s.reps).toHaveLength(4);
    expect(s.reps[0].recoveryDropBpm).toBe(40);
    expect(s.avgRecoveryDropBpm).toBe(40);
    expect(s.paceDriftPct!).toBeGreaterThan(2);
    expect(s.hrDriftBpm!).toBeCloseTo(5, 1);
  });
});
