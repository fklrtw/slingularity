/**
 * Unit tests for VfxBoardStage store synchronization and scene setup invariants.
 * Made with the help of Gemini.
 */
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../../store';
import { VFX_BOARD_ISOLATED_STAGE_CENTER, VFX_BOARD_PORTAL_POSITION } from './vfx-board.config';
import { type VfxBoardActiveScene, VfxBoardStage } from './vfx-board-stage';

const mockCamera = {
  position: { set: vi.fn() },
  lookAt: vi.fn(),
};

// mock R3F hooks so VfxBoardStage effects execute cleanly in jsdom
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
  useThree: () => ({ camera: mockCamera }),
}));

// mock heavy 3D child components to isolate VfxBoardStage orchestration logic
vi.mock('../environment/background', () => ({ Background: () => null }));
vi.mock('../environment/effects', () => ({ Effects: () => null }));
vi.mock('../indicators/demo-trajectory-overlay', () => ({ DemoTrajectoryOverlay: () => null }));
vi.mock('../indicators/demo-watermark', () => ({ DemoWatermark: () => null }));
vi.mock('../indicators/orbit-lines', () => ({ OrbitLines: () => null }));
vi.mock('../indicators/target-lines', () => ({ TargetLines: () => null }));
vi.mock('./floating-scores', () => ({ FloatingScores: () => null }));
vi.mock('../../entities/annihilation-beam', () => ({ AnnihilationBeam: () => null }));
vi.mock('../../entities/annihilation-debris', () => ({ AnnihilationDebris: () => null }));
vi.mock('../../entities/orbital-debris', () => ({ OrbitalDebris: () => null }));
vi.mock('../../entities/portal', () => ({ Portal: () => null }));
vi.mock('../../entities/shockwave', () => ({
  Shockwave: () => null,
  calculateAnnihilationConeParameters: () => ({ coneHalfAngle: 0.7, coneLengthMultiplier: 2 }),
  calculateShockwaveExpansionDuration: () => 0.25,
}));
vi.mock('../../entities/solar-system', () => ({ SolarSystem: () => null }));
vi.mock('../../entities/sun', () => ({ Sun: () => null }));
vi.mock('../../entities/spaceship-boost-rings', () => ({ SpaceshipBoostRings: () => null }));
vi.mock('../../entities/spaceship-trail', () => ({ SpaceshipTrail: () => null }));
vi.mock('@react-three/drei', () => ({
  useGLTF: () => ({ scene: { clone: () => ({ traverse: vi.fn() }) } }),
  useTexture: () => ({ clone: () => ({ wrapS: 0, wrapT: 0, needsUpdate: false }) }),
}));

function renderStage(activeScene: VfxBoardActiveScene) {
  return render(
    <VfxBoardStage
      activeScene={activeScene}
      sunRadius={20}
      showPlanetRings
      atmosphereOverspeedFactor={0}
      atmosphereReleaseHintFactor={0}
      spaceshipWarmingGlow={1}
      spaceshipSunInfluence={0}
      planetAnnihilationSpeed={80}
      cometAnnihilationSpeed={360}
      spaceshipCrashSpeed={480}
    />,
  );
}

describe('VfxBoardStage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGameStore.setState({
      resetCounter: 0,
      isLoadingLevel: true,
      gameStarted: false,
      isStarting: false,
      isPortalInitialized: false,
      lastPlanetDist: 1000,
      sunStatus: 'normal',
      sunRemnant: null,
    });
  });

  it('syncs portalPosition, isPortalInitialized, and lastPlanetDist for overview', () => {
    renderStage({ sceneId: 'overview', playId: 1, label: 'Overview' });

    const state = useGameStore.getState();
    expect(state.isLoadingLevel).toBe(false);
    expect(state.gameStarted).toBe(true);
    expect(state.isPortalInitialized).toBe(true);
    expect(state.portalPosition.toArray()).toEqual(VFX_BOARD_PORTAL_POSITION);
    expect(state.lastPlanetDist).toBe(VFX_BOARD_PORTAL_POSITION[0]);
  });

  it('sets remnant state immediately for supernova remnant scenes', () => {
    renderStage({
      sceneId: 'supernova',
      playId: 2,
      label: 'Sun: Black Hole',
      sunPhase: 'black-hole',
    });

    const state = useGameStore.getState();
    expect(state.sunStatus).toBe('remnant');
    expect(state.sunRemnant).toBe('black-hole');
  });

  it('starts portal emergence immediately and places portal at the isolated center', () => {
    renderStage({
      sceneId: 'portal',
      playId: 3,
      label: 'Portal Emerge',
      portalAction: 'emerge',
    });

    const state = useGameStore.getState();
    expect(state.isStarting).toBe(true);
    expect(state.portalPosition.toArray()).toEqual(VFX_BOARD_ISOLATED_STAGE_CENTER);
  });
});
