import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_CONFIG } from '../audio.config';
import { SFXEngine, sfx } from './use-audio-effects';

const mockAudioContextConstructorCalls: unknown[][] = [];
const mockCreateBufferCalls: number[] = [];
const mockGainSetTargetAtTime = vi.fn();
const mockFilterSetTargetAtTime = vi.fn();

// Mock AudioContext and its nodes
class MockGainNode {
  gain = {
    value: 1,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: mockGainSetTargetAtTime,
  };

  connect = vi.fn();
  disconnect = vi.fn();
}

class MockAnalyserNode {
  fftSize = 0;
  connect = vi.fn();
}

class MockOscillatorNode {
  type = 'sine';
  frequency = {
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };

  connect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class MockAudioContext {
  currentTime = 0;
  state = 'suspended';
  sampleRate = 44100;

  constructor(...args: unknown[]) {
    mockAudioContextConstructorCalls.push(args);
  }

  createGain = vi.fn(() => new MockGainNode());
  createAnalyser = vi.fn(() => new MockAnalyserNode());
  createOscillator = vi.fn(() => new MockOscillatorNode());
  createBuffer = vi.fn((_channels: number, length: number) => {
    mockCreateBufferCalls.push(length);
    return {
      getChannelData: vi.fn(() => new Float32Array(length)),
    };
  });
  createBufferSource = vi.fn(() => ({
    buffer: null,
    loop: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  }));
  createBiquadFilter = vi.fn(() => ({
    type: 'lowpass',
    frequency: {
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: mockFilterSetTargetAtTime,
    },
    Q: {
      value: 0,
    },
    connect: vi.fn(),
  }));

  resume = vi.fn().mockResolvedValue(undefined);

  destination = {};
}

describe('SFXEngine Volume Mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAudioContextConstructorCalls.length = 0;
    mockCreateBufferCalls.length = 0;
    // @ts-expect-error Mocking global window
    global.window = {
      AudioContext: MockAudioContext,
    };
    // Re-initialize sfx to pick up the mocked AudioContext
    sfx.init();
  });

  it('should map 100% (1.0) to unity gain (1.0)', () => {
    sfx.setVolume(1.0);
    const masterGain = (sfx as unknown as { masterGain: MockGainNode }).masterGain;
    expect(masterGain.gain.setValueAtTime).toHaveBeenCalledWith(1.0, 0);
  });

  it('should apply a quadratic curve for perceived linearity', () => {
    // 50% slider value
    sfx.setVolume(0.5);
    const masterGain = (sfx as unknown as { masterGain: MockGainNode }).masterGain;
    // gain = 0.5^2 = 0.25
    expect(masterGain.gain.setValueAtTime).toHaveBeenCalledWith(0.25, 0);
  });

  it('should map 0% to 0 gain', () => {
    sfx.setVolume(0);
    const masterGain = (sfx as unknown as { masterGain: MockGainNode }).masterGain;
    expect(masterGain.gain.setValueAtTime).toHaveBeenCalledWith(0, 0);
  });

  it('should map 25% slider to 0.0625 gain', () => {
    sfx.setVolume(0.25);
    const masterGain = (sfx as unknown as { masterGain: MockGainNode }).masterGain;
    // gain = 0.25^2 = 0.0625
    expect(masterGain.gain.setValueAtTime).toHaveBeenCalledWith(0.0625, 0);
  });
});

describe('SFXEngine Fade and Reset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAudioContextConstructorCalls.length = 0;
    mockCreateBufferCalls.length = 0;
    // @ts-expect-error Mocking global window
    global.window = {
      AudioContext: MockAudioContext,
    };
    sfx.init();
  });

  it('fadeOut should use exponential ramp to a low value', () => {
    sfx.fadeOut(2.0);
    const mixer = (sfx as unknown as { mixer: MockGainNode }).mixer;
    expect(mixer.gain.setValueAtTime).toHaveBeenCalled();
    expect(mixer.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.001, 2.0);
  });

  it('resetMixer should set gain back to 1.0', () => {
    sfx.resetMixer();
    const mixer = (sfx as unknown as { mixer: MockGainNode }).mixer;
    expect(mixer.gain.setValueAtTime).toHaveBeenCalledWith(1.0, 0);
  });
});

describe('SFXEngine Performance Resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAudioContextConstructorCalls.length = 0;
    mockCreateBufferCalls.length = 0;
    // @ts-expect-error Mocking global window
    global.window = {
      AudioContext: MockAudioContext,
    };
  });

  it('initializes AudioContext with playback latencyHint and reuses one shared noise buffer', () => {
    const engine = new SFXEngine();
    engine.init();

    expect(mockAudioContextConstructorCalls).toHaveLength(1);
    expect(mockAudioContextConstructorCalls[0]).toEqual([{ latencyHint: 'playback' }]);
    expect(mockCreateBufferCalls).toHaveLength(1);

    // triggering noise-heavy one-shots and continuous effects must not allocate extra buffers
    engine.playPlanetAnnihilation();
    engine.playCrash();
    engine.playSunFall();
    engine.updateAtmosphericDrag(true, 0.5);
    engine.updateCometProximity(true, 50);
    engine.updateSunProximity(true, 50);

    expect(mockCreateBufferCalls).toHaveLength(1);

    engine.updateAtmosphericDrag(false, 0);
    engine.updateCometProximity(false, 1000);
    engine.updateSunProximity(false, 1000);
  });

  it('smooths continuous parameters with setTargetAtTime and cancels pending stop timers on reactivation', () => {
    vi.useFakeTimers();
    const engine = new SFXEngine();
    const listener = vi.fn();
    const removeListener = engine.addSfxListener(listener);

    try {
      engine.init();
      engine.updateAtmosphericDrag(true, 0.5);
      expect(mockGainSetTargetAtTime).toHaveBeenCalledWith(
        expect.any(Number),
        0,
        AUDIO_CONFIG.SFX.CONTINUOUS_PARAM_TIME_CONSTANT_SECONDS,
      );

      engine.updateCometProximity(true, 40);
      expect(mockFilterSetTargetAtTime).toHaveBeenCalledWith(
        expect.any(Number),
        0,
        AUDIO_CONFIG.SFX.CONTINUOUS_PARAM_TIME_CONSTANT_SECONDS,
      );

      // begin teardown then reactivate before timeout elapses
      engine.updateAtmosphericDrag(false, 0);
      vi.advanceTimersByTime(AUDIO_CONFIG.SFX.CONTINUOUS_STOP_DELAY_MS / 2);
      engine.updateAtmosphericDrag(true, 0.8);
      vi.advanceTimersByTime(AUDIO_CONFIG.SFX.CONTINUOUS_STOP_DELAY_MS);

      // drag notification fired only once because the original source was preserved
      const dragNotifications = listener.mock.calls.filter((call) => call[0].type === 'drag');
      expect(dragNotifications).toHaveLength(1);
    } finally {
      engine.updateAtmosphericDrag(false, 0);
      engine.updateCometProximity(false, 1000);
      vi.runAllTimers();
      removeListener();
      vi.useRealTimers();
    }
  });
});

describe('SFXEngine Continuous Notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAudioContextConstructorCalls.length = 0;
    mockCreateBufferCalls.length = 0;
    // @ts-expect-error Mocking global window
    global.window = {
      AudioContext: MockAudioContext,
    };
    sfx.init();
  });

  it('emits listener events when drag, comet proximity, and sun proximity activate', () => {
    const listener = vi.fn();
    const removeListener = sfx.addSfxListener(listener);

    try {
      sfx.updateAtmosphericDrag(true, 0.5);
      sfx.updateCometProximity(true, 50);
      sfx.updateSunProximity(true, 50);

      expect(listener).toHaveBeenCalledWith({ type: 'drag', label: 'DRAG' });
      expect(listener).toHaveBeenCalledWith({ type: 'comet', label: 'COMET PROX' });
      expect(listener).toHaveBeenCalledWith({ type: 'sun', label: 'SUN PROX' });
    } finally {
      sfx.updateAtmosphericDrag(false, 0);
      sfx.updateCometProximity(false, 1000);
      sfx.updateSunProximity(false, 1000);
      removeListener();
    }
  });
});
