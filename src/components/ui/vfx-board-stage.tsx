/**
 * Dedicated scene-and-replay 3D preview stage for the `#vfxboard` visual effects audit tool.
 * Made with the help of Gemini.
 */
import { useGLTF, useTexture } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdditiveBlending,
  Color,
  ConeGeometry,
  DoubleSide,
  type Group,
  type Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  RepeatWrapping,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three';
import { APP_SUN_POS } from '../../app.config';
import { AnnihilationBeam } from '../../entities/annihilation-beam';
import {
  AnnihilationDebris,
  type AnnihilationDebrisKind,
} from '../../entities/annihilation-debris';
import { OrbitalDebris } from '../../entities/orbital-debris';
import {
  ORBITAL_DEBRIS_SPACESHIP_HULL_COLOR,
  ORBITAL_DEBRIS_SPACESHIP_RADIUS,
} from '../../entities/orbital-debris.config';
import type { CelestialBodyData } from '../../entities/planet';
import { PLANETS_PLANET_CRASH_BUFFER } from '../../entities/planet.config';
import { Portal } from '../../entities/portal';
import {
  calculateAnnihilationConeParameters,
  calculateShockwaveExpansionDuration,
  Shockwave,
} from '../../entities/shockwave';
import {
  SHOCKWAVE_CONE_EDGE_SOFTNESS,
  SHOCKWAVE_CONE_MIST_OPACITY,
  SHOCKWAVE_SPACESHIP_EXPANSION_DURATION,
} from '../../entities/shockwave.config';
import { SolarSystem, type SystemRefData } from '../../entities/solar-system';
import { SOLAR_SYSTEM_DT_MAX } from '../../entities/solar-system.config';
import { spaceshipFragmentShader, spaceshipVertexShader } from '../../entities/spaceship';
import {
  getSpaceshipLightBudget,
  SPACESHIP_BOOST_PLUME_COLOR,
  SPACESHIP_BOOST_PLUME_CORE_COLOR,
  SPACESHIP_BOOST_PLUME_INNER_SCALE,
  SPACESHIP_BOOST_PLUME_LENGTH,
  SPACESHIP_BOOST_PLUME_RADIUS,
  SPACESHIP_COCKPIT_LIGHT,
  SPACESHIP_EMISSIVE_INTENSITY,
  SPACESHIP_LIGHT_SPHERE_SEGMENTS,
  SPACESHIP_MASS,
  SPACESHIP_NAV_LIGHTS,
  SPACESHIP_ROTATION,
  SPACESHIP_SCALE,
  SPACESHIP_SPEED_MULTIPLIER,
  SPACESHIP_THRUSTERS,
  SPACESHIP_TRAIL_LENGTH,
  SPACESHIP_TRAIL_WIDTH,
} from '../../entities/spaceship.config';
import { SpaceshipBoostRings } from '../../entities/spaceship-boost-rings';
import { SpaceshipTrail } from '../../entities/spaceship-trail';
import { Sun } from '../../entities/sun';
import { PHYSICS_SUN_MASS, SUN_CORE_SIZE } from '../../entities/sun.config';
import { sfx } from '../../hooks/use-audio-effects';
import { useThemeColors } from '../../hooks/use-theme-colors';
import type { DemoPlayerPlan } from '../../physics/demo-player';
import { DEMO_PLAYER_TRAJECTORY_MAX_POINTS } from '../../physics/demo-player.config';
import {
  clearOrbitalDebrisPool,
  createOrbitalDebrisPool,
  createOrbitalDebrisStepEvents,
  spawnCollisionOrbitalDebris,
  stepOrbitalDebrisPool,
} from '../../physics/orbital-debris-physics';
import type { SunStatus } from '../../store';
import { useGameStore } from '../../store';
import { seededRandom } from '../../utils/random';
import { Background } from '../environment/background';
import { Effects } from '../environment/effects';
import { DemoTrajectoryOverlay } from '../indicators/demo-trajectory-overlay';
import { DemoWatermark } from '../indicators/demo-watermark';
import { OrbitLines } from '../indicators/orbit-lines';
import { TargetLines } from '../indicators/target-lines';
import { FloatingScores } from './floating-scores';
import {
  VFX_BOARD_ANNIHILATION_BEAT_MS,
  VFX_BOARD_BEAM_DURATION_SECONDS,
  VFX_BOARD_BOOST_DURATION_SECONDS,
  VFX_BOARD_COMET_ANNIHILATION_BEAT_MS,
  VFX_BOARD_CRASH_BEAT_MS,
  VFX_BOARD_DEBRIS_WAVE_DELAYS_MS,
  VFX_BOARD_INTERSTELLAR_COMET_ECCENTRICITY,
  VFX_BOARD_INTERSTELLAR_COMET_ORBIT_RADIUS,
  VFX_BOARD_INTERSTELLAR_COMET_ORBIT_SPEED,
  VFX_BOARD_INTERSTELLAR_COMET_SEMI_MAJOR_AXIS,
  VFX_BOARD_ISOLATED_STAGE_CENTER,
  VFX_BOARD_LASER_BEAT_MS,
  VFX_BOARD_ORBITAL_DEBRIS_CLOSEUP_CAMERA,
  VFX_BOARD_PHASE1_SPARK_STREAM_COUNT,
  VFX_BOARD_PHASE1_SPARK_STREAM_INTERVAL_MS,
  VFX_BOARD_PLANET_ONE_ATMOSPHERE_RADIUS,
  VFX_BOARD_PLANET_ONE_ECCENTRICITY,
  VFX_BOARD_PLANET_ONE_POSITION,
  VFX_BOARD_PLANET_ONE_RADIUS,
  VFX_BOARD_PLANET_ONE_SEMI_MAJOR_AXIS,
  VFX_BOARD_PLANET_TWO_ATMOSPHERE_RADIUS,
  VFX_BOARD_PLANET_TWO_ECCENTRICITY,
  VFX_BOARD_PLANET_TWO_POSITION,
  VFX_BOARD_PLANET_TWO_RADIUS,
  VFX_BOARD_PLANET_TWO_SEMI_MAJOR_AXIS,
  VFX_BOARD_PORTAL_BEAT_MS,
  VFX_BOARD_PORTAL_POSITION,
  VFX_BOARD_PORTAL_VICTORY_ENTRY_MS,
  VFX_BOARD_POST_RESET_EMIT_DELAY_MS,
  VFX_BOARD_REGULAR_COMET_ECCENTRICITY,
  VFX_BOARD_REGULAR_COMET_ORBIT_RADIUS,
  VFX_BOARD_REGULAR_COMET_ORBIT_SPEED,
  VFX_BOARD_REGULAR_COMET_SEMI_MAJOR_AXIS,
  VFX_BOARD_SCENE_CAMERAS,
  VFX_BOARD_SHOCKWAVE_DURATION_SECONDS,
  VFX_BOARD_SPACESHIP_CENTER,
  VFX_BOARD_SPACESHIP_LOOP_RADIUS_X,
  VFX_BOARD_SPACESHIP_LOOP_RADIUS_Y,
  VFX_BOARD_SPACESHIP_LOOP_SPEED,
  VFX_BOARD_SUN_PHASE_CAMERAS,
  VFX_BOARD_SUPERNOVA_FLASH_DURATION_MS,
  type VfxBoardSceneId,
} from './vfx-board.config';

/**
 * Supernova phase or remnant variant selectable in the Supernova scene
 */
export type VfxBoardSunPhase =
  | 'normal'
  | 'supernova_expanding'
  | 'supernova_flash'
  | 'collapsing'
  | 'white-dwarf'
  | 'neutron-star'
  | 'black-hole';

/**
 * Active scene specification executed and replayed by VfxBoardStage
 */
export interface VfxBoardActiveScene {
  /** Dedicated scene identifier controlling camera framing and visible entities */
  sceneId: VfxBoardSceneId;
  /** Monotonic play identifier incremented on every click to force full replay */
  playId: number;
  /** Human-readable label shown in the stage toolbar */
  label: string;
  /** Debris kind emitted in the debris-burst scene */
  debrisKind?: AnnihilationDebrisKind;
  /** Showcase variant played in the orbital-debris scene */
  orbitalDebrisVariant?: 'comet-planet' | 'spaceship-comet' | 'closeup';
  /** Comet selection displayed in the comets scene */
  cometVariant?: 'regular' | 'interstellar' | 'both';
  /** Stellar evolution phase or remnant triggered in the supernova scene */
  sunPhase?: VfxBoardSunPhase;
  /** Portal animation played in the portal scene */
  portalAction?: 'emerge' | 'victory' | 'collapse';
  /** Point value displayed in the floating-scores scene */
  floatingScoreValue?: number;
  /** Optional skip multiplier displayed in the floating-scores scene */
  floatingScoreMultiplier?: number;
  /** Indicator overlay displayed in the indicators scene */
  indicatorKind?: 'orbit-lines' | 'target-lines' | 'demo-trajectory' | 'demo-watermark';
  /** Sky-dome layer displayed in the background scene */
  backgroundLayer?: 'all' | 'stars' | 'constellations' | 'nebulae' | 'milky-way' | 'galaxies';
}

/**
 * Properties controlling the live 3D VFX Board scene stage
 */
export interface VfxBoardStageProps {
  /** Active scene specification and monotonic replay counter */
  activeScene: VfxBoardActiveScene;
  /** Preview Sun radius used in overview and sun scenes */
  sunRadius: number;
  /** Whether preview planet 1 displays planetary rings */
  showPlanetRings: boolean;
  /** Normalized overspeed Atmosphere warning factor (0 to 1) */
  atmosphereOverspeedFactor: number;
  /** Normalized release-timing Atmosphere aid factor (0 to 1) */
  atmosphereReleaseHintFactor: number;
  /** Spaceship emissive warming glow intensity */
  spaceshipWarmingGlow: number;
  /** Spaceship Sun-influence lighting multiplier */
  spaceshipSunInfluence: number;
  /** Simulated speed used for Planet Annihilation forward deformation */
  planetAnnihilationSpeed: number;
  /** Simulated speed used for Comet Annihilation plasma cone shape */
  cometAnnihilationSpeed: number;
  /** Simulated speed used for Spaceship crash shockwave cone shape */
  spaceshipCrashSpeed: number;
}

/** hoisted afterburner plume cone geometry anchored at nozzle origin */
const SHARED_PREVIEW_BOOST_PLUME_GEOMETRY = new ConeGeometry(
  SPACESHIP_BOOST_PLUME_RADIUS,
  SPACESHIP_BOOST_PLUME_LENGTH,
  12,
  1,
  true,
);
SHARED_PREVIEW_BOOST_PLUME_GEOMETRY.rotateX(Math.PI);
SHARED_PREVIEW_BOOST_PLUME_GEOMETRY.translate(0, -SPACESHIP_BOOST_PLUME_LENGTH * 0.5, 0);

/** hoisted scratchpad vectors to prevent allocations inside useFrame */
const scratchDirection = new Vector3();
const scratchEmptyAnnihilatedSet = new Set<number>();
const scratchDebrisStepEvents = createOrbitalDebrisStepEvents();

/**
 * Builds a curved Demo Player trajectory preview connecting planet 1 to planet 2
 */
function buildPreviewDemoPlan(): DemoPlayerPlan {
  const sampleCount = 48;
  const trajectoryPoints = new Float32Array(DEMO_PLAYER_TRAJECTORY_MAX_POINTS * 3);
  const startX = VFX_BOARD_PLANET_ONE_POSITION[0] + VFX_BOARD_PLANET_ONE_ATMOSPHERE_RADIUS;
  const startY = VFX_BOARD_PLANET_ONE_POSITION[1];
  const endX = VFX_BOARD_PLANET_TWO_POSITION[0];
  const endY = VFX_BOARD_PLANET_TWO_POSITION[1];
  const controlX = -40;
  const controlY = -4;

  for (let pointIndex = 0; pointIndex < sampleCount; pointIndex++) {
    const progress = pointIndex / (sampleCount - 1);
    const inverseProgress = 1 - progress;
    const writeOffset = pointIndex * 3;
    trajectoryPoints[writeOffset] =
      inverseProgress * inverseProgress * startX +
      2 * inverseProgress * progress * controlX +
      progress * progress * endX;
    trajectoryPoints[writeOffset + 1] =
      inverseProgress * inverseProgress * startY +
      2 * inverseProgress * progress * controlY +
      progress * progress * endY;
    trajectoryPoints[writeOffset + 2] = 0;
  }

  return {
    active: true,
    hasReleased: false,
    hasRefined: true,
    holdRelease: false,
    sourcePlanetIndex: 1,
    releaseDelay: 0,
    releaseTickOffset: 0,
    elapsedPhysicsTime: 0,
    targetType: 'planet',
    targetPlanetIndex: 2,
    skippedPlanetCount: 0,
    usedCometSlingshot: false,
    chainReachesPortal: false,
    chainDepth: 1,
    styleTag: 'showcase',
    releasePositionX: startX,
    releasePositionY: startY,
    releaseVelocityX: 0,
    releaseVelocityY: 120,
    targetPositionX: endX,
    targetPositionY: endY,
    trajectoryPoints,
    trajectoryPointCount: sampleCount,
  };
}

/**
 * Returns the initial Sun status, remnant, and starting radius for a given supernova phase
 * @param sunPhase - selected stellar evolution phase or remnant variant
 */
function resolveSunPhaseInitialState(sunPhase: VfxBoardSunPhase | undefined): {
  status: SunStatus;
  remnant: 'white-dwarf' | 'neutron-star' | 'black-hole' | null;
  initialRadius: number;
} {
  switch (sunPhase) {
    case 'supernova_expanding':
      return { status: 'supernova_expanding', remnant: null, initialRadius: 18 };
    case 'supernova_flash':
      return { status: 'supernova_flash', remnant: null, initialRadius: 56 };
    case 'collapsing':
      return { status: 'collapsing', remnant: null, initialRadius: 68 };
    case 'white-dwarf':
      return { status: 'remnant', remnant: 'white-dwarf', initialRadius: 10 };
    case 'neutron-star':
      return { status: 'remnant', remnant: 'neutron-star', initialRadius: 10 };
    case 'black-hole':
      return { status: 'remnant', remnant: 'black-hole', initialRadius: 10 };
    default:
      return { status: 'normal', remnant: null, initialRadius: SUN_CORE_SIZE + 5 };
  }
}

/**
 * Builds a clean, scene-specific SystemRefData containing only bodies relevant to the active scene
 * @param activeScene - active VFX Board scene specification
 * @param resetCounter - synchronized store resetCounter
 * @param interstellarCometColor - themed CSS color string for the Interstellar Comet
 * @param planetOneColor - themed CSS color string for preview planet 1
 * @param planetTwoColor - themed CSS color string for preview planet 2
 * @param showPlanetRings - whether preview planet 1 includes rings
 */
function buildSceneSystemData(
  activeScene: VfxBoardActiveScene,
  resetCounter: number,
  interstellarCometColor: string,
  planetOneColor: string,
  planetTwoColor: string,
  showPlanetRings: boolean,
): SystemRefData {
  const { sceneId } = activeScene;
  const isCenteredSinglePlanet =
    sceneId === 'planet-annihilation' ||
    sceneId === 'planet-atmosphere' ||
    sceneId === 'floating-scores';
  const isLaserScene = sceneId === 'annihilation-laser';
  const isPortalScene = sceneId === 'portal';
  const isPortalEmergeScene = isPortalScene && activeScene.portalAction === 'emerge';
  const isCometAnnihilationScene = sceneId === 'comet-annihilation';
  const isOverviewOrIndicators = sceneId === 'overview' || sceneId === 'indicators';

  const planetOneSemiMinor =
    VFX_BOARD_PLANET_ONE_SEMI_MAJOR_AXIS *
    Math.sqrt(1 - VFX_BOARD_PLANET_ONE_ECCENTRICITY * VFX_BOARD_PLANET_ONE_ECCENTRICITY);
  const planetTwoSemiMinor =
    VFX_BOARD_PLANET_TWO_SEMI_MAJOR_AXIS *
    Math.sqrt(1 - VFX_BOARD_PLANET_TWO_ECCENTRICITY * VFX_BOARD_PLANET_TWO_ECCENTRICITY);
  const regularCometSemiMinor =
    VFX_BOARD_REGULAR_COMET_SEMI_MAJOR_AXIS *
    Math.sqrt(1 - VFX_BOARD_REGULAR_COMET_ECCENTRICITY * VFX_BOARD_REGULAR_COMET_ECCENTRICITY);
  const interstellarCometSemiMinor =
    VFX_BOARD_INTERSTELLAR_COMET_SEMI_MAJOR_AXIS *
    Math.sqrt(
      1 - VFX_BOARD_INTERSTELLAR_COMET_ECCENTRICITY * VFX_BOARD_INTERSTELLAR_COMET_ECCENTRICITY,
    );

  // index 0 is always the Sun entry expected by SolarSystem and Portal hooks
  const bodies: CelestialBodyData[] = [
    {
      id: 'sun',
      position: APP_SUN_POS.clone(),
      mass: PHYSICS_SUN_MASS,
      radius: SUN_CORE_SIZE,
      isSun: true,
      velocity: new Vector3(),
      atmosphereRadius: SUN_CORE_SIZE,
      atmosphereColor: '#ffddaa',
      crashRadius: SUN_CORE_SIZE,
    },
  ];

  const isolatedCenterX = VFX_BOARD_ISOLATED_STAGE_CENTER[0];
  const isolatedCenterY = VFX_BOARD_ISOLATED_STAGE_CENTER[1];
  const isolatedCenterZ = VFX_BOARD_ISOLATED_STAGE_CENTER[2];

  const planetOnePosition =
    isCenteredSinglePlanet || isPortalScene
      ? new Vector3(isolatedCenterX, isolatedCenterY, isolatedCenterZ)
      : isLaserScene
        ? new Vector3(isolatedCenterX - 40, isolatedCenterY + 12, isolatedCenterZ)
        : new Vector3(...VFX_BOARD_PLANET_ONE_POSITION);

  // index 1: planet 1 (hidden/dormant when unused so indices stay stable)
  bodies.push({
    id: 'vfx-planet-1',
    position: planetOnePosition,
    mass: 3200,
    radius: VFX_BOARD_PLANET_ONE_RADIUS,
    color: planetOneColor,
    atmosphereColor: '#cceeff',
    atmosphereRadius: VFX_BOARD_PLANET_ONE_ATMOSPHERE_RADIUS,
    crashRadius: VFX_BOARD_PLANET_ONE_RADIUS + PLANETS_PLANET_CRASH_BUFFER,
    hasRings: showPlanetRings && !isPortalScene,
    ringColor: '#88ddff',
    ringCount: 3,
    ringInnerRadius: VFX_BOARD_PLANET_ONE_RADIUS + 2.5,
    ringOuterRadius: VFX_BOARD_PLANET_ONE_RADIUS + 7.5,
    ringRotation: [Math.PI / 2.6, 0.25, 0],
    rotationSpeed: 0.35,
    initialRotation: 0.4,
    lightOrientation: 0.2,
    velocity: new Vector3(0, 60, 0),
    currentAngle: 2.7,
    semiMajorAxis: VFX_BOARD_PLANET_ONE_SEMI_MAJOR_AXIS,
    semiMinorAxis: planetOneSemiMinor,
    focusOffset: VFX_BOARD_PLANET_ONE_SEMI_MAJOR_AXIS * VFX_BOARD_PLANET_ONE_ECCENTRICITY,
    isPlanet: true,
    isDormant: !(
      isOverviewOrIndicators ||
      isCenteredSinglePlanet ||
      isLaserScene ||
      isPortalEmergeScene
    ),
  });

  // index 2: planet 2 (only visible in overview / indicators scenes)
  bodies.push({
    id: 'vfx-planet-2',
    position: new Vector3(...VFX_BOARD_PLANET_TWO_POSITION),
    mass: 2800,
    radius: VFX_BOARD_PLANET_TWO_RADIUS,
    color: planetTwoColor,
    atmosphereColor: '#ffeecc',
    atmosphereRadius: VFX_BOARD_PLANET_TWO_ATMOSPHERE_RADIUS,
    crashRadius: VFX_BOARD_PLANET_TWO_RADIUS + PLANETS_PLANET_CRASH_BUFFER,
    hasRings: false,
    rotationSpeed: -0.25,
    initialRotation: 1.2,
    lightOrientation: -0.3,
    velocity: new Vector3(0, 50, 0),
    currentAngle: -2.85,
    semiMajorAxis: VFX_BOARD_PLANET_TWO_SEMI_MAJOR_AXIS,
    semiMinorAxis: planetTwoSemiMinor,
    focusOffset: VFX_BOARD_PLANET_TWO_SEMI_MAJOR_AXIS * VFX_BOARD_PLANET_TWO_ECCENTRICITY,
    isPlanet: true,
    isDormant: !isOverviewOrIndicators,
  });

  const showRegularComet =
    isOverviewOrIndicators ||
    isCometAnnihilationScene ||
    (sceneId === 'comets' &&
      (activeScene.cometVariant === 'regular' || activeScene.cometVariant === 'both'));
  const showInterstellarComet =
    isOverviewOrIndicators ||
    (sceneId === 'comets' &&
      (activeScene.cometVariant === 'interstellar' || activeScene.cometVariant === 'both'));

  // index 3: regular white Comet
  bodies.push({
    id: 'vfx-comet-regular',
    position: isCometAnnihilationScene
      ? new Vector3(isolatedCenterX - 28, isolatedCenterY, isolatedCenterZ)
      : new Vector3(0, -VFX_BOARD_REGULAR_COMET_ORBIT_RADIUS, 0),
    mass: 400,
    radius: 3.2,
    color: '#ffffff',
    atmosphereColor: '#ffffff',
    atmosphereRadius: 6.4,
    crashRadius: 3.2 + PLANETS_PLANET_CRASH_BUFFER,
    rotationSpeed: 1.6,
    initialRotation: 0,
    lightOrientation: 0,
    velocity: new Vector3(240, 0, 0),
    currentAngle: -Math.PI / 2,
    semiMajorAxis: VFX_BOARD_REGULAR_COMET_SEMI_MAJOR_AXIS,
    semiMinorAxis: regularCometSemiMinor,
    focusOffset: VFX_BOARD_REGULAR_COMET_SEMI_MAJOR_AXIS * VFX_BOARD_REGULAR_COMET_ECCENTRICITY,
    orbitRotation: 0.4,
    orbitDirection: 1,
    isComet: true,
    isDormant: !showRegularComet,
  });

  // index 4: icy cyan Interstellar Comet
  bodies.push({
    id: 'vfx-comet-interstellar',
    position: new Vector3(VFX_BOARD_INTERSTELLAR_COMET_ORBIT_RADIUS, 0, 0),
    mass: 400,
    radius: 3.2,
    color: interstellarCometColor,
    atmosphereColor: interstellarCometColor,
    atmosphereRadius: 6.4,
    crashRadius: 3.2 + PLANETS_PLANET_CRASH_BUFFER,
    rotationSpeed: -2.1,
    initialRotation: 0.5,
    lightOrientation: 0.1,
    velocity: new Vector3(0, -320, 0),
    currentAngle: 0,
    semiMajorAxis: VFX_BOARD_INTERSTELLAR_COMET_SEMI_MAJOR_AXIS,
    semiMinorAxis: interstellarCometSemiMinor,
    focusOffset:
      VFX_BOARD_INTERSTELLAR_COMET_SEMI_MAJOR_AXIS * VFX_BOARD_INTERSTELLAR_COMET_ECCENTRICITY,
    orbitRotation: -0.65,
    orbitDirection: -1,
    isComet: true,
    isInterstellar: true,
    isDormant: !showInterstellarComet,
  });

  const portalPosition = isPortalScene
    ? new Vector3(isolatedCenterX, isolatedCenterY, isolatedCenterZ)
    : new Vector3(...VFX_BOARD_PORTAL_POSITION);

  const initialSunRadius =
    sceneId === 'supernova'
      ? resolveSunPhaseInitialState(activeScene.sunPhase).initialRadius
      : SUN_CORE_SIZE + 5;

  return {
    planets: bodies,
    counter: resetCounter,
    portalPosition,
    portalDist: portalPosition.length(),
    shipParams: {
      pos: isPortalScene
        ? new Vector3(isolatedCenterX, isolatedCenterY, isolatedCenterZ)
        : new Vector3(...VFX_BOARD_SPACESHIP_CENTER),
      vel: new Vector3(0, 120, 0),
      dir: -1,
    },
    orbitOverspeedFactor: 0,
    orbitReleaseHintFactor: 0,
    demoPlan: buildPreviewDemoPlan(),
    physicsAccumulator: 0,
    physicsTick: 0,
    physicsAlpha: 1,
    isFixedTimestepDriven: false,
    previousPlanetPositions: bodies.map((body) => body.position.clone()),
    previousPortalPosition: portalPosition.clone(),
    highFrequencyTelemetry: {
      sunRadius: initialSunRadius,
      previousSunRadius: initialSunRadius,
      hasPendingSunUpdate: false,
      reachedSupernovaBoundary: false,
      reachedCollapseTarget: false,
      velocity: 0,
      distToSun: 0,
      pendingDistanceDelta: 0,
      pendingTelemetryDt: 0,
      hasPendingTelemetry: false,
    },
    stepSpaceshipPhysics: null,
    onBeforePhysicsTick: null,
    orbitalDebris: createOrbitalDebrisPool(),
  };
}

/**
 * Properties for the scene-aware Spaceship preview component
 */
interface VfxSpaceshipPreviewProps {
  /** Active scene specification and replay identifier */
  activeScene: VfxBoardActiveScene;
  /** Whether the Spaceship hull should stay visible (false after crash impact) */
  visible: boolean;
  /** Whether the ring-buffer trail ribbon is rendered */
  showTrail: boolean;
  /** Emissive warming glow intensity applied in advanced shader mode */
  warmingGlow: number;
  /** Sun-influence lighting intensity applied in advanced shader mode */
  sunInfluence: number;
  /** Ref receiving the live Spaceship object for beam and crash tracking */
  spaceshipRef: React.RefObject<Object3D | null>;
  /** Synchronized resetCounter forwarded to trail and boost ring pools */
  resetCounter: number;
}

/**
 * Renders the real Slingularity Spaceship GLB with scene-specific motion, plumes, rings, and trail
 * @param props - active scene, visibility, shader parameters, and tracking refs
 */
function VfxSpaceshipPreview({
  activeScene,
  visible,
  showTrail,
  warmingGlow,
  sunInfluence,
  spaceshipRef,
  resetCounter,
}: VfxSpaceshipPreviewProps) {
  const modelUrl = `${import.meta.env.BASE_URL}models/low_poly_space_ship.glb`;
  const textureUrl = `${import.meta.env.BASE_URL}models/textures/Material_baseColor.png`;
  const { scene } = useGLTF(modelUrl);
  const texture = useTexture(textureUrl);
  const { themePrimary } = useThemeColors();
  const shaderQuality = useGameStore((state) => state.settings.shaders);
  const spaceshipDetail = useGameStore((state) => state.settings.spaceshipDetail);
  const lightBudget = getSpaceshipLightBudget(spaceshipDetail);

  const shipGroupRef = useRef<Group>(null);
  const boostEventCounterRef = useRef(0);
  const boostRemainingSecondsRef = useRef(0);
  const boostIntensityRef = useRef(0);
  const pendingBoostFramesRef = useRef(0);
  const elapsedSceneTimeRef = useRef(0);
  const modelMaterialsRef = useRef<ShaderMaterial[]>([]);

  const clonedTexture = useMemo(() => {
    const textureCopy = texture.clone();
    textureCopy.wrapS = RepeatWrapping;
    textureCopy.wrapT = RepeatWrapping;
    // ensure WebGL uploads the cloned texture instead of sampling black
    textureCopy.needsUpdate = true;
    return textureCopy;
  }, [texture]);

  // allocate additive materials for outer cyan and inner white-hot boost plumes
  const boostPlumeMaterials = useMemo(() => {
    const outerMaterial = new MeshBasicMaterial({
      color: SPACESHIP_BOOST_PLUME_COLOR,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    const innerMaterial = new MeshBasicMaterial({
      color: SPACESHIP_BOOST_PLUME_CORE_COLOR,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    return { outerMaterial, innerMaterial };
  }, []);

  useEffect(() => {
    return () => {
      boostPlumeMaterials.outerMaterial.dispose();
      boostPlumeMaterials.innerMaterial.dispose();
    };
  }, [boostPlumeMaterials]);

  const clonedModel = useMemo(() => {
    const modelClone = scene.clone();
    const collectedShaders: ShaderMaterial[] = [];

    modelClone.traverse((child) => {
      const childMesh = child as Mesh;
      if (childMesh.isMesh) {
        childMesh.castShadow = true;
        childMesh.receiveShadow = true;
        if (shaderQuality === 'advanced') {
          const shaderMaterial = new ShaderMaterial({
            lights: true,
            transparent: true,
            toneMapped: false,
            uniforms: UniformsUtils.merge([
              UniformsLib.lights,
              {
                uColor: { value: new Color(1, 1, 1) },
                uMap: { value: clonedTexture },
                uSunPos: { value: APP_SUN_POS.clone() },
                uSunInfluence: { value: 0 },
                uLightRotation: { value: -0.5 },
                uEmissiveIntensity: { value: SPACESHIP_EMISSIVE_INTENSITY },
                uCameraPos: { value: new Vector3(0, 0, 100) },
              },
            ]),
            vertexShader: spaceshipVertexShader,
            fragmentShader: spaceshipFragmentShader,
          });
          collectedShaders.push(shaderMaterial);
          childMesh.material = shaderMaterial;
        } else {
          childMesh.material = new MeshStandardMaterial({
            color: 0xffffff,
            map: clonedTexture,
          });
        }
      }
    });

    modelMaterialsRef.current = collectedShaders;
    return modelClone;
  }, [scene, shaderQuality, clonedTexture]);

  // reset Spaceship motion and defer boost ring firing until resetCounter has synced
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally reset on every playId
  useEffect(() => {
    elapsedSceneTimeRef.current = 0;
    if (activeScene.sceneId === 'annihilation-boost') {
      boostRemainingSecondsRef.current = VFX_BOARD_BOOST_DURATION_SECONDS;
      // wait two frames so SpaceshipBoostRings clears the previous resetCounter before spawning
      pendingBoostFramesRef.current = 2;
      if (shipGroupRef.current) {
        shipGroupRef.current.position.set(
          VFX_BOARD_ISOLATED_STAGE_CENTER[0] - 32,
          VFX_BOARD_ISOLATED_STAGE_CENTER[1],
          VFX_BOARD_ISOLATED_STAGE_CENTER[2],
        );
        shipGroupRef.current.rotation.set(0, 0, -Math.PI / 2);
      }
    } else {
      pendingBoostFramesRef.current = 0;
      boostRemainingSecondsRef.current = 0;
      boostIntensityRef.current = 0;
      boostPlumeMaterials.outerMaterial.opacity = 0;
      boostPlumeMaterials.innerMaterial.opacity = 0;
    }
  }, [activeScene.playId, activeScene.sceneId, boostPlumeMaterials]);

  useFrame((state, delta) => {
    const clampedDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
    const shipGroup = shipGroupRef.current;
    if (!shipGroup) {
      return;
    }

    spaceshipRef.current = shipGroup;
    shipGroup.visible = visible;
    elapsedSceneTimeRef.current += clampedDelta;
    const elapsedSeconds = elapsedSceneTimeRef.current;

    const isolatedCenterX = VFX_BOARD_ISOLATED_STAGE_CENTER[0];
    const isolatedCenterY = VFX_BOARD_ISOLATED_STAGE_CENTER[1];
    const isolatedCenterZ = VFX_BOARD_ISOLATED_STAGE_CENTER[2];

    if (activeScene.sceneId === 'spaceship-hull') {
      // slow centered turntable display for hull, thrusters, nav lights, and warming glow
      shipGroup.position.set(isolatedCenterX, isolatedCenterY, isolatedCenterZ);
      shipGroup.rotation.set(0, 0, elapsedSeconds * 0.55);
    } else if (activeScene.sceneId === 'annihilation-laser') {
      // hold Spaceship cleanly on the right facing Planet 1
      shipGroup.position.set(isolatedCenterX + 40, isolatedCenterY + 12, isolatedCenterZ);
      shipGroup.rotation.set(0, 0, Math.PI / 2);
    } else if (activeScene.sceneId === 'spaceship-crash') {
      // fly diagonally into the isolated stage center before impact hides the hull
      const travelOffset = Math.max(0, 26 - elapsedSeconds * 105);
      shipGroup.position.set(
        isolatedCenterX - travelOffset,
        isolatedCenterY - travelOffset * 0.5,
        isolatedCenterZ,
      );
      shipGroup.rotation.set(0, 0, Math.atan2(0.5, 1) - Math.PI / 2);
    } else if (activeScene.sceneId === 'annihilation-boost') {
      // sweep across the frame horizontally while afterburners and slipstream rings fire
      const horizontalPosition = isolatedCenterX - 32 + elapsedSeconds * 48;
      shipGroup.position.set(
        Math.min(isolatedCenterX + 44, horizontalPosition),
        isolatedCenterY,
        isolatedCenterZ,
      );
      shipGroup.rotation.set(0, 0, -Math.PI / 2);
    } else if (activeScene.sceneId === 'spaceship-trail') {
      // trace a clean centered figure-8 loop starting from an empty trail buffer
      const loopAngle = elapsedSeconds * 1.15;
      const positionX = isolatedCenterX + Math.sin(loopAngle) * 32;
      const positionY = isolatedCenterY + Math.sin(loopAngle * 2) * 14;
      const velocityX = Math.cos(loopAngle) * 32;
      const velocityY = Math.cos(loopAngle * 2) * 28;
      shipGroup.position.set(positionX, positionY, isolatedCenterZ);
      shipGroup.rotation.set(0, 0, Math.atan2(velocityY, velocityX) - Math.PI / 2);
    } else if (activeScene.sceneId === 'portal' && activeScene.portalAction === 'emerge') {
      // emerge from the Start Portal on Planet 1's Atmosphere edge and orbit clockwise
      const orbitAngle = -elapsedSeconds * 1.4;
      const positionX =
        isolatedCenterX + Math.cos(orbitAngle) * VFX_BOARD_PLANET_ONE_ATMOSPHERE_RADIUS;
      const positionY =
        isolatedCenterY + Math.sin(orbitAngle) * VFX_BOARD_PLANET_ONE_ATMOSPHERE_RADIUS;
      const velocityX = Math.sin(orbitAngle);
      const velocityY = -Math.cos(orbitAngle);
      shipGroup.position.set(positionX, positionY, isolatedCenterZ);
      shipGroup.rotation.set(0, 0, Math.atan2(velocityY, velocityX) - Math.PI / 2);
    } else if (activeScene.sceneId === 'portal' && activeScene.portalAction === 'victory') {
      // fly into the centered End Portal before triggering swell/collapse
      const flightProgress = Math.min(
        1,
        (elapsedSeconds * 1000) / VFX_BOARD_PORTAL_VICTORY_ENTRY_MS,
      );
      const positionX = isolatedCenterX - 40 + flightProgress * 40;
      const positionY = isolatedCenterY - 14 + flightProgress * 14;
      shipGroup.position.set(positionX, positionY, isolatedCenterZ);
      shipGroup.rotation.set(0, 0, Math.atan2(14, 40) - Math.PI / 2);
    } else {
      // overview figure-8 loop around the upper-right quadrant
      const loopAngle = elapsedSeconds * VFX_BOARD_SPACESHIP_LOOP_SPEED;
      const positionX =
        VFX_BOARD_SPACESHIP_CENTER[0] + Math.sin(loopAngle) * VFX_BOARD_SPACESHIP_LOOP_RADIUS_X;
      const positionY =
        VFX_BOARD_SPACESHIP_CENTER[1] + Math.sin(loopAngle * 2) * VFX_BOARD_SPACESHIP_LOOP_RADIUS_Y;
      const velocityX = Math.cos(loopAngle) * VFX_BOARD_SPACESHIP_LOOP_RADIUS_X;
      const velocityY = Math.cos(loopAngle * 2) * 2 * VFX_BOARD_SPACESHIP_LOOP_RADIUS_Y;
      shipGroup.position.set(positionX, positionY, VFX_BOARD_SPACESHIP_CENTER[2]);
      shipGroup.rotation.set(0, 0, Math.atan2(velocityY, velocityX) - Math.PI / 2);
    }

    // fire deferred boost ring event once resetCounter has settled and the Spaceship is placed
    if (pendingBoostFramesRef.current > 0) {
      pendingBoostFramesRef.current -= 1;
      if (pendingBoostFramesRef.current === 0) {
        boostEventCounterRef.current += 1;
      }
    }

    // update boost plume opacity decay
    if (boostRemainingSecondsRef.current > 0) {
      boostRemainingSecondsRef.current = Math.max(
        0,
        boostRemainingSecondsRef.current - clampedDelta,
      );
      const normalizedBoost = boostRemainingSecondsRef.current / VFX_BOARD_BOOST_DURATION_SECONDS;
      boostIntensityRef.current = normalizedBoost;
      boostPlumeMaterials.outerMaterial.opacity = normalizedBoost * 0.9;
      boostPlumeMaterials.innerMaterial.opacity = normalizedBoost * 1.0;
    } else {
      boostIntensityRef.current = 0;
      boostPlumeMaterials.outerMaterial.opacity = 0;
      boostPlumeMaterials.innerMaterial.opacity = 0;
    }

    // sync shader uniforms for warming glow, sun influence, and bright front-left lighting
    const isIsolatedScene = activeScene.sceneId !== 'overview';
    const shaderMaterials = modelMaterialsRef.current;
    for (let materialIndex = 0; materialIndex < shaderMaterials.length; materialIndex++) {
      const shaderMaterial = shaderMaterials[materialIndex];
      shaderMaterial.uniforms.uEmissiveIntensity.value = warmingGlow;
      shaderMaterial.uniforms.uSunInfluence.value = sunInfluence;
      shaderMaterial.uniforms.uCameraPos.value.copy(state.camera.position);
      if (isIsolatedScene) {
        shaderMaterial.uniforms.uSunPos.value.set(isolatedCenterX - 90, isolatedCenterY + 25, 45);
      } else {
        shaderMaterial.uniforms.uSunPos.value.copy(APP_SUN_POS);
      }
    }
  });

  const thrusterColor = new Color(SPACESHIP_THRUSTERS.color || '#00ffff');

  return (
    <>
      <group
        ref={shipGroupRef}
        name="spaceship-mesh"
        scale={[SPACESHIP_SCALE, SPACESHIP_SCALE, SPACESHIP_SCALE]}
      >
        <primitive object={clonedModel} rotation={SPACESHIP_ROTATION} />

        {/* cockpit internal pointLight mounted unconditionally with tier intensity multiplier */}
        <pointLight
          position={[
            SPACESHIP_COCKPIT_LIGHT.position.x,
            SPACESHIP_COCKPIT_LIGHT.position.y,
            SPACESHIP_COCKPIT_LIGHT.position.z,
          ]}
          intensity={
            SPACESHIP_COCKPIT_LIGHT.intensity * lightBudget.cockpitLightIntensityMultiplier
          }
          distance={SPACESHIP_COCKPIT_LIGHT.distance}
          color={SPACESHIP_COCKPIT_LIGHT.color}
        />

        {/* thruster centroid pointLight */}
        <pointLight
          position={[
            SPACESHIP_THRUSTERS.position.x,
            SPACESHIP_THRUSTERS.position.y,
            SPACESHIP_THRUSTERS.position.z,
          ]}
          intensity={SPACESHIP_THRUSTERS.intensity * lightBudget.thrusterLightIntensityMultiplier}
          distance={SPACESHIP_THRUSTERS.distance}
          color={thrusterColor}
        />

        {/* twin engine thrusters with glowing white cores and afterburner plumes */}
        {Array.from({ length: SPACESHIP_THRUSTERS.count }).map((_, thrusterIndex) => {
          const offsetX =
            (thrusterIndex - (SPACESHIP_THRUSTERS.count - 1) / 2) * SPACESHIP_THRUSTERS.spacing;
          return (
            <group
              key={`thruster-${thrusterIndex}`}
              position={[
                SPACESHIP_THRUSTERS.position.x + offsetX,
                SPACESHIP_THRUSTERS.position.y,
                SPACESHIP_THRUSTERS.position.z,
              ]}
            >
              <mesh>
                <sphereGeometry
                  args={[
                    SPACESHIP_THRUSTERS.coreRadius,
                    SPACESHIP_LIGHT_SPHERE_SEGMENTS,
                    SPACESHIP_LIGHT_SPHERE_SEGMENTS,
                  ]}
                />
                <meshStandardMaterial
                  color={thrusterColor}
                  emissive={thrusterColor}
                  emissiveIntensity={SPACESHIP_THRUSTERS.coreEmissiveIntensity}
                  toneMapped={false}
                  transparent
                  opacity={0.8}
                />
              </mesh>
              <mesh scale={[0.4, 0.4, 0.4]}>
                <sphereGeometry
                  args={[
                    SPACESHIP_THRUSTERS.coreRadius,
                    SPACESHIP_LIGHT_SPHERE_SEGMENTS,
                    SPACESHIP_LIGHT_SPHERE_SEGMENTS,
                  ]}
                />
                <meshStandardMaterial
                  color="#ffffff"
                  emissive="#ffffff"
                  emissiveIntensity={SPACESHIP_THRUSTERS.coreEmissiveIntensity * 2.0}
                  toneMapped={false}
                />
              </mesh>
              <mesh
                geometry={SHARED_PREVIEW_BOOST_PLUME_GEOMETRY}
                material={boostPlumeMaterials.outerMaterial}
              />
              <mesh
                geometry={SHARED_PREVIEW_BOOST_PLUME_GEOMETRY}
                material={boostPlumeMaterials.innerMaterial}
                scale={[
                  SPACESHIP_BOOST_PLUME_INNER_SCALE,
                  SPACESHIP_BOOST_PLUME_INNER_SCALE,
                  SPACESHIP_BOOST_PLUME_INNER_SCALE,
                ]}
              />
            </group>
          );
        })}

        {/* port (red) and starboard (green) navigation wing lights */}
        <mesh
          position={[
            -SPACESHIP_NAV_LIGHTS.position.x,
            SPACESHIP_NAV_LIGHTS.position.y,
            SPACESHIP_NAV_LIGHTS.position.z,
          ]}
        >
          <sphereGeometry
            args={[
              SPACESHIP_NAV_LIGHTS.size,
              SPACESHIP_LIGHT_SPHERE_SEGMENTS,
              SPACESHIP_LIGHT_SPHERE_SEGMENTS,
            ]}
          />
          <meshStandardMaterial
            color={SPACESHIP_NAV_LIGHTS.portColor}
            emissive={SPACESHIP_NAV_LIGHTS.portColor}
            emissiveIntensity={SPACESHIP_NAV_LIGHTS.emissiveIntensity}
            toneMapped={false}
          />
        </mesh>
        <mesh
          position={[
            SPACESHIP_NAV_LIGHTS.position.x,
            SPACESHIP_NAV_LIGHTS.position.y,
            SPACESHIP_NAV_LIGHTS.position.z,
          ]}
        >
          <sphereGeometry
            args={[
              SPACESHIP_NAV_LIGHTS.size,
              SPACESHIP_LIGHT_SPHERE_SEGMENTS,
              SPACESHIP_LIGHT_SPHERE_SEGMENTS,
            ]}
          />
          <meshStandardMaterial
            color={SPACESHIP_NAV_LIGHTS.starboardColor}
            emissive={SPACESHIP_NAV_LIGHTS.starboardColor}
            emissiveIntensity={SPACESHIP_NAV_LIGHTS.emissiveIntensity}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* staggered world-space slipstream rings */}
      <SpaceshipBoostRings
        spaceshipRef={shipGroupRef}
        boostEventCounterRef={boostEventCounterRef}
        resetCounter={resetCounter}
      />

      {/* zero-allocation ribbon engine trail */}
      {showTrail && (
        <SpaceshipTrail
          targetRef={shipGroupRef}
          color={themePrimary}
          width={SPACESHIP_TRAIL_WIDTH}
          length={SPACESHIP_TRAIL_LENGTH}
          resetCounter={resetCounter}
          boostIntensityRef={boostIntensityRef}
        />
      )}
    </>
  );
}

/**
 * Sets up, frames, and replays the active dedicated VFX Board scene from start to finish
 * @param props - active scene specification and live effect tuning sliders
 */
export function VfxBoardStage({
  activeScene,
  sunRadius,
  showPlanetRings,
  atmosphereOverspeedFactor,
  atmosphereReleaseHintFactor,
  spaceshipWarmingGlow,
  spaceshipSunInfluence,
  planetAnnihilationSpeed,
  cometAnnihilationSpeed,
  spaceshipCrashSpeed,
}: VfxBoardStageProps) {
  const { camera } = useThree();
  const { themeInterstellarComet, planetPalette, themePrimary } = useThemeColors();
  const resetCounter = useGameStore((state) => state.resetCounter);

  const planetOneColor = planetPalette[0]?.getStyle() ?? '#3366ff';
  const planetTwoColor = planetPalette[1]?.getStyle() ?? '#ff9933';
  const interstellarCometColor = themeInterstellarComet.getStyle();

  const { sceneId } = activeScene;

  // build clean scene-specific system data synchronized to the store's resetCounter
  const previewSystemData = useMemo(
    () =>
      buildSceneSystemData(
        activeScene,
        resetCounter,
        interstellarCometColor,
        planetOneColor,
        planetTwoColor,
        showPlanetRings,
      ),
    [
      activeScene,
      resetCounter,
      interstellarCometColor,
      planetOneColor,
      planetTwoColor,
      showPlanetRings,
    ],
  );

  const previewSystemRef = useRef<SystemRefData>(previewSystemData);
  const spaceshipRef = useRef<Object3D | null>(null);
  const shockwaveRef = useRef<Mesh>(null);

  const [activeBeamPoints, setActiveBeamPoints] = useState<[Vector3, Vector3] | null>(null);
  const [isSpaceshipVisible, setIsSpaceshipVisible] = useState(true);
  const beamTimerRef = useRef(0);
  const shockwaveTimerRef = useRef(0);
  const shockwaveDurationRef = useRef(VFX_BOARD_SHOCKWAVE_DURATION_SECONDS);
  const shockwaveConeReachRef = useRef(26);
  const shockwaveActiveRef = useRef(false);
  const cometAngleRef = useRef(-Math.PI / 2);
  const interstellarAngleRef = useRef(0);
  const sceneElapsedRef = useRef(0);
  const collapseElapsedRef = useRef(0);
  const collapseStartRadiusRef = useRef(68);
  const scheduledTimersRef = useRef<number[]>([]);
  const nextScoreIdRef = useRef(20000);

  // keep previewSystemRef pointing at the latest memoized system data without wiping emitter
  useEffect(() => {
    const existingEmitter = previewSystemRef.current?.emitAnnihilationDebris;
    if (existingEmitter) {
      previewSystemData.emitAnnihilationDebris = existingEmitter;
    }
    previewSystemRef.current = previewSystemData;
  }, [previewSystemData]);

  // clear scheduled beat timers on unmount
  useEffect(() => {
    return () => {
      for (const timerId of scheduledTimersRef.current) {
        window.clearTimeout(timerId);
      }
      scheduledTimersRef.current = [];
    };
  }, []);

  // execute full scene setup and replay whenever playId increments
  // biome-ignore lint/correctness/useExhaustiveDependencies: replay intentionally keys off activeScene.playId
  useEffect(() => {
    for (const timerId of scheduledTimersRef.current) {
      window.clearTimeout(timerId);
    }
    scheduledTimersRef.current = [];

    // snap camera immediately to the dedicated framing for this scene (and sun remnant)
    const cameraSetup =
      activeScene.sceneId === 'supernova'
        ? (VFX_BOARD_SUN_PHASE_CAMERAS[activeScene.sunPhase ?? 'normal'] ??
          VFX_BOARD_SCENE_CAMERAS.supernova)
        : activeScene.sceneId === 'orbital-debris' && activeScene.orbitalDebrisVariant === 'closeup'
          ? VFX_BOARD_ORBITAL_DEBRIS_CLOSEUP_CAMERA
          : VFX_BOARD_SCENE_CAMERAS[activeScene.sceneId];
    camera.position.set(cameraSetup.position[0], cameraSetup.position[1], cameraSetup.position[2]);
    camera.lookAt(cameraSetup.target[0], cameraSetup.target[1], cameraSetup.target[2]);

    // reset pooled orbiting debris chunks on every scene change or replay
    if (previewSystemRef.current.orbitalDebris) {
      clearOrbitalDebrisPool(previewSystemRef.current.orbitalDebris);
    }

    // reset transient local animation state
    setActiveBeamPoints(null);
    setIsSpaceshipVisible(true);
    beamTimerRef.current = 0;
    shockwaveActiveRef.current = false;
    cometAngleRef.current = -Math.PI / 2;
    interstellarAngleRef.current = 0;
    sceneElapsedRef.current = 0;
    collapseElapsedRef.current = 0;
    collapseStartRadiusRef.current = activeScene.sunPhase === 'supernova_flash' ? 56 : 68;
    if (shockwaveRef.current) {
      shockwaveRef.current.visible = false;
    }

    const currentStoreState = useGameStore.getState();
    const sunInitialState =
      activeScene.sceneId === 'supernova'
        ? resolveSunPhaseInitialState(activeScene.sunPhase)
        : { status: 'normal' as SunStatus, remnant: null, initialRadius: sunRadius };

    const isDemoTrajectory =
      activeScene.sceneId === 'indicators' && activeScene.indicatorKind === 'demo-trajectory';
    const isDemoWatermark =
      activeScene.sceneId === 'indicators' && activeScene.indicatorKind === 'demo-watermark';
    const isPortalScene = activeScene.sceneId === 'portal';
    const isPortalEmerge = isPortalScene && activeScene.portalAction === 'emerge';
    const activePortalPosition = isPortalScene
      ? VFX_BOARD_ISOLATED_STAGE_CENTER
      : VFX_BOARD_PORTAL_POSITION;

    // reset store state and increment resetCounter so all real entities re-initialize from frame 0
    useGameStore.setState({
      resetCounter: currentStoreState.resetCounter + 1,
      isLoadingLevel: false,
      gameStarted: true,
      levelFinished: false,
      gameOver: false,
      isStarting: isPortalEmerge,
      isFinishing: false,
      isPortalAnnihilated: false,
      portalPosition: new Vector3(...activePortalPosition),
      isPortalInitialized: true,
      lastPlanetDist: VFX_BOARD_PORTAL_POSITION[0],
      annihilatedPlanets: new Set<number>(),
      annihilatedRings: new Set<number>(),
      floatingScores: [],
      sunStatus: sunInitialState.status,
      sunRemnant: sunInitialState.remnant,
      orbitingPlanetIndex:
        activeScene.sceneId === 'planet-atmosphere' &&
        (atmosphereOverspeedFactor > 0 || atmosphereReleaseHintFactor > 0)
          ? 1
          : null,
      settings: {
        ...currentStoreState.settings,
        demoPlayer: {
          ...currentStoreState.settings.demoPlayer,
          enabled: isDemoTrajectory || isDemoWatermark,
          showTrajectory: isDemoTrajectory,
        },
      },
    });

    const scheduleTimer = (callback: () => void, delayMs: number) => {
      const timerId = window.setTimeout(callback, delayMs);
      scheduledTimersRef.current.push(timerId);
    };

    const playSceneSfx = (playCallback: () => void) => {
      if (useGameStore.getState().settings.sfxEnabled) {
        playCallback();
      }
    };

    const isolatedCenterX = VFX_BOARD_ISOLATED_STAGE_CENTER[0];
    const isolatedCenterY = VFX_BOARD_ISOLATED_STAGE_CENTER[1];
    const isolatedCenterZ = VFX_BOARD_ISOLATED_STAGE_CENTER[2];

    // schedule scene-specific visual effect execution with matching sound effects
    if (activeScene.sceneId === 'annihilation-laser') {
      scheduleTimer(() => {
        setActiveBeamPoints([
          new Vector3(isolatedCenterX + 40, isolatedCenterY + 12, isolatedCenterZ),
          new Vector3(isolatedCenterX - 40, isolatedCenterY + 12, isolatedCenterZ),
        ]);
        beamTimerRef.current = VFX_BOARD_BEAM_DURATION_SECONDS;
        playSceneSfx(() => sfx.playLaser());
        // annihilate Planet 1 so the laser scene plays out completely
        const planetOne = previewSystemRef.current.planets[1];
        if (planetOne) {
          planetOne.velocity.set(0, planetAnnihilationSpeed, 0);
        }
        useGameStore.getState().disablePlanet(1);
        playSceneSfx(() => sfx.playPlanetAnnihilation());
      }, VFX_BOARD_LASER_BEAT_MS);
    } else if (activeScene.sceneId === 'planet-annihilation') {
      scheduleTimer(() => {
        const planetOne = previewSystemRef.current.planets[1];
        if (planetOne) {
          planetOne.velocity.set(0, planetAnnihilationSpeed, 0);
        }
        useGameStore.getState().disablePlanet(1);
        playSceneSfx(() => sfx.playPlanetAnnihilation());
      }, VFX_BOARD_ANNIHILATION_BEAT_MS);
    } else if (activeScene.sceneId === 'comet-annihilation') {
      scheduleTimer(() => {
        const regularComet = previewSystemRef.current.planets[3];
        if (regularComet) {
          regularComet.velocity.set(cometAnnihilationSpeed, 0, 0);
        }
        useGameStore.getState().disablePlanet(3);
        playSceneSfx(() => sfx.playCometAnnihilation());
      }, VFX_BOARD_COMET_ANNIHILATION_BEAT_MS);
    } else if (activeScene.sceneId === 'annihilation-boost') {
      playSceneSfx(() => sfx.playLaser());
    } else if (activeScene.sceneId === 'spaceship-crash') {
      scheduleTimer(() => {
        setIsSpaceshipVisible(false);
        const coneParameters = calculateAnnihilationConeParameters(spaceshipCrashSpeed);
        const coneReach = 28 * coneParameters.coneLengthMultiplier;
        const expansionDuration = calculateShockwaveExpansionDuration(
          coneReach,
          spaceshipCrashSpeed,
          SHOCKWAVE_SPACESHIP_EXPANSION_DURATION,
        );

        shockwaveConeReachRef.current = coneReach;
        shockwaveDurationRef.current = expansionDuration;
        shockwaveTimerRef.current = 0;
        shockwaveActiveRef.current = true;

        if (shockwaveRef.current) {
          shockwaveRef.current.visible = true;
          shockwaveRef.current.position.set(
            isolatedCenterX,
            isolatedCenterY,
            isolatedCenterZ + 0.5,
          );
          shockwaveRef.current.rotation.set(0, 0, Math.atan2(0.5, 1));

          const shockwaveMaterial = shockwaveRef.current.material;
          if (shockwaveMaterial instanceof ShaderMaterial) {
            // keep shader mesh at full coneReach and animate uProgress/uInnerProgress inside the fragment shader
            shockwaveRef.current.scale.set(coneReach, coneReach, 1);
            shockwaveMaterial.uniforms.uProgress.value = 0;
            shockwaveMaterial.uniforms.uInnerProgress.value = 0;
            shockwaveMaterial.uniforms.uOpacity.value = 0;
            shockwaveMaterial.uniforms.uConeHalfAngle.value = coneParameters.coneHalfAngle;
            shockwaveMaterial.uniforms.uConeSoftness.value = SHOCKWAVE_CONE_EDGE_SOFTNESS;
            shockwaveMaterial.uniforms.uForwardDeform.value = 0;
            shockwaveMaterial.uniforms.uSeed.value = Math.random() * 100;
          } else {
            shockwaveRef.current.scale.set(0.01, 0.01, 1);
          }
        }

        previewSystemRef.current.emitAnnihilationDebris?.(
          isolatedCenterX,
          isolatedCenterY,
          isolatedCenterZ,
          spaceshipCrashSpeed * 0.85,
          spaceshipCrashSpeed * 0.42,
          3.8,
          coneParameters.coneHalfAngle,
          themePrimary.getStyle(),
          '#ffaa00',
          'spaceship',
          1.3,
        );
        playSceneSfx(() => sfx.playCrash());
      }, VFX_BOARD_CRASH_BEAT_MS);
    } else if (activeScene.sceneId === 'debris-burst') {
      const debrisKind = activeScene.debrisKind ?? 'planet';
      if (debrisKind === 'phase1-spark') {
        // stream periodic collapse spark bursts since phase1-spark emits 1 spark per call
        for (
          let streamIndex = 0;
          streamIndex < VFX_BOARD_PHASE1_SPARK_STREAM_COUNT + 2;
          streamIndex++
        ) {
          scheduleTimer(
            () => {
              const streamEmitter = previewSystemRef.current.emitAnnihilationDebris;
              if (!streamEmitter) {
                return;
              }
              if (streamIndex === 0) {
                playSceneSfx(() => sfx.playLaser());
              }
              for (let sparkRepeat = 0; sparkRepeat < 3; sparkRepeat++) {
                streamEmitter(
                  isolatedCenterX,
                  isolatedCenterY,
                  isolatedCenterZ,
                  0,
                  20,
                  6,
                  Math.PI,
                  '#ffdd88',
                  '#ff4422',
                  'phase1-spark',
                  1.2,
                );
              }
            },
            VFX_BOARD_DEBRIS_WAVE_DELAYS_MS[0] +
              streamIndex * VFX_BOARD_PHASE1_SPARK_STREAM_INTERVAL_MS,
          );
        }
      } else {
        // emit three staggered waves so chunks and sparks stay clearly visible
        VFX_BOARD_DEBRIS_WAVE_DELAYS_MS.forEach((delayMs, waveIndex) => {
          scheduleTimer(() => {
            const emitter = previewSystemRef.current.emitAnnihilationDebris;
            if (!emitter) {
              return;
            }
            if (debrisKind === 'planet') {
              emitter(
                isolatedCenterX,
                isolatedCenterY,
                isolatedCenterZ,
                0,
                20,
                6,
                Math.PI,
                planetOneColor,
                '#88ddff',
                'planet',
                1.0,
              );
              if (waveIndex === 0) {
                playSceneSfx(() => sfx.playPlanetAnnihilation());
              }
            } else if (debrisKind === 'comet') {
              emitter(
                isolatedCenterX - 10,
                isolatedCenterY,
                isolatedCenterZ,
                160,
                0,
                3.5,
                0.7,
                '#ffffff',
                interstellarCometColor,
                'comet',
                1.0,
              );
              if (waveIndex === 0) {
                playSceneSfx(() => sfx.playCometAnnihilation());
              }
            } else {
              emitter(
                isolatedCenterX - 10,
                isolatedCenterY - 4,
                isolatedCenterZ,
                150,
                60,
                3.8,
                0.65,
                themePrimary.getStyle(),
                '#ff6600',
                'spaceship',
                1.0,
              );
              if (waveIndex === 0) {
                playSceneSfx(() => sfx.playCrash());
              }
            }
          }, delayMs);
        });
      }
    } else if (activeScene.sceneId === 'orbital-debris') {
      const variant = activeScene.orbitalDebrisVariant ?? 'comet-planet';
      scheduleTimer(() => {
        if (!previewSystemRef.current.orbitalDebris) {
          previewSystemRef.current.orbitalDebris = createOrbitalDebrisPool();
        }
        const debrisPool = previewSystemRef.current.orbitalDebris;
        clearOrbitalDebrisPool(debrisPool);

        if (variant === 'closeup') {
          // display all three hoisted convex and concave shapes side by side tumbling slowly
          const heroOffsets = [-11, 0, 11];
          const heroColors: readonly [number, number, number][] = [
            [0.62, 0.56, 0.5],
            [0.48, 0.62, 0.72],
            [0.72, 0.44, 0.38],
          ];
          const heroColorHexes = ['#9e8f80', '#7a9eb8', '#b87061'];
          debrisPool.activeCount = 3;
          for (let heroIndex = 0; heroIndex < 3; heroIndex++) {
            const twoOffset = heroIndex * 2;
            const threeOffset = heroIndex * 3;
            const positionX = isolatedCenterX + heroOffsets[heroIndex];
            debrisPool.positions[twoOffset] = positionX;
            debrisPool.positions[twoOffset + 1] = isolatedCenterY;
            debrisPool.previousPositions[twoOffset] = positionX;
            debrisPool.previousPositions[twoOffset + 1] = isolatedCenterY;
            debrisPool.velocities[twoOffset] = 0;
            debrisPool.velocities[twoOffset + 1] = 0;
            debrisPool.masses[heroIndex] = 200;
            // disable gravity on stationary close-up shapes so no stray trajectory arcs appear
            debrisPool.sunGravityScales[heroIndex] = 0;
            debrisPool.radii[heroIndex] = 4.2;
            debrisPool.shapeVariants[heroIndex] = heroIndex;
            debrisPool.scaleFactors[threeOffset] = 1.0;
            debrisPool.scaleFactors[threeOffset + 1] = 1.0;
            debrisPool.scaleFactors[threeOffset + 2] = 1.0;
            debrisPool.rotations[threeOffset] = 0.35;
            debrisPool.rotations[threeOffset + 1] = 0.55;
            debrisPool.rotations[threeOffset + 2] = 0.2;
            debrisPool.spinRates[threeOffset] = 0.45;
            debrisPool.spinRates[threeOffset + 1] = 0.75;
            debrisPool.spinRates[threeOffset + 2] = 0.25;
            debrisPool.colors[threeOffset] = heroColors[heroIndex][0];
            debrisPool.colors[threeOffset + 1] = heroColors[heroIndex][1];
            debrisPool.colors[threeOffset + 2] = heroColors[heroIndex][2];
            debrisPool.colorHexes[heroIndex] = heroColorHexes[heroIndex];
            debrisPool.spawnSequence[heroIndex] = heroIndex;
          }
          playSceneSfx(() => sfx.playUIClick());
        } else if (variant === 'comet-planet') {
          const previewPlanet: CelestialBodyData = {
            id: 'vfx-debris-planet',
            position: new Vector3(95, 0, 0),
            velocity: new Vector3(0, 24, 0),
            mass: 3200,
            radius: 10,
            semiMajorAxis: 95,
            atmosphereRadius: 20,
            crashRadius: 10.5,
            color: planetOneColor,
            isPlanet: true,
          };
          const previewComet: CelestialBodyData = {
            id: 'vfx-debris-comet',
            position: new Vector3(101, 2, 0),
            velocity: new Vector3(-60, 360, 0),
            mass: 440,
            radius: 3.5,
            atmosphereRadius: 7,
            crashRadius: 4,
            color: interstellarCometColor,
            isComet: true,
          };
          spawnCollisionOrbitalDebris(
            debrisPool,
            previewPlanet,
            previewComet,
            seededRandom(activeScene.playId * 131 + 17),
            APP_SUN_POS,
            PHYSICS_SUN_MASS,
          );
          previewSystemRef.current.emitAnnihilationDebris?.(
            96,
            0,
            0,
            -20,
            180,
            6,
            Math.PI,
            planetOneColor,
            interstellarCometColor,
            'comet',
            1.1,
          );
          playSceneSfx(() => sfx.playCometAnnihilation());
        } else {
          const previewComet: CelestialBodyData = {
            id: 'vfx-debris-comet-heavy',
            position: new Vector3(95, 0, 0),
            velocity: new Vector3(0, 240, 0),
            mass: 440,
            radius: 3.5,
            atmosphereRadius: 7,
            crashRadius: 4,
            color: interstellarCometColor,
            isComet: true,
          };
          const previewSpaceship: CelestialBodyData = {
            id: 'vfx-debris-spaceship',
            position: new Vector3(99, -1, 0),
            velocity: new Vector3(-220, 90, 0),
            mass: SPACESHIP_MASS,
            radius: ORBITAL_DEBRIS_SPACESHIP_RADIUS,
            atmosphereRadius: ORBITAL_DEBRIS_SPACESHIP_RADIUS,
            crashRadius: ORBITAL_DEBRIS_SPACESHIP_RADIUS,
            color: ORBITAL_DEBRIS_SPACESHIP_HULL_COLOR,
          };
          spawnCollisionOrbitalDebris(
            debrisPool,
            previewComet,
            previewSpaceship,
            seededRandom(activeScene.playId * 173 + 29),
          );
          previewSystemRef.current.emitAnnihilationDebris?.(
            96,
            0,
            0,
            -110,
            165,
            3.5,
            0.7,
            ORBITAL_DEBRIS_SPACESHIP_HULL_COLOR,
            interstellarCometColor,
            'spaceship',
            1.2,
          );
          playSceneSfx(() => sfx.playCrash());
        }
      }, VFX_BOARD_POST_RESET_EMIT_DELAY_MS);
    } else if (activeScene.sceneId === 'supernova') {
      if (activeScene.sunPhase === 'supernova_flash') {
        playSceneSfx(() => sfx.playCrash());
        // transition out of the full-screen whiteout flash into collapse so it never gets stuck
        scheduleTimer(() => {
          useGameStore.setState({ sunStatus: 'collapsing' });
        }, VFX_BOARD_SUPERNOVA_FLASH_DURATION_MS);
      } else if (activeScene.sunPhase === 'collapsing') {
        playSceneSfx(() => sfx.playCrash());
      } else if (
        activeScene.sunPhase === 'white-dwarf' ||
        activeScene.sunPhase === 'neutron-star' ||
        activeScene.sunPhase === 'black-hole'
      ) {
        playSceneSfx(() => sfx.playSunFall());
      }
    } else if (activeScene.sceneId === 'portal') {
      if (activeScene.portalAction === 'emerge') {
        playSceneSfx(() => sfx.playPortalEmerge());
      } else if (activeScene.portalAction === 'victory') {
        scheduleTimer(() => {
          setIsSpaceshipVisible(false);
          useGameStore.setState({ isFinishing: true });
          playSceneSfx(() => sfx.playPortalEnter());
        }, VFX_BOARD_PORTAL_VICTORY_ENTRY_MS);
      } else {
        scheduleTimer(() => {
          useGameStore.setState({ isPortalAnnihilated: true });
          playSceneSfx(() => sfx.playSunFall());
        }, VFX_BOARD_PORTAL_BEAT_MS);
      }
    } else if (activeScene.sceneId === 'floating-scores') {
      scheduleTimer(() => {
        const scoreIdentifier = nextScoreIdRef.current++;
        useGameStore.setState({
          floatingScores: [
            {
              id: scoreIdentifier,
              value: activeScene.floatingScoreValue ?? 100,
              multiplier: activeScene.floatingScoreMultiplier,
              position: new Vector3(isolatedCenterX, isolatedCenterY + 18, isolatedCenterZ + 10),
              startTime: performance.now(),
            },
          ],
        });
        playSceneSfx(() => sfx.playUIClick());
      }, VFX_BOARD_POST_RESET_EMIT_DELAY_MS);
    }
  }, [activeScene.playId]);

  // live-sync Atmosphere warning and release-timing sliders while inspecting Planet & Atmosphere
  useEffect(() => {
    if (sceneId === 'planet-atmosphere') {
      const hasHintOrWarning = atmosphereOverspeedFactor > 0 || atmosphereReleaseHintFactor > 0;
      const currentSettings = useGameStore.getState().settings;
      if (atmosphereReleaseHintFactor > 0 && currentSettings.difficultyPreset !== 'easy') {
        useGameStore.setState({
          orbitingPlanetIndex: 1,
          settings: {
            ...currentSettings,
            difficultyPreset: 'easy',
          },
        });
      } else {
        useGameStore.setState({ orbitingPlanetIndex: hasHintOrWarning ? 1 : null });
      }
    }
  }, [sceneId, atmosphereOverspeedFactor, atmosphereReleaseHintFactor]);

  // per-frame updates for Comets, Sun radius, laser timer, and crash shockwave cone
  useFrame((_state, delta) => {
    const clampedDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
    const systemData = previewSystemRef.current;
    sceneElapsedRef.current += clampedDelta;

    // sync Sun radius slider live, or animate expanding/collapsing supernova phases off live store status
    if (systemData.highFrequencyTelemetry) {
      if (sceneId !== 'supernova') {
        systemData.highFrequencyTelemetry.previousSunRadius =
          systemData.highFrequencyTelemetry.sunRadius;
        systemData.highFrequencyTelemetry.sunRadius = sunRadius;
      } else {
        const currentSunStatus = useGameStore.getState().sunStatus;
        if (currentSunStatus === 'supernova_expanding') {
          const nextRadius = Math.min(72, 18 + sceneElapsedRef.current * 24);
          systemData.highFrequencyTelemetry.previousSunRadius =
            systemData.highFrequencyTelemetry.sunRadius;
          systemData.highFrequencyTelemetry.sunRadius = nextRadius;
        } else if (currentSunStatus === 'collapsing') {
          collapseElapsedRef.current += clampedDelta;
          const nextRadius = Math.max(
            4,
            collapseStartRadiusRef.current - collapseElapsedRef.current * 44,
          );
          systemData.highFrequencyTelemetry.previousSunRadius =
            systemData.highFrequencyTelemetry.sunRadius;
          systemData.highFrequencyTelemetry.sunRadius = nextRadius;
        }
      }
    }

    // sync Atmosphere warning / release-timing tint factors
    systemData.orbitOverspeedFactor =
      sceneId === 'planet-atmosphere' ? atmosphereOverspeedFactor : 0;
    systemData.orbitReleaseHintFactor =
      sceneId === 'planet-atmosphere' ? atmosphereReleaseHintFactor : 0;

    // animate regular Comet so its solar-wind Comet Tail streams continuously
    const regularComet = systemData.planets[3];
    if (regularComet && !regularComet.isDormant) {
      if (sceneId === 'comet-annihilation') {
        const positionX = VFX_BOARD_ISOLATED_STAGE_CENTER[0] - 28 + sceneElapsedRef.current * 64;
        regularComet.position.set(
          positionX,
          VFX_BOARD_ISOLATED_STAGE_CENTER[1],
          VFX_BOARD_ISOLATED_STAGE_CENTER[2],
        );
        regularComet.velocity.set(cometAnnihilationSpeed, 0, 0);
      } else {
        cometAngleRef.current += clampedDelta * VFX_BOARD_REGULAR_COMET_ORBIT_SPEED;
        const regularAngle = cometAngleRef.current;
        regularComet.currentAngle = regularAngle;
        regularComet.position.set(
          Math.cos(regularAngle) * VFX_BOARD_REGULAR_COMET_ORBIT_RADIUS,
          Math.sin(regularAngle) * VFX_BOARD_REGULAR_COMET_ORBIT_RADIUS,
          0,
        );
        scratchDirection.set(-Math.sin(regularAngle), Math.cos(regularAngle), 0);
        regularComet.velocity.copy(scratchDirection).multiplyScalar(220);
      }
    }

    // animate Interstellar Comet along its counter-rotating path
    const interstellarComet = systemData.planets[4];
    if (interstellarComet && !interstellarComet.isDormant) {
      interstellarAngleRef.current += clampedDelta * VFX_BOARD_INTERSTELLAR_COMET_ORBIT_SPEED;
      const interstellarAngle = interstellarAngleRef.current;
      interstellarComet.currentAngle = interstellarAngle;
      interstellarComet.position.set(
        Math.cos(interstellarAngle) * VFX_BOARD_INTERSTELLAR_COMET_ORBIT_RADIUS,
        Math.sin(interstellarAngle) * VFX_BOARD_INTERSTELLAR_COMET_ORBIT_RADIUS,
        0,
      );
      scratchDirection.set(Math.sin(interstellarAngle), -Math.cos(interstellarAngle), 0);
      interstellarComet.velocity.copy(scratchDirection).multiplyScalar(310);
    }

    // hide Annihilation laser beam once its flash timer expires
    if (beamTimerRef.current > 0) {
      beamTimerRef.current -= clampedDelta;
      if (beamTimerRef.current <= 0) {
        beamTimerRef.current = 0;
        setActiveBeamPoints(null);
      }
    }

    // animate Spaceship crash shockwave cone expansion and fade-out matching use-spaceship-effects
    if (shockwaveActiveRef.current && shockwaveRef.current) {
      shockwaveTimerRef.current += clampedDelta;
      const shockwaveMaterial = shockwaveRef.current.material;
      if (shockwaveMaterial instanceof ShaderMaterial) {
        const expansionDuration = shockwaveDurationRef.current;
        const expansionProgress = Math.min(1, shockwaveTimerRef.current / expansionDuration);
        const fadeOutStart = expansionDuration * 0.5;
        const fadeOutDuration = Math.max(0.05, VFX_BOARD_SHOCKWAVE_DURATION_SECONDS - fadeOutStart);
        const fadeOutProgress = Math.min(
          1,
          Math.max(0, (shockwaveTimerRef.current - fadeOutStart) / fadeOutDuration),
        );
        const fadeInAlpha = Math.min(1, expansionProgress * 2.5);
        const innerProgress = 1.0 - (1.0 - fadeOutProgress) ** 2;

        shockwaveMaterial.uniforms.uProgress.value = expansionProgress;
        shockwaveMaterial.uniforms.uInnerProgress.value = innerProgress;
        shockwaveMaterial.uniforms.uOpacity.value =
          fadeInAlpha * Math.max(0, 1.0 - fadeOutProgress) * SHOCKWAVE_CONE_MIST_OPACITY;

        if (shockwaveTimerRef.current >= VFX_BOARD_SHOCKWAVE_DURATION_SECONDS) {
          shockwaveMaterial.uniforms.uOpacity.value = 0;
          shockwaveActiveRef.current = false;
          shockwaveRef.current.visible = false;
        }
      } else if (shockwaveMaterial instanceof MeshBasicMaterial) {
        const progress = Math.min(
          1,
          shockwaveTimerRef.current / VFX_BOARD_SHOCKWAVE_DURATION_SECONDS,
        );
        const scaleRadius = Math.max(0.01, progress * shockwaveConeReachRef.current);
        shockwaveRef.current.scale.set(scaleRadius, scaleRadius, 1);
        shockwaveMaterial.opacity = Math.max(0, 1 - progress);

        if (progress >= 1) {
          shockwaveActiveRef.current = false;
          shockwaveRef.current.visible = false;
        }
      }
    }

    // advance live orbiting debris chunks or spin close-up inspection shapes
    if (sceneId === 'orbital-debris' && systemData.orbitalDebris) {
      const debrisPool = systemData.orbitalDebris;
      if (debrisPool.activeCount > 0) {
        if (activeScene.orbitalDebrisVariant === 'closeup') {
          for (let chunkIndex = 0; chunkIndex < debrisPool.activeCount; chunkIndex++) {
            const threeOffset = chunkIndex * 3;
            debrisPool.rotations[threeOffset] += debrisPool.spinRates[threeOffset] * clampedDelta;
            debrisPool.rotations[threeOffset + 1] +=
              debrisPool.spinRates[threeOffset + 1] * clampedDelta;
            debrisPool.rotations[threeOffset + 2] +=
              debrisPool.spinRates[threeOffset + 2] * clampedDelta;
          }
        } else {
          stepOrbitalDebrisPool(
            debrisPool,
            APP_SUN_POS,
            sunRadius,
            PHYSICS_SUN_MASS,
            systemData.planets,
            scratchEmptyAnnihilatedSet,
            undefined,
            450,
            clampedDelta * SPACESHIP_SPEED_MULTIPLIER,
            scratchDebrisStepEvents,
          );
        }
      }
    }
  });

  // determine per-scene visibility so every effect renders in a clean, focused stage
  const isBackgroundScene = sceneId === 'background';
  const backgroundLayer = activeScene.backgroundLayer ?? 'all';
  const showStars = isBackgroundScene
    ? backgroundLayer === 'all' || backgroundLayer === 'stars'
    : true;
  const showConstellations = isBackgroundScene
    ? backgroundLayer === 'all' || backgroundLayer === 'constellations'
    : sceneId === 'overview';
  const showNebulae = isBackgroundScene
    ? backgroundLayer === 'all' || backgroundLayer === 'nebulae'
    : sceneId === 'overview';
  const showMilkyWay = isBackgroundScene
    ? backgroundLayer === 'all' || backgroundLayer === 'milky-way'
    : sceneId === 'overview';
  const showGalaxies = isBackgroundScene
    ? backgroundLayer === 'all' || backgroundLayer === 'galaxies'
    : sceneId === 'overview';

  const showSun =
    sceneId === 'overview' ||
    sceneId === 'sun' ||
    sceneId === 'supernova' ||
    sceneId === 'comets' ||
    sceneId === 'indicators' ||
    (sceneId === 'orbital-debris' && activeScene.orbitalDebrisVariant !== 'closeup');

  const startPortalInitialPosition = useMemo(
    () =>
      new Vector3(
        VFX_BOARD_ISOLATED_STAGE_CENTER[0] + VFX_BOARD_PLANET_ONE_ATMOSPHERE_RADIUS,
        VFX_BOARD_ISOLATED_STAGE_CENTER[1],
        VFX_BOARD_ISOLATED_STAGE_CENTER[2],
      ),
    [],
  );

  const showSolarSystem =
    sceneId === 'overview' ||
    sceneId === 'annihilation-laser' ||
    sceneId === 'planet-annihilation' ||
    sceneId === 'comet-annihilation' ||
    sceneId === 'planet-atmosphere' ||
    sceneId === 'comets' ||
    sceneId === 'floating-scores' ||
    sceneId === 'indicators' ||
    (sceneId === 'portal' && activeScene.portalAction === 'emerge');

  const showSpaceship =
    sceneId === 'overview' ||
    sceneId === 'annihilation-laser' ||
    sceneId === 'spaceship-crash' ||
    sceneId === 'spaceship-hull' ||
    sceneId === 'annihilation-boost' ||
    sceneId === 'spaceship-trail' ||
    (sceneId === 'portal' &&
      (activeScene.portalAction === 'emerge' || activeScene.portalAction === 'victory'));

  const showSpaceshipTrail =
    sceneId === 'overview' || sceneId === 'annihilation-boost' || sceneId === 'spaceship-trail';

  const showEndPortal =
    sceneId === 'overview' ||
    sceneId === 'indicators' ||
    (sceneId === 'portal' && activeScene.portalAction !== 'emerge');

  const showStartPortal = sceneId === 'portal' && activeScene.portalAction === 'emerge';

  const showOrbitLines =
    sceneId === 'overview' ||
    (sceneId === 'indicators' && activeScene.indicatorKind === 'orbit-lines');

  const showTargetLines =
    sceneId === 'overview' ||
    (sceneId === 'indicators' && activeScene.indicatorKind === 'target-lines');

  return (
    <>
      <Background
        showStars={showStars}
        showConstellations={showConstellations}
        showNebulae={showNebulae}
        showMilkyWay={showMilkyWay}
        showGalaxies={showGalaxies}
      />
      <DemoWatermark />
      <Effects />

      {/* unconditional ambient + directional fill lighting so every scene is clearly illuminated */}
      <ambientLight intensity={0.75} />
      <directionalLight position={[-80, 60, 140]} intensity={2.4} />

      <group>
        {showSun && (
          <Sun
            key={`sun-${sceneId}-${activeScene.sunPhase ?? 'normal'}`}
            systemRef={previewSystemRef}
          />
        )}
        {showSolarSystem && (
          <SolarSystem systemRef={previewSystemRef} systemData={previewSystemData} />
        )}
        <AnnihilationDebris systemRef={previewSystemRef} />
        <OrbitalDebris systemRef={previewSystemRef} />
        <AnnihilationBeam points={activeBeamPoints} />
        <Shockwave ref={shockwaveRef} />
        {showStartPortal && (
          <Portal
            type="start"
            initialPosition={startPortalInitialPosition}
            systemRef={previewSystemRef}
          />
        )}
        {showEndPortal && <Portal type="end" systemRef={previewSystemRef} />}
        {showOrbitLines && <OrbitLines systemData={previewSystemData} />}
        {showTargetLines && <TargetLines systemData={previewSystemData} />}
        <DemoTrajectoryOverlay systemRef={previewSystemRef} />
        {showSpaceship && (
          <React.Suspense fallback={null}>
            <VfxSpaceshipPreview
              activeScene={activeScene}
              visible={isSpaceshipVisible}
              showTrail={showSpaceshipTrail}
              warmingGlow={spaceshipWarmingGlow}
              sunInfluence={spaceshipSunInfluence}
              spaceshipRef={spaceshipRef}
              resetCounter={resetCounter}
            />
          </React.Suspense>
        )}
        <FloatingScores />
      </group>
    </>
  );
}
