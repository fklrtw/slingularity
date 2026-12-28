/**
 * Lightweight `#debug`-only diagnostic log structures and geometry helpers for the Demo Player.
 * Made with the help of Gemini.
 */

/**
 * Compact summary of a candidate release evaluated during planning
 */
export interface DemoPlanCandidateSummary {
  targetType: 'planet' | 'portal' | 'fallback';
  targetPlanetIndex: number | null;
  skippedPlanetCount: number;
  releaseDelay: number;
  sweptOrbitAngleDeg: number;
  score: number;
  validRoute: boolean;
  crashed: boolean;
  closestApproachDistance: number;
}

/**
 * Diagnostic metadata captured during a single Demo Player plan computation
 */
export interface DemoPlanDiagnostics {
  coarseSampleCount: number;
  coarseValidCount: number;
  expandedSecondOrbit: boolean;
  orbitStateCount: number;
  fineEvaluatedCount: number;
  winningWindowWidth: number;
  fineSimulationStep: number;
  topCoarseCandidates: DemoPlanCandidateSummary[];
}

/**
 * Compact snapshot of a celestial body inside the solar system at planning time
 */
export interface DemoBodySnapshot {
  index: number;
  id: string;
  kind: 'sun' | 'planet' | 'comet';
  annihilated: boolean;
  dormant: boolean;
  positionX: number;
  positionY: number;
  velocityX: number;
  velocityY: number;
  radius: number;
  atmosphereRadius: number;
  crashRadius: number;
  mass: number;
  orbitDirection: number;
  semiMajorAxis: number;
  semiMinorAxis: number;
  focusOffset: number;
  orbitRotation: number;
  currentAngle: number;
  isInterstellar: boolean;
}

/**
 * Structured event entry recorded in the `#debug` Demo Player ring buffer
 */
export interface DemoDebugLogEntry {
  timestampMs: number;
  type: 'plan' | 'refine' | 'release' | 'outcome' | 'cancel';
  level: number;
  sourcePlanetIndex: number;
  details: Record<string, unknown>;
}

/**
 * Bounded `#debug` log container shared via `systemRef.current.demoDebugLog`
 */
export interface DemoDebugLog {
  entries: DemoDebugLogEntry[];
  maxEntries: number;
  lastReleaseHeadingErrorDeg: number | null;
  lastReleasePositionError: number | null;
  lastOutcomeText: string;
}

/**
 * Creates a fresh bounded Demo Player debug log container
 * @param maxEntries - maximum number of event entries retained before oldest entries drop
 */
export function createDemoDebugLog(maxEntries: number = 24): DemoDebugLog {
  return {
    entries: [],
    maxEntries,
    lastReleaseHeadingErrorDeg: null,
    lastReleasePositionError: null,
    lastOutcomeText: '',
  };
}

/**
 * Appends a diagnostic entry to the Demo Player debug log, dropping oldest entries past capacity
 * @param log - target bounded debug log
 * @param entry - structured event entry to record
 */
export function pushDemoDebugEntry(log: DemoDebugLog, entry: DemoDebugLogEntry): void {
  log.entries.push(entry);
  if (log.entries.length > log.maxEntries) {
    log.entries.splice(0, log.entries.length - log.maxEntries);
  }
}

/**
 * Computes the signed angle difference in degrees from planned velocity to actual velocity
 * @param plannedVelocityX - planned release velocity X component
 * @param plannedVelocityY - planned release velocity Y component
 * @param actualVelocityX - actual live velocity X component
 * @param actualVelocityY - actual live velocity Y component
 */
export function computeSignedAngleDeltaDegrees(
  plannedVelocityX: number,
  plannedVelocityY: number,
  actualVelocityX: number,
  actualVelocityY: number,
): number {
  const plannedAngle = Math.atan2(plannedVelocityY, plannedVelocityX);
  const actualAngle = Math.atan2(actualVelocityY, actualVelocityX);
  let deltaRadians = actualAngle - plannedAngle;
  while (deltaRadians > Math.PI) {
    deltaRadians -= Math.PI * 2;
  }
  while (deltaRadians < -Math.PI) {
    deltaRadians += Math.PI * 2;
  }
  return (deltaRadians * 180) / Math.PI;
}

/**
 * Computes the minimum Euclidean distance from a point to a flat XYZ trajectory polyline
 * @param positionX - world X coordinate to measure
 * @param positionY - world Y coordinate to measure
 * @param trajectoryPoints - flat XYZ vertex buffer
 * @param trajectoryPointCount - number of valid vertices stored in trajectoryPoints
 */
export function computeTrajectoryPointDeviation(
  positionX: number,
  positionY: number,
  trajectoryPoints: Float32Array,
  trajectoryPointCount: number,
): number {
  if (trajectoryPointCount <= 0) {
    return 0;
  }
  if (trajectoryPointCount === 1) {
    return Math.hypot(positionX - trajectoryPoints[0], positionY - trajectoryPoints[1]);
  }

  let minimumDistanceSquared = Infinity;
  for (let segmentIndex = 0; segmentIndex < trajectoryPointCount - 1; segmentIndex++) {
    const startOffset = segmentIndex * 3;
    const endOffset = startOffset + 3;
    const startX = trajectoryPoints[startOffset];
    const startY = trajectoryPoints[startOffset + 1];
    const segmentX = trajectoryPoints[endOffset] - startX;
    const segmentY = trajectoryPoints[endOffset + 1] - startY;
    const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY;

    let projection = 0;
    if (segmentLengthSquared > 0.000001) {
      projection =
        ((positionX - startX) * segmentX + (positionY - startY) * segmentY) / segmentLengthSquared;
      projection = Math.max(0, Math.min(1, projection));
    }

    const closestX = startX + segmentX * projection;
    const closestY = startY + segmentY * projection;
    const deltaX = positionX - closestX;
    const deltaY = positionY - closestY;
    const distanceSquared = deltaX * deltaX + deltaY * deltaY;
    if (distanceSquared < minimumDistanceSquared) {
      minimumDistanceSquared = distanceSquared;
    }
  }

  return Math.sqrt(minimumDistanceSquared);
}

/**
 * Formats the bounded Demo Player debug log as pretty-printed JSON for clipboard export
 * @param log - optional bounded debug log container
 */
export function formatDemoDebugLogJson(log: DemoDebugLog | undefined): string {
  if (!log) {
    return JSON.stringify(
      {
        summary: {
          entryCount: 0,
          lastReleaseHeadingErrorDeg: null,
          lastReleasePositionError: null,
          lastOutcomeText: '',
        },
        entries: [],
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      summary: {
        entryCount: log.entries.length,
        lastReleaseHeadingErrorDeg: log.lastReleaseHeadingErrorDeg,
        lastReleasePositionError: log.lastReleasePositionError,
        lastOutcomeText: log.lastOutcomeText,
      },
      entries: log.entries,
    },
    null,
    2,
  );
}
