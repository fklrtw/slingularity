/**
 * Unit tests for the scene-and-replay VFX Board audit UI component.
 * Made with the help of Gemini.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import type React from 'react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../../store';
import { VfxBoard } from './vfx-board';
import { VFX_BOARD_SCENE_CAMERAS } from './vfx-board.config';
import type { VfxBoardStageProps } from './vfx-board-stage';

const capturedStageProps: { current: VfxBoardStageProps | null } = { current: null };

// mock R3F Canvas as a lightweight container for jsdom testing
vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="vfxboard-canvas">{children}</div>
  ),
}));

// mock the 3D stage to inspect activeScene and props passed from UI controls
vi.mock('./vfx-board-stage', () => ({
  VfxBoardStage: (props: VfxBoardStageProps) => {
    capturedStageProps.current = props;
    return (
      <div
        data-testid="vfxboard-stage"
        data-scene={props.activeScene.sceneId}
        data-play-id={props.activeScene.playId}
      />
    );
  },
}));

describe('VfxBoard', () => {
  beforeEach(() => {
    capturedStageProps.current = null;
    window.location.hash = '#vfxboard';
    useGameStore.setState({
      isLoadingLevel: true,
      gameStarted: false,
      levelFinished: false,
      gameOver: false,
      isStarting: false,
      isFinishing: false,
      sunStatus: 'normal',
      sunRemnant: null,
      isPortalAnnihilated: false,
      portalPosition: new Vector3(10, 20, 30),
      isPortalInitialized: false,
      lastPlanetDist: 1000,
      floatingScores: [],
      annihilatedPlanets: new Set<number>(),
      settings: {
        ...useGameStore.getState().settings,
        shaders: 'advanced',
        detailLevel: 'high',
        postProcessing: true,
        spaceshipDetail: 'high',
        demoPlayer: {
          ...useGameStore.getState().settings.demoPlayer,
          enabled: false,
          showTrajectory: false,
        },
      },
    });
  });

  it('renders header, stage, toolbar, and all visual effect cards', () => {
    render(<VfxBoard />);

    expect(screen.getByText('Slingularity VFX Board')).toBeTruthy();
    expect(screen.getByTestId('vfxboard-canvas')).toBeTruthy();
    expect(screen.getByTestId('vfxboard-stage')).toBeTruthy();
    expect(screen.getByText('Scene: Overview')).toBeTruthy();

    expect(screen.getByText('Annihilation Laser')).toBeTruthy();
    expect(screen.getByText('Planet Annihilation')).toBeTruthy();
    expect(screen.getByText('Comet Annihilation')).toBeTruthy();
    expect(screen.getByText('Spaceship Crash Shockwave')).toBeTruthy();
    expect(screen.getByText('Annihilation Debris')).toBeTruthy();
    expect(screen.getByText('Orbital Debris')).toBeTruthy();
    expect(screen.getByText('Spaceship Hull & Warming')).toBeTruthy();
    expect(screen.getByText('Annihilation Boost')).toBeTruthy();
    expect(screen.getByText('Spaceship Engine Trail')).toBeTruthy();
    expect(screen.getByText('Planet, Rings & Atmosphere')).toBeTruthy();
    expect(screen.getByText('Comets & Comet Tails')).toBeTruthy();
    expect(screen.getByText('Sun & Luminance Rings')).toBeTruthy();
    expect(screen.getByText('Supernova & Stellar Remnants')).toBeTruthy();
    expect(screen.getByText('Wormhole Portal')).toBeTruthy();
    expect(screen.getByText('Floating Score Popups')).toBeTruthy();
    expect(screen.getByText('Navigation & Demo Indicators')).toBeTruthy();
    expect(screen.getByText('Deep-Space Background Layers')).toBeTruthy();
  });

  it('clears the URL hash when clicking Back to Game', () => {
    render(<VfxBoard />);
    fireEvent.click(screen.getByText('Back to Game'));
    expect(window.location.hash).toBe('');
  });

  it('sets up dedicated scenes and replays from start when clicking the same button again', () => {
    render(<VfxBoard />);

    expect(capturedStageProps.current?.activeScene.sceneId).toBe('overview');
    const initialPlayId = capturedStageProps.current?.activeScene.playId ?? 0;

    // first click sets up Planet Annihilation scene
    const planetCard = screen.getByText('Planet Annihilation').closest('article') as HTMLElement;
    const planetPlayButton = within(planetCard).getByRole('button', { name: 'Play' });
    fireEvent.click(planetPlayButton);
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('planet-annihilation');
    expect(capturedStageProps.current?.activeScene.playId).toBe(initialPlayId + 1);
    expect(screen.getByText('Scene: Planet Annihilation')).toBeTruthy();

    // second click on the exact same button replays the scene from start to finish
    fireEvent.click(planetPlayButton);
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('planet-annihilation');
    expect(capturedStageProps.current?.activeScene.playId).toBe(initialPlayId + 2);

    // toolbar Replay button also increments playId for the current scene
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('planet-annihilation');
    expect(capturedStageProps.current?.activeScene.playId).toBe(initialPlayId + 3);
  });

  it('switches variants for supernova, portal, floating scores, indicators, and background', () => {
    render(<VfxBoard />);

    fireEvent.click(screen.getByRole('button', { name: 'Black Hole' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('supernova');
    expect(capturedStageProps.current?.activeScene.sunPhase).toBe('black-hole');

    fireEvent.click(screen.getByRole('button', { name: 'Comet–Planet' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('orbital-debris');
    expect(capturedStageProps.current?.activeScene.orbitalDebrisVariant).toBe('comet-planet');

    fireEvent.click(screen.getByRole('button', { name: 'Spaceship–Comet' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('orbital-debris');
    expect(capturedStageProps.current?.activeScene.orbitalDebrisVariant).toBe('spaceship-comet');

    fireEvent.click(screen.getByRole('button', { name: 'Shapes Close-Up' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('orbital-debris');
    expect(capturedStageProps.current?.activeScene.orbitalDebrisVariant).toBe('closeup');

    fireEvent.click(screen.getByRole('button', { name: 'Emerge' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('portal');
    expect(capturedStageProps.current?.activeScene.portalAction).toBe('emerge');

    fireEvent.click(screen.getByRole('button', { name: '+500 x4' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('floating-scores');
    expect(capturedStageProps.current?.activeScene.floatingScoreValue).toBe(500);
    expect(capturedStageProps.current?.activeScene.floatingScoreMultiplier).toBe(4);

    fireEvent.click(screen.getByRole('button', { name: 'Demo Trajectory' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('indicators');
    expect(capturedStageProps.current?.activeScene.indicatorKind).toBe('demo-trajectory');

    fireEvent.click(screen.getByRole('button', { name: 'Galaxies' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('background');
    expect(capturedStageProps.current?.activeScene.backgroundLayer).toBe('galaxies');
  });

  it('updates graphics tiers, resets to Overview, and restores store on unmount', () => {
    const { unmount } = render(<VfxBoard />);

    fireEvent.click(screen.getByRole('button', { name: 'basic' }));
    expect(useGameStore.getState().settings.shaders).toBe('basic');

    fireEvent.click(screen.getByRole('button', { name: 'medium' }));
    expect(useGameStore.getState().settings.detailLevel).toBe('medium');

    const stagePanel = screen.getByLabelText('VFX Preview Stage');
    fireEvent.click(within(stagePanel).getByRole('button', { name: 'On' }));
    expect(useGameStore.getState().settings.postProcessing).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Interstellar Comet' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('comets');

    fireEvent.click(screen.getByRole('button', { name: 'Overview / Reset' }));
    expect(capturedStageProps.current?.activeScene.sceneId).toBe('overview');

    unmount();

    // verify original store state was restored cleanly
    expect(useGameStore.getState().isLoadingLevel).toBe(true);
    expect(useGameStore.getState().gameStarted).toBe(false);
    expect(useGameStore.getState().isPortalInitialized).toBe(false);
    expect(useGameStore.getState().lastPlanetDist).toBe(1000);
    expect(useGameStore.getState().portalPosition.toArray()).toEqual([10, 20, 30]);
    expect(useGameStore.getState().floatingScores).toHaveLength(0);
  });

  it('aims the background scene camera along the negative Z galactic plane', () => {
    expect(VFX_BOARD_SCENE_CAMERAS.background.target).toEqual([0, 0, -120]);
  });
});
