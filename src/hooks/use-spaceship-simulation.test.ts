import { renderHook } from '@testing-library/react';
import type { Group } from 'three';
import { Mesh, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemRefData } from '../entities/solar-system';
import { useSpaceshipEffects } from './use-spaceship-effects';
import { useSpaceshipPhysics } from './use-spaceship-physics';
import { useSpaceshipSimulation } from './use-spaceship-simulation';

// Mock dependencies
vi.mock('./use-spaceship-physics', () => ({
  useSpaceshipPhysics: vi.fn(),
}));

vi.mock('./use-spaceship-effects', () => ({
  useSpaceshipEffects: vi.fn(),
}));

vi.mock('./use-demo-player', () => ({
  useDemoPlayer: vi.fn(),
}));

describe('useSpaceshipSimulation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should delegate to physics and effects hooks and return refs', () => {
    // Mock return values
    const mockPosRef = { current: new Vector3() };
    const mockVelRef = { current: new Vector3() };
    const mockCurrentOrbitRadiusRef = { current: 10 };
    const mockTriggerBoostRef = { current: false };
    const mockCrashedIntoPlanetRef = { current: false };

    const mockShockwaveRef = { current: null };
    const mockSpaceshipMeshRef = { current: null };
    const mockTrailRef = { current: null };
    const mockLaserPoints = [new Vector3(), new Vector3()];

    vi.mocked(useSpaceshipPhysics).mockReturnValue({
      posRef: mockPosRef,
      prevPosRef: mockPosRef,
      velRef: mockVelRef,
      orbitAngleRef: { current: null },
      orbitDirectionRef: { current: -1 },
      capturedSpeedRef: { current: null },
      currentOrbitRadiusRef: mockCurrentOrbitRadiusRef as { current: number | null },
      entrySpeedRef: { current: null },
      entryRadiusRef: { current: null },
      triggerBoostRef: mockTriggerBoostRef as { current: boolean },
      crashedIntoPlanetRef: mockCrashedIntoPlanetRef as { current: boolean },
    });

    const mockBoostIntensityRef = { current: 0 };
    const mockBoostEventCounterRef = { current: 0 };
    const mockBoostPlumesGroupRef = { current: null };
    const mockBoostPlumeOuterMaterialRef = { current: null };
    const mockBoostPlumeInnerMaterialRef = { current: null };

    vi.mocked(useSpaceshipEffects).mockReturnValue({
      shockwaveRef: mockShockwaveRef as { current: Mesh | null },
      spaceshipMeshRef: mockSpaceshipMeshRef as { current: Mesh | null },
      trailRef: mockTrailRef as unknown as React.RefObject<Group>,
      laserPoints: mockLaserPoints as unknown as [Vector3, Vector3] | null,
      boostIntensityRef: mockBoostIntensityRef,
      boostEventCounterRef: mockBoostEventCounterRef,
      boostPlumesGroupRef: mockBoostPlumesGroupRef,
      boostPlumeOuterMaterialRef: mockBoostPlumeOuterMaterialRef,
      boostPlumeInnerMaterialRef: mockBoostPlumeInnerMaterialRef,
    });

    const props = {
      initialPosition: new Vector3(),
      initialVelocity: new Vector3(),
      initialOrbitDirection: 1,
      systemRef: { current: { planets: [] } } as unknown as React.RefObject<SystemRefData>,
      spaceshipRef: { current: new Mesh() } as unknown as React.RefObject<Mesh | null>,
      resetCounter: 0,
    };

    const { result } = renderHook(() => useSpaceshipSimulation(props));

    // Verify delegations
    expect(useSpaceshipPhysics).toHaveBeenCalledWith(props);
    expect(useSpaceshipEffects).toHaveBeenCalledWith({
      posRef: mockPosRef,
      prevPosRef: mockPosRef,
      velRef: mockVelRef,
      systemRef: props.systemRef,
      spaceshipRef: props.spaceshipRef,
      currentOrbitRadiusRef: mockCurrentOrbitRadiusRef,
      triggerBoostRef: mockTriggerBoostRef,
      resetCounter: props.resetCounter,
    });

    // Verify returns
    expect(result.current.shockwaveRef).toBe(mockShockwaveRef);
    expect(result.current.spaceshipMeshRef).toBe(mockSpaceshipMeshRef);
    expect(result.current.trailRef).toBe(mockTrailRef);
    expect(result.current.laserPoints).toBe(mockLaserPoints);
  });
});
