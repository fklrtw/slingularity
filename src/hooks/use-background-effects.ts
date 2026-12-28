import { useFrame, useThree } from '@react-three/fiber';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BufferGeometry, Group, ShaderMaterial } from 'three';
import {
  Color,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  BufferGeometry as THREE_BufferGeometry,
  Vector2,
  Vector3,
} from 'three';
import {
  BACKGROUND_DSO_GALAXY_MAX_COUNT,
  BACKGROUND_DSO_NEBULA_MAX_COUNT,
  BACKGROUND_FALLBACK_STAR_COUNT,
  BACKGROUND_GALAXY_COUNT,
  BACKGROUND_MOTION_SPEED,
  BACKGROUND_NEBULA_PLANE_SIZE,
  BACKGROUND_PAN_PARALLAX_FACTOR,
  BACKGROUND_RANDOM_START_RANGE,
  BACKGROUND_SKY_DOME_Z_OFFSET,
  BACKGROUND_SPHERE_RADIUS_CONSTELLATIONS,
  BACKGROUND_SPHERE_RADIUS_GALAXIES,
  BACKGROUND_SPHERE_RADIUS_NEBULAE,
  BACKGROUND_SPHERE_RADIUS_STARS,
  BACKGROUND_STAR_ALPHA,
  BACKGROUND_STAR_ATTENUATION_DIST,
  BACKGROUND_STAR_CONSTELLATION_MULT,
  BACKGROUND_STAR_MIN_SIZE,
  BACKGROUND_STAR_SIZE_VARIANCE,
} from '../components/environment/background.config';
import type { GalaxyData } from '../entities/background/galaxies';
import { getJ2000GalacticRotation } from '../entities/background/milky-way';
import { useGameStore } from '../store';
import { seededRandom } from '../utils/random';
import { useThemeColors } from './use-theme-colors';

/**
 * Interface for remote GeoJSON celestial data features
 */
interface CelestialFeature {
  geometry: {
    type: 'Point' | 'LineString' | 'MultiLineString';
    coordinates: number[] | number[][] | number[][][];
  };
  properties?: {
    mag?: number;
    bv?: number;
    type?: string;
    dim?: string | number;
    desig?: string;
  };
}

/**
 * Structure representing a parsed GeoJSON feature collection
 */
interface CelestialFeatureCollection {
  features: CelestialFeature[];
}

/**
 * Cached remote star, constellation, and bright DSO catalog payloads
 */
interface CachedCelestialData {
  stars: CelestialFeatureCollection | null;
  constellations: CelestialFeatureCollection | null;
  dsos: CelestialFeatureCollection | null;
}

/**
 * Data structure describing a single nebula placed on the celestial sphere
 */
export interface NebulaCatalogEntry {
  position: Vector3;
  rotation: Euler;
  color: Color;
  size: number;
  noiseOffset: Vector2;
}

/**
 * Properties for the useBackgroundEffects hook
 */
export interface UseBackgroundEffectsProps {
  groupRef: React.RefObject<Group | null>;
  materialRef: React.RefObject<ShaderMaterial | null>;
}

const STARS_GEOJSON_URL =
  'https://raw.githubusercontent.com/dieghernan/celestial_data/main/data/stars.6.min.geojson';
const CONSTELLATIONS_GEOJSON_URL =
  'https://raw.githubusercontent.com/dieghernan/celestial_data/main/data/constellations.lines.min.geojson';
const DSOS_BRIGHT_GEOJSON_URL =
  'https://raw.githubusercontent.com/dieghernan/celestial_data/main/data/dsos.bright.min.geojson';

const GALAXY_DSO_TYPES = new Set(['g', 's', 's0', 'e', 'i', 'sd']);
const NEBULA_DSO_TYPES = new Set(['en', 'rn', 'bn', 'pn', 'snr', 'sfr']);

let cachedCelestialData: CachedCelestialData | null = null;
let celestialDataPromise: Promise<CachedCelestialData> | null = null;

/**
 * Clears the module-level celestial GeoJSON cache
 *
 * Primarily intended for resetting state between unit tests.
 */
export function clearCelestialDataCache(): void {
  cachedCelestialData = null;
  celestialDataPromise = null;
}

/**
 * Converts celestial longitude and latitude in degrees to 3D Cartesian coordinates on a sphere
 *
 * @param longitudeDegrees - Right ascension or longitude in degrees
 * @param latitudeDegrees - Declination or latitude in degrees
 * @param radius - Radius of the target celestial sphere
 */
export function sphericalToCartesian(
  longitudeDegrees: number,
  latitudeDegrees: number,
  radius: number,
): [number, number, number] {
  const longitudeRadians = (longitudeDegrees * Math.PI) / 180;
  const latitudeRadians = (latitudeDegrees * Math.PI) / 180;
  const cosineLatitude = Math.cos(latitudeRadians);

  const coordinateX = radius * cosineLatitude * Math.sin(longitudeRadians);
  const coordinateY = radius * Math.sin(latitudeRadians);
  const coordinateZ = -radius * cosineLatitude * Math.cos(longitudeRadians);
  return [coordinateX, coordinateY, coordinateZ];
}

/**
 * Parses a DSO angular dimension value (e.g. "178x63" or numeric arcminutes) into its major axis
 *
 * @param dimension - Raw `dim` property from the DSO catalog
 */
export function parseDsoAngularSize(dimension: string | number | undefined): number {
  if (typeof dimension === 'number' && Number.isFinite(dimension) && dimension > 0) {
    return dimension;
  }
  if (typeof dimension === 'string') {
    const match = dimension.match(/(\d+(?:\.\d+)?)/);
    if (match) {
      const parsed = Number.parseFloat(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }
  return 15;
}

/**
 * Maps an astronomical B-V color index to a natural star RGB color scaled by brightness
 *
 * Keeps tints restrained so stars read as crisp white with subtle blue-white O/B
 * and warm cream/amber K/M spectral variation.
 *
 * @param bvIndex - Optional B-V color index (typically in [-0.4, 2.0])
 * @param brightness - Linear brightness multiplier
 * @param targetColor - Mutable Three.js Color instance to populate
 */
export function bvIndexToStarColor(
  bvIndex: number | undefined,
  brightness: number,
  targetColor: Color,
): Color {
  const clampedBv = Math.max(-0.4, Math.min(2.0, bvIndex ?? 0.2));

  let redChannel = 1.0;
  let greenChannel = 1.0;
  let blueChannel = 1.0;

  if (clampedBv < 0.2) {
    // subtle blue-white tint for hot O/B/A stars
    const temperatureFactor = (0.2 - clampedBv) / 0.6;
    redChannel = 1.0 - 0.16 * temperatureFactor;
    greenChannel = 1.0 - 0.06 * temperatureFactor;
    blueChannel = 1.0;
  } else if (clampedBv > 0.45) {
    // gentle warm cream to soft amber tint for cooler G/K/M stars
    const temperatureFactor = (clampedBv - 0.45) / 1.55;
    redChannel = 1.0;
    greenChannel = 1.0 - 0.22 * temperatureFactor;
    blueChannel = 1.0 - 0.44 * temperatureFactor;
  }

  return targetColor.setRGB(
    redChannel * brightness,
    greenChannel * brightness,
    blueChannel * brightness,
  );
}

/**
 * Computes a star's rendered point size monotonically from its apparent magnitude
 *
 * Brighter stars (lower magnitude values) always render strictly larger than dimmer ones.
 *
 * @param magnitude - Apparent visual magnitude of the star
 * @param isConstellationStar - Whether the star belongs to a constellation line segment
 */
export function magnitudeToStarSize(magnitude: number, isConstellationStar: boolean): number {
  const clampedMagnitude = Math.max(-1.5, Math.min(6.5, magnitude));
  const normalizedBrightness = (6.5 - clampedMagnitude) / 8.0;
  let computedSize = BACKGROUND_STAR_MIN_SIZE + normalizedBrightness ** 1.45 * 7.5;

  if (isConstellationStar) {
    computedSize = (computedSize + 1.2) * BACKGROUND_STAR_CONSTELLATION_MULT;
  }

  return computedSize;
}

/**
 * Builds a deterministic fallback procedural 3D starfield when remote GeoJSON fails to load
 *
 * @param detailLevel - Active graphics detail preset
 */
function buildFallbackStarGeometry(detailLevel: 'low' | 'medium' | 'high'): BufferGeometry {
  const randomGenerator = seededRandom(4201);
  const starCount =
    detailLevel === 'high'
      ? BACKGROUND_FALLBACK_STAR_COUNT
      : detailLevel === 'medium'
        ? Math.floor(BACKGROUND_FALLBACK_STAR_COUNT * 0.65)
        : Math.floor(BACKGROUND_FALLBACK_STAR_COUNT * 0.35);

  const starPositions: number[] = [];
  const starColors: number[] = [];
  const starSizes: number[] = [];
  const starSparkles: number[] = [];
  const scratchColor = new Color();

  for (let starIndex = 0; starIndex < starCount; starIndex++) {
    // uniform spherical point sampling using inverse cosine for elevation
    const longitudeDegrees = randomGenerator() * 360 - 180;
    const latitudeDegrees = (Math.acos(2 * randomGenerator() - 1) * 180) / Math.PI - 90;
    const position = sphericalToCartesian(
      longitudeDegrees,
      latitudeDegrees,
      BACKGROUND_SPHERE_RADIUS_STARS,
    );
    starPositions.push(position[0], position[1], position[2]);

    // skew magnitudes toward fainter stars to resemble the real night sky
    const magnitude = 6.0 - randomGenerator() ** 2.6 * BACKGROUND_STAR_SIZE_VARIANCE;
    const bvIndex = -0.25 + randomGenerator() * 1.85;
    const brightness = Math.max(0.32, 1.0 - magnitude / 9.5);
    bvIndexToStarColor(bvIndex, brightness, scratchColor);
    starColors.push(scratchColor.r, scratchColor.g, scratchColor.b);

    starSizes.push(magnitudeToStarSize(magnitude, false));
    starSparkles.push(randomGenerator() < 0.2 ? randomGenerator() * 100.0 : 0.0);
  }

  const geometry = new THREE_BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(starPositions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(starColors, 3));
  geometry.setAttribute('size', new Float32BufferAttribute(starSizes, 1));
  geometry.setAttribute('sparkle', new Float32BufferAttribute(starSparkles, 1));
  return geometry;
}

/**
 * Builds star and constellation BufferGeometries on the 3D celestial sphere from cached GeoJSON
 *
 * @param starsData - Cached stars GeoJSON payload
 * @param constellationsData - Cached constellations GeoJSON payload
 * @param detailLevel - Active graphics detail preset
 */
function buildCatalogGeometries(
  starsData: CelestialFeatureCollection,
  constellationsData: CelestialFeatureCollection,
  detailLevel: 'low' | 'medium' | 'high',
): { starGeometry: BufferGeometry; constellationGeometry: BufferGeometry } {
  const randomGenerator = seededRandom(1337);
  const constellationPoints: number[] = [];
  const constellationStarIds = new Set<string>();

  const registerConstellationStar = (coordinate: number[]) => {
    constellationStarIds.add(`${coordinate[0].toFixed(2)},${coordinate[1].toFixed(2)}`);
  };

  for (const feature of constellationsData.features) {
    const geometryType = feature.geometry.type;
    if (geometryType !== 'LineString' && geometryType !== 'MultiLineString') {
      continue;
    }

    const lineGroups =
      geometryType === 'MultiLineString'
        ? (feature.geometry.coordinates as number[][][])
        : [feature.geometry.coordinates as number[][]];

    for (const coordinates of lineGroups) {
      for (let segmentIndex = 0; segmentIndex < coordinates.length - 1; segmentIndex++) {
        const startCoordinate = coordinates[segmentIndex];
        const endCoordinate = coordinates[segmentIndex + 1];
        registerConstellationStar(startCoordinate);
        registerConstellationStar(endCoordinate);

        const startPosition = sphericalToCartesian(
          startCoordinate[0],
          startCoordinate[1],
          BACKGROUND_SPHERE_RADIUS_CONSTELLATIONS,
        );
        const endPosition = sphericalToCartesian(
          endCoordinate[0],
          endCoordinate[1],
          BACKGROUND_SPHERE_RADIUS_CONSTELLATIONS,
        );
        constellationPoints.push(
          startPosition[0],
          startPosition[1],
          startPosition[2],
          endPosition[0],
          endPosition[1],
          endPosition[2],
        );
      }
    }
  }

  const constellationGeometry = new THREE_BufferGeometry();
  constellationGeometry.setAttribute(
    'position',
    new Float32BufferAttribute(constellationPoints, 3),
  );

  const starPositions: number[] = [];
  const starColors: number[] = [];
  const starSizes: number[] = [];
  const starSparkles: number[] = [];
  const scratchColor = new Color();

  for (const feature of starsData.features) {
    if (feature.geometry.type !== 'Point') {
      continue;
    }

    const [longitudeDegrees, latitudeDegrees] = feature.geometry.coordinates as number[];
    const magnitude = feature.properties?.mag ?? 6;
    const isConstellationStar = constellationStarIds.has(
      `${longitudeDegrees.toFixed(2)},${latitudeDegrees.toFixed(2)}`,
    );

    // filter stars by magnitude based on detail level
    if (detailLevel === 'low' && magnitude > 4.5 && !isConstellationStar) {
      continue;
    }
    if (detailLevel === 'medium' && magnitude > 5.5 && !isConstellationStar) {
      continue;
    }

    const position = sphericalToCartesian(
      longitudeDegrees,
      latitudeDegrees,
      BACKGROUND_SPHERE_RADIUS_STARS,
    );
    starPositions.push(position[0], position[1], position[2]);

    const brightness = Math.max(0.32, 1.0 - magnitude / 9.5);
    bvIndexToStarColor(feature.properties?.bv, brightness, scratchColor);
    starColors.push(scratchColor.r, scratchColor.g, scratchColor.b);

    starSizes.push(magnitudeToStarSize(magnitude, isConstellationStar));
    starSparkles.push(randomGenerator() < 0.2 ? randomGenerator() * 100.0 : 0.0);
  }

  const starGeometry = new THREE_BufferGeometry();
  starGeometry.setAttribute('position', new Float32BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('color', new Float32BufferAttribute(starColors, 3));
  starGeometry.setAttribute('size', new Float32BufferAttribute(starSizes, 1));
  starGeometry.setAttribute('sparkle', new Float32BufferAttribute(starSparkles, 1));

  return { starGeometry, constellationGeometry };
}

/**
 * Fetches and caches the remote star, constellation, and bright DSO catalogs once per session
 */
function fetchCelestialDataOnce(): Promise<CachedCelestialData> {
  if (cachedCelestialData) {
    return Promise.resolve(cachedCelestialData);
  }

  if (celestialDataPromise) {
    return celestialDataPromise;
  }

  const starsAndConstellationsPromise = Promise.all([
    fetch(STARS_GEOJSON_URL).then((response) => response.json()),
    fetch(CONSTELLATIONS_GEOJSON_URL).then((response) => response.json()),
  ])
    .then(([stars, constellations]) => {
      if (!stars?.features || !constellations?.features) {
        return { stars: null, constellations: null };
      }
      return { stars, constellations };
    })
    .catch(() => ({ stars: null, constellations: null }));

  const dsosPromise = fetch(DSOS_BRIGHT_GEOJSON_URL)
    .then((response) => response.json())
    .then((dsos) => (dsos?.features ? (dsos as CelestialFeatureCollection) : null))
    .catch(() => null);

  celestialDataPromise = Promise.all([starsAndConstellationsPromise, dsosPromise]).then(
    ([baseCatalog, dsos]) => {
      cachedCelestialData = {
        stars: baseCatalog.stars,
        constellations: baseCatalog.constellations,
        dsos,
      };
      return cachedCelestialData;
    },
  );

  return celestialDataPromise;
}

/**
 * Computes an inward-facing Euler rotation for a tangent plane on a sphere
 *
 * @param position - World position on the celestial sphere surface
 * @param rollRadians - Random in-plane rotation angle around the surface normal
 */
function createInwardTangentRotation(position: Vector3, rollRadians: number): Euler {
  const originPoint = new Vector3(0, 0, 0);
  const upVector =
    Math.abs(position.y) > position.length() * 0.95 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
  const lookAtMatrix = new Matrix4().lookAt(position, originPoint, upVector);
  const orientationQuaternion = new Quaternion().setFromRotationMatrix(lookAtMatrix);
  const rollQuaternion = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rollRadians);
  orientationQuaternion.multiply(rollQuaternion);
  return new Euler().setFromQuaternion(orientationQuaternion);
}

/**
 * Builds galaxy instances from the real J2000 bright DSO catalog or falls back to sparse procedural galaxies
 *
 * @param dsos - Optional cached bright DSO feature collection
 * @param detailLevel - Active graphics detail preset
 * @param resetCounter - Level seed offset for fallback generation and roll angles
 * @param galaxyPalette - Theme palette used when a catalog entry lacks B-V data
 * @param textMain - Neutral highlight color used for subtle palette blending
 */
function buildGalaxyData(
  dsos: CelestialFeatureCollection | null,
  detailLevel: 'low' | 'medium' | 'high',
  resetCounter: number,
  galaxyPalette: Color[],
  textMain: Color,
): GalaxyData[] {
  if (detailLevel === 'low') {
    return [];
  }

  const maxCount =
    detailLevel === 'high'
      ? BACKGROUND_DSO_GALAXY_MAX_COUNT.high
      : BACKGROUND_DSO_GALAXY_MAX_COUNT.medium;
  const randomGenerator = seededRandom(resetCounter + 999);

  if (dsos && dsos.features.length > 0) {
    const galaxyFeatures = dsos.features
      .filter((feature) => {
        if (feature.geometry.type !== 'Point') {
          return false;
        }
        const objectType = feature.properties?.type?.toLowerCase();
        const magnitude = feature.properties?.mag ?? 999;
        return Boolean(objectType && GALAXY_DSO_TYPES.has(objectType) && magnitude < 999);
      })
      .sort((left, right) => (left.properties?.mag ?? 999) - (right.properties?.mag ?? 999))
      .slice(0, maxCount);

    if (galaxyFeatures.length > 0) {
      return galaxyFeatures.map((feature) => {
        const [longitudeDegrees, latitudeDegrees] = feature.geometry.coordinates as number[];
        const cartesian = sphericalToCartesian(
          longitudeDegrees,
          latitudeDegrees,
          BACKGROUND_SPHERE_RADIUS_GALAXIES,
        );
        const position = new Vector3(cartesian[0], cartesian[1], cartesian[2]);
        const objectType = feature.properties?.type?.toLowerCase() ?? 'g';
        const magnitude = feature.properties?.mag ?? 8;
        const majorAxisArcminutes = parseDsoAngularSize(feature.properties?.dim);

        const galaxyType =
          objectType === 's'
            ? 0
            : objectType === 'e' || objectType === 'sd' || objectType === 'i'
              ? 1
              : randomGenerator() < 0.5
                ? 2
                : 0;

        const galaxyColor =
          feature.properties?.bv !== undefined
            ? bvIndexToStarColor(feature.properties.bv, 1.0, new Color())
            : new Color(galaxyPalette[Math.floor(randomGenerator() * galaxyPalette.length)]).lerp(
                textMain,
                0.35,
              );

        // derive subtle size from angular dimension and brightness without letting giants dominate
        const sizeFromDimension = 90 + Math.log1p(majorAxisArcminutes) * 34;
        const brightnessBoost = Math.max(0.8, 1.25 - magnitude / 18);
        const clampedSize = Math.max(95, Math.min(290, sizeFromDimension * brightnessBoost));

        return {
          position,
          color: galaxyColor,
          size: clampedSize,
          type: galaxyType,
          rotation: createInwardTangentRotation(position, randomGenerator() * Math.PI * 2),
        };
      });
    }
  }

  // sparse procedural fallback when offline or DSO catalog is unavailable
  const fallbackCount =
    detailLevel === 'high' ? BACKGROUND_GALAXY_COUNT : Math.floor(BACKGROUND_GALAXY_COUNT * 0.5);
  const galaxies: GalaxyData[] = [];

  for (let galaxyIndex = 0; galaxyIndex < fallbackCount; galaxyIndex++) {
    const longitudeDegrees = randomGenerator() * 360 - 180;
    const latitudeDegrees = (Math.acos(2 * randomGenerator() - 1) * 180) / Math.PI - 90;
    const cartesian = sphericalToCartesian(
      longitudeDegrees,
      latitudeDegrees,
      BACKGROUND_SPHERE_RADIUS_GALAXIES,
    );
    const position = new Vector3(cartesian[0], cartesian[1], cartesian[2]);
    const selector = randomGenerator();
    const galaxyType = selector < 0.45 ? 0 : selector < 0.75 ? 1 : 2;

    galaxies.push({
      position,
      color: new Color(galaxyPalette[Math.floor(randomGenerator() * galaxyPalette.length)]).lerp(
        textMain,
        randomGenerator() * 0.4,
      ),
      size: 110 + randomGenerator() * 140,
      type: galaxyType,
      rotation: createInwardTangentRotation(position, randomGenerator() * Math.PI * 2),
    });
  }

  return galaxies;
}

/**
 * Builds nebula instances from the real J2000 bright DSO catalog or falls back to seeded procedural nebulae
 *
 * @param dsos - Optional cached bright DSO feature collection
 * @param detailLevel - Active graphics detail preset
 * @param resetCounter - Level seed offset for fallback generation and noise offsets
 * @param nebulaPalette - Theme nebula color palette
 */
function buildNebulaData(
  dsos: CelestialFeatureCollection | null,
  detailLevel: 'low' | 'medium' | 'high',
  resetCounter: number,
  nebulaPalette: Color[],
): NebulaCatalogEntry[] {
  if (detailLevel === 'low') {
    return [];
  }

  const maxCount =
    detailLevel === 'high'
      ? BACKGROUND_DSO_NEBULA_MAX_COUNT.high
      : BACKGROUND_DSO_NEBULA_MAX_COUNT.medium;
  const randomGenerator = seededRandom(resetCounter + 777);

  if (dsos && dsos.features.length > 0) {
    const nebulaFeatures = dsos.features
      .filter((feature) => {
        if (feature.geometry.type !== 'Point') {
          return false;
        }
        const objectType = feature.properties?.type?.toLowerCase();
        return Boolean(objectType && NEBULA_DSO_TYPES.has(objectType));
      })
      .sort((left, right) => (left.properties?.mag ?? 999) - (right.properties?.mag ?? 999))
      .slice(0, maxCount);

    if (nebulaFeatures.length > 0) {
      return nebulaFeatures.map((feature, nebulaIndex) => {
        const [longitudeDegrees, latitudeDegrees] = feature.geometry.coordinates as number[];
        const shellRadius = BACKGROUND_SPHERE_RADIUS_NEBULAE + nebulaIndex * 10;
        const cartesian = sphericalToCartesian(longitudeDegrees, latitudeDegrees, shellRadius);
        const position = new Vector3(cartesian[0], cartesian[1], cartesian[2]);
        const objectType = feature.properties?.type?.toLowerCase() ?? 'en';
        const majorAxisArcminutes = parseDsoAngularSize(feature.properties?.dim);

        // choose physically inspired nebula tint from theme palette by catalog type
        let paletteIndex = 0;
        if (objectType === 'en' || objectType === 'sfr') {
          paletteIndex = 2; // warm rose/magenta emission nebula
        } else if (objectType === 'rn' || objectType === 'bn') {
          paletteIndex = 1; // soft blue reflection nebula
        } else if (objectType === 'pn' || objectType === 'snr') {
          paletteIndex = 3; // cyan-green ionized shell / remnant
        }
        const color = new Color(nebulaPalette[paletteIndex % nebulaPalette.length]);
        const size = Math.max(900, Math.min(2600, 700 + Math.log1p(majorAxisArcminutes) * 320));

        return {
          position,
          rotation: createInwardTangentRotation(position, randomGenerator() * Math.PI * 2),
          color,
          size,
          noiseOffset: new Vector2(randomGenerator() * 1000.0, randomGenerator() * 1000.0),
        };
      });
    }
  }

  // fallback procedural nebulae on the sphere when offline
  const fallbackCount = detailLevel === 'high' ? 5 : 2;
  const fallbackNebulae: NebulaCatalogEntry[] = [];

  for (let nebulaIndex = 0; nebulaIndex < fallbackCount; nebulaIndex++) {
    const polarAngle = Math.acos(1 - randomGenerator() * (1 - Math.cos((55 * Math.PI) / 180)));
    const azimuthAngle = randomGenerator() * Math.PI * 2;
    const sinePolar = Math.sin(polarAngle);
    const shellRadius = BACKGROUND_SPHERE_RADIUS_NEBULAE + nebulaIndex * 12;

    const position = new Vector3(
      shellRadius * sinePolar * Math.cos(azimuthAngle),
      shellRadius * sinePolar * Math.sin(azimuthAngle),
      -shellRadius * Math.cos(polarAngle),
    );
    fallbackNebulae.push({
      position,
      rotation: createInwardTangentRotation(position, randomGenerator() * Math.PI * 2),
      color: new Color(nebulaPalette[Math.floor(randomGenerator() * nebulaPalette.length)]),
      size: BACKGROUND_NEBULA_PLANE_SIZE * 0.45,
      noiseOffset: new Vector2(randomGenerator() * 1000.0, randomGenerator() * 1000.0),
    });
  }

  return fallbackNebulae;
}

/**
 * Manages procedural background data, J2000 3D sky dome geometry, and parallax motion
 *
 * Handles:
 * 1. Session-cached remote celestial GeoJSON loading (stars, constellations, bright DSOs) with fallback.
 * 2. Real J2000 galaxies and nebulae placed on concentric celestial spheres.
 * 3. Attenuated camera parallax tracking and clamped center drift.
 * 4. High-frequency star shader uniform updates (time, viewport height).
 *
 * @param props - Hook properties including refs to the background group and star material
 */
export function useBackgroundEffects({ groupRef, materialRef }: UseBackgroundEffectsProps) {
  const { size: viewportSize } = useThree();
  const resetCounter = useGameStore((state) => state.resetCounter);
  const detailLevel = useGameStore((state) => state.settings.detailLevel);
  const { galaxyPalette, nebulaPalette, textMain } = useThemeColors();

  const [starGeometry, setStarGeometry] = useState<BufferGeometry | null>(null);
  const [constellationGeometry, setConstellationGeometry] = useState<BufferGeometry | null>(null);
  const [dsosData, setDsosData] = useState<CelestialFeatureCollection | null>(
    () => cachedCelestialData?.dsos ?? null,
  );

  const driftRef = useRef(new Vector3());

  // deterministic per-level rotation framing a rich stretch along the J2000 galactic plane
  const skyRotation = useMemo(() => {
    const randomGenerator = seededRandom(resetCounter + 666);
    const galacticLongitude = randomGenerator() * Math.PI * 2;
    const galacticLatitude = (randomGenerator() - 0.5) * ((30 * Math.PI) / 180);
    const cosineLatitude = Math.cos(galacticLatitude);

    const localGalacticDirection = new Vector3(
      cosineLatitude * Math.sin(galacticLongitude),
      Math.sin(galacticLatitude),
      -cosineLatitude * Math.cos(galacticLongitude),
    ).normalize();

    // transform the chosen galactic patch into J2000 equatorial coordinates
    const j2000Direction = localGalacticDirection
      .applyEuler(getJ2000GalacticRotation())
      .normalize();
    const viewDirection = new Vector3(0, 0, -1);
    const aimQuaternion = new Quaternion().setFromUnitVectors(j2000Direction, viewDirection);
    const rollQuaternion = new Quaternion().setFromAxisAngle(
      viewDirection,
      randomGenerator() * Math.PI * 2,
    );
    aimQuaternion.premultiply(rollQuaternion);
    return new Euler().setFromQuaternion(aimQuaternion);
  }, [resetCounter]);

  const galaxyData = useMemo(
    () => buildGalaxyData(dsosData, detailLevel, resetCounter, galaxyPalette, textMain),
    [dsosData, detailLevel, resetCounter, galaxyPalette, textMain],
  );

  const nebulaData = useMemo(
    () => buildNebulaData(dsosData, detailLevel, resetCounter, nebulaPalette),
    [dsosData, detailLevel, resetCounter, nebulaPalette],
  );

  // randomize start position for drift per level
  useEffect(() => {
    const randomGenerator = seededRandom(resetCounter + 888);
    driftRef.current.set(
      (randomGenerator() - 0.5) * BACKGROUND_RANDOM_START_RANGE,
      (randomGenerator() - 0.5) * BACKGROUND_RANDOM_START_RANGE,
      0,
    );
  }, [resetCounter]);

  // load catalog once per session and rebuild geometries when detailLevel changes
  useEffect(() => {
    let isCancelled = false;
    let activeStarGeometry: BufferGeometry | null = null;
    let activeConstellationGeometry: BufferGeometry | null = null;

    fetchCelestialDataOnce().then((loadedData) => {
      if (isCancelled) {
        return;
      }

      setDsosData(loadedData.dsos);

      if (loadedData.stars && loadedData.constellations) {
        const built = buildCatalogGeometries(
          loadedData.stars,
          loadedData.constellations,
          detailLevel,
        );
        activeStarGeometry = built.starGeometry;
        activeConstellationGeometry = built.constellationGeometry;
      } else {
        activeStarGeometry = buildFallbackStarGeometry(detailLevel);
        activeConstellationGeometry = null;
      }

      setStarGeometry(activeStarGeometry);
      setConstellationGeometry(activeConstellationGeometry);
    });

    return () => {
      isCancelled = true;
      activeStarGeometry?.dispose();
      activeConstellationGeometry?.dispose();
    };
  }, [detailLevel]);

  const starUniforms = useMemo(
    () => ({
      opacity: { value: BACKGROUND_STAR_ALPHA },
      viewportHeight: { value: 1080 },
      attenuationDist: { value: BACKGROUND_STAR_ATTENUATION_DIST },
      time: { value: 0 },
    }),
    [],
  );

  // scratchpad vector to avoid per-frame allocations
  const tempDirection = useMemo(() => new Vector3(), []);
  const frameCountRef = useRef(0);
  const deltaAccumulatorRef = useRef(0);

  useFrame((state, delta) => {
    // pause background movement if menu is open
    if (useGameStore.getState().settingsMenuOpen || useGameStore.getState().creditsMenuOpen) {
      return;
    }

    deltaAccumulatorRef.current += delta;
    frameCountRef.current++;

    // update drift position relative to camera
    if (groupRef.current) {
      if (frameCountRef.current % 2 === 0) {
        const accumulatedDelta = deltaAccumulatorRef.current;
        deltaAccumulatorRef.current = 0;
        const driftSpeed = BACKGROUND_MOTION_SPEED * accumulatedDelta;
        const distanceToOrigin = driftRef.current.length();

        // clamp cleanly to origin instead of overshooting and oscillating
        if (distanceToOrigin <= driftSpeed) {
          driftRef.current.set(0, 0, 0);
        } else {
          tempDirection.copy(driftRef.current).negate().normalize();
          driftRef.current.addScaledVector(tempDirection, driftSpeed);
        }
      }

      // offset sky dome center along -Z so more of the real night sky fits in view
      const cameraFollowFactor = 1 - BACKGROUND_PAN_PARALLAX_FACTOR;
      groupRef.current.position.set(
        state.camera.position.x * cameraFollowFactor + driftRef.current.x,
        state.camera.position.y * cameraFollowFactor + driftRef.current.y,
        state.camera.position.z + BACKGROUND_SKY_DOME_Z_OFFSET,
      );
    }

    // sync time and resolution uniforms
    if (materialRef.current) {
      const uniforms = materialRef.current.uniforms;
      if (uniforms.viewportHeight.value !== viewportSize.height) {
        uniforms.viewportHeight.value = viewportSize.height;
      }
      uniforms.time.value = performance.now() / 1000;
    }
  });

  return {
    starGeometry,
    constellationGeometry,
    galaxyData,
    nebulaData,
    starUniforms,
    skyRotation,
  };
}
