import { render } from '@testing-library/react';
import { type Mesh, type MeshBasicMaterial, Object3D, Quaternion, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../store';
import {
  SPACESHIP_BOOST_RING_COUNT,
  SPACESHIP_BOOST_RING_DURATION,
  SPACESHIP_BOOST_RING_START_RADIUS,
} from './spaceship.config';
import { SpaceshipBoostRings } from './spaceship-boost-rings';

let capturedFrameCallback: ((state: unknown, delta: number) => void) | undefined;

vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: (state: unknown, delta: number) => void) => {
    capturedFrameCallback = callback;
  },
}));

/**
 * Polyfills Three.js transform properties onto jsdom `<mesh>` elements so imperative
 * useFrame updates run identically to an R3F scene graph
 */
function hydrateMockMeshElements(container: HTMLElement): Mesh[] {
  const meshElements = Array.from(container.querySelectorAll('mesh')) as unknown as (Mesh & {
    visible: boolean;
    position: Vector3;
    quaternion: Quaternion;
    scale: Vector3;
  })[];
  for (const mesh of meshElements) {
    mesh.visible = false;
    mesh.position = new Vector3();
    mesh.quaternion = new Quaternion();
    mesh.scale = new Vector3(1, 1, 1);
  }
  return meshElements;
}

describe('SpaceshipBoostRings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedFrameCallback = undefined;
    useGameStore.setState({
      isLoadingLevel: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      isSpaceshipAnnihilated: false,
      isDying: false,
      levelFinished: false,
      isFinishing: false,
    });
  });

  it('spawns staggered anchored rings on boost and hides them after lifetime expires', () => {
    const spaceship = new Object3D();
    spaceship.visible = true;
    spaceship.position.set(10, 20, 0);
    const spaceshipRef = { current: spaceship };
    const boostEventCounterRef = { current: 0 };

    const { container } = render(
      <SpaceshipBoostRings
        spaceshipRef={spaceshipRef}
        boostEventCounterRef={boostEventCounterRef}
        resetCounter={1}
      />,
    );

    const meshElements = hydrateMockMeshElements(container);
    expect(meshElements).toHaveLength(SPACESHIP_BOOST_RING_COUNT);
    for (const mesh of meshElements) {
      expect(mesh.visible).toBe(false);
    }

    // trigger a boost event
    boostEventCounterRef.current = 1;
    capturedFrameCallback?.({}, 0.016);

    // ring 0 activates immediately at the Spaceship's position; ring 1 waits for stagger delay
    expect(meshElements[0].visible).toBe(true);
    expect(meshElements[0].position.x).toBeCloseTo(10);
    expect(meshElements[0].position.y).toBeCloseTo(20);
    expect(meshElements[0].scale.x).toBeGreaterThanOrEqual(SPACESHIP_BOOST_RING_START_RADIUS);
    expect(meshElements[1].visible).toBe(false);

    // advance Spaceship and step past stagger delay in clamped frames (SOLAR_SYSTEM_DT_MAX = 0.033)
    spaceship.position.set(40, 20, 0);
    capturedFrameCallback?.({}, 0.033);
    capturedFrameCallback?.({}, 0.033);
    capturedFrameCallback?.({}, 0.033);
    expect(meshElements[1].visible).toBe(true);
    expect(meshElements[1].position.x).toBeCloseTo(40);
    // ring 0 stays anchored at its original spawn point and keeps expanding
    expect(meshElements[0].position.x).toBeCloseTo(10);
    expect(meshElements[0].scale.x).toBeGreaterThan(SPACESHIP_BOOST_RING_START_RADIUS);

    // advance past full ring duration in clamped steps (SOLAR_SYSTEM_DT_MAX is ~0.05)
    for (let step = 0; step < 20; step++) {
      capturedFrameCallback?.({}, 0.05);
    }
    for (const mesh of meshElements) {
      expect(mesh.visible).toBe(false);
      if (mesh.material) {
        expect((mesh.material as MeshBasicMaterial).opacity).toBe(0);
      }
    }
    expect(SPACESHIP_BOOST_RING_DURATION).toBeGreaterThan(0);
  });

  it('clears active rings immediately on Spaceship Annihilation or resetCounter change', () => {
    const spaceship = new Object3D();
    spaceship.visible = true;
    spaceship.position.set(5, 5, 0);
    const spaceshipRef = { current: spaceship };
    const boostEventCounterRef = { current: 1 };

    const { container, rerender } = render(
      <SpaceshipBoostRings
        spaceshipRef={spaceshipRef}
        boostEventCounterRef={boostEventCounterRef}
        resetCounter={1}
      />,
    );

    const meshElements = hydrateMockMeshElements(container);
    // initial counter was already 1, increment to fire boost
    boostEventCounterRef.current = 2;
    capturedFrameCallback?.({}, 0.016);
    expect(meshElements[0].visible).toBe(true);

    // resetCounter change clears all rings
    rerender(
      <SpaceshipBoostRings
        spaceshipRef={spaceshipRef}
        boostEventCounterRef={boostEventCounterRef}
        resetCounter={2}
      />,
    );
    capturedFrameCallback?.({}, 0.016);
    expect(meshElements[0].visible).toBe(false);
    expect(meshElements[1].visible).toBe(false);

    // firing again and annihilating clears all rings
    boostEventCounterRef.current = 3;
    capturedFrameCallback?.({}, 0.016);
    expect(meshElements[0].visible).toBe(true);
    useGameStore.setState({ isSpaceshipAnnihilated: true });
    capturedFrameCallback?.({}, 0.016);
    expect(meshElements[0].visible).toBe(false);
  });
});
