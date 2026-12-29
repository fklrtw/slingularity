import { renderHook } from '@testing-library/react';
import BigNumber from 'bignumber.js';
import { Mesh, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HUD_COCKPIT_PROXIMITY_FADE_DISTANCE_PX,
  HUD_COCKPIT_PROXIMITY_MIN_OPACITY,
  HUD_DEBUG_UPDATE_INTERVAL_MS,
  HUD_VELOCITY_ARC_LENGTH,
} from '../components/ui/hud.config';
import { type GameState, useGameStore } from '../store';
import type { SpaceshipScreenPositionState } from './use-camera-effects';
import {
  type CockpitBoundingRect,
  computeCockpitBarOpacity,
  useHudEffects,
} from './use-hud-effects';

// mock store
vi.mock('../store', () => ({
  useGameStore: {
    getState: vi.fn(),
  },
}));

vi.mock('./use-sun-effects', () => ({
  getSunColor: vi.fn().mockReturnValue('#ffff00'),
}));

describe('useHudEffects', () => {
  let animationFrameCallback: (time: number) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      animationFrameCallback = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    vi.mocked(useGameStore.getState).mockReturnValue({
      score: new BigNumber(100),
      distanceTraveled: 500,
      sunRadius: 10,
      lastPlanetDist: 100,
      distToSun: 50,
      velocity: 5,
      gameStarted: true,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      gameOver: false,
      settingsMenuOpen: false,
      portalPosition: new Vector3(),
      isDebug: false,
      settings: { sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('should update HUD elements in the raf loop', () => {
    const domRefs = {
      scoreRef: { current: document.createElement('div') },
      distanceRef: { current: document.createElement('div') },
      sunBarRef: { current: document.createElement('div') },
      spaceshipMarkerRef: { current: document.createElement('div') },
      velocityArcRef: {
        current: document.createElementNS('http://www.w3.org/2000/svg', 'path'),
      },
      velocityTextRef: { current: document.createElement('div') },
      framesPerSecondRef: { current: document.createElement('div') },
      debugRef: { current: document.createElement('div') },
    };

    const scoreColorScale = vi.fn().mockReturnValue({ hex: () => '#ffffff' });
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    expect(animationFrameCallback).toBeDefined();
    animationFrameCallback(performance.now());

    expect(domRefs.scoreRef.current.textContent).toContain('100');
    expect(domRefs.distanceRef.current.textContent).toContain('500');
    expect(domRefs.sunBarRef.current.style.width).toBe('10%');
    expect(domRefs.spaceshipMarkerRef.current.style.left).toBe('50%');
    expect(Number(domRefs.velocityArcRef.current.style.strokeDashoffset)).toBeCloseTo(
      HUD_VELOCITY_ARC_LENGTH * (1 - 0.005),
      2,
    );
    expect(domRefs.velocityArcRef.current.style.filter).toBe(
      'drop-shadow(rgb(0, 153, 255) 0px 0px 4px)',
    );
    expect(domRefs.velocityTextRef.current.textContent).toBe('5');
    expect(domRefs.velocityTextRef.current.style.color).toBe('rgb(0, 153, 255)');
  });

  it('should update FPS counter after 1 second', () => {
    const domRefs = {
      scoreRef: { current: null },
      distanceRef: { current: null },
      sunBarRef: { current: null },
      spaceshipMarkerRef: { current: null },
      velocityArcRef: { current: null },
      velocityTextRef: { current: null },
      framesPerSecondRef: { current: document.createElement('div') },
      debugRef: { current: null },
    };

    const scoreColorScale = vi.fn();
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    const startTime = performance.now();
    animationFrameCallback(startTime);
    animationFrameCallback(startTime + 16);
    animationFrameCallback(startTime + 32);

    expect(domRefs.framesPerSecondRef.current.textContent).toBe('');

    // advance time past 1000ms
    animationFrameCallback(startTime + 1016);

    // 4 frames in ~1016ms -> ~4 fps
    expect(domRefs.framesPerSecondRef.current.textContent).toContain('fps:');
  });

  it('should populate debug overlay when debug setting is true', async () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      score: new BigNumber(100),
      distanceTraveled: 500,
      sunRadius: 10,
      lastPlanetDist: 100,
      distToSun: 50,
      velocity: 5,
      gameStarted: true,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      gameOver: false,
      settingsMenuOpen: false,
      portalPosition: new Vector3(),
      isDebug: true,
      settings: { sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState);

    const domRefs = {
      scoreRef: { current: null },
      distanceRef: { current: null },
      sunBarRef: { current: null },
      spaceshipMarkerRef: { current: null },
      velocityArcRef: { current: null },
      velocityTextRef: { current: null },
      framesPerSecondRef: { current: null },
      debugRef: { current: document.createElement('div') },
    };

    const systemRef = {
      current: {
        planets: [{ position: new Vector3(1, 2, 3) }, { position: new Vector3(4, 5, 6) }],
      },
    };
    const spaceshipRef = { current: new Mesh() };
    spaceshipRef.current.position.set(10, 20, 30);

    const scoreColorScale = vi.fn();
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        systemRef,
        spaceshipRef,
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    animationFrameCallback(performance.now());

    const html = domRefs.debugRef.current.innerHTML;
    expect(html).toContain('DEBUG HUD');
    expect(html).toContain('Ship Pos: (10, 20)');
    expect(html).toContain('P0: (1, 2)');
    expect(html).toContain('P1: (4, 5)');
  });

  it('should scale sun gauge and ship marker against live portalPosition when initialized', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      score: new BigNumber(100),
      distanceTraveled: 500,
      sunRadius: 50,
      lastPlanetDist: 100,
      distToSun: 100,
      velocity: 5,
      gameStarted: true,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      gameOver: false,
      settingsMenuOpen: false,
      portalPosition: new Vector3(0, 200, 0),
      isPortalInitialized: true,
      isDebug: false,
      settings: { sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState);

    const domRefs = {
      scoreRef: { current: null },
      distanceRef: { current: null },
      sunBarRef: { current: document.createElement('div') },
      spaceshipMarkerRef: { current: document.createElement('div') },
      velocityArcRef: { current: null },
      velocityTextRef: { current: null },
      framesPerSecondRef: { current: null },
      debugRef: { current: null },
    };

    const scoreColorScale = vi.fn().mockReturnValue({ hex: () => '#ffffff' });
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    animationFrameCallback(performance.now());

    // 50 / 200 = 25% and 100 / 200 = 50% (not scaled against lastPlanetDist 100)
    expect(domRefs.sunBarRef.current.style.width).toBe('25%');
    expect(domRefs.spaceshipMarkerRef.current.style.left).toBe('50%');
    expect(domRefs.spaceshipMarkerRef.current.style.display).toBe('block');
  });

  it('should include render stats when debug is enabled', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      score: new BigNumber(100),
      distanceTraveled: 500,
      sunRadius: 10,
      lastPlanetDist: 100,
      distToSun: 50,
      velocity: 5,
      gameStarted: true,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      gameOver: false,
      settingsMenuOpen: false,
      portalPosition: new Vector3(),
      isDebug: true,
      settings: { sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState);

    const domRefs = {
      scoreRef: { current: null },
      distanceRef: { current: null },
      sunBarRef: { current: null },
      spaceshipMarkerRef: { current: null },
      velocityArcRef: { current: null },
      velocityTextRef: { current: null },
      framesPerSecondRef: { current: null },
      debugRef: { current: document.createElement('div') },
    };

    const renderStatsRef = {
      current: {
        calls: 1234,
        triangles: 56789,
        geometries: 12,
        programs: 8,
        cpuTimeMs: 3.4,
        frameTimeMs: 16.7,
        maxFrameTimeMs: 24.5,
      },
    };

    const scoreColorScale = vi.fn();
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        renderStatsRef,
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    animationFrameCallback(performance.now());

    const debugHtml = domRefs.debugRef.current.innerHTML;
    expect(debugHtml).toContain('CPU: 3.4ms | Frame: 16.7ms (max 24.5ms)');
    expect(debugHtml).toContain('Calls: 1234');
    expect(debugHtml).toContain('Triangles: 56789');
    expect(debugHtml).toContain('Geometries: 12');
    expect(debugHtml).toContain('Programs: 8');
  });

  it('should leave debug overlay empty when debug is disabled', () => {
    const domRefs = {
      scoreRef: { current: null },
      distanceRef: { current: null },
      sunBarRef: { current: null },
      spaceshipMarkerRef: { current: null },
      velocityArcRef: { current: null },
      velocityTextRef: { current: null },
      framesPerSecondRef: { current: null },
      debugRef: { current: document.createElement('div') },
    };

    const scoreColorScale = vi.fn();
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        renderStatsRef: {
          current: {
            calls: 99,
            triangles: 999,
            geometries: 5,
            programs: 2,
            cpuTimeMs: 0,
            frameTimeMs: 0,
            maxFrameTimeMs: 0,
          },
        },
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    animationFrameCallback(performance.now());

    expect(domRefs.debugRef.current.innerHTML).toBe('');
  });

  it('should throttle debug overlay updates to HUD_DEBUG_UPDATE_INTERVAL_MS', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      score: new BigNumber(100),
      distanceTraveled: 500,
      sunRadius: 10,
      lastPlanetDist: 100,
      distToSun: 50,
      velocity: 5,
      gameStarted: true,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      gameOver: false,
      settingsMenuOpen: false,
      portalPosition: new Vector3(),
      isDebug: true,
      settings: { sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState);

    const domRefs = {
      scoreRef: { current: null },
      distanceRef: { current: null },
      sunBarRef: { current: null },
      spaceshipMarkerRef: { current: null },
      velocityArcRef: { current: null },
      velocityTextRef: { current: null },
      framesPerSecondRef: { current: null },
      debugRef: { current: document.createElement('div') },
    };

    const renderStatsRef = {
      current: {
        calls: 100,
        triangles: 1000,
        geometries: 10,
        programs: 5,
        cpuTimeMs: 0,
        frameTimeMs: 0,
        maxFrameTimeMs: 0,
      },
    };

    const scoreColorScale = vi.fn();
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        renderStatsRef,
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    // first frame populates the debug overlay immediately
    animationFrameCallback(1000);
    expect(domRefs.debugRef.current.innerHTML).toContain('Calls: 100');

    // updates within the throttle window are skipped
    renderStatsRef.current.calls = 200;
    animationFrameCallback(1000 + HUD_DEBUG_UPDATE_INTERVAL_MS - 1);
    expect(domRefs.debugRef.current.innerHTML).toContain('Calls: 100');
    expect(domRefs.debugRef.current.innerHTML).not.toContain('Calls: 200');

    // once the interval has elapsed the debug overlay updates again
    animationFrameCallback(1000 + HUD_DEBUG_UPDATE_INTERVAL_MS);
    expect(domRefs.debugRef.current.innerHTML).toContain('Calls: 200');
  });

  describe('computeCockpitBarOpacity', () => {
    const viewportWidth = 1000;
    const viewportHeight = 800;
    const cockpitRect: CockpitBoundingRect = {
      left: 20,
      right: 980,
      top: 20,
      bottom: 100,
      width: 960,
      height: 80,
    };

    it('should return full opacity when input is hidden or invalid', () => {
      expect(
        computeCockpitBarOpacity(
          { visible: false, normalizedDeviceX: 0, normalizedDeviceY: 0.9 },
          cockpitRect,
          viewportWidth,
          viewportHeight,
        ),
      ).toBe(1);
      expect(computeCockpitBarOpacity(null, cockpitRect, viewportWidth, viewportHeight)).toBe(1);
      expect(
        computeCockpitBarOpacity(
          { visible: true, normalizedDeviceX: 0, normalizedDeviceY: 0.9 },
          null,
          viewportWidth,
          viewportHeight,
        ),
      ).toBe(1);
      expect(
        computeCockpitBarOpacity(
          { visible: true, normalizedDeviceX: 0, normalizedDeviceY: 0.9 },
          { ...cockpitRect, height: 0 },
          viewportWidth,
          viewportHeight,
        ),
      ).toBe(1);
      expect(
        computeCockpitBarOpacity(
          { visible: true, normalizedDeviceX: Number.NaN, normalizedDeviceY: 0.9 },
          cockpitRect,
          viewportWidth,
          viewportHeight,
        ),
      ).toBe(1);
      expect(
        computeCockpitBarOpacity(
          { visible: true, normalizedDeviceX: 0, normalizedDeviceY: 0.9 },
          cockpitRect,
          0,
          viewportHeight,
        ),
      ).toBe(1);
    });

    it('should return minimum opacity when overlapping the cockpit bar', () => {
      // viewport y = 60px is inside [20, 100]
      const normalizedDeviceY = 1 - (60 / viewportHeight) * 2;
      expect(
        computeCockpitBarOpacity(
          { visible: true, normalizedDeviceX: 0, normalizedDeviceY },
          cockpitRect,
          viewportWidth,
          viewportHeight,
        ),
      ).toBe(HUD_COCKPIT_PROXIMITY_MIN_OPACITY);
    });

    it('should return midpoint opacity halfway into the fade zone', () => {
      // viewport y = bottom + half fade distance
      const halfwayY = cockpitRect.bottom + HUD_COCKPIT_PROXIMITY_FADE_DISTANCE_PX * 0.5;
      const normalizedDeviceY = 1 - (halfwayY / viewportHeight) * 2;
      const expectedMidpointOpacity =
        HUD_COCKPIT_PROXIMITY_MIN_OPACITY + (1 - HUD_COCKPIT_PROXIMITY_MIN_OPACITY) * 0.5;
      expect(
        computeCockpitBarOpacity(
          { visible: true, normalizedDeviceX: 0, normalizedDeviceY },
          cockpitRect,
          viewportWidth,
          viewportHeight,
        ),
      ).toBeCloseTo(expectedMidpointOpacity, 4);
    });

    it('should return full opacity outside the fade zone', () => {
      const outsideY = cockpitRect.bottom + HUD_COCKPIT_PROXIMITY_FADE_DISTANCE_PX + 10;
      const normalizedDeviceY = 1 - (outsideY / viewportHeight) * 2;
      expect(
        computeCockpitBarOpacity(
          { visible: true, normalizedDeviceX: 0, normalizedDeviceY },
          cockpitRect,
          viewportWidth,
          viewportHeight,
        ),
      ).toBe(1);
    });
  });

  it('should update cockpit bar opacity in the raf loop as the Spaceship approaches and leaves', () => {
    const cockpitBarElement = document.createElement('section');
    vi.spyOn(cockpitBarElement, 'getBoundingClientRect').mockReturnValue({
      left: 16,
      right: window.innerWidth - 16,
      top: 16,
      bottom: 96,
      width: window.innerWidth - 32,
      height: 80,
      x: 16,
      y: 16,
      toJSON: () => ({}),
    });

    const spaceshipScreenPositionRef: { current: SpaceshipScreenPositionState } = {
      current: {
        visible: true,
        normalizedDeviceX: 0,
        // overlapping the cockpit bar (y = 56px)
        normalizedDeviceY: 1 - (56 / window.innerHeight) * 2,
      },
    };

    const domRefs = {
      scoreRef: { current: null },
      distanceRef: { current: null },
      sunBarRef: { current: null },
      spaceshipMarkerRef: { current: null },
      velocityArcRef: { current: null },
      velocityTextRef: { current: null },
      framesPerSecondRef: { current: null },
      debugRef: { current: null },
      cockpitBarRef: { current: cockpitBarElement },
    };

    const scoreColorScale = vi.fn();
    const sunColorScale = vi.fn();
    const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

    renderHook(() =>
      useHudEffects({
        spaceshipScreenPositionRef,
        scoreColorScale,
        sunColorScale,
        velocityColorScale,
        domRefs,
      } as unknown as Parameters<typeof useHudEffects>[0]),
    );

    // overlapping fades to minimum opacity
    animationFrameCallback(performance.now());
    expect(Number(cockpitBarElement.style.opacity)).toBeCloseTo(
      HUD_COCKPIT_PROXIMITY_MIN_OPACITY,
      3,
    );

    // moving far away restores full opacity
    spaceshipScreenPositionRef.current.normalizedDeviceY = -0.5;
    animationFrameCallback(performance.now() + 16);
    expect(cockpitBarElement.style.opacity).toBe('1');

    // entering the bar again and then hiding restores full opacity
    spaceshipScreenPositionRef.current.normalizedDeviceY = 1 - (56 / window.innerHeight) * 2;
    animationFrameCallback(performance.now() + 32);
    expect(Number(cockpitBarElement.style.opacity)).toBeCloseTo(
      HUD_COCKPIT_PROXIMITY_MIN_OPACITY,
      3,
    );

    spaceshipScreenPositionRef.current.visible = false;
    animationFrameCallback(performance.now() + 48);
    expect(cockpitBarElement.style.opacity).toBe('1');
  });

  describe('planet markers on the sun expansion gauge', () => {
    it('should create markers only for planets with their color and distance percentage', () => {
      vi.mocked(useGameStore.getState).mockReturnValue({
        score: new BigNumber(100),
        distanceTraveled: 0,
        sunRadius: 10,
        lastPlanetDist: 200,
        distToSun: 50,
        velocity: 5,
        gameStarted: true,
        levelFinished: false,
        isDying: false,
        isFinishing: false,
        gameOver: false,
        settingsMenuOpen: false,
        portalPosition: new Vector3(0, 200, 0),
        isPortalInitialized: true,
        annihilatedPlanets: new Set<number>(),
        isDebug: false,
        settings: { sfxVolume: 1.0, musicVolume: 1.0 },
      } as unknown as GameState);

      const planetMarkersContainer = document.createElement('div');
      const domRefs = {
        scoreRef: { current: null },
        distanceRef: { current: null },
        sunBarRef: { current: document.createElement('div') },
        planetMarkersRef: { current: planetMarkersContainer },
        spaceshipMarkerRef: { current: document.createElement('div') },
        velocityArcRef: { current: null },
        velocityTextRef: { current: null },
        framesPerSecondRef: { current: null },
        debugRef: { current: null },
      };

      const systemRef = {
        current: {
          planets: [
            { id: 'sun', isSun: true, isPlanet: false, position: new Vector3(0, 0, 0) },
            {
              id: 'p1',
              isPlanet: true,
              position: new Vector3(0, 50, 0),
              color: 'rgb(51, 102, 255)',
            },
            {
              id: 'p2',
              isPlanet: true,
              position: new Vector3(150, 0, 0),
              color: 'rgb(255, 153, 51)',
            },
            {
              id: 'comet-1',
              isComet: true,
              isPlanet: false,
              position: new Vector3(0, 100, 0),
              color: 'rgb(102, 245, 255)',
            },
          ],
        },
      };

      const scoreColorScale = vi.fn().mockReturnValue({ hex: () => '#ffffff' });
      const sunColorScale = vi.fn();
      const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

      renderHook(() =>
        useHudEffects({
          systemRef,
          scoreColorScale,
          sunColorScale,
          velocityColorScale,
          domRefs,
        } as unknown as Parameters<typeof useHudEffects>[0]),
      );

      animationFrameCallback(performance.now());

      const markerElements =
        planetMarkersContainer.querySelectorAll<HTMLDivElement>('.hud-planet-marker');
      expect(markerElements.length).toBe(2);

      // first planet at 50 / 200 = 25%
      expect(markerElements[0]?.dataset.planetIndex).toBe('1');
      expect(markerElements[0]?.style.left).toBe('25%');
      expect(markerElements[0]?.style.background).toBe('rgb(51, 102, 255)');
      expect(markerElements[0]?.classList.contains('hud-planet-marker--annihilated')).toBe(false);

      // second planet at 150 / 200 = 75%
      expect(markerElements[1]?.dataset.planetIndex).toBe('2');
      expect(markerElements[1]?.style.left).toBe('75%');
      expect(markerElements[1]?.style.background).toBe('rgb(255, 153, 51)');
      expect(markerElements[1]?.classList.contains('hud-planet-marker--annihilated')).toBe(false);
    });

    it('should toggle the annihilated class when a planet becomes annihilated', () => {
      const baseStoreState = {
        score: new BigNumber(100),
        distanceTraveled: 0,
        sunRadius: 10,
        lastPlanetDist: 200,
        distToSun: 50,
        velocity: 5,
        gameStarted: true,
        levelFinished: false,
        isDying: false,
        isFinishing: false,
        gameOver: false,
        settingsMenuOpen: false,
        portalPosition: new Vector3(0, 200, 0),
        isPortalInitialized: true,
        annihilatedPlanets: new Set<number>([1]),
        isDebug: false,
        settings: { sfxVolume: 1.0, musicVolume: 1.0 },
      } as unknown as GameState;

      vi.mocked(useGameStore.getState).mockReturnValue(baseStoreState);

      const planetMarkersContainer = document.createElement('div');
      const domRefs = {
        scoreRef: { current: null },
        distanceRef: { current: null },
        sunBarRef: { current: document.createElement('div') },
        planetMarkersRef: { current: planetMarkersContainer },
        spaceshipMarkerRef: { current: document.createElement('div') },
        velocityArcRef: { current: null },
        velocityTextRef: { current: null },
        framesPerSecondRef: { current: null },
        debugRef: { current: null },
      };

      const systemRef = {
        current: {
          planets: [
            { id: 'sun', isSun: true, position: new Vector3(0, 0, 0) },
            {
              id: 'p1',
              isPlanet: true,
              position: new Vector3(0, 60, 0),
              color: 'rgb(51, 102, 255)',
            },
            {
              id: 'p2',
              isPlanet: true,
              position: new Vector3(0, 120, 0),
              color: 'rgb(51, 204, 51)',
            },
          ],
        },
      };

      const scoreColorScale = vi.fn().mockReturnValue({ hex: () => '#ffffff' });
      const sunColorScale = vi.fn();
      const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

      renderHook(() =>
        useHudEffects({
          systemRef,
          scoreColorScale,
          sunColorScale,
          velocityColorScale,
          domRefs,
        } as unknown as Parameters<typeof useHudEffects>[0]),
      );

      animationFrameCallback(performance.now());

      const markerElements =
        planetMarkersContainer.querySelectorAll<HTMLDivElement>('.hud-planet-marker');
      expect(markerElements[0]?.classList.contains('hud-planet-marker--annihilated')).toBe(true);
      expect(markerElements[1]?.classList.contains('hud-planet-marker--annihilated')).toBe(false);

      // annihilate planet 2 on the next frame
      vi.mocked(useGameStore.getState).mockReturnValue({
        ...baseStoreState,
        annihilatedPlanets: new Set<number>([1, 2]),
      } as unknown as GameState);

      animationFrameCallback(performance.now() + 16);
      expect(markerElements[0]?.classList.contains('hud-planet-marker--annihilated')).toBe(true);
      expect(markerElements[1]?.classList.contains('hud-planet-marker--annihilated')).toBe(true);
    });

    it('should rebuild markers when the planets array reference changes', () => {
      vi.mocked(useGameStore.getState).mockReturnValue({
        score: new BigNumber(100),
        distanceTraveled: 0,
        sunRadius: 10,
        lastPlanetDist: 200,
        distToSun: 50,
        velocity: 5,
        gameStarted: true,
        levelFinished: false,
        isDying: false,
        isFinishing: false,
        gameOver: false,
        settingsMenuOpen: false,
        portalPosition: new Vector3(0, 200, 0),
        isPortalInitialized: true,
        annihilatedPlanets: new Set<number>(),
        isDebug: false,
        settings: { sfxVolume: 1.0, musicVolume: 1.0 },
      } as unknown as GameState);

      const planetMarkersContainer = document.createElement('div');
      const domRefs = {
        scoreRef: { current: null },
        distanceRef: { current: null },
        sunBarRef: { current: document.createElement('div') },
        planetMarkersRef: { current: planetMarkersContainer },
        spaceshipMarkerRef: { current: document.createElement('div') },
        velocityArcRef: { current: null },
        velocityTextRef: { current: null },
        framesPerSecondRef: { current: null },
        debugRef: { current: null },
      };

      const systemRef = {
        current: {
          planets: [
            { id: 'sun', isSun: true, position: new Vector3(0, 0, 0) },
            {
              id: 'p1',
              isPlanet: true,
              position: new Vector3(0, 50, 0),
              color: 'rgb(51, 102, 255)',
            },
          ],
        },
      };

      const scoreColorScale = vi.fn().mockReturnValue({ hex: () => '#ffffff' });
      const sunColorScale = vi.fn();
      const velocityColorScale = vi.fn().mockReturnValue({ hex: () => '#0099ff' });

      renderHook(() =>
        useHudEffects({
          systemRef,
          scoreColorScale,
          sunColorScale,
          velocityColorScale,
          domRefs,
        } as unknown as Parameters<typeof useHudEffects>[0]),
      );

      animationFrameCallback(performance.now());
      expect(planetMarkersContainer.querySelectorAll('.hud-planet-marker').length).toBe(1);

      // simulate a level transition with a brand-new planets array reference
      systemRef.current.planets = [
        { id: 'sun', isSun: true, position: new Vector3(0, 0, 0) },
        { id: 'p1', isPlanet: true, position: new Vector3(0, 40, 0), color: 'rgb(255, 51, 102)' },
        { id: 'p2', isPlanet: true, position: new Vector3(0, 100, 0), color: 'rgb(255, 255, 0)' },
        { id: 'p3', isPlanet: true, position: new Vector3(0, 160, 0), color: 'rgb(0, 255, 136)' },
      ];

      animationFrameCallback(performance.now() + 16);
      const rebuiltMarkers =
        planetMarkersContainer.querySelectorAll<HTMLDivElement>('.hud-planet-marker');
      expect(rebuiltMarkers.length).toBe(3);
      expect(rebuiltMarkers[0]?.style.background).toBe('rgb(255, 51, 102)');
      expect(rebuiltMarkers[2]?.style.left).toBe('80%');
    });
  });
});
