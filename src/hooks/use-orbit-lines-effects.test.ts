import type * as FiberType from '@react-three/fiber';
import { type RenderCallback, useFrame } from '@react-three/fiber';
import { renderHook } from '@testing-library/react';
import { BufferAttribute, BufferGeometry, Color, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CelestialBodyData } from '../entities/planet';
import {
  PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS,
  PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO,
  PLANETS_ORBIT_LINE_INTERSTELLAR_FADE_DURATION_SECONDS,
} from '../entities/planet.config';
import type { SystemRefData } from '../entities/solar-system';
import { getHyperbolicOrbitState, getPlanetOrbitState } from '../physics/solar-system-physics';
import { type GameState, useGameStore } from '../store';
import {
  buildOrbitLinesBufferData,
  computeInterstellarEdgeFade,
  rebuildActiveOrbitLinesBuffer,
  useOrbitLinesEffects,
} from './use-orbit-lines-effects';

// mock @react-three/fiber
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

// mock store
vi.mock('../store', () => {
  const storeFunction = vi.fn();
  // biome-ignore lint/suspicious/noExplicitAny: test mock for Zustand store getState
  (storeFunction as any).getState = vi.fn(() => (storeFunction as any).__mockState || {});
  return { useGameStore: storeFunction };
});

describe('orbit lines buffer builders', () => {
  const samplePlanets = [
    {
      id: 'sun',
      isSun: true,
      position: new Vector3(0, 0, 0),
      semiMajorAxis: 0,
      semiMinorAxis: 0,
      focusOffset: 0,
    },
    {
      id: 'p1',
      position: new Vector3(90, 0, 0),
      semiMajorAxis: 100,
      semiMinorAxis: 80,
      focusOffset: 10,
      color: '#ff0000',
    },
    {
      id: 'p2',
      position: new Vector3(180, 0, 0),
      semiMajorAxis: 200,
      semiMinorAxis: 180,
      focusOffset: 20,
    },
  ] as unknown as CelestialBodyData[];

  it('should build merged segments skipping the sun with per-planet colors and line distances', () => {
    const bufferData = buildOrbitLinesBufferData(samplePlanets, '#555555', 4);

    // 2 non-sun planets, 4 segments * 2 vertices = 8 vertices each
    expect(bufferData.planetIndices).toEqual([1, 2]);
    expect(bufferData.verticesPerOrbit).toBe(8);
    expect(bufferData.initialVertexCount).toBe(16);

    // first vertex of p1 at angle 0: (100 - 10, 0, 0) = (90, 0, 0)
    expect(bufferData.positions[0]).toBeCloseTo(90);
    expect(bufferData.positions[1]).toBeCloseTo(0);
    expect(bufferData.positions[2]).toBeCloseTo(0);

    // p1 vertex color is red (#ff0000) with full alpha
    const redColor = new Color('#ff0000');
    expect(bufferData.colors[0]).toBeCloseTo(redColor.r);
    expect(bufferData.colors[1]).toBeCloseTo(redColor.g);
    expect(bufferData.colors[2]).toBeCloseTo(redColor.b);
    expect(bufferData.colors[3]).toBe(1);

    // p2 falls back to default color (#555555) with full alpha
    const fallbackColor = new Color('#555555');
    const secondOrbitColorOffset = bufferData.verticesPerOrbit * 4;
    expect(bufferData.colors[secondOrbitColorOffset]).toBeCloseTo(fallbackColor.r);
    expect(bufferData.colors[secondOrbitColorOffset + 1]).toBeCloseTo(fallbackColor.g);
    expect(bufferData.colors[secondOrbitColorOffset + 2]).toBeCloseTo(fallbackColor.b);
    expect(bufferData.colors[secondOrbitColorOffset + 3]).toBe(1);

    // cumulative line distances start at 0 and strictly increase along the ellipse
    expect(bufferData.lineDistances[0]).toBe(0);
    expect(bufferData.lineDistances[1]).toBeGreaterThan(0);
    expect(bufferData.lineDistances[bufferData.verticesPerOrbit - 1]).toBeGreaterThan(
      bufferData.lineDistances[1],
    );
  });

  it('should exclude annihilated planets and reuse the pre-allocated Float32Array buffers', () => {
    const bufferData = buildOrbitLinesBufferData(samplePlanets, '#555555', 4);
    const originalPositions = bufferData.positions;
    const originalColors = bufferData.colors;
    const originalLineDistances = bufferData.lineDistances;

    const activeVertexCount = rebuildActiveOrbitLinesBuffer(bufferData, new Set([1]));

    expect(activeVertexCount).toBe(8);
    expect(bufferData.positions).toBe(originalPositions);
    expect(bufferData.colors).toBe(originalColors);
    expect(bufferData.lineDistances).toBe(originalLineDistances);

    // p2 is now compacted into slot 0: angle 0 is (200 - 20, 0, 0) = (180, 0, 0)
    expect(bufferData.positions[0]).toBeCloseTo(180);
    expect(bufferData.positions[1]).toBeCloseTo(0);
    expect(bufferData.positions[2]).toBeCloseTo(0);
  });

  it('should match physics positions for a rotated comet orbit', () => {
    const orbitRotation = Math.PI / 3;
    const segmentsPerOrbit = 12;
    const comet = {
      id: 'c1',
      isComet: true,
      position: new Vector3(),
      semiMajorAxis: 200,
      semiMinorAxis: 120,
      focusOffset: 160,
      orbitRotation,
      color: '#ffffff',
    } as unknown as CelestialBodyData;

    const bufferData = buildOrbitLinesBufferData([comet], '#555555', segmentsPerOrbit);
    const sunOrigin = new Vector3(0, 0, 0);
    const expectedStart = new Vector3();
    const expectedEnd = new Vector3();
    const unusedVelocity = new Vector3();

    for (let segmentIndex = 0; segmentIndex < segmentsPerOrbit; segmentIndex++) {
      const startAngle = (segmentIndex / segmentsPerOrbit) * Math.PI * 2;
      const endAngle = ((segmentIndex + 1) / segmentsPerOrbit) * Math.PI * 2;

      getPlanetOrbitState(
        startAngle,
        comet.semiMajorAxis ?? 0,
        comet.semiMinorAxis ?? 0,
        comet.focusOffset ?? 0,
        sunOrigin,
        expectedStart,
        unusedVelocity,
        0,
        orbitRotation,
      );
      getPlanetOrbitState(
        endAngle,
        comet.semiMajorAxis ?? 0,
        comet.semiMinorAxis ?? 0,
        comet.focusOffset ?? 0,
        sunOrigin,
        expectedEnd,
        unusedVelocity,
        0,
        orbitRotation,
      );

      const startPositionIndex = segmentIndex * 2 * 3;
      const endPositionIndex = (segmentIndex * 2 + 1) * 3;

      expect(bufferData.positions[startPositionIndex]).toBeCloseTo(expectedStart.x, 4);
      expect(bufferData.positions[startPositionIndex + 1]).toBeCloseTo(expectedStart.y, 4);
      expect(bufferData.positions[startPositionIndex + 2]).toBeCloseTo(0, 5);
      expect(bufferData.positions[endPositionIndex]).toBeCloseTo(expectedEnd.x, 4);
      expect(bufferData.positions[endPositionIndex + 1]).toBeCloseTo(expectedEnd.y, 4);
      expect(bufferData.positions[endPositionIndex + 2]).toBeCloseTo(0, 5);
    }
  });

  it('should build an open hyperbolic curve matching physics for an interstellar Comet', () => {
    const semiMajorAxis = 200;
    const eccentricity = 1.5;
    const semiMinorAxis = semiMajorAxis * Math.sqrt(eccentricity * eccentricity - 1);
    const focusOffset = semiMajorAxis * eccentricity;
    const orbitRotation = Math.PI / 4;
    const hyperbolicBound = 1.4;
    const segmentsPerOrbit = 10;
    const comet = {
      id: 'ic1',
      isComet: true,
      isInterstellar: true,
      position: new Vector3(),
      semiMajorAxis,
      semiMinorAxis,
      focusOffset,
      orbitRotation,
      hyperbolicBound,
      color: '#66f5ff',
    } as unknown as CelestialBodyData;

    const bufferData = buildOrbitLinesBufferData([comet], '#555555', segmentsPerOrbit);
    const sunOrigin = new Vector3(0, 0, 0);
    const expectedStart = new Vector3();
    const expectedEnd = new Vector3();
    const unusedVelocity = new Vector3();

    for (let segmentIndex = 0; segmentIndex < segmentsPerOrbit; segmentIndex++) {
      const startAnomaly =
        -hyperbolicBound + (segmentIndex / segmentsPerOrbit) * hyperbolicBound * 2;
      const endAnomaly =
        -hyperbolicBound + ((segmentIndex + 1) / segmentsPerOrbit) * hyperbolicBound * 2;
      getHyperbolicOrbitState(
        startAnomaly,
        semiMajorAxis,
        semiMinorAxis,
        focusOffset,
        sunOrigin,
        expectedStart,
        unusedVelocity,
        1,
        orbitRotation,
      );
      getHyperbolicOrbitState(
        endAnomaly,
        semiMajorAxis,
        semiMinorAxis,
        focusOffset,
        sunOrigin,
        expectedEnd,
        unusedVelocity,
        1,
        orbitRotation,
      );

      const startPositionIndex = segmentIndex * 2 * 3;
      const endPositionIndex = (segmentIndex * 2 + 1) * 3;
      expect(bufferData.positions[startPositionIndex]).toBeCloseTo(expectedStart.x, 4);
      expect(bufferData.positions[startPositionIndex + 1]).toBeCloseTo(expectedStart.y, 4);
      expect(bufferData.positions[endPositionIndex]).toBeCloseTo(expectedEnd.x, 4);
      expect(bufferData.positions[endPositionIndex + 1]).toBeCloseTo(expectedEnd.y, 4);
    }

    // verify curve is open (start and end endpoints are far apart)
    const lastEndIndex = (segmentsPerOrbit * 2 - 1) * 3;
    const endpointDistance = Math.hypot(
      bufferData.positions[lastEndIndex] - bufferData.positions[0],
      bufferData.positions[lastEndIndex + 1] - bufferData.positions[1],
    );
    expect(endpointDistance).toBeGreaterThan(100);
  });

  it('should smoothly fade interstellar Comet vertex alphas at both open ends', () => {
    expect(computeInterstellarEdgeFade(0, PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO)).toBe(0);
    expect(computeInterstellarEdgeFade(1, PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO)).toBe(0);
    expect(computeInterstellarEdgeFade(0.5, PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO)).toBe(
      1,
    );
    expect(
      computeInterstellarEdgeFade(0.1, PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO),
    ).toBeCloseTo(
      computeInterstellarEdgeFade(0.9, PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO),
      6,
    );

    const segmentsPerOrbit = 20;
    const comet = {
      id: 'ic-fade',
      isComet: true,
      isInterstellar: true,
      position: new Vector3(),
      semiMajorAxis: 200,
      semiMinorAxis: 180,
      focusOffset: 300,
      hyperbolicBound: 1.5,
      color: '#66f5ff',
    } as unknown as CelestialBodyData;

    const bufferData = buildOrbitLinesBufferData([comet], '#555555', segmentsPerOrbit);
    const firstVertexAlpha = bufferData.colors[3];
    const lastVertexAlpha = bufferData.colors[(segmentsPerOrbit * 2 - 1) * 4 + 3];
    const midSegmentStartAlpha = bufferData.colors[(segmentsPerOrbit / 2) * 2 * 4 + 3];

    // both open endpoints fade completely to zero while the middle stays fully opaque
    expect(firstVertexAlpha).toBe(0);
    expect(lastVertexAlpha).toBe(0);
    expect(midSegmentStartAlpha).toBe(1);

    // verify continuity across adjacent segment vertices
    for (let segmentIndex = 0; segmentIndex < segmentsPerOrbit - 1; segmentIndex++) {
      const currentEndAlpha = bufferData.colors[(segmentIndex * 2 + 1) * 4 + 3];
      const nextStartAlpha = bufferData.colors[(segmentIndex + 1) * 2 * 4 + 3];
      expect(currentEndAlpha).toBeCloseTo(nextStartAlpha, 6);
    }

    // verify symmetry between both open ends
    for (let segmentIndex = 0; segmentIndex < segmentsPerOrbit; segmentIndex++) {
      const mirroredSegmentIndex = segmentsPerOrbit - 1 - segmentIndex;
      const startAlpha = bufferData.colors[segmentIndex * 2 * 4 + 3];
      const mirroredEndAlpha = bufferData.colors[(mirroredSegmentIndex * 2 + 1) * 4 + 3];
      expect(startAlpha).toBeCloseTo(mirroredEndAlpha, 6);
    }
  });

  it('should exclude dormant interstellar Comets during compaction', () => {
    const dormantComet = {
      id: 'ic1',
      isComet: true,
      isInterstellar: true,
      isDormant: true,
      position: new Vector3(),
      semiMajorAxis: 200,
      semiMinorAxis: 180,
      focusOffset: 300,
      hyperbolicBound: 1.5,
      color: '#66f5ff',
    } as unknown as CelestialBodyData;

    const bodies = [samplePlanets[0], samplePlanets[1], dormantComet];
    const bufferData = buildOrbitLinesBufferData(bodies, '#555555', 4);
    const activeVertexCount = rebuildActiveOrbitLinesBuffer(bufferData, new Set(), bodies);
    expect(activeVertexCount).toBe(8);

    // waking the Comet restores its trajectory slice in the active count
    dormantComet.isDormant = false;
    const restoredVertexCount = rebuildActiveOrbitLinesBuffer(bufferData, new Set(), bodies);
    expect(restoredVertexCount).toBe(16);
  });
});

describe('useOrbitLinesEffects', () => {
  let frameCallback: RenderCallback;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFrame).mockImplementation((callback: RenderCallback) => {
      frameCallback = callback;
      return null;
    });

    const defaultState = {
      annihilatedPlanets: new Set<number>(),
      resetCounter: 0,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(defaultState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = defaultState;
  });

  const systemData = {
    planets: [
      { isSun: true, position: new Vector3(0, 0, 0), semiMajorAxis: 0, semiMinorAxis: 0 },
      {
        id: 'p1',
        position: new Vector3(100, 0, 0),
        semiMajorAxis: 100,
        semiMinorAxis: 80,
        focusOffset: 10,
        color: '#ff0000',
      },
      {
        id: 'p2',
        position: new Vector3(200, 0, 0),
        semiMajorAxis: 200,
        semiMinorAxis: 180,
        focusOffset: 20,
        color: '#00ff00',
      },
    ],
    counter: 0,
  } as unknown as SystemRefData;

  it('should fade out annihilated planet orbits smoothly at ~15 Hz and compact out at zero', () => {
    const segmentsPerOrbit = 4;
    const bufferData = buildOrbitLinesBufferData(systemData.planets, '#555555', segmentsPerOrbit);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(bufferData.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(bufferData.colors, 4));
    geometry.setAttribute('lineDistance', new BufferAttribute(bufferData.lineDistances, 1));
    const setDrawRangeSpy = vi.spyOn(geometry, 'setDrawRange');

    const annihilatedState = {
      annihilatedPlanets: new Set([1]),
      resetCounter: 0,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(annihilatedState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = annihilatedState;

    renderHook(() => useOrbitLinesEffects({ systemData, bufferData, geometry }));

    const perFrameDelta = (PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS / 4) * 0.25;
    // first 3 frames are throttled
    frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    expect(setDrawRangeSpy).not.toHaveBeenCalled();

    // 4th frame triggers update (~15 Hz): p1 begins fading and stays drawn
    frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    expect(setDrawRangeSpy).toHaveBeenCalledTimes(1);
    expect(setDrawRangeSpy).toHaveBeenCalledWith(0, 16);
    const firstFadeAlpha = bufferData.colors[3];
    expect(firstFadeAlpha).toBeLessThan(1);
    expect(firstFadeAlpha).toBeGreaterThan(0);

    // complete the fade over the remaining duration
    for (let tick = 0; tick < 4; tick++) {
      for (let frame = 0; frame < 4; frame++) {
        frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
      }
    }

    // once fully faded out, p1 is compacted out and p2 shifts to slot 0
    expect(setDrawRangeSpy.mock.calls.at(-1)).toEqual([0, 8]);
    expect(bufferData.positions[0]).toBeCloseTo(180);

    // subsequent frames with the same annihilatedPlanets reference skip redundant rebuilds
    const callsAfterFadeOut = setDrawRangeSpy.mock.calls.length;
    for (let frame = 0; frame < 4; frame++) {
      frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    }
    expect(setDrawRangeSpy).toHaveBeenCalledTimes(callsAfterFadeOut);
  });

  it('should fade out annihilated interstellar Comet trajectories smoothly instead of snapping off', () => {
    const segmentsPerOrbit = 10;
    const midVertexColorAlphaIndex = (segmentsPerOrbit / 2) * 2 * 4 + 3;
    const interstellarSystem = {
      planets: [
        { isSun: true, position: new Vector3(0, 0, 0), semiMajorAxis: 0, semiMinorAxis: 0 },
        {
          id: 'ic1',
          isComet: true,
          isInterstellar: true,
          isDormant: false,
          position: new Vector3(0, 0, 0),
          semiMajorAxis: 200,
          semiMinorAxis: 223.6,
          focusOffset: 300,
          orbitRotation: 0,
          hyperbolicBound: 1.2,
          orbitVersion: 1,
          color: '#66f5ff',
        },
      ],
      counter: 0,
    } as unknown as SystemRefData;

    const bufferData = buildOrbitLinesBufferData(
      interstellarSystem.planets,
      '#555555',
      segmentsPerOrbit,
    );
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(bufferData.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(bufferData.colors, 4));
    geometry.setAttribute('lineDistance', new BufferAttribute(bufferData.lineDistances, 1));
    const setDrawRangeSpy = vi.spyOn(geometry, 'setDrawRange');

    const annihilatedState = {
      annihilatedPlanets: new Set([1]),
      resetCounter: 0,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(annihilatedState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = annihilatedState;

    renderHook(() =>
      useOrbitLinesEffects({ systemData: interstellarSystem, bufferData, geometry }),
    );

    const perFrameDelta = (PLANETS_ORBIT_LINE_INTERSTELLAR_FADE_DURATION_SECONDS / 4) * 0.25;
    for (let frame = 0; frame < 4; frame++) {
      frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    }
    const midFadeAlpha = bufferData.colors[midVertexColorAlphaIndex];
    expect(midFadeAlpha).toBeLessThan(1);
    expect(midFadeAlpha).toBeGreaterThan(0);
    expect(setDrawRangeSpy.mock.calls.at(-1)).toEqual([0, segmentsPerOrbit * 2]);

    for (let tick = 0; tick < 4; tick++) {
      for (let frame = 0; frame < 4; frame++) {
        frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
      }
    }
    expect(setDrawRangeSpy.mock.calls.at(-1)).toEqual([0, 0]);
  });

  it('should refresh hyperbolic vertices in place when orbitVersion increments', () => {
    const interstellarSystem = {
      planets: [
        { isSun: true, position: new Vector3(0, 0, 0), semiMajorAxis: 0, semiMinorAxis: 0 },
        {
          id: 'ic1',
          isComet: true,
          isInterstellar: true,
          isDormant: false,
          position: new Vector3(0, 0, 0),
          semiMajorAxis: 200,
          semiMinorAxis: 223.6,
          focusOffset: 300,
          orbitRotation: 0,
          hyperbolicBound: 1.2,
          orbitVersion: 1,
          color: '#66f5ff',
        },
      ],
      counter: 0,
    } as unknown as SystemRefData;

    const bufferData = buildOrbitLinesBufferData(interstellarSystem.planets, '#555555', 4);
    const originalPositions = bufferData.positions;
    const initialX = bufferData.positions[0];
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(bufferData.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(bufferData.colors, 4));
    geometry.setAttribute('lineDistance', new BufferAttribute(bufferData.lineDistances, 1));
    const setDrawRangeSpy = vi.spyOn(geometry, 'setDrawRange');

    renderHook(() =>
      useOrbitLinesEffects({ systemData: interstellarSystem, bufferData, geometry }),
    );

    // rotate the hyperbolic pass and increment orbitVersion
    const comet = interstellarSystem.planets[1];
    comet.orbitRotation = Math.PI / 2;
    comet.orbitVersion = 2;

    for (let frame = 0; frame < 4; frame++) {
      frameCallback({} as unknown as FiberType.RootState, 0.016);
    }

    expect(setDrawRangeSpy).toHaveBeenCalledTimes(1);
    // pre-allocated Float32Array must be reused in place
    expect(bufferData.positions).toBe(originalPositions);
    expect(bufferData.positions[0]).not.toBeCloseTo(initialX, 1);
  });

  it('should fade out interstellar Comet trajectory smoothly on dormancy and compact it out at zero', () => {
    const segmentsPerOrbit = 10;
    const midVertexColorAlphaIndex = (segmentsPerOrbit / 2) * 2 * 4 + 3;
    const interstellarSystem = {
      planets: [
        { isSun: true, position: new Vector3(0, 0, 0), semiMajorAxis: 0, semiMinorAxis: 0 },
        {
          id: 'ic1',
          isComet: true,
          isInterstellar: true,
          isDormant: false,
          position: new Vector3(0, 0, 0),
          semiMajorAxis: 200,
          semiMinorAxis: 223.6,
          focusOffset: 300,
          orbitRotation: 0,
          hyperbolicBound: 1.2,
          orbitVersion: 1,
          color: '#66f5ff',
        },
      ],
      counter: 0,
    } as unknown as SystemRefData;

    const bufferData = buildOrbitLinesBufferData(
      interstellarSystem.planets,
      '#555555',
      segmentsPerOrbit,
    );
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(bufferData.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(bufferData.colors, 4));
    geometry.setAttribute('lineDistance', new BufferAttribute(bufferData.lineDistances, 1));
    const setDrawRangeSpy = vi.spyOn(geometry, 'setDrawRange');

    renderHook(() =>
      useOrbitLinesEffects({ systemData: interstellarSystem, bufferData, geometry }),
    );

    // enter dormancy so the trajectory begins fading out
    const comet = interstellarSystem.planets[1];
    comet.isDormant = true;

    const perFrameDelta = (PLANETS_ORBIT_LINE_INTERSTELLAR_FADE_DURATION_SECONDS / 8) * 0.25;
    let previousAlpha = 1;
    let lastFadeDrawRange = -1;

    // run 20 ticks of 4 frames (each tick accumulates ~0.125 of fade duration)
    for (let tick = 0; tick < 6; tick++) {
      for (let frame = 0; frame < 4; frame++) {
        frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
      }
      const currentAlpha = bufferData.colors[midVertexColorAlphaIndex];
      expect(currentAlpha).toBeLessThan(previousAlpha);
      expect(currentAlpha).toBeGreaterThan(0);
      previousAlpha = currentAlpha;
      lastFadeDrawRange = setDrawRangeSpy.mock.calls.at(-1)?.[1] ?? -1;
      expect(lastFadeDrawRange).toBe(segmentsPerOrbit * 2);
    }

    // finish fading to zero
    for (let tick = 0; tick < 4; tick++) {
      for (let frame = 0; frame < 4; frame++) {
        frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
      }
    }
    expect(setDrawRangeSpy.mock.calls.at(-1)).toEqual([0, 0]);

    // idle dormant frames skip redundant rebuilds
    const callsAfterFadeOut = setDrawRangeSpy.mock.calls.length;
    for (let frame = 0; frame < 8; frame++) {
      frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    }
    expect(setDrawRangeSpy).toHaveBeenCalledTimes(callsAfterFadeOut);
  });

  it('should fade in interstellar Comet trajectory smoothly when a new pass begins', () => {
    const segmentsPerOrbit = 10;
    const midVertexColorAlphaIndex = (segmentsPerOrbit / 2) * 2 * 4 + 3;
    const interstellarSystem = {
      planets: [
        { isSun: true, position: new Vector3(0, 0, 0), semiMajorAxis: 0, semiMinorAxis: 0 },
        {
          id: 'ic1',
          isComet: true,
          isInterstellar: true,
          isDormant: true,
          position: new Vector3(0, 0, 0),
          semiMajorAxis: 200,
          semiMinorAxis: 223.6,
          focusOffset: 300,
          orbitRotation: 0,
          hyperbolicBound: 1.2,
          orbitVersion: 1,
          color: '#66f5ff',
        },
      ],
      counter: 0,
    } as unknown as SystemRefData;

    const bufferData = buildOrbitLinesBufferData(
      interstellarSystem.planets,
      '#555555',
      segmentsPerOrbit,
    );
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(bufferData.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(bufferData.colors, 4));
    geometry.setAttribute('lineDistance', new BufferAttribute(bufferData.lineDistances, 1));
    const setDrawRangeSpy = vi.spyOn(geometry, 'setDrawRange');

    renderHook(() =>
      useOrbitLinesEffects({ systemData: interstellarSystem, bufferData, geometry }),
    );

    // wake the Comet on a new hyperbolic pass
    const comet = interstellarSystem.planets[1];
    comet.isDormant = false;
    comet.orbitRotation = Math.PI / 3;
    comet.orbitVersion = 2;

    const perFrameDelta = (PLANETS_ORBIT_LINE_INTERSTELLAR_FADE_DURATION_SECONDS / 4) * 0.25;
    let previousAlpha = 0;

    for (let tick = 0; tick < 3; tick++) {
      for (let frame = 0; frame < 4; frame++) {
        frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
      }
      const currentAlpha = bufferData.colors[midVertexColorAlphaIndex];
      expect(currentAlpha).toBeGreaterThan(previousAlpha);
      expect(currentAlpha).toBeLessThan(1);
      // open endpoints must remain fully transparent throughout the fade-in
      expect(bufferData.colors[3]).toBe(0);
      expect(bufferData.colors[(segmentsPerOrbit * 2 - 1) * 4 + 3]).toBe(0);
      previousAlpha = currentAlpha;
    }

    // complete fade-in to full opacity
    for (let tick = 0; tick < 3; tick++) {
      for (let frame = 0; frame < 4; frame++) {
        frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
      }
    }
    expect(bufferData.colors[midVertexColorAlphaIndex]).toBe(1);
    expect(bufferData.colors[3]).toBe(0);
    expect(bufferData.colors[(segmentsPerOrbit * 2 - 1) * 4 + 3]).toBe(0);

    // steady active frames skip redundant rebuilds
    const callsAfterFadeIn = setDrawRangeSpy.mock.calls.length;
    for (let frame = 0; frame < 8; frame++) {
      frameCallback({} as unknown as FiberType.RootState, perFrameDelta);
    }
    expect(setDrawRangeSpy).toHaveBeenCalledTimes(callsAfterFadeIn);
  });
});
