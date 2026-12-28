import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCssColorToThreeColor } from './use-theme-colors';

describe('parseCssColorToThreeColor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should strip alpha from 4-digit hex colors without warning', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(parseCssColorToThreeColor('#0ff6').getHexString()).toBe('00ffff');
    expect(parseCssColorToThreeColor('#fa03').getHexString()).toBe('ffaa00');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('should strip alpha from 8-digit hex colors without warning', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(parseCssColorToThreeColor('#00ffff0d').getHexString()).toBe('00ffff');
    expect(parseCssColorToThreeColor('#040e16e6').getHexString()).toBe('040e16');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('should convert rgba() to rgb() and handle standard hex and empty values', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(parseCssColorToThreeColor('rgba(0, 255, 255, 0.5)').getHexString()).toBe('00ffff');
    expect(parseCssColorToThreeColor('#ff0000').getHexString()).toBe('ff0000');
    expect(parseCssColorToThreeColor('').getHexString()).toBe('ffffff');
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
