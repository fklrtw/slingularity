import { describe, expect, it } from 'vitest';
import {
  computeSignedAngleDeltaDegrees,
  computeTrajectoryPointDeviation,
  createDemoDebugLog,
  formatDemoDebugLogJson,
  pushDemoDebugEntry,
} from './demo-player-debug';

describe('demo-player-debug helpers', () => {
  it('enforces bounded ring-buffer capacity by dropping oldest entries', () => {
    const log = createDemoDebugLog(2);
    pushDemoDebugEntry(log, {
      timestampMs: 10,
      type: 'plan',
      level: 1,
      sourcePlanetIndex: 1,
      details: { id: 1 },
    });
    pushDemoDebugEntry(log, {
      timestampMs: 20,
      type: 'release',
      level: 1,
      sourcePlanetIndex: 1,
      details: { id: 2 },
    });
    pushDemoDebugEntry(log, {
      timestampMs: 30,
      type: 'outcome',
      level: 1,
      sourcePlanetIndex: 1,
      details: { id: 3 },
    });

    expect(log.entries).toHaveLength(2);
    expect(log.entries[0].details.id).toBe(2);
    expect(log.entries[1].details.id).toBe(3);
  });

  it('computes signed angle delta degrees across the PI wrap boundary', () => {
    const deltaDegrees = computeSignedAngleDeltaDegrees(-1, -0.01, -1, 0.01);
    expect(deltaDegrees).toBeLessThan(0);
    expect(Math.abs(deltaDegrees)).toBeLessThan(2);

    const ninetyDegrees = computeSignedAngleDeltaDegrees(1, 0, 0, 1);
    expect(ninetyDegrees).toBeCloseTo(90, 4);
  });

  it('computes minimum perpendicular deviation from a trajectory polyline', () => {
    const trajectory = new Float32Array([0, 0, 0, 100, 0, 0]);
    expect(computeTrajectoryPointDeviation(50, 7, trajectory, 2)).toBeCloseTo(7, 4);
    expect(computeTrajectoryPointDeviation(103, 4, trajectory, 2)).toBeCloseTo(5, 4);
    expect(computeTrajectoryPointDeviation(20, 30, trajectory, 0)).toBe(0);
  });

  it('formats empty and populated logs as valid JSON', () => {
    const emptyParsed = JSON.parse(formatDemoDebugLogJson(undefined));
    expect(emptyParsed.summary.entryCount).toBe(0);
    expect(emptyParsed.entries).toEqual([]);

    const log = createDemoDebugLog(5);
    log.lastReleaseHeadingErrorDeg = 1.25;
    log.lastReleasePositionError = 0.5;
    log.lastOutcomeText = 'portal_reached';
    pushDemoDebugEntry(log, {
      timestampMs: 100,
      type: 'plan',
      level: 2,
      sourcePlanetIndex: 1,
      details: { targetType: 'portal' },
    });
    const parsed = JSON.parse(formatDemoDebugLogJson(log));
    expect(parsed.summary.entryCount).toBe(1);
    expect(parsed.summary.lastReleaseHeadingErrorDeg).toBe(1.25);
    expect(parsed.summary.lastOutcomeText).toBe('portal_reached');
    expect(parsed.entries[0].type).toBe('plan');
  });
});
