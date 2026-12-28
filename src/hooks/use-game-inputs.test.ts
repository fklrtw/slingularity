import { renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { Mesh, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CelestialBodyData } from '../entities/planet';
import type { SystemRefData } from '../entities/solar-system';
import { type GameState, useGameStore } from '../store';
import { findClosestActivePlanetIndex, useGameInputs } from './use-game-inputs';

// Mock the store
vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

describe('useGameInputs', () => {
  const mockAnnihilateNextPlanet = vi.fn();
  const mockResetGame = vi.fn();
  const mockStartGame = vi.fn();
  const mockStartNextLevel = vi.fn();
  const mockUpdateDemoPlayerSettings = vi.fn();

  const createState = (overrides: Partial<GameState> = {}): GameState =>
    ({
      annihilateNextPlanet: mockAnnihilateNextPlanet,
      gameOver: false,
      gameStarted: false,
      audioPromptAnswered: true,
      levelFinished: false,
      resetGame: mockResetGame,
      startGame: mockStartGame,
      startNextLevel: mockStartNextLevel,
      updateDemoPlayerSettings: mockUpdateDemoPlayerSettings,
      settingsMenuOpen: false,
      totalPlanets: 0,
      annihilatedPlanets: new Set<number>(),
      orbitingPlanetIndex: null,
      settings: {
        sfxEnabled: true,
        sfxVolume: 1.0,
        musicVolume: 1.0,
        demoPlayer: {
          enabled: false,
          skipStrategy: 'opportunistic',
          avoidFullOrbits: true,
          useComets: true,
          autoAdvance: true,
          showTrajectory: true,
        },
      },
      ...overrides,
    }) as unknown as GameState;

  beforeEach(() => {
    vi.clearAllMocks();

    const defaultState = createState();
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(defaultState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(defaultState);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const fireKeyDown = (code: string) => {
    const event = new KeyboardEvent('keydown', { code, bubbles: true });
    vi.spyOn(event, 'preventDefault');
    window.dispatchEvent(event);
    return event;
  };

  const fireMouseDown = (target: HTMLElement = document.createElement('canvas')) => {
    const event = new MouseEvent('mousedown', { bubbles: true });
    // Use defineProperty because 'target' is read-only on the event object
    Object.defineProperty(event, 'target', { value: target, enumerable: true });
    window.dispatchEvent(event);
    return event;
  };

  const fireTouchStart = (target: HTMLElement = document.createElement('canvas')) => {
    const event = new TouchEvent('touchstart', { bubbles: true });
    vi.spyOn(event, 'preventDefault');
    Object.defineProperty(event, 'target', { value: target, enumerable: true });
    window.dispatchEvent(event);
    return event;
  };

  describe('KeyR Handling', () => {
    it('should trigger resetGame when KeyR is pressed, regardless of game state', () => {
      renderHook(() => useGameInputs());
      fireKeyDown('KeyR');
      expect(mockResetGame).toHaveBeenCalled();
    });
  });

  describe('Demo Player Exit To Real Game', () => {
    it.each([
      { name: 'Space', fire: () => fireKeyDown('Space'), expectedResetArgs: [false] },
      { name: 'MouseDown', fire: () => fireMouseDown(), expectedResetArgs: [false] },
      { name: 'TouchStart', fire: () => fireTouchStart(), expectedResetArgs: [false] },
      { name: 'KeyR', fire: () => fireKeyDown('KeyR'), expectedResetArgs: [] },
    ])(
      'should stop Demo Player and start a fresh real game on $name',
      ({ fire, expectedResetArgs }) => {
        const state = createState({
          gameStarted: true,
          settings: {
            sfxEnabled: true,
            sfxVolume: 1.0,
            musicVolume: 1.0,
            demoPlayer: {
              enabled: true,
              skipStrategy: 'opportunistic',
              avoidFullOrbits: true,
              useComets: true,
              autoAdvance: true,
              showTrajectory: true,
            },
          } as unknown as GameState['settings'],
        });
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state),
        );
        vi.mocked(useGameStore.getState).mockReturnValue(state);

        renderHook(() => useGameInputs());
        fire();
        expect(mockUpdateDemoPlayerSettings).toHaveBeenCalledWith({ enabled: false });
        expect(mockResetGame).toHaveBeenCalledWith(...expectedResetArgs);
        expect(mockAnnihilateNextPlanet).not.toHaveBeenCalled();
      },
    );
  });

  describe('Primary Action Triggers (Space, Mouse, Touch)', () => {
    const primaryActions = [
      { name: 'Space', fire: () => fireKeyDown('Space') },
      { name: 'MouseDown', fire: fireMouseDown },
      { name: 'TouchStart', fire: fireTouchStart },
    ];

    describe('Game NOT Started', () => {
      beforeEach(() => {
        const state = createState({ gameStarted: false });
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state),
        );
        vi.mocked(useGameStore.getState).mockReturnValue(state);
      });

      primaryActions.forEach(({ name, fire }) => {
        it(`should start game on ${name}`, () => {
          renderHook(() => useGameInputs());
          fire();
          expect(mockStartGame).toHaveBeenCalled();
        });
      });
    });

    describe('Game Over', () => {
      beforeEach(() => {
        const state = createState({ gameOver: true, gameStarted: true });
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state),
        );
        vi.mocked(useGameStore.getState).mockReturnValue(state);
      });

      primaryActions.forEach(({ name, fire }) => {
        it(`should reset game on ${name}`, () => {
          renderHook(() => useGameInputs());
          fire();
          expect(mockResetGame).toHaveBeenCalled();
        });
      });
    });

    describe('Level Finished', () => {
      beforeEach(() => {
        const state = createState({ gameStarted: true, levelFinished: true });
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state),
        );
        vi.mocked(useGameStore.getState).mockReturnValue(state);
      });

      primaryActions.forEach(({ name, fire }) => {
        it(`should start next level on ${name}`, () => {
          renderHook(() => useGameInputs());
          fire();
          expect(mockStartNextLevel).toHaveBeenCalled();
        });
      });
    });

    describe('Active Gameplay', () => {
      beforeEach(() => {
        const state = createState({ gameStarted: true, levelFinished: false });
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state),
        );
        vi.mocked(useGameStore.getState).mockReturnValue(state);
      });

      primaryActions.forEach(({ name, fire }) => {
        it(`should annihilate next planet on ${name}`, () => {
          renderHook(() => useGameInputs());
          fire();
          expect(mockAnnihilateNextPlanet).toHaveBeenCalled();
        });
      });

      const createBody = (positionX: number, isSun: boolean, isPlanet: boolean) =>
        ({
          position: new Vector3(positionX, 0, 0),
          isSun,
          isPlanet,
          isComet: !isSun && !isPlanet,
        }) as unknown as CelestialBodyData;

      primaryActions.forEach(({ name, fire }) => {
        it(`should target closest active planet on ${name} when refs are provided`, () => {
          const state = createState({
            gameStarted: true,
            levelFinished: false,
            totalPlanets: 3,
            annihilatedPlanets: new Set<number>(),
            orbitingPlanetIndex: null,
          });
          vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
            selector(state),
          );
          vi.mocked(useGameStore.getState).mockReturnValue(state);

          const spaceshipMesh = new Mesh();
          spaceshipMesh.position.set(290, 0, 0);
          const spaceshipRef: RefObject<Mesh | null> = { current: spaceshipMesh };
          const systemRef: RefObject<SystemRefData> = {
            current: {
              planets: [
                createBody(0, true, false),
                createBody(100, false, true),
                createBody(200, false, true),
                createBody(300, false, true),
                createBody(295, false, false),
              ],
            } as unknown as SystemRefData,
          };

          renderHook(() => useGameInputs({ spaceshipRef, systemRef }));
          fire();
          expect(mockAnnihilateNextPlanet).toHaveBeenCalledWith(3);
        });
      });

      it('should not call annihilateNextPlanet when refs are provided and no active planets remain', () => {
        const state = createState({
          gameStarted: true,
          levelFinished: false,
          totalPlanets: 2,
          annihilatedPlanets: new Set<number>([1, 2]),
          orbitingPlanetIndex: null,
        });
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state),
        );
        vi.mocked(useGameStore.getState).mockReturnValue(state);

        const spaceshipMesh = new Mesh();
        spaceshipMesh.position.set(150, 0, 0);
        const spaceshipRef: RefObject<Mesh | null> = { current: spaceshipMesh };
        const systemRef: RefObject<SystemRefData> = {
          current: {
            planets: [
              createBody(0, true, false),
              createBody(100, false, true),
              createBody(200, false, true),
            ],
          } as unknown as SystemRefData,
        };

        renderHook(() => useGameInputs({ spaceshipRef, systemRef }));
        fireKeyDown('Space');
        expect(mockAnnihilateNextPlanet).not.toHaveBeenCalled();
      });
    });
  });

  describe('findClosestActivePlanetIndex', () => {
    const createBody = (positionX: number, isSun: boolean, isPlanet: boolean) =>
      ({
        position: new Vector3(positionX, 0, 0),
        isSun,
        isPlanet,
        isComet: !isSun && !isPlanet,
      }) as unknown as CelestialBodyData;

    it('should select the closest active planet in free flight even when inner planets remain active', () => {
      const planets = [
        createBody(0, true, false),
        createBody(100, false, true),
        createBody(200, false, true),
        createBody(300, false, true),
      ];
      const spaceshipPosition = new Vector3(280, 0, 0);

      expect(findClosestActivePlanetIndex(spaceshipPosition, planets, 3, new Set(), null)).toBe(3);
    });

    it('should prioritize the currently orbited active planet even if another planet center is closer', () => {
      const planets = [
        createBody(0, true, false),
        createBody(100, false, true),
        createBody(200, false, true),
      ];
      // closer to planet 2 center while still orbiting planet 1
      const spaceshipPosition = new Vector3(190, 0, 0);

      expect(findClosestActivePlanetIndex(spaceshipPosition, planets, 2, new Set(), 1)).toBe(1);
    });

    it('should ignore the sun, comets, and already annihilated planets', () => {
      const planets = [
        createBody(0, true, false),
        createBody(100, false, true),
        createBody(110, false, true),
        createBody(250, false, true),
        createBody(105, false, false),
      ];
      const spaceshipPosition = new Vector3(105, 0, 0);

      expect(
        findClosestActivePlanetIndex(spaceshipPosition, planets, 3, new Set([1, 2]), null),
      ).toBe(3);
    });

    it('should break distance ties in favor of the planet closer to the sun', () => {
      const planets = [
        createBody(0, true, false),
        createBody(100, false, true),
        createBody(200, false, true),
      ];
      const spaceshipPosition = new Vector3(150, 0, 0);

      expect(findClosestActivePlanetIndex(spaceshipPosition, planets, 2, new Set(), null)).toBe(1);
    });

    it('should return null when all planets are annihilated', () => {
      const planets = [
        createBody(0, true, false),
        createBody(100, false, true),
        createBody(200, false, true),
      ];
      const spaceshipPosition = new Vector3(150, 0, 0);

      expect(
        findClosestActivePlanetIndex(spaceshipPosition, planets, 2, new Set([1, 2]), null),
      ).toBeNull();
    });

    it('should fall back to the lowest active planet when position or planets are missing', () => {
      expect(findClosestActivePlanetIndex(null, null, 3, new Set([1]), null)).toBe(2);
      expect(
        findClosestActivePlanetIndex(undefined, undefined, 2, new Set([1, 2]), null),
      ).toBeNull();
    });
  });

  describe('Event Prevention', () => {
    it('should call preventDefault for Spacebar', () => {
      renderHook(() => useGameInputs());
      const event = fireKeyDown('Space');
      expect(event.preventDefault).toHaveBeenCalled();
    });

    it('should NOT call preventDefault for other keys (e.g. Enter)', () => {
      renderHook(() => useGameInputs());
      const event = fireKeyDown('Enter');
      expect(event.preventDefault).not.toHaveBeenCalled();
    });

    it('should call preventDefault for TouchStart', () => {
      const state = createState({ gameStarted: true });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useGameInputs());
      const event = fireTouchStart();
      expect(event.preventDefault).toHaveBeenCalled();
    });
  });

  describe('UI Integration', () => {
    it('should ignore inputs when settings menu is open', () => {
      const state = createState({ settingsMenuOpen: true, gameStarted: false });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useGameInputs());
      fireKeyDown('Space');
      expect(mockStartGame).not.toHaveBeenCalled();

      fireKeyDown('KeyR');
      expect(mockResetGame).not.toHaveBeenCalled();
    });

    it('should ignore clicks on HUD elements outside gameplay', () => {
      const state = createState({ gameStarted: false });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useGameInputs());
      const hudElement = document.createElement('div');
      hudElement.className = 'hud-common';
      const button = document.createElement('button');
      hudElement.appendChild(button);

      fireMouseDown(button);
      expect(mockStartGame).not.toHaveBeenCalled();
    });

    it('should ignore clicks on start screen buttons (handled by React onClick)', () => {
      const state = createState({ gameStarted: false });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useGameInputs());
      const button = document.createElement('button');
      button.className = 'start-screen-button';

      fireMouseDown(button);
      expect(mockStartGame).not.toHaveBeenCalled();
    });
  });

  describe('Cleanup', () => {
    it('should remove event listeners on unmount', () => {
      const removeSpy = vi.spyOn(window, 'removeEventListener');
      const { unmount } = renderHook(() => useGameInputs());
      unmount();
      expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith('mousedown', expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith('touchstart', expect.any(Function));
    });
  });
});
