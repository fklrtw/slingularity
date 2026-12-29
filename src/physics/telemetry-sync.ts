import type { SystemRefData } from '../entities/solar-system';
import type { GameState } from '../store';

/**
 * Flushes accumulated high-frequency sun state and Spaceship telemetry into the Zustand store
 *
 * Keeps `systemData.highFrequencyTelemetry.sunRadius` as the single deterministic authority
 * during fixed-timestep gameplay by never writing store values back into the holder.
 * @param systemData - shared solar system simulation reference holding buffered telemetry
 * @param storeState - store slice providing `syncSimulationTelemetry`
 */
export function flushHighFrequencyTelemetry(
  systemData: SystemRefData,
  storeState: Pick<GameState, 'syncSimulationTelemetry'>,
): void {
  const telemetry = systemData.highFrequencyTelemetry;
  if (!telemetry) {
    return;
  }
  if (!telemetry.hasPendingSunUpdate && !telemetry.hasPendingTelemetry) {
    return;
  }

  // push authoritative sun state and accumulated Spaceship deltas in one store transition
  storeState.syncSimulationTelemetry(
    telemetry.sunRadius,
    telemetry.hasPendingSunUpdate,
    telemetry.reachedSupernovaBoundary,
    telemetry.reachedCollapseTarget,
    telemetry.velocity,
    telemetry.distToSun,
    telemetry.pendingDistanceDelta,
    telemetry.pendingTelemetryDt,
    telemetry.hasPendingTelemetry,
  );

  // reset pending flags and accumulated deltas without overwriting telemetry.sunRadius
  telemetry.hasPendingSunUpdate = false;
  telemetry.reachedSupernovaBoundary = false;
  telemetry.reachedCollapseTarget = false;
  telemetry.pendingDistanceDelta = 0;
  telemetry.pendingTelemetryDt = 0;
  telemetry.hasPendingTelemetry = false;
}
