import { describe, expect, it } from 'vitest';
import {
  ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT,
  SHARED_ORBITAL_DEBRIS_GEOMETRIES,
} from './orbital-debris-geometries';

/**
 * Computes minimum/maximum vertex radius and minimum baked AO color for a geometry
 * @param geometryIndex - index into SHARED_ORBITAL_DEBRIS_GEOMETRIES
 */
function measureGeometryProfile(geometryIndex: number) {
  const geometry = SHARED_ORBITAL_DEBRIS_GEOMETRIES[geometryIndex];
  const positionAttribute = geometry.getAttribute('position');
  const colorAttribute = geometry.getAttribute('color');
  const normalAttribute = geometry.getAttribute('normal');

  let minRadius = Infinity;
  let maxRadius = 0;
  let minOcclusion = Infinity;
  let maxOcclusion = 0;

  for (let vertexIndex = 0; vertexIndex < positionAttribute.count; vertexIndex++) {
    const radius = Math.hypot(
      positionAttribute.getX(vertexIndex),
      positionAttribute.getY(vertexIndex),
      positionAttribute.getZ(vertexIndex),
    );
    if (radius < minRadius) {
      minRadius = radius;
    }
    if (radius > maxRadius) {
      maxRadius = radius;
    }
    const occlusion = colorAttribute.getX(vertexIndex);
    if (occlusion < minOcclusion) {
      minOcclusion = occlusion;
    }
    if (occlusion > maxOcclusion) {
      maxOcclusion = occlusion;
    }
  }

  return {
    vertexCount: positionAttribute.count,
    hasNormals: normalAttribute !== undefined && normalAttribute.count === positionAttribute.count,
    hasColors: colorAttribute !== undefined && colorAttribute.count === positionAttribute.count,
    minRadius,
    maxRadius,
    minOcclusion,
    maxOcclusion,
  };
}

describe('orbital-debris-geometries', () => {
  it('exposes three hoisted non-indexed rocky geometries with normals and vertex AO', () => {
    expect(SHARED_ORBITAL_DEBRIS_GEOMETRIES).toHaveLength(ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT);
    for (let variantIndex = 0; variantIndex < ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT; variantIndex++) {
      const profile = measureGeometryProfile(variantIndex);
      expect(profile.vertexCount).toBeGreaterThan(0);
      expect(profile.hasNormals).toBe(true);
      expect(profile.hasColors).toBe(true);
    }
  });

  it('carves deep concave cavities with darkened crevice AO into cratered and notched variants', () => {
    const crateredProfile = measureGeometryProfile(1);
    expect(crateredProfile.minRadius).toBeLessThan(0.55);
    expect(crateredProfile.maxRadius).toBeGreaterThan(0.95);
    expect(crateredProfile.minOcclusion).toBeLessThan(0.55);

    const notchedProfile = measureGeometryProfile(2);
    expect(notchedProfile.minRadius).toBeLessThan(0.5);
    expect(notchedProfile.maxRadius).toBeGreaterThan(0.9);
    expect(notchedProfile.minOcclusion).toBeLessThan(0.5);
  });
});
