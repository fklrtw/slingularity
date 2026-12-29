import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIFFICULTY_PRESET_DESCRIPTIONS } from '../../difficulty.config';
import { DEMO_PLAYER_IDLE_START_DELAY_MS } from '../../physics/demo-player.config';
import { useGameStore } from '../../store';
import {
  TEXT_CONTROL_SPACE,
  TEXT_CONTROL_SPACE_DESC,
  TEXT_OBJECTIVE_TEXT,
} from '../../text.config';
import { StartScreen } from './start-screen';
import '@testing-library/jest-dom/vitest';

describe('StartScreen component', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame(true);
    useGameStore.getState().updateDemoPlayerSettings({ enabled: false });
    useGameStore.setState({
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should render when game is not started', () => {
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);
    expect(screen.getByText(/SLINGULARITY/i)).toBeTruthy();
    expect(screen.getByText(/OBJECTIVE/i)).toBeTruthy();
    // Use getByRole to disambiguate from other text
    expect(screen.getByRole('button', { name: /Sling away/i })).toBeTruthy();
  });

  it('should render the updated objective and primary control text', () => {
    useGameStore.setState({ gameStarted: false, gameOver: false });
    const { container } = render(<StartScreen />);

    // match the objective paragraph directly since it contains embedded newlines
    const objectiveElement = container.querySelector('.start-screen-text');
    expect(objectiveElement?.textContent).toBe(TEXT_OBJECTIVE_TEXT);
    expect(screen.getByText(TEXT_CONTROL_SPACE)).toBeTruthy();
    expect(screen.getByText(TEXT_CONTROL_SPACE_DESC)).toBeTruthy();
  });

  it('should NOT render when game has started', () => {
    useGameStore.setState({ gameStarted: true });
    const { container } = render(<StartScreen />);
    expect(container).toBeEmptyDOMElement();
  });

  it('should NOT render when game is over', () => {
    useGameStore.setState({ gameOver: true });
    const { container } = render(<StartScreen />);
    expect(container).toBeEmptyDOMElement();
  });

  it('should show only the info text for the currently selected difficulty preset', () => {
    useGameStore.getState().setDifficultyPreset('easy');
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);

    expect(screen.getByText(DIFFICULTY_PRESET_DESCRIPTIONS.easy)).toBeTruthy();
    expect(screen.queryByText(DIFFICULTY_PRESET_DESCRIPTIONS.normal)).toBeNull();
    expect(screen.queryByText(DIFFICULTY_PRESET_DESCRIPTIONS.hard)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Normal' }));
    expect(screen.getByText(DIFFICULTY_PRESET_DESCRIPTIONS.normal)).toBeTruthy();
    expect(screen.queryByText(DIFFICULTY_PRESET_DESCRIPTIONS.easy)).toBeNull();
    expect(screen.queryByText(DIFFICULTY_PRESET_DESCRIPTIONS.hard)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hard' }));
    expect(screen.getByText(DIFFICULTY_PRESET_DESCRIPTIONS.hard)).toBeTruthy();
    expect(screen.queryByText(DIFFICULTY_PRESET_DESCRIPTIONS.easy)).toBeNull();
    expect(screen.queryByText(DIFFICULTY_PRESET_DESCRIPTIONS.normal)).toBeNull();
  });

  it('should highlight only the currently active quality preset button', () => {
    useGameStore.getState().updateSettings({
      shaders: 'advanced',
      shadows: 'advanced',
      detailLevel: 'high',
      antialiasing: 'high',
      resolutionScale: 'high',
      frameRateLimit: 'native',
      postProcessing: true,
    });
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);

    const lowButton = screen.getByRole('button', { name: 'Low' });
    const mediumButton = screen.getByRole('button', { name: 'Medium' });
    const highButton = screen.getByRole('button', { name: 'High' });

    expect(highButton.getAttribute('data-active')).toBe('true');
    expect(mediumButton.getAttribute('data-active')).toBe('false');
    expect(lowButton.getAttribute('data-active')).toBe('false');

    fireEvent.click(lowButton);
    expect(lowButton.getAttribute('data-active')).toBe('true');
    expect(mediumButton.getAttribute('data-active')).toBe('false');
    expect(highButton.getAttribute('data-active')).toBe('false');
    expect(useGameStore.getState().settings.frameRateLimit).toBe(30);

    fireEvent.click(mediumButton);
    expect(mediumButton.getAttribute('data-active')).toBe('true');
    expect(lowButton.getAttribute('data-active')).toBe('false');
    expect(highButton.getAttribute('data-active')).toBe('false');
    expect(useGameStore.getState().settings.frameRateLimit).toBe(60);
  });

  it('should start Demo Mode when clicking the dedicated Watch demo button', () => {
    useGameStore.getState().setDifficultyPreset('easy');
    useGameStore.getState().updateDemoPlayerSettings({ enabled: false });
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);

    fireEvent.click(screen.getByRole('button', { name: /Watch demo/i }));
    expect(useGameStore.getState().settings.demoPlayer.enabled).toBe(true);
    expect(useGameStore.getState().settings.difficultyPreset).toBe('easy');
    expect(useGameStore.getState().gameStarted).toBe(true);
  });

  it('should NOT render a settings button on the Start Screen', () => {
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);
    expect(screen.queryByRole('button', { name: /Full settings/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Settings$/i })).toBeNull();
  });

  it('should render all Demo Player options and update demoPlayer settings', () => {
    useGameStore.getState().updateDemoPlayerSettings({
      skipStrategy: 'opportunistic',
      flightStyle: 'direct',
      avoidFullOrbits: true,
      useComets: true,
      autoAdvance: true,
      showTrajectory: true,
    });
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);

    const skipSelect = screen.getByLabelText('Planet Skipping') as HTMLSelectElement;
    fireEvent.change(skipSelect, { target: { value: 'aggressive' } });
    expect(useGameStore.getState().settings.demoPlayer.skipStrategy).toBe('aggressive');

    const flightStyleSelect = screen.getByLabelText('Flight Style') as HTMLSelectElement;
    fireEvent.change(flightStyleSelect, { target: { value: 'stylish' } });
    expect(useGameStore.getState().settings.demoPlayer.flightStyle).toBe('stylish');

    fireEvent.click(screen.getByRole('button', { name: 'Avoid Full Orbits' }));
    expect(useGameStore.getState().settings.demoPlayer.avoidFullOrbits).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Comet Slingshots' }));
    expect(useGameStore.getState().settings.demoPlayer.useComets).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Auto-Advance Levels' }));
    expect(useGameStore.getState().settings.demoPlayer.autoAdvance).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Trajectory Overlay' }));
    expect(useGameStore.getState().settings.demoPlayer.showTrajectory).toBe(false);
  });

  it('should start the real game with Demo Mode disabled when clicking Sling away', () => {
    useGameStore.getState().updateDemoPlayerSettings({ enabled: true });
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);

    fireEvent.click(screen.getByRole('button', { name: /Sling away/i }));
    expect(useGameStore.getState().settings.demoPlayer.enabled).toBe(false);
    expect(useGameStore.getState().gameStarted).toBe(true);
  });

  it('should auto-start Demo Player on hard difficulty after sitting idle on the Start Screen for 1 minute', () => {
    expect(DEMO_PLAYER_IDLE_START_DELAY_MS).toBe(60000);
    vi.useFakeTimers();
    useGameStore.getState().setDifficultyPreset('easy');
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);

    act(() => {
      vi.advanceTimersByTime(DEMO_PLAYER_IDLE_START_DELAY_MS - 1);
    });
    expect(useGameStore.getState().gameStarted).toBe(false);
    expect(useGameStore.getState().settings.demoPlayer.enabled).toBe(false);
    expect(useGameStore.getState().settings.difficultyPreset).toBe('easy');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(useGameStore.getState().gameStarted).toBe(true);
    expect(useGameStore.getState().settings.demoPlayer.enabled).toBe(true);
    expect(useGameStore.getState().settings.difficultyPreset).toBe('hard');
  });

  it('should reset the idle auto-start countdown on user activity', () => {
    vi.useFakeTimers();
    useGameStore.setState({ gameStarted: false, gameOver: false });
    render(<StartScreen />);

    act(() => {
      vi.advanceTimersByTime(40000);
      window.dispatchEvent(new MouseEvent('mousemove'));
      vi.advanceTimersByTime(40000);
    });
    expect(useGameStore.getState().gameStarted).toBe(false);
    expect(useGameStore.getState().settings.demoPlayer.enabled).toBe(false);

    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(useGameStore.getState().gameStarted).toBe(true);
    expect(useGameStore.getState().settings.demoPlayer.enabled).toBe(true);
  });

  it('should not auto-start Demo Player while a menu is open on the Start Screen', () => {
    vi.useFakeTimers();
    useGameStore.setState({ gameStarted: false, gameOver: false, settingsMenuOpen: true });
    render(<StartScreen />);

    act(() => {
      vi.advanceTimersByTime(DEMO_PLAYER_IDLE_START_DELAY_MS * 2);
    });
    expect(useGameStore.getState().gameStarted).toBe(false);
    expect(useGameStore.getState().settings.demoPlayer.enabled).toBe(false);
  });
});
