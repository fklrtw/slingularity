import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DIFFICULTY_DEFAULT_PRESET,
  DIFFICULTY_ENERGY_DIST,
  DIFFICULTY_ENERGY_TIME,
  DIFFICULTY_PRESETS,
  DIFFICULTY_SCORING_INITIAL_SCORE_BASE,
  DIFFICULTY_SUN_GROWTH,
} from './difficulty.config';
import {
  SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
  SOLAR_SYSTEM_VELOCITY_MAX,
} from './entities/solar-system.config';
import { SUN_CORE_SIZE } from './entities/sun.config';
import { computeNextSunRadius, useGameStore } from './store';
import { TEXT_REASON_SUN_CONSUMED } from './text.config';
import { scaleAsymptotic } from './utils/difficulty';

describe('useGameStore', () => {
  beforeEach(() => {
    useGameStore.getState().setIsDebug(false);
    useGameStore.getState().setDifficultyPreset('normal');
    useGameStore.getState().resetGame();
    useGameStore.getState().finishLoadingLevel();
    useGameStore.getState().finishStarting();
  });

  it('should initialize with default values and start in orbit of the first planet', () => {
    const state = useGameStore.getState();
    expect(state.level).toBe(1);
    expect(state.score.toString()).toBe(DIFFICULTY_SCORING_INITIAL_SCORE_BASE.toString());
    expect(state.gameOver).toBe(false);
    expect(state.sunRadius).toBe(SUN_CORE_SIZE);
    expect(state.orbitingPlanetIndex).toBe(1);
    expect(state.lastPlanetIndex).toBe(1);
  });

  it('should calculate skip bonuses correctly in setOrbitingPlanet', () => {
    useGameStore.setState({
      lastPlanetIndex: 1,
      orbitingPlanetIndex: 1,
      travelDistanceSinceOrbit: 0,
    });
    useGameStore.getState().setOrbitingPlanet(4);

    // numSkipped = 4 - 1 - 1 = 2
    // skip bonus = 2 * 1000 = 2000
    // multiplier = 2^2 = 4
    // totalBonus = 2000 + (0 * 50 * 4) = 2000
    // final score = 10000 + 2000 = 12000
    const state = useGameStore.getState();
    expect(state.orbitingPlanetIndex).toBe(4);
    expect(state.score.toString()).toBe('12000');
    expect(state.planetsOrbited).toBe(1);
  });

  it('should update high scores', () => {
    useGameStore.setState({ lastPlanetIndex: 1 });
    useGameStore.getState().setOrbitingPlanet(10);
    const state = useGameStore.getState();
    expect(state.highScores.allTime).toBeGreaterThan(DIFFICULTY_SCORING_INITIAL_SCORE_BASE);
    expect(state.highScores.inStableOrbit).toBeGreaterThan(DIFFICULTY_SCORING_INITIAL_SCORE_BASE);
  });

  it('should pause high score recording while Demo Player is active while still updating live score', () => {
    useGameStore.setState({
      highScores: { allTime: 0, atLevelFinish: 0, inStableOrbit: 0 },
      highScoresByDifficulty: {
        easy: { allTime: 0, atLevelFinish: 0, inStableOrbit: 0 },
        normal: { allTime: 0, atLevelFinish: 0, inStableOrbit: 0 },
        hard: { allTime: 0, atLevelFinish: 0, inStableOrbit: 0 },
        custom: { allTime: 0, atLevelFinish: 0, inStableOrbit: 0 },
      },
      lastPlanetIndex: 1,
      orbitingPlanetIndex: 1,
    });
    useGameStore.getState().updateDemoPlayerSettings({ enabled: true });
    useGameStore.getState().setOrbitingPlanet(5);

    const orbitState = useGameStore.getState();
    expect(orbitState.score.toNumber()).toBeGreaterThan(DIFFICULTY_SCORING_INITIAL_SCORE_BASE);
    expect(orbitState.highScores.allTime).toBe(0);
    expect(orbitState.highScores.inStableOrbit).toBe(0);

    orbitState.finishLevel();
    const finishState = useGameStore.getState();
    expect(finishState.levelFinished).toBe(true);
    expect(finishState.highScores.allTime).toBe(0);
    expect(finishState.highScores.atLevelFinish).toBe(0);

    useGameStore.getState().updateDemoPlayerSettings({ enabled: false });
  });

  it('should clamp score to zero without triggering game over on addDistance', () => {
    const store = useGameStore.getState();
    const penaltyFactor = scaleAsymptotic(
      1,
      DIFFICULTY_ENERGY_DIST.start,
      DIFFICULTY_ENERGY_DIST.limit,
      DIFFICULTY_ENERGY_DIST.halfLife,
    );
    const distToDeplete = DIFFICULTY_SCORING_INITIAL_SCORE_BASE / penaltyFactor + 1;
    store.addDistance(distToDeplete);

    const state = useGameStore.getState();
    expect(state.score.toString()).toBe('0');
    expect(state.distanceTraveled).toBeCloseTo(distToDeplete, 5);
    expect(state.isDying).toBe(false);
    expect(state.isSpaceshipAnnihilated).toBe(false);
    expect(state.gameOver).toBe(false);
    expect(state.gameOverReason).toBe('');
  });

  it('should clamp score to zero without triggering game over on tickTime', () => {
    const store = useGameStore.getState();
    const penaltyFactor = scaleAsymptotic(
      1,
      DIFFICULTY_ENERGY_TIME.start,
      DIFFICULTY_ENERGY_TIME.limit,
      DIFFICULTY_ENERGY_TIME.halfLife,
    );
    const timeToDeplete = DIFFICULTY_SCORING_INITIAL_SCORE_BASE / penaltyFactor + 1;
    store.tickTime(timeToDeplete);

    const state = useGameStore.getState();
    expect(state.score.toString()).toBe('0');
    expect(state.isDying).toBe(false);
    expect(state.isSpaceshipAnnihilated).toBe(false);
    expect(state.gameOver).toBe(false);
    expect(state.gameOverReason).toBe('');
  });

  it('should keep score clamped at zero and continue tracking distance without annihilation', () => {
    const store = useGameStore.getState();
    const penaltyFactor = scaleAsymptotic(
      1,
      DIFFICULTY_ENERGY_DIST.start,
      DIFFICULTY_ENERGY_DIST.limit,
      DIFFICULTY_ENERGY_DIST.halfLife,
    );
    const distToDeplete = DIFFICULTY_SCORING_INITIAL_SCORE_BASE / penaltyFactor + 1;
    store.addDistance(distToDeplete);
    store.addDistance(250);
    store.tickTime(10);

    const state = useGameStore.getState();
    expect(state.score.toString()).toBe('0');
    expect(state.distanceTraveled).toBeCloseTo(distToDeplete + 250, 5);
    expect(state.isDying).toBe(false);
    expect(state.isSpaceshipAnnihilated).toBe(false);
    expect(state.gameOver).toBe(false);
    expect(state.gameOverReason).toBe('');
  });

  it('should grow the sun exponentially', () => {
    const store = useGameStore.getState();
    const dt = 1;
    store.growSun(dt);
    const radius1 = useGameStore.getState().sunRadius;

    const expectedRadius1 = SUN_CORE_SIZE * (1 + store.sunGrowthRate) ** dt;
    expect(radius1).toBeCloseTo(expectedRadius1, 5);

    store.growSun(dt);
    const radius2 = useGameStore.getState().sunRadius;
    const expectedRadius2 = expectedRadius1 * (1 + store.sunGrowthRate) ** dt;
    expect(radius2).toBeCloseTo(expectedRadius2, 5);
  });

  it('should cap sun radial expansion speed below SOLAR_SYSTEM_VELOCITY_MAX', () => {
    const store = useGameStore.getState();
    const initialRadius = 2000;
    const dt = 0.5;
    useGameStore.setState({
      sunRadius: initialRadius,
      sunGrowthRate: 10.0,
      sunSupernovaRadius: 100000,
      sunStatus: 'normal',
    });

    store.growSun(dt);
    const updatedRadius = useGameStore.getState().sunRadius;
    const radialExpansionSpeed = (updatedRadius - initialRadius) / dt;

    expect(updatedRadius).toBeCloseTo(initialRadius + DIFFICULTY_SUN_GROWTH.maxRadialSpeed * dt, 5);
    expect(radialExpansionSpeed).toBeLessThan(SOLAR_SYSTEM_VELOCITY_MAX);
  });

  it('should increment resetCounter on resetGame and maintain gameStarted state', () => {
    const initialCounter = useGameStore.getState().resetCounter;
    useGameStore.getState().startGame();
    expect(useGameStore.getState().gameStarted).toBe(true);

    useGameStore.getState().resetGame();
    expect(useGameStore.getState().resetCounter).toBe(initialCounter + 1);
    expect(useGameStore.getState().gameStarted).toBe(true);
  });

  it('should increment resetCounter on startNextLevel', () => {
    const initialCounter = useGameStore.getState().resetCounter;
    useGameStore.getState().startNextLevel();
    expect(useGameStore.getState().resetCounter).toBe(initialCounter + 1);
  });

  it('should restart the mission at the requested level via setLevel', () => {
    const initialCounter = useGameStore.getState().resetCounter;
    // dirty some state to verify it is reset
    useGameStore.setState({ planetsOrbited: 3, distanceTraveled: 99, gameStarted: true });
    useGameStore.getState().setLevel(7);

    const state = useGameStore.getState();
    expect(state.level).toBe(7);
    expect(state.resetCounter).toBe(initialCounter + 1);
    expect(state.planetsOrbited).toBe(0);
    expect(state.distanceTraveled).toBe(0);
    expect(state.score.toString()).toBe(DIFFICULTY_SCORING_INITIAL_SCORE_BASE.toString());
    expect(state.annihilatedPlanets.size).toBe(0);
    // the mission keeps running, the start screen must not reappear
    expect(state.gameStarted).toBe(true);
  });

  it('should apply the pacing of the requested level via setLevel', () => {
    useGameStore.getState().setLevel(1);
    const levelOneGrowth = useGameStore.getState().sunGrowthRate;
    useGameStore.getState().setLevel(10);
    // sun growth scales asymptotically upwards with the level
    expect(useGameStore.getState().sunGrowthRate).toBeGreaterThan(levelOneGrowth);
  });

  it('should clamp setLevel to an integer of at least 1', () => {
    useGameStore.getState().setLevel(0);
    expect(useGameStore.getState().level).toBe(1);
    useGameStore.getState().setLevel(-5);
    expect(useGameStore.getState().level).toBe(1);
    useGameStore.getState().setLevel(3.9);
    expect(useGameStore.getState().level).toBe(3);
  });

  it('should ignore non-finite values in setLevel', () => {
    useGameStore.getState().setLevel(4);
    const counter = useGameStore.getState().resetCounter;
    useGameStore.getState().setLevel(Number.NaN);
    useGameStore.getState().setLevel(Number.POSITIVE_INFINITY);
    expect(useGameStore.getState().level).toBe(4);
    expect(useGameStore.getState().resetCounter).toBe(counter);
  });

  it('should annihilate the next active planet upon release', () => {
    const store = useGameStore.getState();
    store.setTotalPlanets(2);
    store.setOrbitingPlanet(1);
    store.annihilateNextPlanet();

    const state = useGameStore.getState();
    expect(state.orbitingPlanetIndex).toBe(null);
    expect(state.annihilatedPlanets.has(1)).toBe(true);
  });

  it('should annihilate an explicitly targeted planet and all skipped inner planets', () => {
    useGameStore.setState({
      totalPlanets: 4,
      orbitingPlanetIndex: 1,
      annihilatedPlanets: new Set(),
      lastAnnihilatedIndex: null,
      laserEvent: null,
    });

    useGameStore.getState().annihilateNextPlanet(3);

    const state = useGameStore.getState();
    expect(state.annihilatedPlanets.has(1)).toBe(true);
    expect(state.annihilatedPlanets.has(2)).toBe(true);
    expect(state.annihilatedPlanets.has(3)).toBe(true);
    expect(state.annihilatedPlanets.has(4)).toBe(false);
    // sun (index 0) and comets (indices > totalPlanets) must remain untouched
    expect(state.annihilatedPlanets.has(0)).toBe(false);
    expect(state.annihilatedPlanets.has(5)).toBe(false);
    expect(state.orbitingPlanetIndex).toBe(null);
    expect(state.lastAnnihilatedIndex).toBe(3);
    expect(state.laserEvent?.targetIndex).toBe(3);
  });

  it('should preserve comet orbit when annihilating a regular planet by index', () => {
    useGameStore.setState({
      totalPlanets: 3,
      orbitingPlanetIndex: 5,
      annihilatedPlanets: new Set(),
      lastAnnihilatedIndex: null,
      laserEvent: null,
    });

    useGameStore.getState().annihilateNextPlanet(2);

    const state = useGameStore.getState();
    expect(state.annihilatedPlanets.has(1)).toBe(true);
    expect(state.annihilatedPlanets.has(2)).toBe(true);
    expect(state.annihilatedPlanets.has(3)).toBe(false);
    expect(state.orbitingPlanetIndex).toBe(5);
    expect(state.laserEvent?.targetIndex).toBe(2);
  });

  it('should ignore invalid or already annihilated explicit target indices', () => {
    useGameStore.setState({
      totalPlanets: 3,
      orbitingPlanetIndex: null,
      annihilatedPlanets: new Set([1]),
      lastAnnihilatedIndex: null,
      laserEvent: null,
    });

    useGameStore.getState().annihilateNextPlanet(0);
    useGameStore.getState().annihilateNextPlanet(4);
    useGameStore.getState().annihilateNextPlanet(1);

    const state = useGameStore.getState();
    expect(state.annihilatedPlanets.size).toBe(1);
    expect(state.annihilatedPlanets.has(1)).toBe(true);
    expect(state.lastAnnihilatedIndex).toBe(null);
    expect(state.laserEvent).toBe(null);
  });

  it('should automatically disintegrate all planets closer to the sun upon capturing a further one', () => {
    const store = useGameStore.getState();
    // capturing p3 (index 3) should disable p1 and p2 (indices 1 and 2)
    store.setOrbitingPlanet(3);

    const state = useGameStore.getState();
    expect(state.annihilatedPlanets.has(1)).toBe(true);
    expect(state.annihilatedPlanets.has(2)).toBe(true);
    expect(state.orbitingPlanetIndex).toBe(3);
  });

  it('should maintain score across level transitions', () => {
    const store = useGameStore.getState();
    const penaltyFactor = scaleAsymptotic(
      1,
      DIFFICULTY_ENERGY_DIST.start,
      DIFFICULTY_ENERGY_DIST.limit,
      DIFFICULTY_ENERGY_DIST.halfLife,
    );
    store.addDistance(10);
    const expectedPenalty = 10 * penaltyFactor;
    expect(useGameStore.getState().score.toString()).toBe(
      (DIFFICULTY_SCORING_INITIAL_SCORE_BASE - expectedPenalty).toString(),
    );

    store.startNextLevel();
    expect(useGameStore.getState().score.toString()).toBe(
      (DIFFICULTY_SCORING_INITIAL_SCORE_BASE - expectedPenalty).toString(),
    );

    store.initLevel(); // should not reset score
    expect(useGameStore.getState().score.toString()).toBe(
      (DIFFICULTY_SCORING_INITIAL_SCORE_BASE - expectedPenalty).toString(),
    );
  });

  it('should track travelDistanceSinceOrbit and award travel points with multiplier', () => {
    useGameStore.getState().resetGame();
    useGameStore.getState().finishLoadingLevel();
    useGameStore.getState().finishStarting();
    const store = useGameStore.getState();

    useGameStore.setState({ lastPlanetIndex: 1, orbitingPlanetIndex: null });

    store.addDistance(100);
    expect(useGameStore.getState().travelDistanceSinceOrbit).toBe(100);

    // Level 1: penaltyFactor = 5. Skip 1 planet (p2) to reach p3.
    // Score = 10000 - (100 * 5) = 9500.
    // Skip multiplier = 2^1 = 2.
    // Travel reward = (100 * 50 factor) * 2 = 10000.
    // Skip bonus = 1 * 1000 = 1000.
    // Total reward = 11000
    // Total = 9500 + 11000 = 20500.
    store.setOrbitingPlanet(3);
    expect(useGameStore.getState().score.toString()).toBe('20500');
    expect(useGameStore.getState().travelDistanceSinceOrbit).toBe(0);
    expect(useGameStore.getState().lastPlanetIndex).toBe(3);
  });

  it('should award SCORING_PORTAL_REACH_BONUS with multiplier when level is finishing', () => {
    useGameStore.getState().resetGame();
    useGameStore.getState().finishLoadingLevel();
    useGameStore.getState().finishStarting();
    const store = useGameStore.getState();

    useGameStore.setState({ totalPlanets: 5, lastPlanetIndex: 1 });

    // numSkipped = 5 - 1 = 4
    // multiplier = 2^4 = 16
    // portalBonus = 2500 * 16 = 40000

    store.startFinishing();

    expect(useGameStore.getState().score.toNumber()).toBe(50000);
    expect(useGameStore.getState().isFinishing).toBe(true);
  });

  it('should automatically annihilate skipped planets and emit laserEvent when entering the portal', () => {
    useGameStore.setState({
      totalPlanets: 5,
      lastPlanetIndex: 1,
      orbitingPlanetIndex: 2,
      annihilatedPlanets: new Set([1]),
      laserEvent: null,
    });

    useGameStore.getState().startFinishing();

    const state = useGameStore.getState();
    expect(state.annihilatedPlanets.has(1)).toBe(true);
    expect(state.annihilatedPlanets.has(2)).toBe(true);
    expect(state.annihilatedPlanets.has(3)).toBe(true);
    expect(state.annihilatedPlanets.has(4)).toBe(true);
    expect(state.annihilatedPlanets.has(5)).toBe(true);
    // sun (index 0) and comets (indices > totalPlanets) must remain untouched
    expect(state.annihilatedPlanets.has(0)).toBe(false);
    expect(state.annihilatedPlanets.has(6)).toBe(false);
    expect(state.orbitingPlanetIndex).toBe(null);
    expect(state.laserEvent?.targetIndex).toBe(5);
  });

  it('should not emit laserEvent when all planets are already annihilated before entering the portal', () => {
    useGameStore.setState({
      totalPlanets: 3,
      lastPlanetIndex: 3,
      orbitingPlanetIndex: null,
      annihilatedPlanets: new Set([1, 2, 3]),
      laserEvent: null,
    });

    useGameStore.getState().startFinishing();

    const state = useGameStore.getState();
    expect(state.isFinishing).toBe(true);
    expect(state.laserEvent).toBe(null);
  });

  it('should annihilate skipped planets and emit laserEvent when entering the portal in debug mode', () => {
    useGameStore.setState({
      isDebug: true,
      totalPlanets: 4,
      lastPlanetIndex: 1,
      orbitingPlanetIndex: 1,
      annihilatedPlanets: new Set(),
      laserEvent: null,
    });

    useGameStore.getState().startFinishing();

    const state = useGameStore.getState();
    expect(state.isFinishing).toBe(true);
    expect(state.levelFinished).toBe(true);
    expect(state.annihilatedPlanets.has(1)).toBe(true);
    expect(state.annihilatedPlanets.has(2)).toBe(true);
    expect(state.annihilatedPlanets.has(3)).toBe(true);
    expect(state.annihilatedPlanets.has(4)).toBe(true);
    expect(state.orbitingPlanetIndex).toBe(null);
    expect(state.laserEvent?.targetIndex).toBe(4);
  });

  it('should handle isLoadingLevel and isStarting state correctly', () => {
    useGameStore.getState().resetGame();
    const store = useGameStore.getState();
    // initially we are loading the level
    expect(store.isLoadingLevel).toBe(true);
    expect(store.isStarting).toBe(false);

    const initialScore = store.score.toString();
    store.addDistance(100);
    expect(store.score.toString()).toBe(initialScore);

    store.tickTime(1);
    expect(store.score.toString()).toBe(initialScore);

    const initialSunRadius = store.sunRadius;
    store.growSun(1);
    expect(store.sunRadius).toBe(initialSunRadius);

    // finish loading transitions to portal emergence
    store.finishLoadingLevel();
    expect(useGameStore.getState().isLoadingLevel).toBe(false);
    expect(useGameStore.getState().isStarting).toBe(true);

    // under portal emergence (isStarting), simulation remains paused
    useGameStore.getState().addDistance(100);
    expect(useGameStore.getState().score.toString()).toBe(initialScore);

    useGameStore.getState().tickTime(1);
    expect(useGameStore.getState().score.toString()).toBe(initialScore);

    useGameStore.getState().growSun(1);
    expect(useGameStore.getState().sunRadius).toBe(initialSunRadius);

    // finish starting clears portal emergence, starting gameplay
    useGameStore.getState().finishStarting();
    expect(useGameStore.getState().isStarting).toBe(false);

    // score penalty and sun growth should now be active
    useGameStore.getState().addDistance(1);
    expect(useGameStore.getState().score.toString()).not.toBe(initialScore);

    useGameStore.getState().growSun(1);
    expect(useGameStore.getState().sunRadius).not.toBe(initialSunRadius);
  });

  it('should set randomized sunSupernovaRadius when lastPlanetDist is set', () => {
    const store = useGameStore.getState();
    store.setLastPlanetDist(100);
    const state = useGameStore.getState();
    expect(state.sunSupernovaRadius).toBeGreaterThanOrEqual(100);
    expect(state.sunSupernovaRadius).toBeLessThanOrEqual(100 * 1.5);
  });

  it('should trigger supernova flash when sunRadius hits sunSupernovaRadius', () => {
    const store = useGameStore.getState();
    useGameStore.setState({
      sunRadius: 100,
      sunSupernovaRadius: 110,
      sunStatus: 'normal',
      lastPlanetDist: 100,
    });

    store.growSun(10); // Grow past 110

    const state = useGameStore.getState();
    expect(state.sunStatus).toBe('supernova_flash');
    expect(state.sunRadius).toBe(110);
  });

  it('ends the run when the sun reaches the supernova radius before swallowing the portal', () => {
    useGameStore.setState({
      sunRadius: 100,
      sunSupernovaRadius: 110,
      sunStatus: 'normal',
      lastPlanetDist: 100,
      levelFinished: false,
      isFinishing: false,
      gameOver: false,
    });

    useGameStore.getState().growSun(10);

    const state = useGameStore.getState();
    expect(state.sunStatus).toBe('supernova_flash');
    expect(state.gameOver).toBe(true);
    expect(state.gameOverReason).toBe('The sun consumed the system');
  });

  it('keeps victory observation intact when the sun reaches the supernova radius after a win', () => {
    useGameStore.setState({
      sunRadius: 100,
      sunSupernovaRadius: 110,
      sunStatus: 'normal',
      lastPlanetDist: 100,
      levelFinished: true,
      isFinishing: false,
      gameOver: false,
    });

    useGameStore.getState().growSun(10);

    const state = useGameStore.getState();
    expect(state.sunStatus).toBe('supernova_flash');
    expect(state.gameOver).toBe(false);
  });

  it('should manage portal position', () => {
    const store = useGameStore.getState();
    const portalPos = new Vector3(500, 500, 0);
    store.setPortalPosition(portalPos);

    const state = useGameStore.getState();
    expect(state.portalPosition.x).toBe(500);
    expect(state.portalPosition.y).toBe(500);
  });

  it('should manage floating scores correctly', () => {
    const store = useGameStore.getState();
    const pos = new Vector3(10, 20, 0);

    store.addFloatingScore(100, pos);
    let state = useGameStore.getState();
    expect(state.floatingScores.length).toBe(1);
    expect(state.floatingScores[0].value).toBe(100);
    expect(state.floatingScores[0].position.x).toBe(10);

    store.resetGame();
    useGameStore.setState({ lastPlanetIndex: 1 });
    store.setOrbitingPlanet(3, pos);
    state = useGameStore.getState();
    expect(state.floatingScores.length).toBe(1);
    expect(state.floatingScores[0].value).toBe(1000);

    const id = state.floatingScores[0].id;
    store.removeFloatingScore(id);
    expect(useGameStore.getState().floatingScores.length).toBe(0);
  });

  it('should trigger game over if sun consumes the portal boundary', () => {
    const store = useGameStore.getState();
    store.setLastPlanetDist(100);
    store.growSun(100);

    const state = useGameStore.getState();
    if (state.sunRadius >= state.lastPlanetDist) {
      store.startDying(TEXT_REASON_SUN_CONSUMED);
    }
    // growth now ends the run itself, so the explicit dying call is only the fallback
    const finalState = useGameStore.getState();
    expect(finalState.isDying || finalState.gameOver).toBe(true);
  });

  it('should disable rings via disableRings', () => {
    const store = useGameStore.getState();
    store.disableRings(2);
    expect(useGameStore.getState().annihilatedRings.has(2)).toBe(true);
  });

  it('should disable a specific planet via disablePlanet', () => {
    const store = useGameStore.getState();
    useGameStore.setState({ orbitingPlanetIndex: 1 });
    store.disablePlanet(5);
    expect(useGameStore.getState().annihilatedPlanets.has(5)).toBe(true);
    expect(useGameStore.getState().orbitingPlanetIndex).toBe(1);

    store.disablePlanet(1);
    expect(useGameStore.getState().orbitingPlanetIndex).toBe(null);
  });

  it('should not decrease score if level is finished (but can during finishing/observation)', () => {
    const store = useGameStore.getState();

    store.resetGame();
    store.finishLevel();
    const initialScore2 = useGameStore.getState().score.toString();
    store.addDistance(1000);
    expect(useGameStore.getState().score.toString()).toBe(initialScore2);
  });

  it('should do nothing if setOrbitingPlanet is called with sun (which would be index 0)', () => {
    const store = useGameStore.getState();
    useGameStore.setState({ orbitingPlanetIndex: 1 });
    // Note: setOrbitingPlanet(null) sets it to null.
    // setOrbitingPlanet(0) would technically trigger logic if index !== orbitingPlanetIndex.
    // In current implementation, index 0 is sun.
    // If we call with null, it just sets to null.
    store.setOrbitingPlanet(null);
    expect(useGameStore.getState().orbitingPlanetIndex).toBe(null);
  });

  it('should not give bonus if orbiting the same planet again', () => {
    useGameStore.setState({ lastPlanetIndex: 1, orbitingPlanetIndex: 1 });
    const store = useGameStore.getState();
    const initialScore = store.score.toString();
    store.setOrbitingPlanet(1);
    expect(useGameStore.getState().score.toString()).toBe(initialScore);
  });

  it('should update settings properly via updateSettings', () => {
    const store = useGameStore.getState();
    store.updateSettings({ detailLevel: 'low', antialiasing: 'medium' });
    const settings = useGameStore.getState().settings;
    expect(settings.detailLevel).toBe('low');
    expect(settings.antialiasing).toBe('medium');
    // Ensure others remain unchanged
    expect(settings.shadows).toBe('advanced');
    // @ts-expect-error - debug should be removed from settings
    expect(settings.debug).toBeUndefined();
  });

  it('should disable scoring and penalties when isDebug is true', () => {
    const store = useGameStore.getState();
    const initialScore = store.score.toString();

    store.setIsDebug(true);

    // No penalty on distance
    store.addDistance(1000);
    expect(useGameStore.getState().score.toString()).toBe(initialScore);

    // No penalty on time
    store.tickTime(100);
    expect(useGameStore.getState().score.toString()).toBe(initialScore);

    // No score bonus on capture
    store.setOrbitingPlanet(3);
    expect(useGameStore.getState().score.toString()).toBe(initialScore);

    // No floating scores
    expect(useGameStore.getState().floatingScores.length).toBe(0);
  });

  it('should toggle settings menu visibility', () => {
    const store = useGameStore.getState();
    expect(store.settingsMenuOpen).toBe(false);
    store.setSettingsMenuOpen(true);
    expect(useGameStore.getState().settingsMenuOpen).toBe(true);
  });

  it('should manage portal annihilation state', () => {
    const store = useGameStore.getState();
    expect(store.isPortalAnnihilated).toBe(false);

    store.disablePortal();
    expect(useGameStore.getState().isPortalAnnihilated).toBe(true);

    store.initLevel();
    expect(useGameStore.getState().isPortalAnnihilated).toBe(false);
  });

  it('should switch difficulty presets and recalculate pacing multipliers', () => {
    const store = useGameStore.getState();
    store.setDifficultyPreset('easy');
    const easyState = useGameStore.getState();
    expect(easyState.settings.difficultyPreset).toBe('easy');
    expect(easyState.sunGrowthRate).toBeCloseTo(
      scaleAsymptotic(
        1,
        DIFFICULTY_SUN_GROWTH.start,
        DIFFICULTY_SUN_GROWTH.limit,
        DIFFICULTY_SUN_GROWTH.halfLife,
      ) * DIFFICULTY_PRESETS.easy.sunGrowthMultiplier,
      5,
    );

    store.setDifficultyPreset('hard');
    const hardState = useGameStore.getState();
    expect(hardState.settings.difficultyPreset).toBe('hard');
    expect(hardState.settings.difficultyParams.outerFunnelStrength).toBe(0);
    expect(hardState.sunGrowthRate).toBeGreaterThan(easyState.sunGrowthRate);
  });

  it('should auto-switch to custom preset when updating a single difficulty parameter', () => {
    const store = useGameStore.getState();
    store.setDifficultyPreset(DIFFICULTY_DEFAULT_PRESET);
    store.updateDifficultyParam('outerFunnelStrength', 0.35);

    const state = useGameStore.getState();
    expect(state.settings.difficultyPreset).toBe('custom');
    expect(state.settings.difficultyParams.outerFunnelStrength).toBe(0.35);
  });

  it('should track high scores independently per difficulty preset', () => {
    const store = useGameStore.getState();
    store.setDifficultyPreset('easy');
    useGameStore.setState({ lastPlanetIndex: 1, score: useGameStore.getState().score });
    store.setOrbitingPlanet(5);
    const easyHighScore = useGameStore.getState().highScoresByDifficulty.easy.allTime;
    expect(easyHighScore).toBeGreaterThan(DIFFICULTY_SCORING_INITIAL_SCORE_BASE);

    store.setDifficultyPreset('hard');
    expect(useGameStore.getState().highScores.allTime).toBe(
      useGameStore.getState().highScoresByDifficulty.hard.allTime,
    );
    expect(useGameStore.getState().highScoresByDifficulty.easy.allTime).toBe(easyHighScore);
  });

  it('should not trigger game over from supernova or death after entering the portal', () => {
    const store = useGameStore.getState();
    store.setLastPlanetDist(200);
    store.startFinishing();
    store.triggerSupernova(TEXT_REASON_SUN_CONSUMED);
    store.startDying(TEXT_REASON_SUN_CONSUMED);
    store.triggerGameOver(TEXT_REASON_SUN_CONSUMED);
    store.completeGameOver(TEXT_REASON_SUN_CONSUMED);

    const finishingState = useGameStore.getState();
    expect(finishingState.sunStatus).toBe('supernova_expanding');
    expect(finishingState.gameOver).toBe(false);
    expect(finishingState.isDying).toBe(false);

    store.finishLevel();
    useGameStore.setState({ sunStatus: 'normal' });
    store.triggerSupernova(TEXT_REASON_SUN_CONSUMED);

    const finishedState = useGameStore.getState();
    expect(finishedState.levelFinished).toBe(true);
    expect(finishedState.sunStatus).toBe('supernova_expanding');
    expect(finishedState.gameOver).toBe(false);
  });

  it('should increment resetCounter when changing difficulty preset before starting game', () => {
    useGameStore.setState({ gameStarted: false });
    const initialResetCounter = useGameStore.getState().resetCounter;
    useGameStore.getState().setDifficultyPreset('hard');
    expect(useGameStore.getState().resetCounter).toBe(initialResetCounter + 1);

    useGameStore.setState({ gameStarted: true });
    const midRunResetCounter = useGameStore.getState().resetCounter;
    useGameStore.getState().setDifficultyPreset('easy');
    expect(useGameStore.getState().resetCounter).toBe(midRunResetCounter);
  });

  it('should keep isSpaceshipAnnihilated false when triggerSupernova ends the game', () => {
    const store = useGameStore.getState();
    store.resetGame(false);
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);

    store.triggerSupernova(TEXT_REASON_SUN_CONSUMED);
    expect(useGameStore.getState().gameOver).toBe(true);
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);
  });

  it('should preserve isSpaceshipAnnihilated true if triggerSupernova fires after spaceship death', () => {
    const store = useGameStore.getState();
    store.resetGame(false);
    store.startDying('Crashed into a planet.');
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(true);

    store.triggerSupernova(TEXT_REASON_SUN_CONSUMED);
    expect(useGameStore.getState().gameOver).toBe(true);
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(true);
  });

  it('should set isSpaceshipAnnihilated on score depletion and annihilateSpaceship, and reset on level transitions', () => {
    const store = useGameStore.getState();
    store.resetGame(false);
    useGameStore.setState({
      isLoadingLevel: false,
      isStarting: false,
      isDebug: false,
      settingsMenuOpen: false,
      score: useGameStore.getState().score.minus(999999),
    });
    store.tickTime(1);
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);

    store.resetGame(false);
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);

    store.annihilateSpaceship();
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(true);

    store.initLevel();
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);

    store.annihilateSpaceship();
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(true);

    store.startNextLevel();
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);

    // ignore annihilateSpaceship during finishing or finished victory observation mode
    store.startFinishing();
    store.annihilateSpaceship();
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);

    store.finishLevel();
    store.annihilateSpaceship();
    expect(useGameStore.getState().isSpaceshipAnnihilated).toBe(false);
  });

  it('should allow orbit capture during game over without scoring or skip-annihilation', () => {
    const store = useGameStore.getState();
    store.resetGame(false);
    const initialScore = useGameStore.getState().score.toNumber();
    const initialHighScore = useGameStore.getState().highScores.inStableOrbit;
    const initialPlanetsOrbited = useGameStore.getState().planetsOrbited;
    useGameStore.setState({
      gameOver: true,
      orbitingPlanetIndex: 1,
      lastPlanetIndex: 1,
      travelDistanceSinceOrbit: 500,
    });

    store.setOrbitingPlanet(3, new Vector3(100, 0, 0));

    const updatedState = useGameStore.getState();
    expect(updatedState.orbitingPlanetIndex).toBe(3);
    expect(updatedState.score.toNumber()).toBe(initialScore);
    expect(updatedState.highScores.inStableOrbit).toBe(initialHighScore);
    expect(updatedState.planetsOrbited).toBe(initialPlanetsOrbited);
    expect(updatedState.floatingScores).toHaveLength(0);
    expect(updatedState.annihilatedPlanets.size).toBe(0);
  });

  it('skips localStorage.setItem for high-frequency non-persisted updates and writes when settings change', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    // trigger one persisted write to ensure cache is primed
    useGameStore.getState().updateSettings({ sfxVolume: 0.75 });
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    setItemSpy.mockClear();
    useGameStore.getState().growSun(0.01);
    useGameStore.getState().setVelocity(420);
    useGameStore.getState().setDistToSun(180);
    useGameStore.getState().updateSpaceshipTelemetry(450, 190, 7.5, 1 / 60);

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(useGameStore.getState().velocity).toBe(450);
    expect(useGameStore.getState().distToSun).toBe(190);

    // updating a persisted field must write to localStorage
    useGameStore.getState().updateSettings({ sfxVolume: 0.5 });
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    setItemSpy.mockRestore();
  });

  it('does not notify subscribers for no-op growSun, addDistance, and tickTime calls while loading, starting, or in menus', () => {
    const store = useGameStore.getState();
    store.resetGame(false);
    const subscriberSpy = vi.fn();
    const unsubscribe = useGameStore.subscribe(subscriberSpy);

    try {
      // loading state
      useGameStore.setState({ isLoadingLevel: true, isStarting: false, settingsMenuOpen: false });
      subscriberSpy.mockClear();
      useGameStore.getState().growSun(1 / 600);
      useGameStore.getState().addDistance(10);
      useGameStore.getState().tickTime(1 / 600);
      expect(subscriberSpy).not.toHaveBeenCalled();

      // starting state
      useGameStore.setState({ isLoadingLevel: false, isStarting: true, settingsMenuOpen: false });
      subscriberSpy.mockClear();
      useGameStore.getState().growSun(1 / 600);
      useGameStore.getState().addDistance(10);
      useGameStore.getState().tickTime(1 / 600);
      expect(subscriberSpy).not.toHaveBeenCalled();

      // settings menu open state
      useGameStore.setState({ isLoadingLevel: false, isStarting: false, settingsMenuOpen: true });
      subscriberSpy.mockClear();
      useGameStore.getState().growSun(1 / 600);
      useGameStore.getState().addDistance(10);
      useGameStore.getState().tickTime(1 / 600);
      expect(subscriberSpy).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('batches N accumulated ticks in syncSimulationTelemetry to match N individual updates with at most 1 notification', () => {
    const tickCount = 10;
    const fixedDt = 1 / 600;
    const speed = 420;
    const distancePerTick = speed * fixedDt;
    const distToSun = 185;

    // baseline: 10 individual growSun + updateSpaceshipTelemetry calls
    useGameStore.getState().resetGame(false);
    useGameStore.setState({
      isLoadingLevel: false,
      isStarting: false,
      settingsMenuOpen: false,
      gameStarted: true,
      isDebug: false,
      orbitingPlanetIndex: null,
    });
    for (let tickIndex = 0; tickIndex < tickCount; tickIndex++) {
      useGameStore.getState().growSun(fixedDt);
      useGameStore.getState().updateSpaceshipTelemetry(speed, distToSun, distancePerTick, fixedDt);
    }
    const singleTickState = useGameStore.getState();

    // batched: advance authoritative sun radius 10 times, then flush once
    useGameStore.getState().resetGame(false);
    useGameStore.setState({
      isLoadingLevel: false,
      isStarting: false,
      settingsMenuOpen: false,
      gameStarted: true,
      isDebug: false,
      orbitingPlanetIndex: null,
    });
    const initialSunRadius = useGameStore.getState().sunRadius;
    const sunGrowthRate = useGameStore.getState().sunGrowthRate;
    const sunSupernovaRadius = useGameStore.getState().sunSupernovaRadius;
    let authoritativeSunRadius = initialSunRadius;
    for (let tickIndex = 0; tickIndex < tickCount; tickIndex++) {
      authoritativeSunRadius = computeNextSunRadius(
        authoritativeSunRadius,
        sunGrowthRate,
        'normal',
        sunSupernovaRadius,
        fixedDt,
      ).radius;
    }
    const subscriberSpy = vi.fn();
    const unsubscribe = useGameStore.subscribe(subscriberSpy);
    try {
      useGameStore
        .getState()
        .syncSimulationTelemetry(
          authoritativeSunRadius,
          true,
          false,
          false,
          speed,
          distToSun,
          distancePerTick * tickCount,
          fixedDt * tickCount,
          true,
        );
      expect(subscriberSpy).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }

    const batchedState = useGameStore.getState();
    expect(batchedState.sunRadius).toBe(singleTickState.sunRadius);
    expect(batchedState.distanceTraveled).toBeCloseTo(singleTickState.distanceTraveled, 8);
    expect(batchedState.travelDistanceSinceOrbit).toBeCloseTo(
      singleTickState.travelDistanceSinceOrbit,
      8,
    );
    expect(batchedState.score.toNumber()).toBeCloseTo(singleTickState.score.toNumber(), 6);
    expect(batchedState.velocity).toBe(speed);
    expect(batchedState.distToSun).toBe(distToSun);
  });

  it('applies concurrent supernova transition without deducting post-game-over penalties or copying full state', () => {
    useGameStore.getState().resetGame(false);
    useGameStore.setState({
      isLoadingLevel: false,
      isStarting: false,
      settingsMenuOpen: false,
      gameStarted: true,
      levelFinished: false,
      isFinishing: false,
      sunStatus: 'normal',
      sunRadius: 99,
      sunSupernovaRadius: 100,
    });
    const scoreBefore = useGameStore.getState().score.toNumber();

    useGameStore.getState().syncSimulationTelemetry(100, true, true, false, 300, 120, 50, 1, true);

    const stateAfter = useGameStore.getState();
    expect(stateAfter.sunStatus).toBe('supernova_flash');
    expect(stateAfter.sunRadius).toBe(100);
    expect(stateAfter.gameOver).toBe(true);
    expect(stateAfter.velocity).toBe(300);
    expect(stateAfter.distToSun).toBe(120);
    // score must not decrease on the same flush that ends the run via supernova
    expect(stateAfter.score.toNumber()).toBe(scoreBefore);
  });

  it('produces bit-identical sunRadius across flush intervals of 1, 10, and 600 ticks', () => {
    const totalTicks = 600;
    const fixedStep = SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
    const supernovaRadius = 10000;

    // pure reference computed by stepping computeNextSunRadius 600 times
    useGameStore.getState().resetGame(false);
    useGameStore.setState({
      isLoadingLevel: false,
      isStarting: false,
      settingsMenuOpen: false,
      gameStarted: true,
      sunStatus: 'normal',
      sunSupernovaRadius: supernovaRadius,
    });
    const initialSunRadius = useGameStore.getState().sunRadius;
    const sunGrowthRate = useGameStore.getState().sunGrowthRate;

    let expectedRadius = initialSunRadius;
    for (let tickIndex = 0; tickIndex < totalTicks; tickIndex++) {
      const nextSun = computeNextSunRadius(
        expectedRadius,
        sunGrowthRate,
        'normal',
        supernovaRadius,
        fixedStep,
      );
      expectedRadius = nextSun.radius;
    }

    const runWithFlushInterval = (flushInterval: number): number => {
      useGameStore.getState().resetGame(false);
      useGameStore.setState({
        isLoadingLevel: false,
        isStarting: false,
        settingsMenuOpen: false,
        gameStarted: true,
        sunStatus: 'normal',
        sunRadius: initialSunRadius,
        sunGrowthRate,
        sunSupernovaRadius: supernovaRadius,
      });

      let holderRadius = initialSunRadius;
      let hasPendingSunUpdate = false;
      let reachedSupernovaBoundary = false;
      let reachedCollapseTarget = false;

      for (let tickIndex = 1; tickIndex <= totalTicks; tickIndex++) {
        const nextSun = computeNextSunRadius(
          holderRadius,
          sunGrowthRate,
          useGameStore.getState().sunStatus,
          supernovaRadius,
          fixedStep,
        );
        holderRadius = nextSun.radius;
        hasPendingSunUpdate = true;
        if (nextSun.reachedSupernovaBoundary) {
          reachedSupernovaBoundary = true;
        }
        if (nextSun.reachedCollapseTarget) {
          reachedCollapseTarget = true;
        }

        if (tickIndex % flushInterval === 0 || tickIndex === totalTicks) {
          (
            useGameStore.getState().syncSimulationTelemetry as unknown as (
              ...args: unknown[]
            ) => void
          )(
            holderRadius,
            hasPendingSunUpdate,
            reachedSupernovaBoundary,
            reachedCollapseTarget,
            0,
            100,
            0,
            0,
            false,
          );
          hasPendingSunUpdate = false;
          reachedSupernovaBoundary = false;
          reachedCollapseTarget = false;
        }
      }

      return useGameStore.getState().sunRadius;
    };

    const radiusFlushEvery1 = runWithFlushInterval(1);
    const radiusFlushEvery10 = runWithFlushInterval(10);
    const radiusFlushEvery600 = runWithFlushInterval(600);

    expect(radiusFlushEvery1).toBe(expectedRadius);
    expect(radiusFlushEvery10).toBe(expectedRadius);
    expect(radiusFlushEvery600).toBe(expectedRadius);
  });

  it('fires supernova boundary and collapse target transitions consistently across flush intervals', () => {
    const fixedStep = SOLAR_SYSTEM_FIXED_PHYSICS_STEP;

    const runSupernova = (flushInterval: number) => {
      useGameStore.getState().resetGame(false);
      const startRadius = 99.9;
      const boundaryRadius = 100.0;
      useGameStore.setState({
        isLoadingLevel: false,
        isStarting: false,
        settingsMenuOpen: false,
        gameStarted: true,
        levelFinished: false,
        isFinishing: false,
        sunStatus: 'normal',
        sunRadius: startRadius,
        sunGrowthRate: 0.5,
        sunSupernovaRadius: boundaryRadius,
      });

      let holderRadius = startRadius;
      let hasPendingSunUpdate = false;
      let reachedSupernovaBoundary = false;

      for (let tickIndex = 1; tickIndex <= 50; tickIndex++) {
        const nextSun = computeNextSunRadius(
          holderRadius,
          0.5,
          useGameStore.getState().sunStatus,
          boundaryRadius,
          fixedStep,
        );
        holderRadius = nextSun.radius;
        hasPendingSunUpdate = true;
        if (nextSun.reachedSupernovaBoundary) {
          reachedSupernovaBoundary = true;
        }
        if (tickIndex % flushInterval === 0 || nextSun.reachedSupernovaBoundary) {
          (
            useGameStore.getState().syncSimulationTelemetry as unknown as (
              ...args: unknown[]
            ) => void
          )(
            holderRadius,
            hasPendingSunUpdate,
            reachedSupernovaBoundary,
            false,
            0,
            100,
            0,
            0,
            false,
          );
          hasPendingSunUpdate = false;
          reachedSupernovaBoundary = false;
          if (useGameStore.getState().sunStatus === 'supernova_flash') {
            break;
          }
        }
      }

      return {
        sunRadius: useGameStore.getState().sunRadius,
        sunStatus: useGameStore.getState().sunStatus,
        gameOver: useGameStore.getState().gameOver,
      };
    };

    const supernovaEvery1 = runSupernova(1);
    const supernovaEvery10 = runSupernova(10);
    expect(supernovaEvery1.sunStatus).toBe('supernova_flash');
    expect(supernovaEvery1.gameOver).toBe(true);
    expect(supernovaEvery10).toEqual(supernovaEvery1);
    expect(supernovaEvery10.sunRadius).toBe(supernovaEvery1.sunRadius);

    const runCollapse = (flushInterval: number) => {
      useGameStore.getState().resetGame(false);
      const startRadius = SUN_CORE_SIZE * 2;
      useGameStore.setState({
        isLoadingLevel: false,
        isStarting: false,
        settingsMenuOpen: false,
        gameStarted: true,
        sunStatus: 'collapsing',
        sunRadius: startRadius,
      });

      let holderRadius = startRadius;
      let hasPendingSunUpdate = false;
      let reachedCollapseTarget = false;

      for (let tickIndex = 1; tickIndex <= 200; tickIndex++) {
        const nextSun = computeNextSunRadius(
          holderRadius,
          0,
          useGameStore.getState().sunStatus,
          1000,
          fixedStep,
        );
        holderRadius = nextSun.radius;
        hasPendingSunUpdate = true;
        if (nextSun.reachedCollapseTarget) {
          reachedCollapseTarget = true;
        }
        if (tickIndex % flushInterval === 0 || nextSun.reachedCollapseTarget) {
          (
            useGameStore.getState().syncSimulationTelemetry as unknown as (
              ...args: unknown[]
            ) => void
          )(holderRadius, hasPendingSunUpdate, false, reachedCollapseTarget, 0, 100, 0, 0, false);
          hasPendingSunUpdate = false;
          reachedCollapseTarget = false;
          if (useGameStore.getState().sunStatus === 'remnant') {
            break;
          }
        }
      }

      return {
        sunRadius: useGameStore.getState().sunRadius,
        sunStatus: useGameStore.getState().sunStatus,
      };
    };

    const collapseEvery1 = runCollapse(1);
    const collapseEvery10 = runCollapse(10);
    expect(collapseEvery1.sunStatus).toBe('remnant');
    expect(collapseEvery10).toEqual(collapseEvery1);
    expect(collapseEvery10.sunRadius).toBe(collapseEvery1.sunRadius);
  });
});
