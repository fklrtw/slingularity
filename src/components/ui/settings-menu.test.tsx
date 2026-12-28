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
});
