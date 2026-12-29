import { describe, expect, it } from 'vitest';
import { getSpaceshipLightBudget, SPACESHIP_LIGHT_SPHERE_SEGMENTS } from './spaceship.config';

describe('getSpaceshipLightBudget', () => {
  it('returns full intensity multipliers and 2 mounted pointLights for high detail', () => {
    expect(getSpaceshipLightBudget('high')).toEqual({
      thrusterLightIntensityMultiplier: 1,
      navLights: false,
      cockpitLightIntensityMultiplier: 1,
      totalDynamicLights: 2,
    });
  });

  it('zeroes light intensities while keeping the same 2 mounted pointLights for low detail', () => {
    expect(getSpaceshipLightBudget('low')).toEqual({
      thrusterLightIntensityMultiplier: 0,
      navLights: false,
      cockpitLightIntensityMultiplier: 0,
      totalDynamicLights: 2,
    });
  });

  it('keeps totalDynamicLights identical across detail tiers and repeated calls', () => {
    const firstHighBudget = getSpaceshipLightBudget('high');
    const secondHighBudget = getSpaceshipLightBudget('high');
    const firstLowBudget = getSpaceshipLightBudget('low');
    const secondLowBudget = getSpaceshipLightBudget('low');

    expect(secondHighBudget).toEqual(firstHighBudget);
    expect(secondLowBudget).toEqual(firstLowBudget);
    expect(firstLowBudget.totalDynamicLights).toBe(firstHighBudget.totalDynamicLights);
    expect(SPACESHIP_LIGHT_SPHERE_SEGMENTS).toBe(8);
  });
});
