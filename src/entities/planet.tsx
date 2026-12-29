import type { Vector3 } from 'three';
import {
  PLANETS_ATMOSPHERE_OPACITY,
  PLANETS_PLANET_AMBIENT_LIGHT,
  PLANETS_PLANET_LIGHT_Z_OFFSET,
  PLANETS_PLANET_SHADER,
  PLANETS_RING_SHADER,
} from './planet.config';

/**
 * Data structure representing a celestial body (planet, sun, or moon)
 */
export interface CelestialBodyData {
  id: string;
  position: Vector3;
  velocity: Vector3;
  mass: number;
  radius: number;
  color?: string;
  semiMajorAxis?: number;
  semiMinorAxis?: number;
  focusOffset?: number;
  /** argument of periapsis in radians rotating the orbital ellipse around the sun in the XY plane */
  orbitRotation?: number;
  /** orbital travel direction (1 for counter-clockwise, -1 for clockwise) */
  orbitDirection?: 1 | -1;
  currentAngle?: number;
  isSun?: boolean;
  isPlanet?: boolean;
  isComet?: boolean;
  /** true when the Comet follows an open hyperbolic trajectory (eccentricity > 1) */
  isInterstellar?: boolean;
  /** symmetric entry and exit hyperbolic anomaly limit */
  hyperbolicBound?: number;
  /** asymptotic cruise speed in game units per second */
  interstellarSpeed?: number;
  /** true while waiting outside the system between periodic flyby passes */
  isDormant?: boolean;
  /** remaining dormant cooldown time in seconds before the next pass */
  interstellarCooldownRemaining?: number;
  /** zero-based pass counter used to seed deterministic re-entry passes */
  interstellarPassIndex?: number;
  /** base deterministic seed for generating subsequent flyby passes */
  interstellarSeed?: number;
  /** outer planet radius of the level used to compute periapsis and boundary on respawn */
  interstellarSystemRadius?: number;
  /** radial distance from the Sun beyond which an outbound interstellar Comet becomes dormant */
  interstellarBoundaryRadius?: number;
  /** monotonically incremented whenever a new hyperbolic pass replaces trajectory parameters */
  orbitVersion?: number;
  atmosphereRadius: number;
  atmosphereColor?: string;
  /** pre-calculated radius for collision detection (radius + buffer) */
  crashRadius: number;
  hasRings?: boolean;
  ringColor?: string;
  ringInnerRadius?: number;
  ringOuterRadius?: number;
  ringRotationSpeed?: number;
  ringRotation?: [number, number, number];
  ringCount?: number;
  rotationSpeed?: number;
  initialRotation?: number;
  /** independent orientation for the cel-shading light in radians */
  lightOrientation?: number;
  /** impact energy multiplier scaling Annihilation debris speed after a collision */
  impactDebrisSpeedScale?: number;
  /** effective direction and speed derived from pre-collision velocity and impact energy for cone visuals */
  impactConeVelocity?: Vector3;
  /** true when Annihilated by a direct physical collision rather than a laser */
  isCollisionAnnihilation?: boolean;
}

/**
 * Planet vertex shader supporting both standalone and instanced rendering
 */
export const planetVertexShader = `
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    #ifdef USE_INSTANCING_ATTRIBUTES
        attribute vec3 aInstanceColor;
        attribute float aSunInfluence;
        attribute float aRotation;
        attribute float aLightRotation;
        varying vec3 vInstanceColor;
        varying float vSunInfluence;
        varying float vRotation;
        varying float vLightRotation;
    #endif
    #include <common>
    #include <shadowmap_pars_vertex>

    void main() {
        vUv = uv;

        // define variables expected by shadowmap_vertex
        vec3 transformed = vec3(position);
        vec3 objectNormal = vec3(normal);
        vec4 worldPosition;
        vec4 mvPosition;
        vec3 transformedNormal;

        #ifdef USE_INSTANCING
            mat3 instanceNormalMatrix = mat3(instanceMatrix);
            worldPosition = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
            mvPosition = viewMatrix * worldPosition;
            transformedNormal = normalMatrix * (instanceNormalMatrix * objectNormal);
            // guard against zero-length normals when an instanced body collapses near zero scale
            vec3 worldNormal = (modelMatrix * vec4(instanceNormalMatrix * objectNormal, 0.0)).xyz;
            float worldNormalLength = length(worldNormal);
            vNormal = worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0);
        #else
            worldPosition = modelMatrix * vec4(transformed, 1.0);
            mvPosition = modelViewMatrix * vec4(transformed, 1.0);
            transformedNormal = normalMatrix * objectNormal;
            vec3 worldNormal = (modelMatrix * vec4(objectNormal, 0.0)).xyz;
            float worldNormalLength = length(worldNormal);
            vNormal = worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0);
        #endif

        #ifdef USE_INSTANCING_ATTRIBUTES
            vInstanceColor = aInstanceColor;
            vSunInfluence = aSunInfluence;
            vRotation = aRotation;
            vLightRotation = aLightRotation;
        #endif

        // cameraPosition is a built-in uniform in Three.js ShaderMaterial
        vViewDir = normalize(cameraPosition - worldPosition.xyz);
        vWorldPos = worldPosition.xyz;
        vLocalPos = position;
        gl_Position = projectionMatrix * mvPosition;

        #include <shadowmap_vertex>
    }
`;

/**
 * Atmosphere and Annihilation vertex shader (2D)
 */
export const planeVertexShader = `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

/**
 * Planet fragment shader supporting both uniform and instanced per-body attributes
 */
export const planetFragmentShader = `
    uniform vec3 uColor;
    uniform float time;
    uniform vec3 uSunPos;
    uniform float uSunInfluence;
    uniform float uRotation;
    uniform float uLightRotation;
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    #ifdef USE_INSTANCING_ATTRIBUTES
        varying vec3 vInstanceColor;
        varying float vSunInfluence;
        varying float vRotation;
        varying float vLightRotation;
    #endif

    #include <common>
    #include <packing>
    #include <lights_pars_begin>
    #include <shadowmap_pars_fragment>

    #ifdef USE_SHADOWMAP
    float getShadowMask() {
        float shadow = 1.0;
        #if NUM_DIR_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
            shadow *= getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, directionalLightShadows[ i ].shadowIntensity, directionalLightShadows[ i ].shadowBias, directionalLightShadows[ i ].shadowRadius, vDirectionalShadowCoord[ i ] );
        }
        #pragma unroll_loop_end
        #endif
        #if NUM_SPOT_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
            shadow *= getShadow( spotShadowMap[ i ], spotLightShadows[ i ].shadowMapSize, spotLightShadows[ i ].shadowIntensity, spotLightShadows[ i ].shadowBias, spotLightShadows[ i ].shadowRadius, vSpotLightCoord[ i ] );
        }
        #pragma unroll_loop_end
        #endif
        #if NUM_POINT_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
            shadow *= getPointShadow( pointShadowMap[ i ], pointLightShadows[ i ].shadowMapSize, pointLightShadows[ i ].shadowIntensity, pointLightShadows[ i ].shadowBias, pointLightShadows[ i ].shadowRadius, vPointShadowCoord[ i ], pointLightShadows[ i ].shadowCameraNear, pointLightShadows[ i ].shadowCameraFar );
        }
        #pragma unroll_loop_end
        #endif
        return shadow;
    }
    #endif

    // precision-safe 3D hash for seamless planetary surface noise
    float planetHash31(vec3 inputPoint) {
        vec3 hashedPoint = fract(inputPoint * 0.1031);
        hashedPoint += dot(hashedPoint, hashedPoint.zyx + 31.32);
        return fract((hashedPoint.x + hashedPoint.y) * hashedPoint.z);
    }

    float planetNoise3D(vec3 coordinates) {
        vec3 cellIndex = floor(coordinates);
        vec3 cellFraction = fract(coordinates);
        vec3 smoothFraction = cellFraction * cellFraction * (3.0 - 2.0 * cellFraction);

        float corner000 = planetHash31(cellIndex);
        float corner100 = planetHash31(cellIndex + vec3(1.0, 0.0, 0.0));
        float corner010 = planetHash31(cellIndex + vec3(0.0, 1.0, 0.0));
        float corner110 = planetHash31(cellIndex + vec3(1.0, 1.0, 0.0));
        float corner001 = planetHash31(cellIndex + vec3(0.0, 0.0, 1.0));
        float corner101 = planetHash31(cellIndex + vec3(1.0, 0.0, 1.0));
        float corner011 = planetHash31(cellIndex + vec3(0.0, 1.0, 1.0));
        float corner111 = planetHash31(cellIndex + vec3(1.0, 1.0, 1.0));

        float blendX00 = mix(corner000, corner100, smoothFraction.x);
        float blendX10 = mix(corner010, corner110, smoothFraction.x);
        float blendX01 = mix(corner001, corner101, smoothFraction.x);
        float blendX11 = mix(corner011, corner111, smoothFraction.x);

        return mix(
            mix(blendX00, blendX10, smoothFraction.y),
            mix(blendX01, blendX11, smoothFraction.y),
            smoothFraction.z
        );
    }

    float planetFbm3D(vec3 coordinates) {
        float accumulated = 0.0;
        float amplitude = 0.65;
        for (int octaveIndex = 0; octaveIndex < 2; octaveIndex++) {
            accumulated += amplitude * planetNoise3D(coordinates);
            coordinates = coordinates.yzx * 2.02 + vec3(7.1, 13.7, 5.3);
            amplitude *= 0.35;
        }
        return accumulated;
    }

    void main() {
        #ifdef USE_INSTANCING_ATTRIBUTES
            vec3 bodyColor = vInstanceColor;
            float bodyRotation = vRotation;
            float bodyLightRotation = vLightRotation;
            float bodySunInfluence = vSunInfluence;
        #else
            vec3 bodyColor = uColor;
            float bodyRotation = uRotation;
            float bodyLightRotation = uLightRotation;
            float bodySunInfluence = uSunInfluence;
        #endif

        // seamless 3D surface direction rotated gently by the planet axial rotation
        vec3 surfaceDirection = normalize(vLocalPos);
        float spinSine = sin(bodyRotation * 0.65);
        float spinCosine = cos(bodyRotation * 0.65);
        vec3 rotatedDirection = vec3(
            spinCosine * surfaceDirection.x - spinSine * surfaceDirection.z,
            surfaceDirection.y,
            spinSine * surfaceDirection.x + spinCosine * surfaceDirection.z
        );

        // broad softly undulating planetary bands matching the low-poly Spaceship
        vec3 seedVector = vec3(bodyLightRotation * 2.7, bodyLightRotation * 1.3, bodyLightRotation * 3.1);
        float turbulence = planetFbm3D(rotatedDirection * 2.2 + seedVector);
        float bandCoordinate = rotatedDirection.y * ${(PLANETS_PLANET_SHADER.bands_count * 0.28).toFixed(1)} + (turbulence - 0.5) * 1.5;
        float smoothBands = smoothstep(0.24, 0.82, sin(bandCoordinate) * 0.5 + 0.5);
        vec3 finalColor = mix(bodyColor * ${PLANETS_PLANET_SHADER.shade_mult.toFixed(2)}, bodyColor * 1.1, smoothBands);

        // hybrid lighting matching the Spaceship: smooth diffuse blended with soft stylized light band
        vec3 lightPos = uSunPos + vec3(0.0, 0.0, ${PLANETS_PLANET_LIGHT_Z_OFFSET.toFixed(1)});
        vec3 lightDir = normalize(lightPos - vWorldPos);
        // guard against zero-length interpolated normals
        float normalLength = length(vNormal);
        vec3 unitNormal = normalLength > 1e-5 ? vNormal / normalLength : vec3(0.0, 0.0, 1.0);
        float normalDotLight = dot(unitNormal, lightDir);
        float smoothDiffuse = smoothstep(-0.14, 0.92, normalDotLight);
        float softStep = smoothstep(0.02, 0.22, normalDotLight) * 0.4 + smoothstep(0.42, 0.64, normalDotLight) * 0.6;
        float blendedDiffuse = smoothDiffuse * (0.62 + 0.38 * softStep);

        // distance attenuation based on Sun proximity
        float distToSun = length(uSunPos - vWorldPos);
        float distanceIntensity = clamp(2000.0 / max(distToSun, 100.0), 0.35, 1.85);

        // subtle twilight scattering along the day-night terminator
        float terminatorBand = exp(-pow(normalDotLight - 0.05, 2.0) * 12.0);
        vec3 terminatorTint = mix(bodyColor, vec3(1.0, 0.68, 0.48), 0.3) * terminatorBand * 0.12;

        float finalDiff = max(${PLANETS_PLANET_AMBIENT_LIGHT.toFixed(2)} * 0.75, blendedDiffuse * distanceIntensity);

        // restrained smooth Blinn-Phong specular highlight (guard pow base against <= 0)
        vec3 halfDir = normalize(lightDir + vViewDir);
        float specularBase = max(dot(unitNormal, halfDir), 0.0);
        float specularTerm = specularBase > 1e-5 ? pow(specularBase, ${(PLANETS_PLANET_SHADER.specular_pow * 1.2).toFixed(1)}) : 0.0;
        vec3 specular = vec3(1.0, 0.98, 0.95) * specularTerm * ${(PLANETS_PLANET_SHADER.specular_mult * 0.55).toFixed(2)} * smoothDiffuse * distanceIntensity;

        // Shadow calculation
        float shadow = 1.0;
        #ifdef USE_SHADOWMAP
            #if NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SPOT_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0
                shadow = getShadowMask();
            #endif
        #endif

        // clean soft Sun-facing Fresnel rim glow (guard pow base against <= 0)
        float fresnelBase = clamp(1.0 - max(0.0, dot(unitNormal, vViewDir)), 0.0, 1.0);
        float fresnel = fresnelBase > 1e-5 ? pow(fresnelBase, 2.8) : 0.0;
        float litRimMask = smoothstep(-0.18, 0.62, normalDotLight);
        vec3 rimColor = mix(bodyColor, vec3(0.92, 0.96, 1.0), 0.55);
        vec3 rim = rimColor * fresnel * litRimMask * ${(PLANETS_PLANET_SHADER.rim_mult * 1.1).toFixed(2)};

        // apply shadow to lighting components
        vec3 col = (finalColor * finalDiff + terminatorTint) * (0.14 + 0.86 * shadow) + (rim + specular) * shadow;

        // brighten based on sun influence (dynamic heating)
        col = mix(col, col * 1.85, bodySunInfluence);

        gl_FragColor = vec4(col, 1.0);
    }
`;

/**
 * Planetary ring vertex shader supporting both standalone and instanced rendering
 */
export const ringVertexShader = `
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    #ifdef USE_INSTANCING_ATTRIBUTES
        attribute vec3 aInstanceColor;
        attribute float aInnerFade;
        attribute float aOuterFade;
        attribute float aOpacity;
        varying vec3 vInstanceColor;
        varying float vInnerFade;
        varying float vOuterFade;
        varying float vOpacity;
    #endif
    #include <common>
    #include <shadowmap_pars_vertex>

    void main() {
        vUv = uv;

        vec3 transformed = vec3(position);
        vec3 objectNormal = vec3(normal);
        vec4 worldPosition;
        vec4 mvPosition;
        vec3 transformedNormal;

        #ifdef USE_INSTANCING
            mat3 instanceNormalMatrix = mat3(instanceMatrix);
            worldPosition = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
            mvPosition = viewMatrix * worldPosition;
            transformedNormal = normalMatrix * (instanceNormalMatrix * objectNormal);
            // guard against zero-length normals when an instanced body collapses near zero scale
            vec3 worldNormal = (modelMatrix * vec4(instanceNormalMatrix * objectNormal, 0.0)).xyz;
            float worldNormalLength = length(worldNormal);
            vNormal = worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0);
        #else
            worldPosition = modelMatrix * vec4(transformed, 1.0);
            mvPosition = modelViewMatrix * vec4(transformed, 1.0);
            transformedNormal = normalMatrix * objectNormal;
            vec3 worldNormal = (modelMatrix * vec4(objectNormal, 0.0)).xyz;
            float worldNormalLength = length(worldNormal);
            vNormal = worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0);
        #endif

        #ifdef USE_INSTANCING_ATTRIBUTES
            vInstanceColor = aInstanceColor;
            vInnerFade = aInnerFade;
            vOuterFade = aOuterFade;
            vOpacity = aOpacity;
        #endif

        vViewDir = normalize(cameraPosition - worldPosition.xyz);
        vWorldPos = worldPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;

        #include <shadowmap_vertex>
    }
`;

/**
 * Ring fragment shader supporting both uniform and instanced per-body attributes
 */
export const ringFragmentShader = `
    varying vec2 vUv;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    uniform vec3 uColor;
    uniform float time;
    uniform float opacity;
    uniform float uInnerFade;
    uniform float uOuterFade;
    #ifdef USE_INSTANCING_ATTRIBUTES
        varying vec3 vInstanceColor;
        varying float vInnerFade;
        varying float vOuterFade;
        varying float vOpacity;
    #endif

    #include <common>
    #include <packing>
    #include <lights_pars_begin>
    #include <shadowmap_pars_fragment>

    #ifdef USE_SHADOWMAP
    float getShadowMask() {
        float shadow = 1.0;
        #if NUM_DIR_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
            shadow *= getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, directionalLightShadows[ i ].shadowIntensity, directionalLightShadows[ i ].shadowBias, directionalLightShadows[ i ].shadowRadius, vDirectionalShadowCoord[ i ] );
        }
        #pragma unroll_loop_end
        #endif
        #if NUM_SPOT_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
            shadow *= getShadow( spotShadowMap[ i ], spotLightShadows[ i ].shadowMapSize, spotLightShadows[ i ].shadowIntensity, spotLightShadows[ i ].shadowBias, spotLightShadows[ i ].shadowRadius, vSpotLightCoord[ i ] );
        }
        #pragma unroll_loop_end
        #endif
        #if NUM_POINT_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
            shadow *= getPointShadow( pointShadowMap[ i ], pointLightShadows[ i ].shadowMapSize, pointLightShadows[ i ].shadowIntensity, pointLightShadows[ i ].shadowBias, pointLightShadows[ i ].shadowRadius, vPointShadowCoord[ i ], pointLightShadows[ i ].shadowCameraNear, pointLightShadows[ i ].shadowCameraFar );
        }
        #pragma unroll_loop_end
        #endif
        return shadow;
    }
    #endif

    void main() {
        #ifdef USE_INSTANCING_ATTRIBUTES
            vec3 ringColor = vInstanceColor;
            float ringOpacity = vOpacity;
            float innerFade = vInnerFade;
            float outerFade = vOuterFade;
        #else
            vec3 ringColor = uColor;
            float ringOpacity = opacity;
            float innerFade = uInnerFade;
            float outerFade = uOuterFade;
        #endif

        vec2 uv = vUv - 0.5;
        float r = length(uv) * 2.0;
        
        float shadow = 1.0;
        #ifdef USE_SHADOWMAP
            shadow = getShadowMask();
        #endif
        
        float ring = sin(r * ${PLANETS_RING_SHADER.bands_count.toFixed(1)}) * 0.5 + 0.5;
        ring = step(${PLANETS_RING_SHADER.bands_sharpness.toFixed(2)}, ring);
        float alpha = ringOpacity * (${PLANETS_RING_SHADER.opacity_base.toFixed(2)} + ${PLANETS_RING_SHADER.opacity_mult.toFixed(2)} * ring);
        alpha *= (1.0 - smoothstep(outerFade - 0.03, outerFade, r)) * smoothstep(innerFade - 0.03, innerFade, r);
        gl_FragColor = vec4(ringColor, alpha * shadow);
    }
`;

/**
 * Annihilation shader - Radial Paint
 *
 * Expands from the apex/center outwards along local +X with optional forward cone masking
 * (for Comets/Spaceship) or forward egg deformation (for Planets), modulated by lightweight
 * wrap-safe polar noise seeded via uSeed.
 */
export const paintFragmentShader = `
    varying vec2 vUv;
    uniform vec3 uColor;
    uniform float uProgress; // 0.0 to 1.0
    uniform float uInnerProgress; // 0.0 to 1.0 trailing fade-out from origin outward for cones
    uniform float uOpacity;
    uniform float uConeHalfAngle; // PI for full circle, smaller for forward cone
    uniform float uConeSoftness; // angular edge feathering in radians
    uniform float uForwardDeform; // forward egg bulge ratio for moving planets (0.0 for cones/circles)
    uniform float uSeed; // per-annihilation noise seed

    // lightweight 2D hash with no texture lookups
    float hash21(vec2 point) {
        point = fract(point * vec2(123.34, 456.21));
        point += dot(point, point + 45.32);
        return fract(point.x * point.y);
    }

    // smooth bilinear value noise in [0, 1]
    float valueNoise(vec2 point) {
        vec2 cell = floor(point);
        vec2 local = fract(point);
        vec2 smoothLocal = local * local * (3.0 - 2.0 * local);
        float bottomLeft = hash21(cell);
        float bottomRight = hash21(cell + vec2(1.0, 0.0));
        float topLeft = hash21(cell + vec2(0.0, 1.0));
        float topRight = hash21(cell + vec2(1.0, 1.0));
        return mix(
            mix(bottomLeft, bottomRight, smoothLocal.x),
            mix(topLeft, topRight, smoothLocal.x),
            smoothLocal.y
        );
    }

    void main() {
        vec2 centered = (vUv - 0.5) * 2.0;
        float rawDist = length(centered);
        float dist = rawDist;
        // wrap-safe unit direction avoids a seam at angle = +-PI
        vec2 dir = rawDist > 0.0001 ? centered / rawDist : vec2(1.0, 0.0);
        // deform circular wave forward along local +X when uForwardDeform > 0
        if (uForwardDeform > 0.001 && rawDist > 0.0001) {
            float cosAngle = dir.x;
            // clamp and square directly instead of pow() to avoid NaN on negative or zero base
            float halfCos = clamp(0.5 + 0.5 * cosAngle, 0.0, 1.0);
            float forwardWeight = halfCos * halfCos;
            float directionalRadius = (1.0 + uForwardDeform * forwardWeight) / (1.0 + uForwardDeform);
            dist = rawDist / directionalRadius;
        }
        // two cheap octaves for subtle plasma tendrils and radial streaks
        float angularNoise = valueNoise(dir * 3.5 + vec2(uSeed * 1.37, uSeed * 0.73));
        float detailNoise = valueNoise(dir * 7.0 + vec2(rawDist * 3.2, uSeed * 2.11));
        float turbulence = angularNoise * 0.65 + detailNoise * 0.35;
        float distortedDist = dist + (turbulence - 0.5) * 0.14;
        // paint expands from apex/center outwards along local +X (avoid inverted smoothstep bounds)
        float paint = 1.0 - smoothstep(uProgress - 0.14, uProgress, distortedDist);
        // softly feather the outer turbulent front arc
        float outerEdge = 1.0 - smoothstep(0.82, 1.02, distortedDist);
        // dissolve cones starting from the origin outward toward the tip when uInnerProgress > 0
        float innerFade = 1.0;
        if (uInnerProgress > 0.001) {
            innerFade = smoothstep(uInnerProgress - 0.2, uInnerProgress + 0.2, distortedDist);
        }
        // apply forward cone angular mask when moving as a cone (uConeHalfAngle < PI)
        float coneMask = 1.0;
        if (uConeHalfAngle < 3.13) {
            // guard atan(0.0, 0.0) which is undefined and can produce NaN on mobile GPUs
            float angle = rawDist > 0.0001 ? abs(atan(centered.y, centered.x)) : 0.0;
            float perturbedAngle = angle + (angularNoise - 0.5) * uConeSoftness * 0.9;
            coneMask = 1.0 - smoothstep(
                uConeHalfAngle - uConeSoftness,
                uConeHalfAngle + uConeSoftness,
                perturbedAngle
            );
            // blend smoothly into a small core at the apex to avoid center aliasing
            float apexCore = 1.0 - smoothstep(0.0, 0.1, dist);
            coneMask = max(coneMask, apexCore);
        }
        // modulate streak brightness subtly and radially desaturate as it moves out
        float streakIntensity = 0.85 + 0.24 * turbulence;
        vec3 desaturatedColor = mix(
            uColor,
            vec3(0.92, 0.94, 1.0),
            clamp(dist * 0.65 + detailNoise * 0.22, 0.0, 1.0)
        );
        gl_FragColor = vec4(
            desaturatedColor * streakIntensity,
            paint * outerEdge * innerFade * coneMask * uOpacity
        );
    }
`;

/**
 * Atmosphere vertex shader supporting both standalone and instanced rendering
 */
export const atmosphereVertexShader = `
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    #ifdef USE_INSTANCING_ATTRIBUTES
        attribute vec3 aInstanceColor;
        attribute vec2 aSunDir;
        attribute float aGlowIntensity;
        varying vec3 vInstanceColor;
        varying vec2 vSunDir;
        varying float vGlowIntensity;
    #endif
    #include <common>
    #include <shadowmap_pars_vertex>

    void main() {
        vUv = uv;

        // define variables expected by shadowmap_vertex
        vec3 transformed = vec3(position);
        vec3 objectNormal = vec3(normal);
        vec4 worldPosition;
        vec4 mvPosition;
        vec3 transformedNormal;

        #ifdef USE_INSTANCING
            mat3 instanceNormalMatrix = mat3(instanceMatrix);
            worldPosition = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
            mvPosition = viewMatrix * worldPosition;
            transformedNormal = normalMatrix * (instanceNormalMatrix * objectNormal);
            // guard against zero-length normals when an instanced body collapses near zero scale
            vec3 worldNormal = (modelMatrix * vec4(instanceNormalMatrix * objectNormal, 0.0)).xyz;
            float worldNormalLength = length(worldNormal);
            vNormal = worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0);
        #else
            worldPosition = modelMatrix * vec4(transformed, 1.0);
            mvPosition = modelViewMatrix * vec4(transformed, 1.0);
            transformedNormal = normalMatrix * objectNormal;
            vec3 worldNormal = (modelMatrix * vec4(objectNormal, 0.0)).xyz;
            float worldNormalLength = length(worldNormal);
            vNormal = worldNormalLength > 1e-5 ? worldNormal / worldNormalLength : vec3(0.0, 0.0, 1.0);
        #endif

        #ifdef USE_INSTANCING_ATTRIBUTES
            vInstanceColor = aInstanceColor;
            vSunDir = aSunDir;
            vGlowIntensity = aGlowIntensity;
        #endif

        vViewDir = normalize(cameraPosition - worldPosition.xyz);
        vWorldPos = worldPosition.xyz;
        
        gl_Position = projectionMatrix * mvPosition;

        #include <shadowmap_vertex>
    }
`;
export const atmosphereFragmentShader = `
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    uniform vec3 uColor;
    uniform vec2 uSunDir;
    uniform float uGlowAngle;
    uniform float uGlowIntensity;
    #ifdef USE_INSTANCING_ATTRIBUTES
        varying vec3 vInstanceColor;
        varying vec2 vSunDir;
        varying float vGlowIntensity;
    #endif

    #include <common>
    #include <packing>
    #include <lights_pars_begin>
    #include <shadowmap_pars_fragment>

    #ifdef USE_SHADOWMAP
    float getShadowMask() {
        float shadow = 1.0;
        #if NUM_DIR_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
            shadow *= getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, directionalLightShadows[ i ].shadowIntensity, directionalLightShadows[ i ].shadowBias, directionalLightShadows[ i ].shadowRadius, vDirectionalShadowCoord[ i ] );
        }
        #pragma unroll_loop_end
        #endif
        #if NUM_SPOT_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
            shadow *= getShadow( spotShadowMap[ i ], spotLightShadows[ i ].shadowMapSize, spotLightShadows[ i ].shadowIntensity, spotLightShadows[ i ].shadowBias, spotLightShadows[ i ].shadowRadius, vSpotLightCoord[ i ] );
        }
        #pragma unroll_loop_end
        #endif
        #if NUM_POINT_LIGHT_SHADOWS > 0
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
            shadow *= getPointShadow( pointShadowMap[ i ], pointLightShadows[ i ].shadowMapSize, pointLightShadows[ i ].shadowIntensity, pointLightShadows[ i ].shadowBias, pointLightShadows[ i ].shadowRadius, vPointShadowCoord[ i ], pointLightShadows[ i ].shadowCameraNear, pointLightShadows[ i ].shadowCameraFar );
        }
        #pragma unroll_loop_end
        #endif
        return shadow;
    }
    #endif

    void main() {
        #ifdef USE_INSTANCING_ATTRIBUTES
            vec3 atmosphereColor = vInstanceColor;
            vec2 sunDir = vSunDir;
            float glowIntensity = vGlowIntensity;
        #else
            vec3 atmosphereColor = uColor;
            vec2 sunDir = uSunDir;
            float glowIntensity = uGlowIntensity;
        #endif

        vec2 offset = vUv - 0.5;
        float offsetLength = length(offset);
        float dist = offsetLength * 2.0;

        // guard normalize against zero-length offset at the center of the quad
        vec2 dir = offsetLength > 1e-5 ? offset / offsetLength : vec2(1.0, 0.0);
        float dotProd = dot(dir, sunDir);

        // Atmosphere on the dark side should receive shadow from its own planet.
        // dotProd > 0 means sun side, < 0 means dark side.
        // We fade the atmosphere on the dark side to simulate the planet blocking the light.
        float atmosphereShadow = smoothstep(-0.5, 0.5, dotProd);
        // avoid inverted smoothstep bounds and pow(0.0, y) undefined behavior
        float radialFactor = 1.0 - smoothstep(0.0, 1.0, dist);
        float radialFade = radialFactor > 1e-5 ? pow(radialFactor, 1.35) : 0.0;
        float baseAlpha = radialFade * ${PLANETS_ATMOSPHERE_OPACITY.toFixed(2)} * (0.1 + 0.9 * atmosphereShadow);

        float angle = acos(clamp(dotProd, -1.0, 1.0));

        float halfAngle = radians(uGlowAngle) / 2.0;
        float glow = 1.0 - smoothstep(halfAngle * 0.5, halfAngle, angle);

        float realShadow = 1.0;
        #ifdef USE_SHADOWMAP
            #if NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SPOT_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0
                realShadow = getShadowMask();
            #endif
        #endif

        #ifdef USE_INSTANCING_ATTRIBUTES
            float finalAlpha = baseAlpha + baseAlpha * glow * glowIntensity * realShadow;
        #else
            float finalAlpha = baseAlpha + baseAlpha * glow * uGlowIntensity * realShadow;
        #endif
        gl_FragColor = vec4(atmosphereColor, finalAlpha);
    }
`;

/**
 * Basic Atmosphere fragment shader (no lighting/shadows)
 */
export const basicAtmosphereFragmentShader = `
    varying vec2 vUv;
    uniform vec3 uColor;
    void main() {
        float dist = length(vUv - 0.5) * 2.0;
        float radialFactor = 1.0 - smoothstep(0.0, 1.0, dist);
        float alpha = (radialFactor > 1e-5 ? pow(radialFactor, 1.35) : 0.0) * ${PLANETS_ATMOSPHERE_OPACITY.toFixed(2)};
        gl_FragColor = vec4(uColor, alpha);
    }
`;

/**
 * Basic Ring fragment shader (no lighting/shadows)
 */
export const basicRingFragmentShader = `
    varying vec2 vUv;
    uniform vec3 uColor;
    uniform float opacity;
    uniform float uInnerFade;
    uniform float uOuterFade;
    void main() {
        float r = length(vUv - 0.5) * 2.0;
        float alpha = opacity * (1.0 - smoothstep(uOuterFade - 0.03, uOuterFade, r)) * smoothstep(uInnerFade - 0.03, uInnerFade, r);
        gl_FragColor = vec4(uColor, alpha);
    }
`;
