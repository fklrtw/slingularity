import { ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import {
  atmosphereFragmentShader,
  paintFragmentShader,
  planetFragmentShader,
  planetVertexShader,
  ringVertexShader,
} from './planet';

/**
 * Utility to expand Three.js shader includes for analysis.
 */
function expandIncludes(source: string): string {
  return source.replace(/#include <([\w_]+)>/g, (_, name) => {
    const chunk = ShaderChunk[name as keyof typeof ShaderChunk];
    if (!chunk) {
      return `/* missing chunk: ${name} */`;
    }
    return expandIncludes(chunk);
  });
}

describe('Planet Shader Compilation (String Analysis)', () => {
  it('vertex shader should have required variables for shadow mapping', () => {
    const expanded = expandIncludes(planetVertexShader);

    // Check for variables expected by shadowmap_vertex
    expect(expanded).toContain('vec3 transformed');
    expect(expanded).toContain('vec3 transformedNormal');
    expect(expanded).toContain('vec4 mvPosition');
    expect(expanded).toContain('vec4 worldPosition');

    // Ensure shadowmap chunks are present
    expect(planetVertexShader).toContain('#include <shadowmap_pars_vertex>');
    expect(planetVertexShader).toContain('#include <shadowmap_vertex>');
  });

  it('fragment shader should have getShadowMask defined when USE_SHADOWMAP is active', () => {
    const expanded = expandIncludes(planetFragmentShader);

    // getShadowMask is defined in shadowmap_pars_fragment
    expect(expanded).toContain('float getShadowMask()');

    // Check for dependencies of getShadowMask for point lights
    expect(expanded).toContain('getPointShadow');
    expect(expanded).toContain('pointShadowMap');
    expect(expanded).toContain('vPointShadowCoord');
  });

  it('fragment shader should use correct preprocessor guards for getShadowMask', () => {
    // We need to ensure that if USE_SHADOWMAP is defined, the shader is syntactically correct
    // The previous error was 'no matching overloaded function found'
    // which happens if getShadowMask() is called but not defined in the current branch.

    expect(planetFragmentShader).toContain('#ifdef USE_SHADOWMAP');
    // Ensure it's called with ()
    expect(planetFragmentShader).toContain('getShadowMask()');
  });

  it('fragment shader should use seamless 3D fBM clouds and smooth atmospheric rim lighting', () => {
    expect(planetVertexShader).toContain('varying vec3 vLocalPos;');
    expect(planetFragmentShader).toContain('float planetFbm3D(vec3 coordinates)');
    expect(planetFragmentShader).toContain('terminatorBand');
    expect(planetFragmentShader).toContain('litRimMask');
  });

  it('paint fragment shader should declare cone, forward deform, and turbulence uniforms', () => {
    expect(paintFragmentShader).toContain('uniform float uConeHalfAngle;');
    expect(paintFragmentShader).toContain('uniform float uConeSoftness;');
    expect(paintFragmentShader).toContain('uniform float uForwardDeform;');
    expect(paintFragmentShader).toContain('uniform float uInnerProgress;');
    expect(paintFragmentShader).toContain('uniform float uSeed;');
    expect(paintFragmentShader).toContain('innerFade');
    expect(paintFragmentShader).toContain('valueNoise');
    expect(paintFragmentShader).toContain('turbulence');
    expect(paintFragmentShader).toContain('directionalRadius');
    expect(paintFragmentShader).toContain('atan(centered.y, centered.x)');
    expect(paintFragmentShader).toContain('coneMask');
  });

  it('paint fragment shader should avoid NaN and GLSL ES undefined behavior', () => {
    expect(paintFragmentShader).not.toContain('pow(0.5 + 0.5 * cosAngle, 2.0)');
    expect(paintFragmentShader).toContain('float halfCos = clamp(0.5 + 0.5 * cosAngle, 0.0, 1.0);');
    expect(paintFragmentShader).toContain(
      'rawDist > 0.0001 ? abs(atan(centered.y, centered.x)) : 0.0',
    );
    expect(paintFragmentShader).not.toContain(
      'smoothstep(uProgress, uProgress - 0.14, distortedDist)',
    );
    expect(paintFragmentShader).toContain(
      '1.0 - smoothstep(uProgress - 0.14, uProgress, distortedDist)',
    );
  });

  it('planet and ring vertex shaders should guard world normal normalization', () => {
    expect(planetVertexShader).toContain(
      'worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0)',
    );
    expect(ringVertexShader).toContain(
      'worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0)',
    );
  });

  it('atmosphere fragment shader should guard offset normalization and avoid inverted smoothstep', () => {
    expect(atmosphereFragmentShader).toContain(
      'offsetLength > 1e-5 ? offset / offsetLength : vec2(1.0, 0.0)',
    );
    expect(atmosphereFragmentShader).not.toContain('smoothstep(1.0, 0.0, dist)');
    expect(atmosphereFragmentShader).toContain('1.0 - smoothstep(0.0, 1.0, dist)');
  });
});
