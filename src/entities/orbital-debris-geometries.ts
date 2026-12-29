/**
 * Procedural convex and concave rocky geometries shared by orbital and Annihilation debris.
 * Made with the help of Gemini.
 */
import { BufferAttribute, type BufferGeometry, IcosahedronGeometry } from 'three';

/**
 * Total number of hoisted procedural debris shape variants
 * Variant 0 is craggy convex, variant 1 is cratered concave, variant 2 is notched crescent shard.
 */
export const ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT = 3;

/**
 * Evaluates a deterministic pseudo-noise ridge signal on the unit sphere
 * @param directionX - normalized X coordinate on the unit sphere
 * @param directionY - normalized Y coordinate on the unit sphere
 * @param directionZ - normalized Z coordinate on the unit sphere
 * @param seedOffset - scalar phase offset differentiating geometry variants
 */
function sampleRockyRidgeNoise(
  directionX: number,
  directionY: number,
  directionZ: number,
  seedOffset: number,
): number {
  const lowFrequency =
    Math.sin(directionX * 2.7 + seedOffset) *
    Math.cos(directionY * 2.3 - seedOffset * 0.7) *
    Math.sin(directionZ * 2.9 + seedOffset * 0.4);
  const mediumFrequency =
    Math.sin(directionX * 5.3 + directionY * 4.1 + seedOffset * 1.3) *
    Math.cos(directionZ * 4.9 - directionX * 3.7 - seedOffset * 0.5);
  const angularRidges = Math.abs(Math.sin(directionX * 6.4 - directionZ * 5.2 + seedOffset * 2.1));
  return lowFrequency * 0.18 + mediumFrequency * 0.1 + (0.5 - angularRidges) * 0.14;
}

/**
 * Writes a linear RGB greyscale ambient-occlusion attribute onto a non-indexed geometry
 * @param geometry - target non-indexed BufferGeometry
 * @param occlusionValues - per-vertex AO multipliers in [0, 1]
 */
function applyVertexOcclusionAttribute(
  geometry: BufferGeometry,
  occlusionValues: Float32Array,
): void {
  const vertexCount = occlusionValues.length;
  const colorArray = new Float32Array(vertexCount * 3);
  for (let vertexIndex = 0; vertexIndex < vertexCount; vertexIndex++) {
    const occlusion = Math.max(0.28, Math.min(1.0, occlusionValues[vertexIndex]));
    const colorOffset = vertexIndex * 3;
    colorArray[colorOffset] = occlusion;
    colorArray[colorOffset + 1] = occlusion;
    colorArray[colorOffset + 2] = occlusion;
  }
  geometry.setAttribute('color', new BufferAttribute(colorArray, 3));
}

/**
 * Builds an asymmetric, craggy convex rock fragment with planar fracture facets
 *
 * Uses a non-indexed subdivided icosahedron so every triangle renders with crisp flat rocky
 * edges, plus subtle valley ambient occlusion baked into vertex colors.
 */
export function createConvexCraggyDebrisGeometry(): BufferGeometry {
  const baseGeometry = new IcosahedronGeometry(1, 1);
  const geometry = baseGeometry.toNonIndexed();
  baseGeometry.dispose();

  const positionAttribute = geometry.getAttribute('position');
  const occlusionValues = new Float32Array(positionAttribute.count);

  for (let vertexIndex = 0; vertexIndex < positionAttribute.count; vertexIndex++) {
    const rawX = positionAttribute.getX(vertexIndex);
    const rawY = positionAttribute.getY(vertexIndex);
    const rawZ = positionAttribute.getZ(vertexIndex);
    const length = Math.hypot(rawX, rawY, rawZ) || 1;
    const directionX = rawX / length;
    const directionY = rawY / length;
    const directionZ = rawZ / length;

    const ridgeNoise = sampleRockyRidgeNoise(directionX, directionY, directionZ, 1.37);
    let displacedRadius = 0.92 + ridgeNoise;

    // slice two subtle planar fracture faces so the chunk reads as broken rock
    const fractureDotA = directionX * 0.65 + directionY * 0.6 + directionZ * 0.46;
    if (fractureDotA > 0.62) {
      displacedRadius -= (fractureDotA - 0.62) * 0.72;
    }
    const fractureDotB = directionX * -0.55 + directionY * 0.42 - directionZ * 0.72;
    if (fractureDotB > 0.68) {
      displacedRadius -= (fractureDotB - 0.68) * 0.65;
    }

    const clampedRadius = Math.max(0.55, Math.min(1.22, displacedRadius));
    positionAttribute.setXYZ(
      vertexIndex,
      directionX * clampedRadius,
      directionY * clampedRadius,
      directionZ * clampedRadius,
    );

    // bake subtle ridge-to-valley AO so flat faces stay readable even in dim light
    occlusionValues[vertexIndex] =
      0.72 + Math.max(0, Math.min(1, (clampedRadius - 0.58) / 0.52)) * 0.28;
  }

  applyVertexOcclusionAttribute(geometry, occlusionValues);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds a concave rocky chunk carved with three deep impact craters and raised rims
 *
 * Vertices inside each crater angular cone are pushed deeply inward toward the center to create
 * genuine non-convex hollows with darkened floor ambient occlusion.
 */
export function createConcaveCrateredDebrisGeometry(): BufferGeometry {
  const baseGeometry = new IcosahedronGeometry(1, 2);
  const geometry = baseGeometry.toNonIndexed();
  baseGeometry.dispose();

  const positionAttribute = geometry.getAttribute('position');
  const occlusionValues = new Float32Array(positionAttribute.count);

  // three well-separated crater directions around the chunk
  const craterDirections: readonly [number, number, number, number, number][] = [
    [0.82, 0.42, 0.39, 0.66, 0.58],
    [-0.78, -0.35, 0.52, 0.62, 0.52],
    [0.08, -0.82, -0.56, 0.58, 0.48],
  ];

  for (let vertexIndex = 0; vertexIndex < positionAttribute.count; vertexIndex++) {
    const rawX = positionAttribute.getX(vertexIndex);
    const rawY = positionAttribute.getY(vertexIndex);
    const rawZ = positionAttribute.getZ(vertexIndex);
    const length = Math.hypot(rawX, rawY, rawZ) || 1;
    const directionX = rawX / length;
    const directionY = rawY / length;
    const directionZ = rawZ / length;

    let displacedRadius =
      0.98 + sampleRockyRidgeNoise(directionX, directionY, directionZ, 4.91) * 0.9;
    let ambientOcclusion = 0.88;

    for (let craterIndex = 0; craterIndex < craterDirections.length; craterIndex++) {
      const [craterX, craterY, craterZ, craterCosThreshold, craterDepth] =
        craterDirections[craterIndex];
      const dotProduct = directionX * craterX + directionY * craterY + directionZ * craterZ;
      if (dotProduct > craterCosThreshold) {
        // normalized depth inside crater cone (0 at rim, 1 at crater floor)
        const normalizedInside = (dotProduct - craterCosThreshold) / (1.0 - craterCosThreshold);
        const bowlProfile = normalizedInside * normalizedInside;
        displacedRadius -= bowlProfile * craterDepth;
        ambientOcclusion = Math.min(ambientOcclusion, 1.0 - normalizedInside * 0.62);
      } else if (dotProduct > craterCosThreshold - 0.14) {
        // raised rocky lip framing each concave crater cavity
        const rimFactor = (dotProduct - (craterCosThreshold - 0.14)) / 0.14;
        const rimBump = Math.sin(rimFactor * Math.PI) * 0.12;
        displacedRadius += rimBump;
        ambientOcclusion = Math.max(ambientOcclusion, 0.96);
      }
    }

    const clampedRadius = Math.max(0.34, Math.min(1.24, displacedRadius));
    positionAttribute.setXYZ(
      vertexIndex,
      directionX * clampedRadius,
      directionY * clampedRadius,
      directionZ * clampedRadius,
    );
    occlusionValues[vertexIndex] = ambientOcclusion;
  }

  applyVertexOcclusionAttribute(geometry, occlusionValues);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds a fractured, C-shaped / V-notched concave shell shard
 *
 * Flattens a subdivided icosahedron slightly into a slab and carves a deep concave notch from
 * one side so the silhouette stays unmistakably non-convex from any tumble angle.
 */
export function createConcaveNotchedShardGeometry(): BufferGeometry {
  const baseGeometry = new IcosahedronGeometry(1, 2);
  const geometry = baseGeometry.toNonIndexed();
  baseGeometry.dispose();

  const positionAttribute = geometry.getAttribute('position');
  const occlusionValues = new Float32Array(positionAttribute.count);

  for (let vertexIndex = 0; vertexIndex < positionAttribute.count; vertexIndex++) {
    const rawX = positionAttribute.getX(vertexIndex);
    const rawY = positionAttribute.getY(vertexIndex);
    const rawZ = positionAttribute.getZ(vertexIndex);
    const length = Math.hypot(rawX, rawY, rawZ) || 1;
    const directionX = rawX / length;
    const directionY = rawY / length;
    const directionZ = rawZ / length;

    const ridgeNoise = sampleRockyRidgeNoise(directionX, directionY, directionZ, 8.23);
    let displacedRadius = 0.98 + ridgeNoise * 0.78;
    let ambientOcclusion = 0.92;

    // carve a deep wedge/crescent bite centered along the +X equatorial side
    const notchAlignment = directionX * 0.96 + directionY * 0.12 + directionZ * 0.25;
    if (notchAlignment > 0.22) {
      const normalizedNotch = (notchAlignment - 0.22) / 0.78;
      // deepen the carve toward the central crease to form a crisp concave bay
      const notchFactor = normalizedNotch ** 1.35;
      displacedRadius -= notchFactor * 0.76;
      ambientOcclusion = Math.min(ambientOcclusion, 1.0 - notchFactor * 0.68);
    }

    // add a secondary opposing gouge so the shard reads as sheared debris in 3D
    const secondaryGouge = -directionX * 0.35 + directionY * 0.88 - directionZ * 0.31;
    if (secondaryGouge > 0.62) {
      const normalizedGouge = (secondaryGouge - 0.62) / 0.38;
      displacedRadius -= normalizedGouge * normalizedGouge * 0.36;
      ambientOcclusion = Math.min(ambientOcclusion, 1.0 - normalizedGouge * 0.48);
    }

    const clampedRadius = Math.max(0.28, Math.min(1.22, displacedRadius));
    // flatten slightly along Z so the shard tumbles like a broken crust or hull fragment
    positionAttribute.setXYZ(
      vertexIndex,
      directionX * clampedRadius,
      directionY * clampedRadius,
      directionZ * clampedRadius * 0.68,
    );
    occlusionValues[vertexIndex] = ambientOcclusion;
  }

  applyVertexOcclusionAttribute(geometry, occlusionValues);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Module-scoped hoisted debris geometries shared across OrbitalDebris and AnnihilationDebris
 * Index 0: convex craggy rock, Index 1: concave cratered chunk, Index 2: concave notched shard.
 */
export const SHARED_ORBITAL_DEBRIS_GEOMETRIES: readonly BufferGeometry[] = [
  createConvexCraggyDebrisGeometry(),
  createConcaveCrateredDebrisGeometry(),
  createConcaveNotchedShardGeometry(),
];
