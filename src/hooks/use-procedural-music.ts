import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { sfx } from '../audio/sfx-proxy';
import { AUDIO_CONFIG } from '../audio.config';
import type { DifficultyPreset } from '../difficulty.config';
import { useGameStore } from '../store';

// Strudel is loaded dynamically to reduce initial bundle size

/**
 * Builds the Strudel base sequence and bass line for the selected difficulty preset
 *
 * Keeps the original C Minor arrangement unchanged for Normal difficulty and provides
 * distinct ambient, driving, and polyrhythmic variations for Easy, Hard, and Custom.
 *
 * @param scale - Strudel scale string applied to generated notes
 * @param difficultyPreset - Active game difficulty preset selecting the musical arrangement
 */
function buildDifficultyMusicLayers(
  scale: string,
  difficultyPreset: DifficultyPreset,
): { baseSequence: string; bassLine: string } {
  if (difficultyPreset === 'easy') {
    // airy slower lydian phrasing with soft sine/triangle voices and wide reverb
    const melodyPrimary = `note(irand(8).segment(4)).scale("${scale}").s("sine").cutoff(perlin.range(500, 1400).fast(0.15)).room(0.95).delay(0.4).gain(0.38).jux(rev)`;
    const melodySecondary = `note(irand(8).segment(2)).scale("${scale}").s("triangle").cutoff(perlin.range(450, 1100).fast(0.1)).room(0.95).delay(0.4).gain(0.3).jux(rev)`;
    const bassLine = `note("0 4").scale("${scale}").s("sine").gain(0.22).decay(2.5).slow(4)`;

    return {
      baseSequence: `chooseCycles(stack(${melodyPrimary}, ${bassLine}), stack(${melodySecondary}, ${bassLine}))`,
      bassLine,
    };
  }

  if (difficultyPreset === 'hard') {
    // dramatic melodic d minor arpeggio alternating with a smooth single-octave sine motif
    const melodyPrimary = `note("0 2 4 7 5 4 2 0").scale("${scale}").s("triangle").cutoff(perlin.range(600, 1800).fast(0.25)).decay(0.5).room(0.8).gain(0.32).jux(rev)`;
    const melodySecondary = `note(irand(8).segment(6)).scale("${scale}").s("sine").cutoff(perlin.range(500, 1600).fast(0.2)).decay(0.5).room(0.85).delay(0.4).gain(0.35).jux(rev)`;
    const bassLine = `note("0 0 5 3").scale("${scale}").s("triangle").gain(0.26).decay(1.6).slow(2)`;

    return {
      baseSequence: `chooseCycles(stack(${melodyPrimary}, ${bassLine}), stack(${melodySecondary}, ${bassLine}))`,
      bassLine,
    };
  }

  if (difficultyPreset === 'custom') {
    // experimental polyrhythmic dorian phrasing mixing 6-step and 5-step subdivisions
    const melodyPrimary = `note(irand(12).segment(6)).scale("${scale}").s("triangle").cutoff(perlin.range(550, 1900).fast(0.25)).room(0.85).delay(0.6).gain(0.34).jux(rev)`;
    const melodySecondary = `note(irand(12).segment(5)).scale("${scale}").s("sine").cutoff(perlin.range(500, 1600).fast(0.2)).room(0.9).delay(0.6).gain(0.36).jux(rev)`;
    const bassLine = `note("0 ~ 4 2").scale("${scale}").s("triangle").gain(0.24).decay(1.5).slow(2)`;

    return {
      baseSequence: `chooseCycles(stack(${melodyPrimary}, ${bassLine}), stack(${melodySecondary}, ${bassLine}))`,
      bassLine,
    };
  }

  // original normal difficulty arrangement kept intact
  const melodyPrimary = `note(irand(12).segment(8)).scale("${scale}").s("sine").cutoff(perlin.range(600, 2000).fast(0.2)).room(0.8).gain(0.4).jux(rev)`;
  const melodySecondary = `note(irand(12).segment(4)).scale("${scale}").s("sine").cutoff(perlin.range(400, 1200).fast(0.1)).room(0.9).gain(0.35).delay(0.5).jux(rev)`;
  const bassLine = `note("0").scale("${scale}").s("triangle").gain(0.25).decay(2.0).slow(2)`;

  return {
    baseSequence: `chooseCycles(stack(${melodyPrimary}, ${bassLine}), stack(${melodySecondary}, ${bassLine}))`,
    bassLine,
  };
}

/**
 * Builds an event cue sequence tailored to the active difficulty preset
 *
 * Keeps the original Normal difficulty event cues unchanged while matching each
 * alternate preset's key, harmonic color, and synth timbre.
 *
 * @param scale - Strudel scale string resolved for the event and preset
 * @param variation - Event variation to generate
 * @param notes - Note count used when playing the skip variation
 * @param difficultyPreset - Active game difficulty preset
 * @param bassLine - Active preset bass pattern layered under orbit and skip cues
 */
function buildDifficultyEventSequence(
  scale: string,
  variation: 'orbit' | 'skip' | 'victory' | 'gameover',
  notes: number,
  difficultyPreset: DifficultyPreset,
  bassLine: string,
): string {
  if (variation === 'victory') {
    if (difficultyPreset === 'easy') {
      // airy lydian shimmer matching easy ambient tone
      const victoryNotes = `note("C5 E5 F#5 G5").scale("${scale}").s("sine").gain(0.65).decay(4.5).room(0.95).struct("x x x x")`;
      return `stack(${victoryNotes}, note("C3").s("sine").gain(0.45).decay(6).struct("x"))`;
    }
    if (difficultyPreset === 'hard') {
      // picardy-third resolution in d major matching hard triangle timbre
      const victoryNotes = `note("D5 F#5 A5 D6").scale("${scale}").s("triangle").gain(0.65).decay(4).room(0.85).struct("x x x x")`;
      return `stack(${victoryNotes}, note("D3").s("triangle").gain(0.5).decay(6).struct("x"))`;
    }
    if (difficultyPreset === 'custom') {
      // open suspended chime with delay matching custom experimental character
      const victoryNotes = `note("C5 D5 G5 C6").scale("${scale}").s("triangle").gain(0.65).decay(4).room(0.9).delay(0.3).struct("x x x x")`;
      return `stack(${victoryNotes}, note("C3").s("triangle").gain(0.48).decay(6).struct("x"))`;
    }
    // original normal victory cue preserved intact
    const victoryNotes = `note("C5 E5 G5 C6").scale("${scale}").s("sine").gain(0.7).decay(4).room(0.9).struct("x x x x")`;
    return `stack(${victoryNotes}, note("C3").s("triangle").gain(0.5).decay(6).struct("x"))`;
  }

  if (variation === 'orbit') {
    if (difficultyPreset === 'easy') {
      const orbitNotes = `note("0 4 7 12").scale("${scale}").s("sine").gain(0.38).room(0.85).delay(0.3).decay(0.5)`;
      return `stack(${orbitNotes}, ${bassLine})`;
    }
    if (difficultyPreset === 'hard') {
      const orbitNotes = `note("0 4 7 12").scale("${scale}").s("triangle").gain(0.36).room(0.75).decay(0.4)`;
      return `stack(${orbitNotes}, ${bassLine})`;
    }
    if (difficultyPreset === 'custom') {
      const orbitNotes = `note("0 4 7 12").scale("${scale}").s("triangle").gain(0.38).room(0.8).delay(0.4).decay(0.4)`;
      return `stack(${orbitNotes}, ${bassLine})`;
    }
    const orbitNotes = `note("0 4 7 12").scale("${scale}").s("sine").gain(0.4).room(0.6).decay(0.4)`;
    return `stack(${orbitNotes}, ${bassLine})`;
  }

  if (variation === 'skip') {
    if (difficultyPreset === 'easy') {
      const skipNotes = `note(run(${notes})).scale("${scale}").s("sine").gain(0.45).room(0.8).delay(0.25).decay(0.25)`;
      return `stack(${skipNotes}, ${bassLine})`;
    }
    if (difficultyPreset === 'hard') {
      const skipNotes = `note(run(${notes})).scale("${scale}").s("triangle").gain(0.46).room(0.7).decay(0.22)`;
      return `stack(${skipNotes}, ${bassLine})`;
    }
    if (difficultyPreset === 'custom') {
      const skipNotes = `note(run(${notes})).scale("${scale}").s("sine").gain(0.48).room(0.75).delay(0.35).decay(0.22)`;
      return `stack(${skipNotes}, ${bassLine})`;
    }
    const skipNotes = `note(run(${notes})).scale("${scale}").s("sine").gain(0.5).room(0.6).decay(0.2)`;
    return `stack(${skipNotes}, ${bassLine})`;
  }

  // gameover chord strike tailored to each preset scale and timbre
  if (difficultyPreset === 'easy') {
    return `note("0 2 4").scale("${scale}").s("sine").gain(1.1).decay(4.5).room(1.0).struct("x").slow(8)`;
  }
  if (difficultyPreset === 'hard') {
    return `note("0 2 4").scale("${scale}").s("triangle").gain(1.1).decay(4.0).room(0.95).struct("x").slow(8)`;
  }
  if (difficultyPreset === 'custom') {
    return `note("0 2 4").scale("${scale}").s("sine").gain(1.2).decay(4.0).room(1.0).delay(0.4).struct("x").slow(8)`;
  }
  return `note("0 2 4").scale("${scale}").s("sine").gain(1.3).decay(4.0).room(1.0).struct("x").slow(8)`;
}

class ProceduralMusicEngine {
  private initPromise: Promise<void> | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: @strudel/web lacks bundled TypeScript definitions
  private strudel: any = null;
  // biome-ignore lint/suspicious/noExplicitAny: @strudel/web lacks bundled TypeScript definitions
  private strudelWebModule: any = null;
  private connectedAnalyzerSource: AudioNode | null = null;
  public currentVariation: 'normal' | 'orbit' | 'skip' | 'victory' | 'gameover' = 'normal';
  public currentNotes = 0;
  public currentDifficultyPreset: DifficultyPreset = 'normal';
  public lastCps = 1.0;
  private revertTimeout: ReturnType<typeof setTimeout> | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: @strudel/web hap event lacks bundled types
  private hapListeners: ((hap: any) => void)[] = [];

  /**
   * Taps Strudel's superdough destination gain directly into the SFX analyzer node
   *
   * Connects once per destinationGain node without routing through mixer so Strudel
   * audio is visualized without double-routing to audioContext.destination.
   */
  private connectOutputToAnalyzer() {
    const activeAnalyzer = sfx.getAnalyzer();
    const superdoughController = this.strudelWebModule?.getSuperdoughAudioController?.();
    const destinationGain = superdoughController?.output?.destinationGain as AudioNode | undefined;

    if (
      destinationGain &&
      activeAnalyzer &&
      destinationGain !== this.connectedAnalyzerSource &&
      typeof destinationGain.connect === 'function'
    ) {
      try {
        destinationGain.connect(activeAnalyzer);
        this.connectedAnalyzerSource = destinationGain;
      } catch {
        // Ignore connection errors when context or nodes are unavailable
      }
    }
  }

  async init() {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      let activeAudioContext = sfx.getCtx();
      let activeMusicOutput = sfx.getMusicOutput();

      if (!activeAudioContext) {
        sfx.init();
        activeAudioContext = sfx.getCtx();
        activeMusicOutput = sfx.getMusicOutput();
      }

      // dynamically load the real audio engine if sfx-proxy is still unbound (e.g. standalone soundboard)
      if (!activeAudioContext) {
        const audioEffectsModule = await import('./use-audio-effects');
        audioEffectsModule.sfx.init();
        activeAudioContext = audioEffectsModule.sfx.getCtx();
        activeMusicOutput = audioEffectsModule.sfx.getMusicOutput();
      }

      try {
        // @ts-expect-error The @strudel/web package does not provide types out of the box
        const strudelWeb = await import('@strudel/web');
        this.strudelWebModule = strudelWeb;
        const { initStrudel } = strudelWeb;
        const webaudioOutputFn = strudelWeb.webaudioOutput;

        // STABLE INTEGRATION: Per docs/architecture.md, we MUST NOT use defaultOutput override.
        // We use the 'output' parameter to route to our mixer.
        this.strudel = await initStrudel({
          audioContext: activeAudioContext!,
          output: activeMusicOutput || undefined,
          prebake: () => {},
          // forward every scheduled hap to particle visualizer listeners before playing audio
          // biome-ignore lint/suspicious/noExplicitAny: @strudel/web hap event lacks bundled types
          onSchedule: (hap: any, time: number, cyclesPerSecond: number) => {
            this.hapListeners.forEach((listener) => {
              listener(hap);
            });
            if (typeof webaudioOutputFn === 'function') {
              return webaudioOutputFn(hap, time, cyclesPerSecond);
            }
            return undefined;
          },
        });

        // increase scheduler lookahead latency so main-thread frame spikes do not drop notes
        if (this.strudel?.scheduler) {
          this.strudel.scheduler.latency = AUDIO_CONFIG.MUSIC.SCHEDULER_LATENCY_SECONDS;
        }

        // tap superdough's destination node into the analyzer so music appears in soundboard charts
        this.connectOutputToAnalyzer();

        if (import.meta.env.DEV) {
          console.log('Strudel Engine Initialized (Standard Routing)');
        }

        sfx.resume();
      } catch (e) {
        console.error('Failed to initialize Strudel:', e);
        this.initPromise = null; // Allow retry
      }
    })();

    return this.initPromise;
  }

  // biome-ignore lint/suspicious/noExplicitAny: @strudel/web hap event lacks bundled types
  addHapListener(cb: (hap: any) => void) {
    this.hapListeners.push(cb);
    return () => {
      this.hapListeners = this.hapListeners.filter((l) => l !== cb);
    };
  }

  setTempo(cyclesPerSecond: number) {
    if (Math.abs(cyclesPerSecond - this.lastCps) > AUDIO_CONFIG.MUSIC.TEMPO.CPS_CHANGE_THRESHOLD) {
      this.lastCps = cyclesPerSecond;
      // prefer direct setCps when exposed by @strudel/web to avoid restarting the active pattern
      if (typeof this.strudel?.setCps === 'function') {
        this.strudel.setCps(cyclesPerSecond);
      } else {
        this.evaluateCode(this.currentVariation, this.currentNotes, this.currentDifficultyPreset);
      }
    }
  }

  /**
   * Builds the full Strudel evaluation string for the requested variation and difficulty preset
   *
   * @param scale - Strudel scale name for the generated pattern
   * @param variation - Active playback event variation
   * @param notes - Note count used when playing the skip variation
   * @param difficultyPreset - Difficulty preset controlling the base ambient arrangement
   */
  getStackCode(
    scale: string = AUDIO_CONFIG.MUSIC.SCALES.BASE,
    variation: 'normal' | 'orbit' | 'skip' | 'victory' | 'gameover' = 'normal',
    notes = 0,
    difficultyPreset: DifficultyPreset = this.currentDifficultyPreset,
  ) {
    const musicVolumeSlider = useGameStore.getState().settings.musicVolume ?? 1.0;
    // Quadratic mapping for perceived linearity: gain = volume^2
    const musicVolume = musicVolumeSlider * musicVolumeSlider;

    const { baseSequence, bassLine } = buildDifficultyMusicLayers(scale, difficultyPreset);

    let finalSequence = baseSequence;
    const targetCps = this.lastCps;

    // Event-based variations REPLACE the normal melody for their duration
    if (variation !== 'normal') {
      finalSequence = buildDifficultyEventSequence(
        scale,
        variation,
        notes,
        difficultyPreset,
        bassLine,
      );
    }

    return `
      setcps(${targetCps})
      ${finalSequence}.gain(${musicVolume})
    `;
  }

  /**
   * Evaluates a Strudel music variation using the resolved difficulty preset
   *
   * @param variation - Playback event variation to evaluate
   * @param notes - Note count used when playing the skip variation
   * @param difficultyPreset - Optional explicit difficulty preset override
   */
  evaluateCode(
    variation: 'normal' | 'orbit' | 'skip' | 'victory' | 'gameover' = 'normal',
    notes = 0,
    difficultyPreset?: DifficultyPreset,
  ) {
    const activeDifficultyPreset: DifficultyPreset =
      difficultyPreset ?? useGameStore.getState().settings.difficultyPreset ?? 'normal';

    this.currentVariation = variation;
    this.currentNotes = notes;
    this.currentDifficultyPreset = activeDifficultyPreset;
    if (!this.strudel) {
      return;
    }

    const presetAudioConfig = AUDIO_CONFIG.MUSIC.PRESETS[activeDifficultyPreset];
    let scale = presetAudioConfig.BASE_SCALE;
    if (variation === 'orbit') {
      scale = presetAudioConfig.ORBIT_SCALE;
    } else if (variation === 'skip') {
      scale = presetAudioConfig.SKIP_SCALE;
    } else if (variation === 'victory') {
      scale = presetAudioConfig.VICTORY_SCALE;
    } else if (variation === 'gameover') {
      scale = presetAudioConfig.GAMEOVER_SCALE;
    }
    this.strudel.evaluate(this.getStackCode(scale, variation, notes, activeDifficultyPreset));

    // ensure superdough destination stays tapped if created lazily on first eval
    this.connectOutputToAnalyzer();

    // Non-invasive routing check: Try to connect Strudel's main output node if accessible
    const musicOutput = sfx.getMusicOutput();
    if (this.strudel.output && musicOutput) {
      try {
        // Only connect if it's a valid AudioNode and not already connected
        if (typeof this.strudel.output.connect === 'function') {
          this.strudel.output.connect(musicOutput);
        }
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Plays a music event variation and schedules reversion back to the active preset soundtrack
   *
   * @param variation - Playback event variation to trigger
   * @param notes - Note count used when playing the skip variation
   * @param difficultyPreset - Optional explicit difficulty preset override
   */
  playEvent(
    variation: 'normal' | 'orbit' | 'skip' | 'victory' | 'gameover',
    notes = 0,
    difficultyPreset?: DifficultyPreset,
  ) {
    if (this.revertTimeout) {
      clearTimeout(this.revertTimeout);
      this.revertTimeout = null;
    }

    // resume context on user-triggered playback so suspended audio unlocks cleanly
    sfx.resume();
    this.evaluateCode(variation, notes, difficultyPreset);

    if (variation === 'orbit' || variation === 'skip' || variation === 'victory') {
      const durationMs = 1000; // 1 cycle at 1.0 CPS
      this.revertTimeout = setTimeout(() => {
        this.evaluateCode('normal', 0, this.currentDifficultyPreset);
      }, durationMs);
    } else if (variation === 'gameover') {
      // Hush after 6 seconds to allow reverb tail to finish
      this.revertTimeout = setTimeout(() => {
        this.hush();
      }, 6000);
    }
  }

  stop() {
    this.strudel?.stop?.();
  }

  hush() {
    this.strudel?.evaluate?.('hush');
  }

  isReady() {
    return this.strudel !== null;
  }
}

export const music = new ProceduralMusicEngine();

/**
 * Custom hook to manage procedural music using Strudel.js
 * Synthesizes a sci-fi atmosphere that reacts to spaceship velocity.
 */
export function useProceduralMusic() {
  const musicEnabled = useGameStore((s) => s.settings.musicEnabled);
  const sfxEnabled = useGameStore((s) => s.settings.sfxEnabled);
  const gameStarted = useGameStore((s) => s.gameStarted);
  const difficultyPreset = useGameStore((s) => s.settings.difficultyPreset ?? 'normal');

  // 1. Core Initialization & Start Music
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally re-run when gameStarted changes
  useEffect(() => {
    if (!musicEnabled && !sfxEnabled) {
      return;
    }

    let isMounted = true;
    music.init().then(() => {
      if (!isMounted) {
        return;
      }
      // If the game is already started, trigger the initial music variation
      if (useGameStore.getState().gameStarted && useGameStore.getState().settings.musicEnabled) {
        music.playEvent('normal');
      }
    });

    return () => {
      isMounted = false;
    };
  }, [gameStarted, musicEnabled, sfxEnabled]);

  // Clean up only on full unmount
  useEffect(() => {
    return () => {
      music.stop();
      music.hush();
    };
  }, []);

  // 2. State Sync (Toggle & Level Transitions & Game Over)
  const isFinishing = useGameStore((s) => s.isFinishing);
  const isStarting = useGameStore((s) => s.isStarting);
  const gameOver = useGameStore((s) => s.gameOver);

  const prevIsFinishingRef = useRef<boolean>(isFinishing);
  const prevIsStartingRef = useRef<boolean>(isStarting);
  const prevGameOverRef = useRef<boolean>(gameOver);

  useEffect(() => {
    if (!music.isReady() && !musicEnabled) {
      // Nothing to do if not loaded and disabled
    } else if (!musicEnabled) {
      music.stop();
      music.hush();
    }

    if (music.isReady() && musicEnabled && gameStarted) {
      const startingLevel = isStarting && prevIsStartingRef.current === false;
      const retryLevel = !gameOver && prevGameOverRef.current === true;
      const finishLevel = isFinishing && prevIsFinishingRef.current === false;

      if (gameOver && prevGameOverRef.current === false) {
        music.playEvent('gameover');
      } else if (finishLevel) {
        music.playEvent('victory');
      } else if (
        startingLevel ||
        retryLevel ||
        (!isFinishing && prevIsFinishingRef.current === true)
      ) {
        music.playEvent('normal');
      }
    }

    prevIsFinishingRef.current = isFinishing;
    prevIsStartingRef.current = isStarting;
    prevGameOverRef.current = gameOver;
  }, [musicEnabled, isFinishing, isStarting, gameOver, gameStarted]);

  // Handle toggling on mid-game and volume changes
  const prevMusicEnabled = useRef(musicEnabled);
  const musicVolume = useGameStore.getState().settings.musicVolume ?? 1.0;
  const prevMusicVolume = useRef(musicVolume);

  useEffect(() => {
    const isPlaying =
      music.isReady() && !useGameStore.getState().isFinishing && !useGameStore.getState().gameOver;

    if (
      musicEnabled &&
      (prevMusicEnabled.current === false || musicVolume !== prevMusicVolume.current)
    ) {
      sfx.resume();
      if (isPlaying) {
        music.evaluateCode(music.currentVariation, music.currentNotes);
      }
    }
    prevMusicEnabled.current = musicEnabled;
    prevMusicVolume.current = musicVolume;
  }, [musicEnabled, musicVolume]);

  // Switch active soundtrack variation immediately when difficulty preset changes mid-game
  const previousDifficultyPresetRef = useRef<DifficultyPreset>(difficultyPreset);

  useEffect(() => {
    if (difficultyPreset !== previousDifficultyPresetRef.current) {
      previousDifficultyPresetRef.current = difficultyPreset;
      const storeState = useGameStore.getState();
      if (
        music.isReady() &&
        musicEnabled &&
        storeState.gameStarted &&
        !storeState.isFinishing &&
        !storeState.gameOver
      ) {
        music.evaluateCode(music.currentVariation, music.currentNotes, difficultyPreset);
      }
    }
  }, [difficultyPreset, musicEnabled]);

  // 3. Harmonic variations for Orbit / Skip
  const lastPlanetIndex = useGameStore((s) => s.lastPlanetIndex);
  const prevLastPlanetIndexRef = useRef(lastPlanetIndex);

  useEffect(() => {
    if (
      !music.isReady() ||
      !musicEnabled ||
      useGameStore.getState().isFinishing ||
      useGameStore.getState().gameOver
    ) {
      return;
    }

    if (lastPlanetIndex !== prevLastPlanetIndexRef.current) {
      const numSkipped = lastPlanetIndex - prevLastPlanetIndexRef.current - 1;

      if (numSkipped > 0) {
        const notes = numSkipped * 3;
        music.playEvent('skip', notes);
      } else {
        music.playEvent('orbit');
      }
    }
    prevLastPlanetIndexRef.current = lastPlanetIndex;
  }, [lastPlanetIndex, musicEnabled]);

  // 4. Velocity-mapped tempo read non-reactively inside useFrame
  const lastTempoUpdateTimestampMsRef = useRef<number | null>(null);

  useFrame(() => {
    const storeState = useGameStore.getState();
    if (
      !music.isReady() ||
      !storeState.settings.musicEnabled ||
      !storeState.gameStarted ||
      storeState.isFinishing ||
      storeState.gameOver ||
      storeState.isLoadingLevel ||
      storeState.settingsMenuOpen ||
      storeState.privacyMenuOpen ||
      storeState.creditsMenuOpen
    ) {
      return;
    }

    // throttle tempo updates so rapid frames or stalls do not spam scheduler checkpoints
    const currentTimestampMs = performance.now();
    if (
      lastTempoUpdateTimestampMsRef.current !== null &&
      currentTimestampMs - lastTempoUpdateTimestampMsRef.current <
        AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS
    ) {
      return;
    }
    lastTempoUpdateTimestampMsRef.current = currentTimestampMs;

    // resolve tempo bounds from the active difficulty preset
    const activeDifficultyPreset: DifficultyPreset =
      storeState.settings.difficultyPreset ?? 'normal';
    const presetAudioConfig = AUDIO_CONFIG.MUSIC.PRESETS[activeDifficultyPreset];

    // linearly map spaceship velocity from 400->MIN_BPM to 1000->MAX_BPM (clamped)
    const velocityRatio = Math.min(
      1,
      Math.max(
        0,
        (storeState.velocity - AUDIO_CONFIG.MUSIC.TEMPO.MIN_VELOCITY) /
          (AUDIO_CONFIG.MUSIC.TEMPO.MAX_VELOCITY - AUDIO_CONFIG.MUSIC.TEMPO.MIN_VELOCITY),
      ),
    );
    const targetBpm =
      presetAudioConfig.MIN_BPM +
      velocityRatio * (presetAudioConfig.MAX_BPM - presetAudioConfig.MIN_BPM);
    const targetCyclesPerSecond = targetBpm / 60;
    music.setTempo(targetCyclesPerSecond);
  });
}
