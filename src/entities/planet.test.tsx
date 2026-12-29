import { describe, expect, it } from 'vitest';
import {
  atmosphereFragmentShader,
  atmosphereVertexShader,
  planetFragmentShader,
  planetVertexShader,
  ringFragmentShader,
  ringVertexShader,
} from './planet';

describe('Planet Component Shaders', () => {
  it('should calculate light direction with a positive Z offset to illuminate the planet for the camera', () => {
    expect(planetFragmentShader).toContain('vec3 lightPos = uSunPos + vec3(0.0, 0.0, 100.0);');
    expect(planetFragmentShader).toContain('vec3 lightDir = normalize(lightPos - vWorldPos);');
  });

  it('should seed seamless 3D surface turbulence from body rotation', () => {
    expect(planetFragmentShader).toContain(
      'vec3 seedVector = vec3(bodyLightRotation * 2.7, bodyLightRotation * 1.3, bodyLightRotation * 3.1);',
    );
    expect(planetFragmentShader).toContain('float planetFbm3D(vec3 coordinates)');
    expect(planetFragmentShader).toContain(
      'float smoothDiffuse = smoothstep(-0.14, 0.92, normalDotLight);',
    );
    expect(planetFragmentShader).toContain('float blendedDiffuse = smoothDiffuse *');
  });

  it('should scale lighting intensity based on distance from the sun', () => {
    expect(planetFragmentShader).toContain('float distToSun = length(uSunPos - vWorldPos);');
    expect(planetFragmentShader).toContain(
      'float distanceIntensity = clamp(2000.0 / max(distToSun, 100.0), 0.35, 1.85);',
    );
    expect(planetFragmentShader).toContain(
      'float finalDiff = max(0.15 * 0.75, blendedDiffuse * distanceIntensity);',
    );
  });
});

describe('Atmosphere Shader', () => {
  it('should include uGlowIntensity uniform', () => {
    expect(atmosphereFragmentShader).toContain('uniform float uGlowIntensity;');
  });

  it('should implement self-shadowing based on sun direction', () => {
    expect(atmosphereFragmentShader).toContain(
      'float atmosphereShadow = smoothstep(-0.5, 0.5, dotProd);',
    );
    expect(atmosphereFragmentShader).toContain(
      'float radialFactor = 1.0 - smoothstep(0.0, 1.0, dist);',
    );
    expect(atmosphereFragmentShader).toContain(
      'float radialFade = radialFactor > 1e-5 ? pow(radialFactor, 1.35) : 0.0;',
    );
    expect(atmosphereFragmentShader).toContain(
      'float baseAlpha = radialFade * 0.35 * (0.1 + 0.9 * atmosphereShadow);',
    );
  });

  it('should use uGlowIntensity in finalAlpha calculation', () => {
    expect(atmosphereFragmentShader).toContain(
      'float finalAlpha = baseAlpha + baseAlpha * glow * uGlowIntensity * realShadow;',
    );
  });

  it('should support instanced rendering attributes across planet, ring, and atmosphere shaders', () => {
    expect(planetVertexShader).toContain('#ifdef USE_INSTANCING');
    expect(planetVertexShader).toContain('attribute vec3 aInstanceColor;');
    expect(planetFragmentShader).toContain('#ifdef USE_INSTANCING_ATTRIBUTES');
    expect(ringVertexShader).toContain('#ifdef USE_INSTANCING');
    expect(ringVertexShader).toContain('attribute float aInnerFade;');
    expect(ringFragmentShader).toContain('#ifdef USE_INSTANCING_ATTRIBUTES');
    expect(atmosphereVertexShader).toContain('#ifdef USE_INSTANCING');
    expect(atmosphereVertexShader).toContain('attribute vec2 aSunDir;');
    expect(atmosphereFragmentShader).toContain('#ifdef USE_INSTANCING_ATTRIBUTES');
  });
});
