# Slingularity Architecture & Engineering Constraints

Single source of truth for technical architecture, the performance pipeline, determinism rules, React conventions, Strudel.js audio constraints, dependency pins, and tooling.

For product and gameplay behavior, see [docs/requirements.md](requirements.md). For CSS tokens and cockpit UI patterns, see [docs/style-guide.md](style-guide.md).

## 1. Architecture & Code Organization

### Hook-Driver / Store-Referee Pattern

-   **Simulation layer (hooks / drivers):** `useSpaceshipPhysics` and `useSolarSystemSimulation` integrate physics per frame, detect events (collisions, captures), and keep high-frequency state (positions, velocities) in `useRef`.
-   **Rules layer (Zustand store / referee):** The store owns state mutations, scoring formulas, game rules, and the _consequences_ of physical events (score depletion, game over, skip multipliers).
-   **Communication:** Hooks report events through store actions. The store never integrates physics. Hooks never compute scores or branch on complex game rules.
-   **Named action logic:** Put complex transitions in JSDoc-documented **named arrow functions** above the store creation. Keep one-line setters inline.

### Module Boundaries

-   **Spaceship simulation:** `useSpaceshipSimulation` composes `useSpaceshipPhysics` (movement and state), `useDemoPlayer` (optional predictive autopilot and auto-advance timers), and `useSpaceshipEffects` (beams, shockwaves). `AnnihilationBeam`, `Shockwave`, and `DemoTrajectoryOverlay` are separate components.
-   **Solar system:** `useSolarSystemFactory` generates levels. `src/physics/solar-system-physics.ts` holds orbital math and collision detection. `useSolarSystemSimulation` only orchestrates the `useFrame` loop.
-   **Objectives:** `GameLoop` in `src/app.tsx` is the single place for Spaceship collision logic (Sun, planets, Portal, "Lost in Space").
-   **Configuration:**
    -   Put parameters in `XYZ.config.ts` next to the `XYZ.ts(x)` they configure, with semantic prefixes. Global parameters live in `src/app.config.ts`.
    -   All level-scaling or difficulty parameters MUST live in `src/difficulty.config.ts`.
    -   Every constant or coefficient in a physics formula (e.g., `G`, drag, boosts) MUST be a tunable parameter in an adjacent `*.config.ts`.
-   **Debug:** The dynamic `#debug` URL anchor enables diagnostics and debug-only visuals (e.g., engine trails). `Hud` may take `systemRef`, `spaceshipRef`, and `renderStatsRef` for high-frequency debug displays only.

### Fixed-Timestep Lockstep Simulation

-   `useSolarSystemSimulation` accumulates clamped frame deltas (`actualDelta * SPACESHIP_SPEED_MULTIPLIER`) and runs ticks of `SOLAR_SYSTEM_FIXED_PHYSICS_STEP` (`1 / 600` physics seconds), at most `SOLAR_SYSTEM_MAX_FIXED_STEPS_PER_FRAME` per frame.
-   Each tick: snapshot `previousPlanetPositions` and `previousPortalPosition`, increment `systemRef.current.physicsTick`, fire `onBeforePhysicsTick`, advance planets (Comets last, see below), the ghost Portal orbit, and the Sun, then call `systemRef.current.stepSpaceshipPhysics(dt)` (registered by `useSpaceshipPhysics`).
-   **Render interpolation:** `useSolarSystemEffects`, `useSpaceshipEffects`, `usePortalEffects`, and `useSunEffects` interpolate transforms (and the Sun radius, `previousSunRadius` → `highFrequencyTelemetry.sunRadius`) with `physicsAlpha = physicsAccumulator / SOLAR_SYSTEM_FIXED_PHYSICS_STEP`. Visuals stay smooth at 60, 120, and 144 Hz and on VRR without touching physics state.
-   **Backlog policy:** `advancePhysicsAccumulator` (`src/physics/solar-system-physics.ts`) decides the tick count. A step cap alone lets leftover time make every later frame run the maximum ticks. When the cap is hit with a full step still pending, the backlog is dropped (`remainingAccumulator = 0`) so the simulation slows down instead of spiraling. Keep it pure and table-tested (normal frame, 144 Hz frame with zero ticks, long hitch, exact multiples, zero or non-finite deltas).
-   **Comet gravity:** Analytical planets advance first. Then `populateCometGravitySources` packs active planets into a pre-allocated `Float64Array` (`CometGravitySources`) once per tick, and Comets integrate against it (no per-comet `Set.has`). It MUST iterate `allBodies` in the original order with the original filter (`isPlanet`, not dormant, not Annihilated), so summation stays bit-identical to the Demo Player rollouts.

### Demo Player Predictive Planner

-   `src/physics/demo-player.ts` (configured by `demo-player.config.ts`) is a pure, React-free rollout planner (`planDemoPlayerRelease`).
-   **Planning:** It precomputes a flat typed-array solar system timeline once per plan (reusing `calculatePlanetNextState` and `getPlanetOrbitState`, sized by `DEMO_PLAYER_TIMELINE_MAX_STEPS`) and evaluates coarse-to-fine release candidates with `calculateNextState`, `applyAnnihilationBoost`, and `checkOrbitCapture` at the exact `SOLAR_SYSTEM_FIXED_PHYSICS_STEP`. It verifies post-capture safety. On Normal/Hard it runs a bounded beam search (`DEMO_PLAYER_BEAM_*`) that ranks complete Portal-reaching chains by robustness and, with `flightStyle === 'stylish'`, by six physically real visual tricks.
-   **Output:** The winning path and an exact integer `releaseTickOffset` go into a pre-allocated `DemoPlayerPlan` shared through `systemRef.current.demoPlan`.
-   **Execution:** In browsers, `useDemoPlayer` plans in a module Web Worker (`demo-player.worker.ts`, `demo-player-worker-protocol.ts`) using transferable `Float32Array` buffers. It captures `snapshotTick = systemRef.current.physicsTick` and calls `annihilateNextPlanet()` synchronously inside `onBeforePhysicsTick` on tick `snapshotTick + releaseTickOffset + 1`. Execution is therefore bit-identical regardless of frame rate or worker latency. Without `Worker` or fixed-timestep mode it falls back to synchronous execution with variable-step `refine`.
-   `DemoTrajectoryOverlay` reads the plan imperatively in `useFrame` with zero React re-renders.
-   Planning snapshots and render hooks read `highFrequencyTelemetry.sunRadius` first and fall back to the store value only when the holder is absent.

## 2. Store, Telemetry & Determinism

-   **Every `set()` notifies every subscriber,** even for `{}`. Handlers that can be no-ops MUST return the shared frozen `EMPTY_PATCH`, and their `set` wrapper MUST map it to the original state (`patch === EMPTY_PATCH ? state : patch`) so `Object.is` skips notification. Early returns inside `set` callbacks return `state`, never a fresh `{}`.
-   **Selective persistence:** Zustand `persist` runs `JSON.stringify(partialize(state))` and a synchronous `localStorage.setItem` on every `set()`, even for non-persisted 60 Hz fields (`score`, `velocity`, `distToSun`, `sunRadius`). `selectiveLocalStorage` in `src/store.ts` skips `setItem` unless `(settings, highScores, highScoresByDifficulty)` changed by reference.
-   **Batched telemetry:** During fixed-timestep play, per-tick Sun state and Spaceship telemetry accumulate in the non-reactive `systemRef.current.highFrequencyTelemetry` holder. The only code that pushes it into the store is `flushHighFrequencyTelemetry` (`src/physics/telemetry-sync.ts`), via one `syncSimulationTelemetry` call. Never copy that logic into hooks.
-   **When to flush:**
    -   At ~15 Hz (`SOLAR_SYSTEM_TELEMETRY_STORE_SYNC_INTERVAL_SECONDS`) and on pause/unmount.
    -   **Immediately before any game-rule event** that reads or depends on `score`, `distance`, `time`, `velocity`, `distToSun`, or `sunRadius`: orbit capture/exit, planet Annihilation, finish, death, supernova/collapse, Portal consumption, input-driven releases. The store must never act on stale values, and no rule may fire late or twice.
    -   When adding a rule or event that reads these fields, add the flush and a test.
-   **The holder is the single authority for the Sun radius.**
    -   It advances one tick at a time through the pure `computeNextSunRadius`. The store only mirrors it.
    -   NEVER recompute growth in the store from a summed `dt`, and NEVER write the store value back into the holder while the loop runs. `x * (1 + r)^(n * dt)` and `n` repeated steps differ in the last floating-point bits, which makes the radius depend on flush timing and breaks the Demo Player's bit-identical guarantee.
    -   Tests use exact equality (`toBe`) across several flush intervals (every tick, every 10 ticks, one final flush).
-   **No test-driven production branches.** Do not add `typeof store.action === 'function'` guards or legacy per-tick fallbacks to satisfy incomplete mocks. Fix the mock or use the real store.
-   **No whole-store spreads on hot paths.** `{ ...state, ...patch }` copies every field. Pass only the fields a helper reads.

## 3. Performance & Rendering Pipeline

### General Rules

-   **Priority:** Frame rate (60 FPS) outranks linter rules in hot paths (`useFrame`, physics loops). Prefer direct ref mutation, pooling, and scratchpads, and disable individual Biome rules there instead of adding state updates or allocations.
-   **Allocations:** Avoid `new Vector3`, `new Euler`, and similar in tick/render loops. Hoist to file-scoped scratchpads and module-scope shared geometries (e.g., `CometTail`'s `CircleGeometry(1, 8)`, `Galaxies`' default rotation). Pre-allocate line geometries in `Float32Array` buffers and update them in place. Prefer O(1) lookups.
-   **Colors:** `Color.set('#rrggbb')` parses a string, so never call it per frame. `useSolarSystemEffects` keeps a render-side `parsedBodyColorsRef` cache of `Color` instances (keyed by the `planets` array reference and theme fallback, so `CelestialBodyData` and the Demo Player worker protocol stay serializable) and uses `.copy(...)`.
-   **Layout:** Never force layout in frame loops. `getBoundingClientRect()` and the viewport size are cached and re-measured only on `resize`.
-   **R3F frame order:** Core `useFrame` hooks MUST use explicit negative priorities: `useRenderStats` (`-5`, `#debug` only) → Solar System Simulation (`-4`) → Spaceship Physics (`-3`) → Spaceship Visual Effects (`-2`) → Camera Follow (`-1`). This avoids 1-frame tracking delays. Any priority `> 0` disables R3F's automatic rendering.

### State Subscriptions & Throttling

-   **Selectors:** Use atomic, narrow selectors (`useGameStore((s) => s.value)`, `s.settings.cameraMode`, never `s.settings`). Never subscribe to high-frequency state (`score`, `portalPosition`) at the root or in parent 3D components. Read it non-reactively with `useGameStore.getState().x` in `useFrame`, or use transient `.subscribe()` listeners.
-   **Throttling:** Non-essential work is throttled and phase-staggered across frames so CPU spikes do not coincide.

    | Rate   | Work                                                                                                                                                                                                                                                                                                                           |
    | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
    | ~30 Hz | Background star drift; Comet/Atmosphere audio proximity checks (use `distanceToSquared`)                                                                                                                                                                                                                                       |
    | ~15 Hz | Planet orbit paths (including steady-state `writeCometPredictedArcToBuffers` in `useOrbitLinesEffects`, still immediate on `orbitVersion` changes); visibility culling; `setPortalPosition` sync (`SOLAR_SYSTEM_PORTAL_STORE_SYNC_INTERVAL_SECONDS`); HUD telemetry (`HUD_TELEMETRY_UPDATE_INTERVAL_MS`); telemetry store sync |
    | ~10 Hz | `#debug` HUD `innerHTML` readout (`HUD_DEBUG_UPDATE_INTERVAL_MS`)                                                                                                                                                                                                                                                              |

-   **HUD:** `useHudEffects` throttles readouts, gauges, and markers to ~15 Hz and isolates bays with `contain: layout style paint` on `.hud-instrument-bay`. It drives the Sun gauge (`scaleX`), Spaceship marker, and planet markers (`translateX`) with compositor-only `transform` and no CSS transitions on 60 FPS-driven properties. It dirty-checks text/style writes to avoid layout, paint, forced reflows, and `transitioncancel` storms.

### Scene Graph & Rendering

-   **Constant light count:** Three.js hashes the point-light count into every lit material's shader (`NUM_POINT_LIGHTS`). Mounting, unmounting, or `visible={false}` on a light (invisible lights are skipped in `projectObject`) changes it and recompiles shaders mid-game, exactly when the performance monitor is downgrading. Disable a light with `intensity={0}` and keep it mounted.
-   **Light budget:** `getSpaceshipLightBudget` (`src/entities/spaceship.config.ts`) reports the same total on every `spaceshipDetail` tier. The thruster centroid and cockpit `pointLight`s stay mounted on both tiers and use `intensity={0}` on `'low'`. Wing navigation lights are emissive-only, and emissive spheres use `SPACESHIP_LIGHT_SPHERE_SEGMENTS` (`8`). The scene has `5` constant `pointLight`s. The Sun is the only shadow caster (`1024` cubemap per face, six scene renders), so prefer emissive meshes plus bloom over new point lights.
-   **Persistent scene objects:** `<Portal>`, `<Spaceship>`, `<AnnihilationBeam>` (`visible={false}` when idle), `<DemoWatermark>`, the `<FloatingScores>` warmup `<Text>`, and all four `SolarSystem` `InstancedMesh` pools stay mounted across `resetCounter` changes, so `ShaderWarmup` compiles every shader once without mid-game `getProgramInfoLog` stalls. Pools use grow-only power-of-two capacities (`computeInstancedPoolCapacity`).
-   **Cached resources:** `useThemeColors()` caches its palette at module scope. `Nebulae` caches its `DataTexture` via `getCachedNoiseTexture` with stable mesh keys. Static world-space buffer meshes (`OrbitLines`, `TargetLines`, `DemoTrajectoryOverlay`, `SpaceshipTrail`, `Background` stars/constellations) set `matrixAutoUpdate={false}`.
-   **Spaceship trail:** `SpaceshipTrail` replaces drei's `<Trail>` with a pre-allocated ring-buffer `BufferGeometry` updated in place (`frustumCulled={false}`, no array allocations, no bounding-sphere recomputation).
-   **Compacted `InstancedMesh` rendering:**
    -   Planets, Comets, planetary rings, and Atmosphere bands use four `InstancedMesh` pools with per-instance shader attributes, plus a fixed-size annihilator pool (`SOLAR_SYSTEM_ANNIHILATOR_POOL_SIZE`).
    -   Active instances are compacted into `0 .. activeCount - 1` with `mesh.count = activeCount` instead of zero-scaling culled ones, saving vertex and shadow cubemap work. Dormant interstellar Comets are compacted out too, and `CometTail` reads `isDormant` non-reactively for its `wasActiveRef` idle early-out.
    -   `AnnihilationDebris` follows the same pattern: two hoisted geometries (reusing the concave cratered rocky chunk geometry from `src/entities/orbital-debris-geometries.ts`, omitted on `low`, and 2D spark streaks on all tiers), pre-allocated `Float32Array` buffers, O(1) swap-with-last expiry, and an idle early-out (`visible = false`, no GPU uploads).
    -   `OrbitalDebris` (persistent Comet–Planet and Spaceship–Comet collision remnants, configured in `src/entities/orbital-debris.config.ts`) stores active chunks in a pre-allocated flat typed-array `OrbitalDebrisPool` (`src/physics/orbital-debris-physics.ts`) on `systemRef.current.orbitalDebris`, integrates them in lockstep reusing `CometGravitySources` (even when no Comets remain active), renders them via three compacted `InstancedMesh` pools using hoisted procedural convex/concave geometries (`src/entities/orbital-debris-geometries.ts`) with flat-shaded Sun-lit `MeshStandardMaterial` (fallback `MeshBasicMaterial` when `shaders === 'off'`), baked crevice vertex AO, and `physicsAlpha` interpolation, plus a single pre-allocated dashed `<lineSegments>` buffer refreshed at ~15 Hz (reusing `predictCometTrajectory` and `computeCometArcFade`), removes entries via O(1) swap-with-last compaction, and uses an idle early-out (`visible = false`, no GPU uploads) when empty.
-   **Importance-based culling:** At 15 Hz, planets outside the padded viewport (`SOLAR_SYSTEM_CULLING_*`) are culled, except a never-cull set: the orbited planet, the next target planet, active/uncompleted Annihilations, and nearby Comets.
-   **Merged orbit lines:** Planetary orbit ellipses and predicted Comet arcs share one pre-allocated `Float32Array` `<lineSegments>` + `<lineDashedMaterial vertexColors>` geometry (`PLANETS_ORBIT_LINE_SEGMENTS`, `_DASH_SIZE`, `_GAP_SIZE`) with RGBA vertex colors (`itemSize = 4`), not per-planet `Line2`. At ~15 Hz `useOrbitLinesEffects` detects `orbitVersion` and `isDormant` changes with pre-allocated `Int32Array`/`Float32Array` trackers, refreshes Comet slots in place via `predictCometTrajectory`, and applies head/tip and temporal fades without per-frame allocations.

### Loading, Bundling & Debug Telemetry

-   **Loading screen:** Level load, restart, and next-level transitions set `isLoadingLevel: true`, which pauses all physics ticks, planet/Comet orbits, Sun growth, and score depletion. The screen is dismissed only after `renderer.compileAsync(scene, camera)` resolves (background shader compilation via `KHR_parallel_shader_compile`), no sooner than `APP_LOADING_MIN_DURATION_MS`. Browsers without `compileAsync` use a fixed timer (`APP_LOADING_FALLBACK_DURATION_MS`). Gameplay starts at 60 FPS without shader stutter.
-   **Code splitting:** `vite.config.ts` `manualChunks` produce `three-vendor`, `audio-engine` (`@strudel`), and `vendor`. `Soundboard`, `AudioEngine`, and procedural music are dynamically imported only after the game starts and Music or SFX is enabled (or when enabled later). UI components MUST use the lightweight `sfx-proxy.ts` and never statically import the audio engine.
-   **Debug render stats:** Only with `#debug`, `useRenderStats` sets `gl.info.autoReset = false`, and snapshots/resets draw calls, triangles, geometries, and shader programs at priority `-5`. It also measures smoothed `cpuTimeMs` (end-of-frame `queueMicrotask`), smoothed `frameTimeMs`, and a rolling 1-second peak `maxFrameTimeMs`.

### Adaptive Quality

-   **Frame rate limiter:** `useFrameRateLimiter` keeps `<Canvas>` in `frameloop="always"` for `'native'` during active gameplay. For caps of `30`/`60`, or on idle overlays (`isIdleOverlayScreen`: Start, Finish, settled Game Over, open menus; capped at `FRAME_RATE_LIMITER_IDLE_OVERLAY_FPS` = `15`), it switches to `frameloop="demand"` and paces `invalidate()` through `requestAnimationFrame` with `FRAME_RATE_LIMITER_JITTER_TOLERANCE_MS` so 60 Hz drift does not miss a VSync.
-   **Performance monitor:** `usePerformanceMonitor` evaluates tumbling windows (~1 s of frames, at least `PERFORMANCE_MONITOR_MIN_FRAME_SAMPLE_COUNT`).
    -   A window is slow below `75%` of target FPS (`PERFORMANCE_MONITOR_ACCEPTABLE_FPS_RATIO`), with per-frame delta clamping (`_MAX_FRAME_DELTA_MS`) and a slow-frame ratio check (`_SLOW_FRAME_RATIO_THRESHOLD`). Downgrades need consecutive slow windows (`_CONSECUTIVE_SLOW_WINDOWS_REQUIRED`) and respect a cooldown (`_DOWNGRADE_COOLDOWN_MS`).
    -   It probes the display refresh rate on mount (snapped to standard tiers, floored at 60 Hz), resets on `frameRateLimit` changes, reads the store via `getState()`, and pauses on `blur`/`visibilitychange`, level loading, Start/Finish/Game Over screens, and open menus.
    -   It applies one downgrade-only step at a time, ordered by cost: `native → 60 FPS` (>60 Hz displays), Post-Processing and Shadows, Resolution Scale, Antialiasing, Shaders, Detail Level, Spaceship Detail, then a `30 FPS` cap. Audio settings are untouched.

## 4. React & Immutability Standards (Enforced by Convention)

These `eslint-plugin-react-hooks` v7 rules have no Biome equivalent:

-   **Immutability (`react-hooks/immutability`):** Never mutate props, `useState`/`useReducer` state, or hook return values. Mutate only refs and pre-allocated Three.js objects or typed-array scratchpads, inside `useFrame`, effects, or event handlers.
-   **Refs (`react-hooks/refs`):** Never read or write `ref.current` during render.
-   **Purity (`react-hooks/purity`, `react-hooks/globals`):** Render functions are pure: no module/global mutation, no `Math.random()` or `Date.now()`.
-   **State updates (`react-hooks/set-state-in-render`, `react-hooks/set-state-in-effect`):** No unconditional `setState` in render. Avoid synchronous `setState` in effects when derived values or event handlers suffice.
-   **Memoization (`react-hooks/use-memo`, `react-hooks/preserve-manual-memoization`):** `useMemo` callbacks return a value without side effects. Keep dependency lists accurate.
-   **Error boundaries (`react-hooks/error-boundaries`):** Use Error Boundaries, not `try`/`catch` around JSX.
-   **Library/syntax safety (`react-hooks/incompatible-library`, `react-hooks/unsupported-syntax`):** Avoid hooks/APIs with unsafe mutable return values, and `eval`/`with` in components or hooks.
-   _`react-hooks/config` and `react-hooks/gating` are React Compiler-only and do not apply._

## 5. Procedural Audio & Strudel.js Constraints

-   **Shared `AudioContext`:** Strudel creates its own context, which can start suspended when loaded asynchronously after the user-gesture window. ALWAYS pass the pre-unlocked SFX context: `initStrudel({ audioContext: sfx.getCtx() })`.
-   **No `defaultOutput`:** It causes `getTrigger error: t is not a function`. Use Strudel's internal destination, or route via `output` to a mixer.
-   **Segment continuous signals:** `irand(n)` is continuous and yields one static value per cycle inside `note()`/`.n()`. ALWAYS use `.segment(n)` (e.g., `irand(12).segment(8)`).
-   **Sequence switching:** Do not pick patterns per cycle with JS (`[seq1, seq2].pick(...)`, `cat().random()`). Use `chooseCycles(seq1, seq2)`.
-   **Volume mapping:** Sliders use `gain = value^2`. `100%` is unity gain (`1.0`).
-   **Performance resilience:**
    -   `SFXEngine` creates its `AudioContext` with `{ latencyHint: 'playback' }` (with fallback), pre-allocates one shared white-noise `AudioBuffer`, and smooths proximity/drag parameters with `setTargetAtTime` and flicker-safe stop timers.
    -   `ProceduralMusicEngine` raises Strudel's `scheduler.latency` (`AUDIO_CONFIG.MUSIC.SCHEDULER_LATENCY_SECONDS`) and throttles velocity-mapped `setTempo` updates (`AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS`), so frame spikes do not drop notes.

## 6. Dependency & Platform Constraints

-   **`@fontsource/tiny5` stays on `5.x` (`5.3.0`).** From `6.0.0` it ships `.woff2` only, while `troika-three-text` (used by drei's `<Text>` via `APP_FONT_URL` in `src/app.config.ts`) supports only `.ttf`, `.otf`, and `.woff`.

## 7. Seeded Generation, Tooling & Testing

-   **Seeded shuffles:** Use `shuffleInPlace` (Fisher-Yates) with the seeded generator. `sort(() => rng() - 0.5)` is biased and engine-dependent. Changing shuffle or random-call order changes generated levels (e.g., planet colors) for existing seeds, so treat it as user-visible: note it in `CHANGELOG.md` and keep tests that pin seed-to-result mappings.
-   **`npm test` is `vitest` in watch mode and never exits.** Use `npx vitest run` (optionally `--reporter=dot`) for one-off runs, CI, and agent validation. Do not pipe a watch-mode run into `tail`.
-   **Validation order:** `npx tsc --noEmit`, `npx biome check .`, `npx vitest run`, `npm run build`.
-   **Green tests do not prove performance or determinism.** Add targeted tests for notification counts per frame, exact determinism across flush intervals, constant mounted-light counts across tiers, pure step-cap logic, and seeded buffer snapshots (e.g., instance color buffers before and after a refactor).
