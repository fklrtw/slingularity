import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../../store';
import { SettingsMenu } from './settings-menu';

describe('SettingsMenu', () => {
  beforeEach(() => {
    useGameStore.getState().setDifficultyPreset('easy');
    useGameStore.getState().setSettingsMenuOpen(true);
  });

  it('should collapse custom difficulty parameter sliders by default', () => {
    render(<SettingsMenu />);

    const toggleButton = screen.getByRole('button', { name: /custom parameters/i });
    expect(toggleButton.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Physics Tuning')).toBeNull();
    expect(screen.queryByText('Pacing Multipliers')).toBeNull();
    expect(screen.queryByLabelText('Outer Funnel Strength')).toBeNull();
  });

  it('should expand and collapse custom difficulty sliders via the toggle button', () => {
    render(<SettingsMenu />);

    const toggleButton = screen.getByRole('button', { name: /custom parameters/i });
    fireEvent.click(toggleButton);

    expect(toggleButton.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Physics Tuning')).toBeTruthy();
    expect(screen.getByText('Pacing Multipliers')).toBeTruthy();
    expect(screen.getByLabelText('Outer Funnel Strength')).toBeTruthy();

    fireEvent.click(toggleButton);
    expect(toggleButton.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Physics Tuning')).toBeNull();
  });

  it('should automatically expand custom difficulty sliders when selecting the Custom preset', () => {
    render(<SettingsMenu />);

    expect(screen.queryByText('Physics Tuning')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));

    expect(useGameStore.getState().settings.difficultyPreset).toBe('custom');
    expect(screen.getByText('Physics Tuning')).toBeTruthy();
    expect(screen.getByLabelText('Outer Funnel Strength')).toBeTruthy();
  });

  it('should NOT render Demo Player options in the Settings menu', () => {
    render(<SettingsMenu />);

    expect(screen.queryByText('Demo Player')).toBeNull();
    expect(screen.queryByLabelText('Planet Skipping')).toBeNull();
    expect(screen.queryByLabelText('Flight Style')).toBeNull();
  });

  it('should update frameRateLimit via the Frame Rate dropdown and quality presets', () => {
    useGameStore.getState().updateSettings({ frameRateLimit: 'native' });
    render(<SettingsMenu />);

    const frameRateSelect = screen.getByLabelText('Frame Rate') as HTMLSelectElement;
    expect(frameRateSelect.value).toBe('native');

    fireEvent.change(frameRateSelect, { target: { value: '60' } });
    expect(useGameStore.getState().settings.frameRateLimit).toBe(60);

    fireEvent.change(frameRateSelect, { target: { value: '30' } });
    expect(useGameStore.getState().settings.frameRateLimit).toBe(30);

    fireEvent.click(screen.getByRole('button', { name: 'High' }));
    expect(useGameStore.getState().settings.frameRateLimit).toBe('native');

    fireEvent.click(screen.getByRole('button', { name: 'Medium' }));
    expect(useGameStore.getState().settings.frameRateLimit).toBe(60);

    fireEvent.click(screen.getByRole('button', { name: 'Low' }));
    expect(useGameStore.getState().settings.frameRateLimit).toBe(30);
  });
});
