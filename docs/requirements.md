# Slingularity Requirements

A 3D browser-based gravity slingshot simulator built around a capture-and-release mechanic. This application was developed with the assistance of AI (Google Antigravity & Gemini).

Definitive product, gameplay, audio, visual, HUD, and camera requirements live here. For technical architecture, performance, React/Strudel constraints, and dependency pins, see [docs/architecture.md](architecture.md). For CSS rules, tokens, and cockpit UI patterns, see [docs/style-guide.md](style-guide.md).

## 1. Mission Lifecycle

### Start & Level Generation

-   **Start Screen:** Shown once per session and bypassed on restarts. Physics and Sun growth stay paused until the mission starts (Spacebar/Click).
-   **Planet count:** Follows asymptotic scaling (`DIFFICULTY_PLANET_COUNT`): 1 planet at Level 1, approaching a limit of 25 (Level 5: 8 planets, Level 15: 15 planets), plus the target Portal.
-   **Difficulty scaling:** All parameters follow $Value(L) = Start + (Limit - Start) \times \frac{L - 1}{L - 1 + HalfLife}$:
    -   **Sun growth rate:** Grows exponentially from Start to Limit. Radial expansion speed is capped (`DIFFICULTY_SUN_GROWTH.maxRadialSpeed`, strictly below `SOLAR_SYSTEM_VELOCITY_MAX`), so the Spaceship can outrun the Sun on every level.
    -   **Energy depletion:** Score loss per distance and time increases.
    -   **Planet spacing:** The radial gap between planets increases, so systems expand without becoming infinitely sparse.
    -   **Planet size:** The min/max radius range _decreases_, making targets smaller.
    -   **Atmosphere radius:** The multiplier range $[Min, Max]$ narrows as $Max$ approaches $Min$.
    -   **Overlap prevention:** The orbital gap is computed first. The planet radius is then capped so its maximum Atmosphere never overlaps the neighbors' Atmospheres.
-   **Emergence (starting Portal):** The Portal opens at the edge of the innermost planet's Atmosphere, spits the Spaceship into an initial clockwise circular orbit (speed scales with level), and closes with an animation and a shimmery teleportation sound. Score depletion and Sun growth are paused during the sequence.
-   **Target Portal:** Placed on the Sun → outermost-planet line at a fixed distance (`PORTALS_PORTAL_DIST_OFFSET`) beyond the outermost planet's Atmosphere edge. It follows that planet's elliptical orbit (never overlapping the Atmosphere or entering the orbit) and keeps following the planet's ghost orbit after the planet is Annihilated. Sun consumption and the HUD Sun gauge track its live distance from the Sun. Entering it plays a deep teleportation "woosh".

### Completion & Failure

-   **Level completion:** Reach the target Portal.
    -   Shows the "Level Finished" UI while the simulation continues at normal pace (observation mode), so the player can watch the Sun grow and go supernova.
-   **Game Over:** Triggered by crashing into a planet surface or the Sun, or by the Sun swallowing the target Portal. The "Game Over" UI appears while the simulation continues (observation mode).
    -   After a crash, the Spaceship stays Annihilated and the Sun grows until its supernova.
    -   If the Sun swallows the Portal, the Spaceship is not Annihilated. It stays visible and keeps simulating until it hits the Sun, a planet, or a Comet.
    -   Rapid restart: Space, Click, or R.

### Stellar Evolution

-   **Supernova** triggers when the Sun's radius reaches the target Portal's orbital boundary:
    1.  **Flash:** A system-wide white flash with a 10× light intensity boost.
    2.  **Collapse:** The Sun implodes to its remnant size.
    3.  **Remnant:** White Dwarf, Neutron Star, or Black Hole, chosen by probability distribution, each with unique colors, light intensity, and reduced mass.
-   **Mass accumulation:** Swallowed planets and Comets add their mass to the Sun, increasing its pull on remaining bodies (e.g., Comets). Sun mass resets every level.
-   **Luminance Rings:** Multi-layered glow layers that scale with the Sun's radius as a clear deadline indicator, rendered as flat circles in the ecliptic (XY) plane to avoid camera clipping at extreme scales.

## 2. Orbital Mechanics & Spaceship Movement

### Celestial Orbits

-   **Planets** follow elliptical paths around the Sun, drawn as faint dashed lines that fade out when the planet is Annihilated. Planets and the target Portal orbit counter-clockwise at a simplified constant angular velocity (`omega`) for a cartoony, playable feel. Velocity vectors are computed analytically so relative orbital mechanics stay jitter-free.
-   **Initial alignment:** Planets and the Portal spawn roughly along a line pointing straight up (12:00) from the Sun, with a slight random offset in both directions along their orbits.
-   **Comets** are covered in [Wandering Comets](#3-wandering-comets).
-   **Softened Newtonian gravity:** All global gravity uses $F \propto \frac{G m_1 m_2}{r^2 + \text{softening}^2}$, with $G$, softening, and masses as tunable config parameters. This prevents core spikes while keeping the pull notable and fair.

### Spaceship Orbit Model

-   **Initial state:** The Spaceship starts in a circular orbit at the edge of the first planet's Atmosphere. Its starting speed scales with level. The Atmosphere (a faint white glow) MUST be highly visible, as it is the primary navigation target. All movement MUST be continuous, smooth, and curved, with no snapping or instant angular changes.
-   **Atmospheric drag:** Inside the Atmosphere, $\text{drag} = (R_{max} - R)^2 + \text{base\_drag}$, where $R$ is the orbital radius and $R_{max}$ the Atmosphere's outer boundary. The Spaceship spirals inward, glowing (warming effect) as drag grows to warn the player.
-   **Velocity-radius coupling:** $R = (V / V_{entry}) \times R_{entry}$, where $V_{entry}$ and $R_{entry}$ are recorded at capture. Drag lowers $V$, so the Spaceship sinks. Tuned for about 3 orbits before a surface crash.
-   **Orientation:** The Spaceship always points along the orbital tangent, with tunable smoothing.
-   **Velocity cap:** `SOLAR_SYSTEM_VELOCITY_MAX` is strictly enforced.
-   **Collision:** Crashing into a planet core (radius + buffer), a Comet, or the Sun triggers Game Over, in orbit or in free flight. A planet crash also Annihilates that planet and the Spaceship.

### Navigation & Capture

-   **Unified continuous physics:** All presets share one mode-switch-free integrator driven by `DifficultyParameters` (outer gravity funnel strength/range, orbit stabilization, core avoidance, planet/Sun gravity multipliers, drag, Annihilation boost) in `src/difficulty.config.ts`, which holds the exact numeric values.
-   **Difficulty presets:** `Easy` (Arcade, default), `Normal` (Hybrid), `Hard` (Pure Newtonian), and `Custom` (auto-selected when any Physics or Pacing slider in Settings is changed; collapsed by default).
    -   **Easy:** Gentle outer funnel, full speed-preserving orbit stabilization, full steep-entry core avoidance, larger Atmospheres, reduced Sun gravity, slower Sun growth, lower energy depletion.
    -   **Normal:** Light outer funnel, moderate orbit stabilization, light core avoidance, baseline pacing.
    -   **Hard:** Zero funnel, stabilization, and core avoidance, so fast trajectories can slingshot through and exit Atmospheres. Increased planet/Sun gravity, faster Sun growth, higher depletion, slightly smaller planets.
    -   **Custom:** Manual control of all 8 Physics Tuning parameters and 6 Pacing Multipliers.
    -   The Start Screen shows concise info text only for the selected preset. Changing the preset there rebuilds Level 1 immediately. Physics changes apply mid-run, while solar-system layout changes apply on restart or next level.
    -   High scores (`allTime`, `atLevelFinish`, `inStableOrbit`) are tracked per preset (`easy`, `normal`, `hard`, `custom`).
-   **Soft outer gravity funnel:** Outside an Atmosphere (when `outerFunnelStrength > 0`), a smoothstep-ramped inward pull curves near-misses into it. It never steers outward.
-   **Capture & continuous entry:** Touching an Atmosphere grants capture credit, triggers skip-annihilation, and enables the Annihilation boost while inside. Inside, radial damping (`orbitStabilization`) and steep-entry core avoidance (`coreAvoidance`) scale by preset: forgiving circular orbits on Easy, hybrid momentum on Normal, pure Newtonian slingshots with natural exits on Hard.
-   **Skipping planets (auto-Annihilation):** Capturing a farther planet without Annihilating the previous active one auto-Annihilates the skipped planet. Entering the target Portal while skipping planets Annihilates all remaining skipped planets. A red laser shoots backwards from the Spaceship to each skipped planet.

### Annihilation Controls & Boost

-   **Action** (spacebar, left-click, tap): Targets and Annihilates the closest active planet (prioritizing the orbited one). Active planets closer to the Sun that the target skips are Annihilated too. The Sun, Comets, and Portal cannot be targeted.
-   **Visuals:** A red laser flashes from the Spaceship to the planet's center with the Annihilation animation. On a boost the hull keeps constant size and fires twin additive afterburner plasma plumes, leaves staggered anchored world-space slipstream rings, and widens and brightens the engine trail (in `advanced` shader or `#debug` mode).
-   **Inside the Atmosphere:** The Spaceship is released from the planet's influence (gravity, drag). A tunable scalar boost multiplies its current absolute (HUD) velocity, and it flies off in its current direction.
-   **Single pulse:** The boost is a one-time event at the moment of Annihilation and is never reapplied while the Spaceship stays in a previously Annihilated planet's Atmosphere.
-   **Outside the Atmosphere:** The Spaceship's movement is unaffected.
-   **Continuous frame handoff:** On capture, natural exit, and Annihilation, velocity converts smoothly between world and planet-relative frames. The boost preserves the exact world-space heading with no directional kink.

## 3. Wandering Comets

-   **Regular Comets:** Spawn with randomized orbital orientation (`orbitRotation`) and direction (`orbitDirection`, clockwise or counter-clockwise), eccentricity `0.6`–`0.99` (clamped by minimum periapsis), a semi-major axis biased to tighter inner orbits, and exact Keplerian vis-viva initial velocities. A minimum periapsis keeps them clear of the Sun's core and glow.
-   **Interstellar Comets:** At least one per level on an open hyperbolic trajectory (`eccentricity > 1`) with exact vis-viva incoming velocity. Once an outbound one passes its outer boundary radius (`radialDot > 0`), it enters a deterministic dormant cooldown outside the system and re-enters on a fresh hyperbolic pass (new orientation, direction, eccentricity, periapsis). They look icy cyan (`--theme-interstellar-comet`) and follow the same gravity, crash, and Annihilation rules as regular Comets. An Annihilated one does not respawn.
-   **Gravity:** After spawning, all Comets integrate freely under Newtonian gravity from the Sun (including swallowed mass) and all active planets, so close encounters permanently reshape their orbits. They are high-reward expert slingshot targets.
-   **Predicted arcs:** Instead of a static orbit, every Comet shows a short forward-predicted dashed arc (`PLANETS_ORBIT_LINE_COMET_PREDICTION_DURATION_SECONDS`) refreshed at ~15 Hz for current Sun and planet gravity. It fades in at the head, fades out toward the tip, ends early on a Sun or planet-core intersection, and fades in/out as interstellar flybys begin and end.
-   **Comet Tail:** An `InstancedMesh` particle system. Segments spawn at the Comet's position, are pushed away from the Sun by "solar wind" with minimal momentum inheritance, spread and fade with age, and keep simulating and fading after the Comet is Annihilated.

## 4. Annihilation Sequence

-   **Scope:** Planets, rings, Comets, and the Spaceship, on gravity release or collision. Each animation runs independently. On collisions, bodies exchange momentum by mass (conserving linear momentum, with an inelastic normal axis and partial tangential shear on glancing hits), and debris speed scales with impact energy and mass ratio.
-   **Phases (celestial bodies):**
    1.  **Collapse:** The body and rings collapse to the core while drifting at their constant tangential velocity at the moment of Annihilation (without mutating the frozen orbital position used for ghost orbits), shedding early sparks. Colors mix and saturation rises.
    2.  **Radial paint:** Anchored at the implosion point, the wave expands in the mixed color, desaturating as it grows, and triggers the main debris burst.
    3.  **Fade:** A fast ease-out in place.
    -   Phases 1 and 2 form one continual motion (ease-in to collapse, rushing into the paint). The blast wave stays anchored and never translates after phase 1. The Spaceship's shockwave likewise stays anchored at the impact origin and expands forward.
-   **Blast shapes:** Moving planets expand as a forward-deformed (egg-shaped) full circle, and stationary planets stay circular. Moving Comets and the Spaceship project a soft-edged forward plasma cone (rounded front arc, feathered sides) that fades in from the origin and then fades out from the origin toward the tip. Faster bodies make narrower, longer cones. In `advanced` shader mode Comets and the Spaceship share the planar plasma cone shader. In `off`/`basic` modes planets stay circles and the Spaceship falls back to a flat forward wedge.
-   **Plasma turbulence:** In `advanced` mode each wave has a per-event seed with lightweight polar noise for irregular tendrils along the front arc and cone edges and radial streaks.
-   **Debris** scales with `detailLevel`: `high` has 3D tumbling chunks plus elongated sparks, `medium` has moderate chunks and lighter sparks, and `low` has sparks only. Celestial bodies emit a few early sparks in phase 1 and the main burst in phase 2 (360° forward-biased and calmer for planets, cone-aligned for Comets). The Spaceship bursts immediately inside its cone. Sparks fade in ~0.7–1.0 s, and chunks tumble and shrink for ~1.4–2.0 s. All debris feels a gentle radial solar wind push (scaling with `sunStatus`).
-   **Orbital Debris from Comet Collisions:** When a Comet collides with a Planet or the Spaceship, the colliding bodies are Annihilated and leave behind `3–10` persistent tumbling 3D debris chunks (capped pool, oldest evicted at capacity). Chunk count and per-chunk radii scale with the colliding bodies' apparent sizes and impact energy (so Spaceship–Comet impacts produce fewer and smaller shards than Comet–Planet impacts). Chunks use a mix of craggy convex rocks and concave cratered/notched shards with Sun-lit flat shading, baked crevice ambient occlusion, and non-uniform aspect ratios so remnants read as broken physical rock/ice/hull rather than stylized primitives. Debris splits into two momentum-conserving directional streams anchored on each colliding body's real post-impact velocity (so heavy Planet chunks do not artificially speed up when struck by a lighter Comet), with calibrated per-chunk Sun gravity scaling so Planet remnants glide smoothly along the Planet's orbit instead of falling into the Sun, scattering within focused forward cones (narrower for heavier chunks, moderately wider for lighter shards) scaled by opponent mass ratio and relative impact speed rather than spraying isotropically in 360°. Chunks act as physical crash hazards that Annihilate the Spaceship on impact, add their mass to the Sun if swallowed, shatter harmlessly against active Planets or Comets, or leave when crossing the system escape boundary. Each active chunk renders a faint short forward-predicted dashed trajectory arc.

## 5. Scoring

-   **Energy:** Score starts at a config value and depletes with distance and time (tunable) down to a floor of zero. Reaching zero does not Annihilate the Spaceship or end the mission.
-   **Rewards:** Points for travel distance and planet captures (tunable). The portal bonus is `DIFFICULTY_SCORING_PORTAL_REACH_BONUS`.
-   **Skip multipliers:** All rewards (captures and portal reach) are multiplied by $2^n$, where $n$ is the number of planets skipped since the last capture.

## 6. Audio & Soundscape

The audio system is fully procedural (no static assets), giving zero-latency feedback that scales with gameplay. Audio modules load only when gameplay starts with audio enabled (see [docs/architecture.md](architecture.md)). Music and SFX can be toggled independently in settings, and deactivation immediately hushes all audio nodes.

### Procedural Music (Strudel.js)

-   **Presets** (`AUDIO_CONFIG.MUSIC.PRESETS`): A prominent but unobtrusive sci-fi soundtrack with a slow-cycling `BASE_SCALE_PROGRESSION` for occasional key changes. Each preset randomly alternates between two background sequences via `chooseCycles(...)`, synchronized to cycle boundaries.

    | Preset | Progression (`/12`)            | Character                                                                                                                                                                                        | BPM   |
    | ------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
    | Easy   | `<C:lydian C:lydian G:lydian>` | Dreamy, slow drift: sparse swelling `sine`/`triangle` phrases (`irand(8).segment(3)`, `irand(8).segment(2)`), soft envelopes, deep reverb/delay, pad-like root–fifth `sine` bass (`note("0 4")`) | 46–62 |
    | Normal | `<C:minor C:minor Eb:major>`   | Balanced drift: softened `sine` melodies (`irand(12).segment(8)`, `irand(12).segment(4)`), Perlin-modulated lowpass, reverb, delay, `.jux(rev)`, deep `triangle` root bass (`note("0")`)         | 60–80 |
    | Hard   | `<D:minor D:minor F:major>`    | Clean and fast: alternates a crisp 4-note `triangle` motif (`note("0 2 4 7")`) with a single-octave `sine` motif (`irand(8).segment(4)`), no `.jux(rev)`, simple `triangle` bass (`note("0 5")`) | 70–92 |
    | Custom | `<C:dorian C:dorian F:dorian>` | Experimental polyrhythm: `triangle` and `sine` voices over 6-step and 5-step subdivisions, stepped `triangle` bass (`note("0 ~ 4 2")`)                                                           | 60–80 |

-   **Velocity-mapped tempo:** BPM scales linearly with the Spaceship's absolute velocity between `400` and `1000` (clamped) into the preset's BPM range (`AUDIO_CONFIG.MUSIC.PRESETS`, `AUDIO_CONFIG.MUSIC.TEMPO`), giving a smooth sense of speed without erratic restarts.
-   **Event cues:** Adapt harmonically and timbrally to the preset while keeping Normal's original cues intact, and revert after `EVENT_DURATION_MS` (`550 ms` on Hard with crisp single-time cues for rapid zig-zags, `1000 ms` on Easy/Normal/Custom). Planet 1 (the start) plays no orbit cue. Active `skip` cues take precedence over `orbit` cues, and same-priority cues finish cleanly.

    | Cue                                                   | Normal   | Easy     | Hard                                                                    | Custom   |
    | ----------------------------------------------------- | -------- | -------- | ----------------------------------------------------------------------- | -------- |
    | Orbit capture (no skips): bright 4-note sequence      | Eb Major | G Major  | F Major                                                                 | F Major  |
    | Planet skip: rising scale, 3 notes per skipped planet | G Major  | D Major  | A Major                                                                 | Bb Major |
    | Level finish: resolving harmonic twist that decays    | C Major  | C Lydian | single rising D Major pass (reverts before Strudel's lookahead repeats) | C Major  |
    | Game Over: slow reverberant minor chord strike        | C Minor  | A Minor  | D Minor                                                                 | C Minor  |

-   **Reliability:** Music starts immediately on mission start and after any reset, strictly waiting for `gameStarted === true`. It never plays during loading or on the Start Screen.

### Sound Effects (Web Audio API)

All SFX are synthesized in real time from native oscillators (sawtooth, sine, square) and noise buffers:

-   **Laser:** Falling sawtooth sweep, 1500 Hz → 40 Hz over 1 s.
-   **Planet Annihilation:** Resonant noise sweep, a cluster of distorted sawtooth/square waves, and a heavy sub-bass implosion thump.
-   **Comet Annihilation (digital shatter):** Overlapping harmonic sweeps across multiple oscillators.
-   **Crash:** Deep sine sweep (80 Hz → 20 Hz) plus a loud lowpass noise explosion.
-   **Sun consumption:** Sizzling highpass noise burn.
-   **Portal emergence:** Shimmery rising sine swell, 100 Hz → 1500 Hz. **Portal entry** is its reverse (1500 Hz → 100 Hz).
-   **Finish celebration:** Bright ascending harmonic sine chimes.
-   **Atmospheric drag:** Low-frequency noise rumble scaling with depth (0% at the edge, peak at the surface).
-   **UI:** Distinct blips and clicks for starting, restarting, and toggling settings.
-   **Game Over:** Descending, mournful triangle sweep on terminal impacts.

## 7. Graphics Settings

All settings maintain performance across devices:

| Setting          | Values                   | Effect                                                                                                         |
| ---------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Auto Performance | on/off                   | Automatically downgrades settings when the framerate drops below an acceptable threshold                       |
| Detail Level     | `low`/`medium`/`high`    | Number of background stars, galaxies, and procedural celestial elements                                        |
| Resolution Scale | `low`/`medium`/`high`    | Internal render resolution (UI clarity maintained)                                                             |
| Antialiasing     | `low`/`medium`/`high`    | Quality of multi-sample or post-process antialiasing                                                           |
| Shadows          | `off`/`basic`/`advanced` | `advanced` uses high-resolution shadow maps, `basic` lower resolution or fewer objects, `off` disables shadows |
| Shaders          | `off`/`basic`/`advanced` | Procedural material complexity: `off` uses unlit/lambert, `advanced` uses noise-based shaders                  |
| Post-Processing  | boolean                  | Screen-space effects such as Bloom                                                                             |
| Spaceship Detail | `low`/`high`             | Geometric detail of the Spaceship model                                                                        |

## 8. Visuals

### Environment & Assets

-   **Star, constellation, and deep-sky data:** Real J2000 catalogs from `https://github.com/dieghernan/celestial_data` (`stars.6.min.geojson`, `constellations.lines.min.geojson`, `dsos.bright.min.geojson` for real galaxies and nebulae), cached once per session with procedural offline fallbacks.
-   **Backgrounds:** Procedural Milky Ways, Nebulae, and Galaxies via custom shaders. Layer order, closest to deepest: Stars & Constellations (same layer), Nebulae, Milky Way, Galaxies. Parallax drift toward the center.

### Planets

-   **Surface:** Seamless procedural 3D fBM gas/cloud banding and turbulence, soft terminator shading, subtle twilight scattering, smooth Blinn-Phong specular highlights, and Sun-facing Fresnel limb scattering. Planets have a slight random rotation.
-   **Atmosphere:** A faint glow with an extra constant buffer equal to the Spaceship's width, so visual contact with the glow edge matches the capture point. It has a tunable directional glow facing the Sun, and with shaders enabled it is occluded by shadows from other bodies.
    -   **Overspeed warning:** On difficulties where escape is possible, orbiting faster than the planet can hold shifts the Atmosphere from warning orange toward danger red with boosted glow.
    -   **Release-timing aid (Easy only):** The orbited planet's Atmosphere shifts toward green with boosted glow as the Spaceship rotates into the optimal release window for the next unannihilated planet or the Portal.
-   **Rings:** Some planets have procedural rings with randomized count, radii, and rotation within level-dependent limits, covering at most 50% of the visible Atmosphere area.
-   **Lighting:** Linear, cartoony cel-shading from the Sun's center with a tunable Z offset (+100 units) so planets stay lit for the camera. Planets brighten linearly with proximity to the Sun's outer edge ($\text{dist} - R_{sun}$).

### Sun, Portal & Spaceship

-   **Sun:** Animated 3D fBM granulation and convection plasma with cooler sunspot pockets, limb darkening, and a soft coronal Fresnel rim, plus Luminance Rings.
-   **Portal:** A gravitational wormhole vortex with animated logarithmic plasma filaments, a dark event-horizon center, and a luminous lensing ring.
-   **Spaceship:** Detailed 3D model in its original red and grey scheme.
    -   Red (port) and green (starboard) wing navigation lights, cyan thrusters with a bright whitish core, and a semi-transparent cockpit cover with a dim cyan interior glow.
    -   A custom cel-shading material with a reduced ambient floor to prevent washing out in the dark.
    -   Lit by the Sun from a perspective-optimized source between the star and the camera, with "Sun Influence" (brightening near the star) and a "Warming Glow" (emissive heating deep in an Atmosphere).
    -   A dynamic engine trail of its recent path, toggled with the `#debug` anchor.

### Guides & Labels

-   **Navigation guides:** Persistent dashed target lines connect consecutive active planets (Planet 0 → 1 → … → N → Portal). Comets and the Sun are excluded. They are for rough orientation, not exact paths, and retired segments fade out when planets or the Portal are Annihilated.
-   Cyan multiplier labels mark skipped planets.

## 9. HUD

-   **Canopy bar:** A slim full-width top bar at 90% opacity with corner brackets and recessed instrument bays. It fades to ~25% opacity as the Spaceship approaches within ~120 px, so the Spaceship and nearby bodies stay visible.
-   **Four instrument bays:**
    -   Mission status: `Level`, `Planets` (when `> 1`), and the current difficulty name centered below, with the whole bay color-coded for `Easy`, `Normal`, `Hard`, and `Custom`.
    -   Telemetry: `Score` and traveled `Distance`.
    -   A compact SVG 180° velocity arc dial (blue → green → yellow → red gradient, radial ticks) with the `Velocity` label centered below.
    -   A wide Sun expansion hazard bar with colored planet position markers (reduced opacity once Annihilated) and a live Spaceship marker.
-   **Action controls:** A bottom-left vertical stack (return to Start Screen, settings, restart at the bottom). A bottom-right vertical stack with the attribution/disclaimer, the clickable `DEMO` badge directly above it when active, and the `#debug` readout above that when active.
-   **Off-screen target indicator:** During active gameplay, when the next target lies outside the viewport, a cockpit-styled edge chevron with a compact distance readout points toward it (cyan for planets, pink for the Portal).
-   **Debug HUD** (with the `#debug` URL anchor, ~10 Hz): Spaceship velocity, world position, Portal position, WebGL stats (`Calls`, `Triangles`, `Geometries`, `Programs`), game state flags, and nearby planet positions. A `Copy stats` button copies the performance telemetry and settings summary. A level input with a `Jump` button restarts directly at that level (integer `1` to `HUD_DEBUG_LEVEL_MAX`, out-of-range values clamped) without the Start Screen, resetting score, counters, and Sun state.

## 10. Demo Player (Autopilot)

-   **Predictive autopilot** (`demoPlayer.enabled`): Navigates using predictive orbital rollouts, a full-level beam search on Normal/Hard, and live pre-release fine refinement (never downgrading a Portal-completing or deeper chain to a shallower dead end). When no sequential or on-screen route exists from a planet, it performs an **emergency rescue** hop to the nearest reachable forward planet or the Portal instead of firing a deep-space fallback. It never mutates live physics objects and fires `annihilateNextPlanet()` at the computed release window.
-   **Launching:** Through the **Watch demo** button on the Start Screen, or automatically after 1 minute idle there (`DEMO_PLAYER_IDLE_START_DELAY_MS`, no menus open): it switches to `Hard` (`DEMO_PLAYER_IDLE_AUTO_START_DIFFICULTY`), enables the Demo Player, and launches the mission. Any interaction resets the countdown. A clickable `DEMO` HUD badge shows while active.
-   **Options** (configured under **Demo Player** on the Start Screen, with no on/off toggle there):
    -   **Planet Skipping** (`off`/`opportunistic`/`aggressive`): Strictly the next planet, occasional clean nearby skips (at most 1 skipped planet when visible), or maximum skips and early Portal shots. Skips only target planets or Portals visible in the viewport and are centered inside contiguous valid release windows.
    -   **Flight Style** (`direct`/`stylish`): Maximum stability and efficiency, or physically real visual tricks when a complete safe chain exists: **Orbital Waves**, **S-Curve / Figure-8 Ribbons**, **Free Slingshots** (gravity whips without Annihilating), **Solar Boomerang Whips**, **Hairpin Periapsis Whips**, and **Comet Express** ramps.
    -   **Avoid Full Orbits:** Prefers releasing within the first orbit.
    -   **Comet Slingshots:** Routes through a Comet's Atmosphere when it safely leads to the Portal (rejecting locked Comet orbits that cannot exit).
    -   **Auto-Advance Levels:** After a brief observation delay, advances after victory or restarts after Game Over.
    -   **Trajectory Overlay:** Draws the planned dashed path, a release-point marker (hidden once released), and a target ring in the 3D scene.
-   **Scoring & taking control:** Live score and floating score popups stay visible, but high-score recording is paused. Clicking, tapping, `Space`, `R`, or clicking the `DEMO` badge immediately stops the Demo Player and starts a fresh real game from Level 1.

## 11. Camera Modes

All three modes share these behaviors:

-   Keep the next target (next unvisited active planet or the Portal) in frame across rotations and aspect ratios, with approach look-ahead blending near an Atmosphere and smooth asymmetric zoom-out so captures and target switches never jump.
-   Gently zoom out as absolute velocity rises between `CAMERA_SPEED_ZOOM_MIN_VELOCITY` and `CAMERA_SPEED_ZOOM_MAX_VELOCITY` (up to `CAMERA_SPEED_ZOOM_MAX_ADD_DIST`), with slow smoothing (`CAMERA_SPEED_ZOOM_SMOOTHING`).
-   A shared zoom-out cap (`CAMERA_MAX_DIST`) keeps the Spaceship and planets legible at extreme separations, and a dynamic far plane (`CAMERA_FAR_DEPTH_MARGIN`) never clips the ecliptic plane or deep background.

Modes:

-   **Heliocentric:** Frames the Spaceship and next target with an adaptive bounding box and a per-frame containment floor, so smoothing lag cannot push the target off-screen. At `CAMERA_MAX_DIST`, the focus center pulls toward the Spaceship just enough to keep it in frame while leaning toward the target.
-   **Axis Alignment:** Rotates the view to keep the Sun and target Portal on a vertical axis. The camera center is the midpoint between the Spaceship and next target projected onto the Sun–Portal axis (minor lateral deviation allowed). Zoom is computed in the rotated space, pulling toward the Spaceship if clamped.
-   **Orbital Tracking:** Locks the camera center and orientation to the Spaceship with highly responsive smoothing from a baseline zoom, zooming out up to `CAMERA_MAX_DIST` whenever needed to keep the next target in frame.
