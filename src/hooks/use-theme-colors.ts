import chroma from 'chroma-js';
import { Color } from 'three';

/**
 * Normalizes a CSS color string (including rgba and 4/8-digit hex with alpha) into a Three.js Color
 *
 * Production CSS minifiers convert rgba() values into #RGBA or #RRGGBBAA hex forms,
 * which Three.js Color rejects with console warnings unless the alpha digits are stripped.
 * @param rawCssValue - Raw computed CSS custom property string
 */
export function parseCssColorToThreeColor(rawCssValue: string): Color {
  let normalizedValue = rawCssValue.trim();

  // convert rgba(r, g, b, a) to rgb(r, g, b) to avoid THREE.Color warnings
  if (normalizedValue.startsWith('rgba')) {
    normalizedValue = normalizedValue.replace('rgba', 'rgb').replace(/,[^,]+\)$/, ')');
  } else if (/^#[0-9a-fA-F]{4}$/.test(normalizedValue)) {
    // strip alpha nibble from 4-digit minified hex (#RGBA -> #RGB)
    normalizedValue = normalizedValue.slice(0, 4);
  } else if (/^#[0-9a-fA-F]{8}$/.test(normalizedValue)) {
    // strip alpha byte from 8-digit minified hex (#RRGGBBAA -> #RRGGBB)
    normalizedValue = normalizedValue.slice(0, 7);
  }

  return new Color(normalizedValue || 'rgb(255, 255, 255)');
}

/**
 * Reads CSS custom properties from the document root and converts them into Three.js colors and scales
 */
function readThemeColorsFromDocument() {
  // 1. Get the computed styles from the root element
  const rootStyle = getComputedStyle(document.documentElement);

  /**
   * Helper to read a CSS variable and convert to Three.js Color
   * @param varName - CSS custom property name
   */
  const getColor = (varName: string) => {
    return parseCssColorToThreeColor(rootStyle.getPropertyValue(varName));
  };

  /**
   * Helper to read an array of colors from CSS variables
   * @param prefix - CSS custom property prefix
   * @param count - Number of sequential palette entries
   */
  const getPalette = (prefix: string, count: number) => {
    const palette = [];
    for (let i = 1; i <= count; i++) {
      palette.push(getColor(`--${prefix}-${i}`));
    }
    return palette;
  };

  const colors = {
    themePrimary: getColor('--theme-primary'),
    themePrimaryGlow: getColor('--theme-primary-glow'),
    themePrimaryDim: getColor('--theme-primary-dim'),
    themePrimarySoft: getColor('--theme-primary-soft'),
    themePrimaryBrightGlow: getColor('--theme-primary-bright-glow'),

    themeDanger: getColor('--theme-danger'),
    themeDangerDim: getColor('--theme-danger-dim'),
    themeDangerSoft: getColor('--theme-danger-soft'),
    themeDangerBg: getColor('--theme-danger-bg'),

    themeWarning: getColor('--theme-warning'),
    themeWarningDim: getColor('--theme-warning-dim'),

    themeSuccess: getColor('--theme-success'),

    themeHighlight: getColor('--theme-highlight'),

    themeSun0: getColor('--theme-sun-0'),
    themeSun50: getColor('--theme-sun-50'),
    themeSun100: getColor('--theme-sun-100'),

    themePortal: getColor('--theme-portal'),
    themePortalGlow: getColor('--theme-portal-glow'),

    themeInterstellarComet: getColor('--theme-interstellar-comet'),

    demoTrajectoryLine: getColor('--demo-trajectory-line'),
    demoReleaseMarker: getColor('--demo-release-marker'),

    bgApp: getColor('--bg-app'),
    bgOverlay: getColor('--bg-overlay'),
    bgPanelDark: getColor('--bg-panel-dark'),
    hudPanelBg: getColor('--hud-panel-bg'),

    hudVelocity0: getColor('--hud-velocity-0'),
    hudVelocity33: getColor('--hud-velocity-33'),
    hudVelocity66: getColor('--hud-velocity-66'),
    hudVelocity100: getColor('--hud-velocity-100'),

    textMain: getColor('--text-main'),
    textInverse: getColor('--text-inverse'),

    envMilkyWay: getColor('--env-milky-way'),
    envMilkyWayCore: getColor('--env-milky-way-core'),
    envMilkyWayHalo: getColor('--env-milky-way-halo'),
    envMilkyWayDust: getColor('--env-milky-way-dust'),

    nebulaPalette: getPalette('env-nebula', 5),
    galaxyPalette: getPalette('env-galaxy', 5),
    planetPalette: getPalette('planet', 15),
  };

  // pre-calculate sun color scale for performance (factory pattern)
  const sunColorScale = chroma
    .scale([
      colors.themeSun0.getStyle(),
      colors.themeSun50.getStyle(),
      colors.themeSun100.getStyle(),
    ])
    .mode('lch');

  // pre-calculate velocity spectrum scale (blue -> green -> yellow -> red)
  const velocityColorScale = chroma
    .scale([
      colors.hudVelocity0.getStyle(),
      colors.hudVelocity33.getStyle(),
      colors.hudVelocity66.getStyle(),
      colors.hudVelocity100.getStyle(),
    ])
    .mode('lch');

  return {
    ...colors,
    sunColorScale,
    velocityColorScale,
  };
}

/** singleton cache so getComputedStyle runs once across all mounting components */
let cachedThemeColors: ReturnType<typeof readThemeColorsFromDocument> | null = null;

/**
 * Clears the cached theme color palette
 * Primarily used by unit tests that mock document CSS custom properties.
 */
export function resetCachedThemeColors(): void {
  cachedThemeColors = null;
}

/**
 * Custom hook to bridge CSS variables and Three.js scene.
 * Reads computed values from the document root once and returns cached Three.js Color objects.
 *
 * Performance: Cached at module scope to avoid repeated getComputedStyle calls across mounts and spawns.
 */
export function useThemeColors() {
  if (!cachedThemeColors) {
    cachedThemeColors = readThemeColorsFromDocument();
  }
  return cachedThemeColors;
}
