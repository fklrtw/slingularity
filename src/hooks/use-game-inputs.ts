import type { RefObject } from 'react';
import { useEffect } from 'react';
import type { Mesh, Vector3 } from 'three';
import { sfx } from '../audio/sfx-proxy';
import type { CelestialBodyData } from '../entities/planet';
import type { SystemRefData } from '../entities/solar-system';
import { flushHighFrequencyTelemetry } from '../physics/telemetry-sync';
import { useGameStore } from '../store';

/**
 * Options for the global game input hook
 */
export interface UseGameInputsOptions {
  /** reference to the live Spaceship mesh used for distance calculations */
  spaceshipRef?: RefObject<Mesh | null>;
  /** reference to the live solar system body array */
  systemRef?: RefObject<SystemRefData>;
}

/**
 * Finds the index of the closest active planet to the Spaceship
 *
 * Prioritizes the currently orbited active planet so slingshot release always
 * targets the planet whose Atmosphere contains the Spaceship.
 * @param spaceshipPosition - current world position of the Spaceship
 * @param planets - array of celestial bodies in the solar system
 * @param totalPlanets - total number of regular planets (indices 1..totalPlanets)
 * @param annihilatedPlanets - set of already Annihilated body indices
 * @param orbitingPlanetIndex - index of the body currently being orbited, or null
 */
export function findClosestActivePlanetIndex(
  spaceshipPosition: Vector3 | null | undefined,
  planets: CelestialBodyData[] | null | undefined,
  totalPlanets: number,
  annihilatedPlanets: Set<number>,
  orbitingPlanetIndex: number | null,
): number | null {
  // prioritize the currently orbited active planet for reliable slingshot release
  if (
    orbitingPlanetIndex !== null &&
    orbitingPlanetIndex >= 1 &&
    orbitingPlanetIndex <= totalPlanets &&
    !annihilatedPlanets.has(orbitingPlanetIndex)
  ) {
    return orbitingPlanetIndex;
  }

  // fall back to the first active planet closest to the sun when live geometry is unavailable
  if (!spaceshipPosition || !planets) {
    for (let planetIndex = 1; planetIndex <= totalPlanets; planetIndex++) {
      if (!annihilatedPlanets.has(planetIndex)) {
        return planetIndex;
      }
    }
    return null;
  }

  let closestPlanetIndex: number | null = null;
  let closestDistanceSquared = Number.POSITIVE_INFINITY;
  const maxPlanetIndex = Math.min(totalPlanets, planets.length - 1);

  for (let planetIndex = 1; planetIndex <= maxPlanetIndex; planetIndex++) {
    if (annihilatedPlanets.has(planetIndex)) {
      continue;
    }
    const candidatePlanet = planets[planetIndex];
    // exclude the sun and Comets from laser targeting
    if (!candidatePlanet?.isPlanet) {
      continue;
    }
    const distanceSquared = spaceshipPosition.distanceToSquared(candidatePlanet.position);
    // strict less-than breaks ties in favor of the planet closer to the sun
    if (distanceSquared < closestDistanceSquared) {
      closestDistanceSquared = distanceSquared;
      closestPlanetIndex = planetIndex;
    }
  }

  return closestPlanetIndex;
}

/**
 * Custom hook to handle global game inputs (keyboard, mouse, touch)
 *
 * Centralizes input logic to keep components focused on rendering.
 * @param options - optional live scene references used to target the closest active planet
 */
export function useGameInputs(options: UseGameInputsOptions = {}) {
  const { spaceshipRef, systemRef } = options;
  const annihilateNextPlanet = useGameStore((s) => s.annihilateNextPlanet);
  const resetGame = useGameStore((s) => s.resetGame);
  const startGame = useGameStore((s) => s.startGame);
  const startNextLevel = useGameStore((s) => s.startNextLevel);
  const updateDemoPlayerSettings = useGameStore((s) => s.updateDemoPlayerSettings);

  useEffect(() => {
    /**
     * Unified handler for all primary game actions
     */
    const handleAction = (event: KeyboardEvent | MouseEvent | TouchEvent) => {
      // Access fresh state values to avoid stale closures
      const {
        settingsMenuOpen,
        privacyMenuOpen,
        creditsMenuOpen,
        gameStarted,
        gameOver,
        levelFinished,
        settings,
        totalPlanets,
        annihilatedPlanets,
        orbitingPlanetIndex,
      } = useGameStore.getState();

      if (settingsMenuOpen || privacyMenuOpen || creditsMenuOpen) {
        return;
      }

      const isKeyboard = event instanceof KeyboardEvent;
      const target = event.target as HTMLElement;

      // Ignore actions originating from the HUD or interactive elements
      if (
        !isKeyboard &&
        target instanceof Element &&
        (target.closest('.hud-common') ||
          target.closest('button') ||
          target.closest('input') ||
          target.closest('select') ||
          target.closest('.settings-panel') ||
          target.closest('.start-screen-overlay'))
      ) {
        return;
      }

      // Initialize audio context on any user interaction if audio is enabled
      if (settings.sfxEnabled || settings.musicEnabled) {
        sfx.init();
      }

      // Handle Reset key
      if (isKeyboard && event.code === 'KeyR') {
        if (settings.sfxEnabled) {
          sfx.playRestart();
        }
        if (settings.demoPlayer.enabled) {
          updateDemoPlayerSettings({ enabled: false });
        }
        resetGame();
        return;
      }

      // Filter for primary triggers
      const isSpace = isKeyboard && event.code === 'Space';
      const isMouse = event instanceof MouseEvent;
      const isTouch = event instanceof TouchEvent;

      if (!isSpace && !isMouse && !isTouch) {
        return;
      }

      // Prevent default for gameplay keys/touches
      if (isSpace || isTouch) {
        event.preventDefault();
      }

      if (!gameStarted && !gameOver) {
        if (settings.sfxEnabled) {
          sfx.playStartMission();
        }
        updateDemoPlayerSettings({ enabled: false });
        startGame();
        return;
      }

      if (!gameStarted) {
        return;
      }

      // clicking or pressing Space while Demo Mode is active stops the demo and starts a fresh real game
      if (settings.demoPlayer.enabled) {
        if (settings.sfxEnabled) {
          sfx.playStartMission();
        }
        updateDemoPlayerSettings({ enabled: false });
        resetGame(false);
        return;
      }

      if (gameOver) {
        if (settings.sfxEnabled) {
          sfx.playRestart();
        }
        resetGame();
        return;
      }

      if (levelFinished) {
        startNextLevel();
        return;
      }

      // Gameplay action: target the closest active planet when live refs are provided
      if (spaceshipRef && systemRef) {
        const closestPlanetIndex = findClosestActivePlanetIndex(
          spaceshipRef.current?.position,
          systemRef.current?.planets,
          totalPlanets,
          annihilatedPlanets,
          orbitingPlanetIndex,
        );
        if (closestPlanetIndex !== null) {
          if (systemRef.current) {
            flushHighFrequencyTelemetry(systemRef.current, useGameStore.getState());
          }
          annihilateNextPlanet(closestPlanetIndex);
        }
        return;
      }

      if (systemRef?.current) {
        flushHighFrequencyTelemetry(systemRef.current, useGameStore.getState());
      }
      annihilateNextPlanet();
    };

    window.addEventListener('keydown', handleAction);
    window.addEventListener('mousedown', handleAction);
    window.addEventListener('touchstart', handleAction, { passive: false });

    return () => {
      window.removeEventListener('keydown', handleAction);
      window.removeEventListener('mousedown', handleAction);
      window.removeEventListener('touchstart', handleAction);
    };
  }, [
    annihilateNextPlanet,
    resetGame,
    startGame,
    startNextLevel,
    updateDemoPlayerSettings,
    spaceshipRef,
    systemRef,
  ]);
}
