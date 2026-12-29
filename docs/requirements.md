# Slingularity Requirements

## Overview

A 3D browser-based gravity slingshot simulator exploring orbital mechanics through a capture-and-release "slingshot" mechanic.

**Note:** This application was developed with the assistance of AI (Google Antigravity & Gemini).

For technical architecture, performance pipeline, React/Strudel constraints, and dependency pins, see [docs/architecture.md](architecture.md). For CSS rules, design tokens, and cockpit UI patterns, see [docs/style-guide.md](style-guide.md).

## Core Mechanics

### Mission Lifecycle & Level Generation

-   **Start Screen:**
    -   Appears only once at session start.
    -   Bypassed on mission restarts.
    -   Physics and sun growth paused until mission start (Spacebar/Click).
-   **Level Generation (Planet Count):** The number of planets in a level follows the **Asymptotic Scaling** model (`DIFFICULTY_PLANET_COUNT`), starting at 1 planet and approaching `limit` (25) asymptotically so solar systems remain realistic and playable at high levels.
    -   Level 1: 1 planet + target portal.
    -   Level 5: 8 planets + target portal.
    -   Level 15: 15 planets + target portal.
-   **Level Generation (Difficulty Scaling):** To ensure a smooth, unbounded, but fair difficulty curve, system parameters follow an **Asymptotic Scaling** model:
    $Value(L) = Start + (Limit - Start) \times \frac{Level - 1}{Level - 1 + HalfLife}$
    -   **Sun Growth Rate:** Increases exponentially from $Start$ to $Limit$, with radial expansion speed capped (`DIFFICULTY_SUN_GROWTH.maxRadialSpeed`, strictly below `SOLAR_SYSTEM_VELOCITY_MAX`) so the Spaceship can always outrun the expanding sun on every level.
    -   **Energy Depletion:** Score loss for distance and time increases from $Start$ to $Limit$.
    -   **Planet Spacing:** The radial gap between planets increases from $Start$ to $Limit$, ensuring the solar system expands without becoming infinitely sparse.
    -   **Planet Size:** The min/max range for planet radii **decreases** from $Start$ to $Limit$ as levels increase, making targets smaller and harder to hit.
    -   **Atmosphere Radius:** The range for the Atmosphere multiplier $[Min, Max]$ narrows; $Max$ decreases asymptotically towards $Min$ as the level increases.
    -   **Overlap Prevention:** To prevent "jumpy" gameplay, the system calculates the orbital gap for a new planet _first_, then caps the planet's radius such that its maximum possible Atmosphere does not overlap with the previous or next planet's Atmosphere.
-   **Emergence (Starting Portal):**
    -   Portal opens at the edge of the innermost planet's Atmosphere.
    -   Portal spits out the Spaceship into an initial circular orbit (always clockwise) and closes immediately with a satisfying animation and shimmery teleportation sound. The emergence speed scales with the current level.
    -   Score depletion and sun growth paused during sequence.
-   **Target Portal:** The target portal is positioned radially outward from the outermost planet along the Sun → outermost-planet line at a fixed distance (`PORTALS_PORTAL_DIST_OFFSET`) beyond the outermost planet's Atmosphere edge. It tracks the planet's elliptical orbit so it never overlaps the Atmosphere or moves inside the orbit, and continues moving along the planet's ghost elliptical orbit even after the outermost planet is Annihilated. Sun consumption and the HUD sun-growth gauge track the portal's live distance from the Sun. Entering the portal triggers a deep teleportation "woosh" sound.
-   **Gameplay:**
    -   Slingshot between planets to reach the end.
    -   Avoid the expanding sun.
-   **Level Completion:**
    -   Reach the celestial portal orbiting outside the outermost planet.
    -   **Observation Mode & Victory:**
        -   Reaching the portal triggers the "Level Finished" UI, but the solar system simulation continues at its normal pace.
        -   The player can observe the sun's natural growth, planet movements, and eventual supernova while the finish screen is displayed.
-   **Game Over:**
    -   Crashes (planet surface/sun) or the sun swallowing the target portal.
    -   **Observation Mode & Failure:**
        -   Mission failure triggers the "Game Over" UI, but the solar system simulation continues at its normal pace.
        -   When Game Over is triggered by a crash, the Spaceship remains Annihilated/inactive while the sun continues growing until it naturally reaches its supernova milestone.
        -   When Game Over is triggered because the sun swallows the target portal, the Spaceship is not Annihilated and remains visible, continuing to simulate its physics during observation mode unless it subsequently collides with the sun, a planet, or a Comet.
    -   Rapid restart (Space/Click/R).

### Stellar Evolution Lifecycle

-   **Supernova Sequence:** Triggered naturally when the sun's radius reaches the orbital boundary of the target portal.
-   **Phase 1: Supernova Flash:** A system-wide brilliant white flash signals the explosion, accompanied by a 10x boost in light intensity.
-   **Phase 2: Collapse:** The sun violently implodes from its expanded state down to its final remnant size.
-   **Phase 3: Stellar Remnants:** The sun becomes one of three remnants: White Dwarf, Neutron Star, or Black Hole, based on specific probability distributions. Each remnant has unique visual properties (colors, light intensity) and reduced mass.
-   **Mass Accumulation:** As the sun expands and swallows planets or Comets, their mass is added to the sun's total mass. This dynamic mass increases the sun's gravitational pull on any remaining objects (like Comets) in the system. The sun's mass is reset at the start of every level.
-   **Visual Deadline (Luminance Rings):** Multi-layered glow layers scale with the expanding sun to provide a clear indicator of the system's impending consumption. These are implemented as flat circles in the ecliptic (XY) plane to avoid camera clipping at extreme scales.

### Orbital Mechanics

-   **Elliptical Orbits:** All planets follow precisely defined elliptical paths centered on the system's sun, rendered as faint dashed lines that fade out smoothly when a planet is Annihilated. Comets spawn on elliptical (regular) or hyperbolic (interstellar) orbits and then integrate freely under Newtonian gravity from the Sun and active planets, displaying a short forward-predicted dashed arc instead of a static full orbit.
-   **Orbit Direction:** All planets and the target portal orbit counter-clockwise.
-   **Initial Alignment:** At the start of a level, all planets and the target portal spawn roughly along a single line pointing straight up (12:00 position) from the sun, with a slight random offset (both clockwise and counter-clockwise) along their orbits.
-   **Stable Speed:** To maintain a cartoony and playable experience, planets move at a simplified constant angular velocity (`omega`), rather than varying based on Keplerian distance laws. Comets move under Newtonian gravity using vis-viva initial velocities derived from the Sun's mass.
-   **Analytical Velocity:** Planet velocity vectors are calculated analytically to ensure the Spaceship's relative orbital mechanics remain jitter-free and stable.

### Spaceship Movement (Hook and Orbit Model)

-   **Initial State:** The Spaceship starts in a circular orbit around the first planet, at the very edge of its Atmosphere (signified by a faint white glow). The Atmosphere MUST be highly visible as it is the primary target for navigation. The starting absolute velocity of the Spaceship scales up depending on the current level. All Spaceship movement MUST always be continuous, smooth, and curved; there should be no wonky snapping or instant angular changes to its path.
-   **Orbital Mechanics:**
    -   **Atmospheric Drag:** While inside the Atmosphere, drag reduces the Spaceship's velocity. The drag force is calculated as: $\text{drag} = (R_{max} - R)^2 + \text{base\_drag}$, where $R$ is the current orbital radius and $R_{max}$ is the Atmosphere's stored outer boundary. This causes the Spaceship to spiral inwards.
    -   **Warming Effect:** As the Spaceship sinks deeper and drag increases, it visually glows to indicate warming and warn the player of the danger.
    -   **Velocity-Radius Coupling:** The orbital radius $R$ is a linear function of the current orbital velocity $V$: $R = (V / V_{entry}) \times R_{entry}$, where $V_{entry}$ and $R_{entry}$ are the exact velocity and radius recorded at the moment of atmospheric capture. As drag slows the Spaceship, it sinks closer to the planet. The system is tuned for roughly 3 orbits maximum before a surface crash.
    -   **Orientation:** The Spaceship always points parallel to the orbital tangent (perpendicular to the radius). Orientation transitions use a tunable smoothing factor.
-   **Navigation & Capture:**
    -   **Unified Continuous Physics:** All difficulty presets share a single continuous, mode-switch-free physics integrator driven by `DifficultyParameters` (outer gravity funnel strength/range, orbit stabilization, core avoidance, planet/sun gravity multipliers, atmospheric drag, and Annihilation boost), defined in `src/difficulty.config.ts`.
    -   **Difficulty Presets:** Players can select `Easy` (Arcade, default for new players), `Normal` (Hybrid), `Hard` (Pure Newtonian), or `Custom` (auto-selected when tuning any individual Physics or Pacing slider in Settings, collapsed by default). The Start Screen displays a concise info text exclusively for the currently selected preset. Physics changes apply immediately mid-run; solar-system layout changes apply on restart or next level. Changing preset on the Start Screen immediately rebuilds Level 1. Exact numeric values live in `src/difficulty.config.ts`.
        -   **Easy (Arcade):** Gentle outer gravity funnel, full speed-preserving orbit stabilization, full steep-entry core avoidance, larger Atmospheres, reduced sun gravity, slower sun growth, and lower energy depletion.
        -   **Normal (Hybrid):** Light outer gravity funnel, moderate orbit stabilization, light core avoidance, and baseline pacing multipliers.
        -   **Hard (Pure Newtonian):** Zero outer funnel, zero orbit stabilization, and zero core avoidance—fast trajectories can naturally slingshot through and exit Atmospheres. Increased planet/sun gravity, faster sun growth, higher energy depletion, and slightly smaller planets.
        -   **Custom:** Full manual control over all 8 Physics Tuning parameters and 6 Pacing Multipliers inside Settings.
    -   **High Scores per Preset:** High score records (`allTime`, `atLevelFinish`, `inStableOrbit`) are tracked independently for each difficulty preset (`easy`, `normal`, `hard`, `custom`).
    -   **Softened Global Gravity:** The Spaceship is constantly affected by softened Newtonian gravitational pull from all celestial bodies in the system (`1 / (r² + softening²)`), preventing extreme core spikes while preserving reach outside the Atmosphere.
    -   **Soft Outer Gravity Funnel:** Outside a planet's Atmosphere (when `outerFunnelStrength > 0`), a smoothstep-ramped inward pull gently curves near-misses into the Atmosphere. It never steers the Spaceship outward.
    -   **Atmospheric Capture & Continuous Entry:** Touching a planet's Atmosphere grants capture credit, triggers skip-annihilation, and enables the Annihilation boost while inside. Inside the Atmosphere, radial velocity damping (`orbitStabilization`) and steep-entry core avoidance (`coreAvoidance`) scale smoothly by preset—from forgiving circular orbits in `Easy`, to hybrid momentum in `Normal`, to pure Newtonian elliptical/hyperbolic slingshots with natural Atmosphere exits in `Hard`.
    -   **Skipping Planets (Auto-Annihilation):** If the player successfully navigates into the Atmosphere of a further planet (e.g., Planet 2) without manually Annihilating the previous active planet (e.g., Planet 1), the skipped planet is automatically Annihilated upon capture. Likewise, entering the target portal while skipping one or more remaining planets automatically Annihilates all remaining skipped planets. A red laser shoots from the Spaceship backwards across the solar system to hit the skipped planet.
-   **Annihilation Behavior & Controls:**
    -   **Action:** Pressing the action button (spacebar, left-click, tap) targets and Annihilates the closest active planet to the Spaceship (prioritizing the currently orbited active planet). If targeting that planet skips any active planets closer to the sun, those skipped inner planets are automatically Annihilated as well. The Sun, Comets, and target portal cannot be targeted.
    -   **Visuals:** A red laser flashes for a split second from the Spaceship to the center of the Annihilated planet, accompanied by the annihilation animation.
    -   **Effect (Inside Atmosphere):** If the Spaceship is within the Atmosphere of the Annihilated planet, it is immediately released from the planet's influence (gravity, drag). It receives a scalar velocity boost (defined by a tunable config parameter) applied to its current **absolute velocity** (as displayed on the HUD velocity gauge), and flies off in its **current direction** (as if the planet's influence vanished instantly).
    -   **Single-Pulse Logic:** The Annihilation boost is a **one-time event** triggered at the moment of annihilation. It must not be applied repeatedly or continuously while the Spaceship remains within the Atmosphere of a previously Annihilated planet.
    -   **Effect (Outside Atmosphere):** If the Spaceship is outside the Atmosphere of the Annihilated planet, the Spaceship's movement is completely unaffected by the annihilation.
    -   **Continuous Frame Handoff:** On Atmosphere capture, natural exit, and planet Annihilation, the Spaceship converts smoothly between world velocity and planet-relative orbital velocity. The Annihilation boost preserves the Spaceship's exact world-space heading and scales its world speed with zero directional kink.
-   **Constraints:**
    -   **Velocity Cap:** A global maximum velocity (`SOLAR_SYSTEM_VELOCITY_MAX`) is strictly enforced.
    -   **Collision:** If the Spaceship crashes into a planet's core (radius + buffer), a Comet, or the Sun, it triggers a Game Over. This applies regardless of whether the Spaceship is in orbit or in free flight. Crashing into a planet also triggers the Annihilation of that planet and the Spaceship.

### Wandering Comets

-   **Generation:** Comets spawn with randomized orbital orientations (`orbitRotation`), randomized orbital directions (`orbitDirection`, both clockwise and counter-clockwise), a wider eccentricity range (`0.6`–`0.99`, clamped by minimum periapsis), a semi-major axis distribution biased toward tighter inner orbits while still spanning the system, and exact Keplerian vis-viva initial velocities. Once spawned, they integrate freely under Newtonian gravity from both the Sun (including swallowed mass accumulation) and all active non-Annihilated planets, so close planetary encounters permanently deflect and reshape their orbits. They act as high-reward targets for expert slingshots.
-   **Interstellar Comets:** At least one interstellar Comet spawns on every level along an open hyperbolic trajectory (`eccentricity > 1`) with an exact vis-viva incoming velocity, accelerating through periapsis and responding to Newtonian gravity from both the Sun and active planets. Once an outbound interstellar Comet crosses past its outer boundary radius (`radialDot > 0`), it enters a deterministic dormant cooldown outside the system before re-entering on a freshly generated hyperbolic pass (new orientation, direction, eccentricity, and periapsis). Interstellar Comets are visually distinguished by an icy cyan core, Comet Tail, and a short forward-predicted dashed trajectory arc (`--theme-interstellar-comet`) that fades smoothly at both ends and fades in/out when flyby passes begin and end, and share the same gravity, crash, and Annihilation rules as regular Comets (an Annihilated interstellar Comet does not respawn).
-   **Predicted Trajectory Arcs:** Both regular and interstellar Comets render a short forward-predicted dashed trajectory arc (`PLANETS_ORBIT_LINE_COMET_PREDICTION_DURATION_SECONDS`) updated at ~15 Hz to reflect current Sun and active planet gravity. Arcs fade in briefly right at the Comet head, fade out smoothly toward the predicted tip, and terminate early if the predicted path intersects the Sun or an active planet core.
-   **Orbital Constraints:** Comets have a minimum periapsis distance to ensure they clear the Sun's core and atmospheric glow.
-   **Comet Tail:**
    -   **Dynamic Particles:** Comets feature a dynamic Comet Tail of particles managed via an `InstancedMesh`.
    -   **Physics-Driven:** Comet Tail segments spawn at the Comet's position and are primarily driven away from the sun by "solar wind" forces, with minimal momentum inheritance.
    -   **Visual Lifecycle:** Particles spread out and fade over time based on their age.
    -   **Annihilation Behavior:** Upon Comet Annihilation, existing Comet Tail segments continue to simulate and fade naturally.

### Annihilation Sequence

-   **Planet/Ring/Comet & Spaceship Annihilation:** Triggered upon gravity release or collision. Each Annihilation animation runs independently (colliding objects do not blend or deflect each other's waves).
-   **Momentum & Anchoring:** During **Phase 1 (Collapse)**, the collapsing Planet/Comet core and rings drift along their constant linear tangential velocity at the moment of Annihilation (without mutating the underlying frozen orbital position used for ghost-orbit calculations). Once Phase 1 completes, the **Phase 2 & 3** blast wave stays **anchored** at the implosion point and expands/fades in place without continued translation. Likewise, the Spaceship's Annihilation shockwave stays anchored at the impact origin and expands forward without drifting.
-   **Planet Blast Shape:** Moving Planets expand as a smooth **forward-deformed (egg-shaped) full circle** bulging toward their direction of movement (no cone cutout). Stationary Planets remain perfectly circular.
-   **Comet & Spaceship Blast Shape:** Moving Comets and the Spaceship project a soft-edged **forward plasma cone** shooting outward from the anchored origin toward their direction of movement (with a rounded front arc and feathered side edges). Cones fade in smoothly from the origin as they expand and then fade out starting from the origin outward toward the tip. Cone narrowness and forward reach scale dynamically with speed—faster objects produce narrower, longer cones. In `advanced` shader mode they share the planar plasma cone shader; in `off`/`basic` modes Planets remain circles while the Spaceship falls back to a flat forward wedge geometry.
-   **Organic Plasma Turbulence:** In `advanced` shader mode, each Annihilation wave uses a per-event seed with lightweight procedural polar noise to produce subtle irregular tendrils along the front arc and cone edges plus radial plasma streaks, ensuring no two Annihilations look uniform.
-   **Annihilation Debris:** Annihilations emit glowing debris particles scaled by graphics `detailLevel` (`high`: full 3D tumbling chunks + elongated spark streaks; `medium`: moderate chunks + lighter sparks; `low`: spark streaks only). Celestial bodies emit a few early sparks during Phase 1 collapse followed by the main burst at Phase 2 (360° forward-biased with calmer speeds for Planets, cone-aligned for Comets), while the Spaceship bursts immediately inside its forward cone. Sparks fade fast (`~0.7–1.0s`) with gentle deceleration while chunks tumble and shrink longer (`~1.4–2.0s`); all debris experiences a gentle radial push from the Sun's solar wind (scaling with `sunStatus`).
-   **Animation Phases (Celestial Bodies):**
    1.  **Collapse (4.1):** Planet/Comet and rings collapse to the core while drifting with linear velocity and shedding early sparks. Colors mix and saturation increases gradually.
    2.  **Radial Paint (4.2):** Anchored at the implosion point, the forward-deformed circle (Planets) or forward plasma cone (Comets) expands from the center/apex outwards with the mixed color and triggers the main debris burst, getting more desaturated as it expands.
    3.  **Continual Motion:** Phases 4.1 and 4.2 form a single continual motion: ease-in to collapse, rushing into the paint phase.
    4.  **Fade (4.3):** Fast ease-out fade of the fully painted wave in place.

## Scoring

-   **Energy Management:** Score depletes over distance traveled and time based on tunable config parameters down to a floor of zero. Reaching zero score does not Annihilate the Spaceship or end the mission, allowing the Spaceship to drift indefinitely through deep space. The player starts with an initial score defined by a config parameter.
-   **Rewards:** Points awarded for travel distance and planetary capture, governed by tunable config parameters.
-   **Skip Multipliers:** All rewards (captures and portal reach) are multiplied by $2^n$ where $n$ is the number of planets skipped since the last capture.
-   **Portal Bonus:** Significant award (`DIFFICULTY_SCORING_PORTAL_REACH_BONUS`) for level completion, subject to skip multipliers.

## Audio & Soundscape

The game features a fully procedural audio system that eliminates the need for static assets, ensuring high-performance, zero-latency feedback that scales with gameplay. Audio modules are dynamically imported only when gameplay starts with audio enabled (see [docs/architecture.md](architecture.md) for loading and Strudel.js constraints).

### Procedural Music (Strudel.js)

-   **Ambient Background:** A prominent but non-distracting sci-fi soundtrack built with Strudel.js, providing distinct musical variations for each difficulty preset while keeping the original `Normal` soundtrack unchanged:
    -   **Easy:** Warm, airy ambient drift in **C Lydian** using softer, sparser `sine` and `triangle` phrases (`irand(8).segment(4)` and `irand(8).segment(2)`) with wide reverb and a slow alternating root–fifth `sine` bass (`54–72 BPM`).
    -   **Normal (Original):** Balanced sci-fi drift in **C Minor** using softened `sine` melodies (`irand(12).segment(8)` and `irand(12).segment(4)`) with Perlin-modulated lowpass filtering, reverb, delay, `.jux(rev)`, and a deep `triangle` root bass (`60–80 BPM`).
    -   **Hard:** Dramatic, melodic soundtrack in **D Minor** alternating between a structured `triangle` arpeggio (`note("0 2 4 7 5 4 2 0")`) and a softer single-octave `sine` motif (`irand(8).segment(6)`) over a slow `triangle` bass progression (`note("0 0 5 3").slow(2)`) (`64–84 BPM`).
    -   **Custom:** Experimental, polyrhythmic soundtrack in **C Dorian** blending `triangle` and `sine` voices across 6-step and 5-step subdivisions over a stepped `triangle` bass (`60–80 BPM`).
-   **Dual-Sequence Switching:** Each difficulty preset randomly alternates between two distinct background sequences using Strudel's `chooseCycles(...)`, synchronized to cycle boundaries to maintain rhythmic continuity.
-   **Event-Driven Variations:** Event cues adapt harmonically and timbrally to the active difficulty preset while keeping `Normal`'s original cues intact (`AUDIO_CONFIG.MUSIC.PRESETS`):
    -   **Orbit Capture (No Skips):** Plays a bright **4-note** celebratory sequence (`Eb Major` on Normal, `G Major` on Easy, `F Major` on Hard and Custom).
    -   **Planet Skip:** Plays a rising scale variation with a dynamic duration (**3 notes per skipped planet**) to reward aggressive playstyles (`G Major` on Normal, `D Major` on Easy, `A Major` on Hard, `Bb Major` on Custom).
-   **Velocity-Mapped Tempo:** The music's tempo (BPM) scales linearly with the Spaceship's absolute velocity between `400` and `1000` (clamped at both ends), mapped to the active difficulty preset's BPM range (`54–72 BPM` for Easy, `60–80 BPM` for Normal and Custom, `64–84 BPM` for Hard, configured via `AUDIO_CONFIG.MUSIC.PRESETS` and `AUDIO_CONFIG.MUSIC.TEMPO`). This provides a persistent, smooth sense of speed and urgency without erratic restarts.
-   **Level Transitions & Reliability:**
    -   **Initialization:** Music starts immediately and reliably upon mission start (first level) and after any game reset. It must **strictly wait** for the game to actually begin (`gameStarted === true`) and must not play during initial loading or on the Start Screen.
    -   **Level Finish:** The main music ends with a resolving harmonic twist tailored to the active preset (`C Major` on Normal and Custom, `C Lydian` on Easy, `D Major` on Hard) that gently decays, signaling success.
    -   **Game Over:** Concludes with a slow, reverberant minor chord strike matched to the active preset (`C Minor` on Normal and Custom, `A Minor` on Easy, `D Minor` on Hard) to signal failure.
-   **Interactive Toggles:** Players can enable or disable the soundtrack independently from settings. The system ensures immediate "hushing" of all audio nodes upon deactivation.

### Sound Effects Engine (Web Audio API)

-   **Synthesis Architecture:** All SFX are generated in real-time using native oscillators (Sawtooth, Sine, Square) and noise buffers.
-   **Signature Effects:**
    -   **Laser:** An energetic falling sawtooth frequency sweep (1500Hz to 40Hz over 1 second).
    -   **Violent Planet Annihilation:** A multi-layered high-impact event combining a resonant noise sweep, a cluster of distorted sawtooth/square waves, and a heavy sub-bass "implosion" thump.
    -   **Comet Annihilation (Digital Shatter):** A complex sequence of overlapping harmonic sweeps using multiple oscillators.
    -   **Crash (Intense Rumble):** A multi-layered impact featuring a deep sine-wave sweep (80Hz to 20Hz) combined with a high-volume lowpass noise explosion.
    -   **Sun Consumption:** A sizzling, highpass-filtered noise burn effect.
    -   **Portal Emergence:** A shimmery rising sine swell (100Hz to 1500Hz).
    -   **Portal Entry (Success):** A reversed version of the emergence sound (1500Hz to 100Hz sine sweep).
    -   **Finish Screen Celebration:** Triggered upon victory, featuring a series of bright, ascending harmonic sine chimes.
    -   **Atmospheric Drag:** A subtle, low-frequency noise rumble. The volume scales dynamically based on the Spaceship's depth within the Atmosphere (0% at the edge, peaking at the planet surface).
    -   **UI Interactions:** Distinct synthesized blips and clicks for starting missions, restarting, and toggling settings.
    -   **Game Over:** A descending, mournful triangle-wave sweep that accompanies terminal impacts.

## Technical Requirements

### Graphics Settings

The application must support configurable graphics settings to maintain high performance across a variety of devices. The following settings are required:

-   **Auto Performance:** Automatically downgrades graphics settings if the framerate drops below an acceptable threshold.
-   **Detail Level (`low`, `medium`, `high`):** Controls the number of background stars, galaxies, and procedural celestial elements.
-   **Resolution Scale (`low`, `medium`, `high`):** Adjusts the internal rendering resolution to reduce GPU load while maintaining UI clarity.
-   **Antialiasing (`low`, `medium`, `high`):** Toggles or adjusts the quality of multi-sample or post-process antialiasing to smooth edges.
-   **Shadows (`off`, `basic`, `advanced`):** Toggles shadow casting and receiver maps. `advanced` uses high-resolution shadow maps; `basic` uses lower resolution or limits shadows to fewer objects; `off` disables them entirely.
-   **Shaders (`off`, `basic`, `advanced`):** Controls the complexity of procedural materials (e.g., planetary surfaces, Atmospheres). `off` uses basic unlit or lambert materials; `advanced` uses complex noise-based shaders.
-   **Post-Processing (`boolean`):** Toggles screen-space post-processing effects such as Bloom.
-   **Spaceship Detail (`low`, `high`):** Controls the geometric detail level of the Spaceship model.

### Physics

-   **Keplerian Ellipses:** Planets follow stable elliptical paths.
-   **Softened Newtonian Integration:** Global gravity follows softened Newtonian physics ($F \propto \frac{G m_1 m_2}{r^2 + \text{softening}^2}$), with the gravitational constant $G$, softening, and mass values as tunable config parameters to prevent core spikes while keeping the pull notable and fair.

## External Assets & Data

-   **Star/Constellation/DSO Data:** Real-world J2000 catalogs should be fetched from `https://github.com/dieghernan/celestial_data` (`stars.6.min.geojson`, `constellations.lines.min.geojson`, and `dsos.bright.min.geojson` for real galaxies and nebulae), cached once per session with procedural offline fallbacks.
-   **Backgrounds:** Procedural generation of Milky Ways, Nebulae, and Galaxies using custom shaders to create a deep, layering celestial void.

## Visuals

-   **Planet Aesthetics:**
    -   Seamless procedural 3D fBM gas/cloud banding and surface turbulence with soft terminator shading, subtle twilight scattering, smooth Blinn-Phong specular highlights, and Sun-facing Fresnel limb scattering.
    -   **Atmosphere Visuals:** To facilitate precise navigation, the visual representation of the Atmosphere (the faint glow) includes an additional constant buffer equal to the Spaceship's width. This ensures that visual contact with the glow's edge accurately represents the point of atmospheric capture. When shaders are enabled, the Atmosphere glow is occluded by shadows cast from other celestial bodies.
    -   **Atmosphere Glow:** The Atmosphere features a directional glow facing the sun. The angle and intensity of this glow are tunable via configuration.
    -   **Overspeed Atmosphere Warning:** When the Spaceship is orbiting a planet at a speed exceeding what the planet's gravity can hold on difficulties where Atmosphere escape is possible, the orbited planet's Atmosphere shifts from warning orange toward danger red with boosted glow intensity to alert the player to act before escaping orbit.
    -   **Release-Timing Atmosphere Aid (Easy Only):** On `Easy` difficulty, the currently orbited planet's Atmosphere progressively shifts toward green with boosted glow intensity as the Spaceship rotates into the optimal release window for the next unannihilated planet or Target Portal.
    -   **Planetary Rings:** Some planets feature procedural rings. The number of rings, their inner and outer radii, and their rotation are randomized within level-dependent constraints. Rings are constrained to cover no more than 50% of the visible Atmosphere area to maintain gameplay clarity.
    -   **Rotation:** Planets should have a slight, random rotation.
    -   **Sun-Relative Lighting:** Cel-shading is dynamically tied to the sun's position. Lighting is linear and cartoony, calculated from the sun's center with a tunable Z offset (+100 units) to ensure planets are well-illuminated for the camera.
    -   **Proximity Brightness:** Planets brighten as the sun expands. This is calculated as a linear factor based on the distance from the planet to the sun's outer edge ($\text{dist} - R_{sun}$).
-   **Portal Aesthetics:**
    -   **Portal Vortex:** Gravitational wormhole interior with animated logarithmic plasma filaments, dark event-horizon center, and luminous lensing ring.
-   **Spaceship Aesthetics:**
    -   **Spaceship Visuals:** Highly detailed 3D Spaceship model featuring its original red and grey color scheme.
    -   **Navigation Lights:** Directional wing lights (Red on port, Green on starboard) for orientation.
    -   **Engines:** Cyan thrusters with a bright white-ish core for high-intensity visual feedback.
    -   **Cockpit:** Semi-transparent cockpit cover with a dim internal cyan glow.
    -   **Custom Shader:** Specialized cel-shading material that balances the original model's colors with the game's cartoony aesthetic. It includes a reduced ambient floor to prevent washing out in dark regions.
    -   **Dynamic Lighting:** Illuminated by the sun from a perspective-optimized source positioned between the star and the camera, ensuring consistent visibility from the player's view. It also features "Sun Influence" (brightening near the star) and a "Warming Glow" (emissive heating when deep in an Atmosphere).
    -   **Engine Trails:** The Spaceship features a dynamic trail that visualizes its recent trajectory. This effect can be toggled via the dynamic `#debug` URL anchor.
-   **Sun Aesthetics:**
    -   **Solar Surface:** Animated 3D fBM granulation and convection plasma with cooler sunspot pockets, physically inspired limb darkening, and a soft coronal Fresnel rim.
    -   **Luminance Rings:** Multi-layered glow rings that scale with the sun's radius as flat circles in the ecliptic (XY) plane (see [Stellar Evolution Lifecycle](#stellar-evolution-lifecycle)).
-   **Visual Polish:**
    -   **Celestial Background:**
        -   Order: Stars & Constellations (closest, same layer), Nebulae, Milky Way, Galaxies (deepest).
        -   Parallax drift towards center.
    -   **General Aesthetics:**
        -   Cyan multiplier labels for skipped planets.
-   **HUD:**
    -   Slim full-width top cockpit canopy bar with corner brackets, recessed instrument bays, and 90% opacity. The bar smoothly fades to translucent (~25% opacity) as the Spaceship approaches within the proximity zone (~120px) so the Spaceship and nearby celestial bodies remain clearly visible behind it.
    -   Bottom-left vertical stack of action controls (return to start screen, settings, and restart at the bottom); bottom-right vertical stack with attribution/disclaimer, the clickable `DEMO` badge directly above it when active, and the `#debug` readout above that when active.
    -   Four compact cockpit instrument bays showing mission status (`Level`, `Planets` when `> 1`, and a color-coded `Difficulty` preset badge for `Easy`, `Normal`, `Hard`, `Custom`), telemetry (`Score` and traveled `Distance`), a compact SVG 180° velocity arc dial with a blue → green → yellow → red gradient and radial tick marks, and a wide ticked sun expansion hazard bar with colored planet position markers (reduced opacity once Annihilated) and a live Spaceship position marker.
    -   **Debug HUD:** A detailed overlay (visible when the `#debug` URL anchor is present, throttled to ~10Hz) providing real-time data on Spaceship velocity, world position, portal position, WebGL render statistics (`Calls`, `Triangles`, `Geometries`, `Programs`), game state flags, and positions of nearby planets. It includes a `Copy stats` button to copy the current performance telemetry and settings summary to the clipboard, and a level input with a `Jump` button that restarts the mission directly at the entered level (integer from `1` to `HUD_DEBUG_LEVEL_MAX`, out-of-range values are clamped). The mission keeps running (no Start Screen) and score, counters, and sun state are reset.
-   **Navigation Guides:** Persistent dashed target lines connecting consecutive active planets in the system (e.g., Planet 0 to Planet 1, Planet 1 to Planet 2, ..., Planet N to Target Portal). Comets and the Sun are excluded from these lines to maintain mission focus. These are for rough orientation, not exact paths to follow. Retired guide segments fade out smoothly when planets or the target portal are Annihilated.

### Demo Player (Autopilot)

-   **Predictive Autopilot:** An optional computer pilot (`demoPlayer.enabled`) navigates levels using predictive orbital rollouts, full-level beam search on Normal/Hard difficulties, and live pre-release fine refinement (never downgrading a portal-completing or deeper chain to a shallower dead-end). When no sequential or on-screen route physically exists from a planet, it performs an **emergency rescue** hop to the nearest reachable forward planet or Target Portal instead of firing a deep-space fallback. It never mutates live physics objects and fires `annihilateNextPlanet()` at the computed release window.
-   **Behavior Options:** Behavior options (`Planet Skipping`, `Flight Style`, `Avoid Full Orbits`, `Comet Slingshots`, `Auto-Advance Levels`, `Trajectory Overlay`) are configurable on the Start Screen under **Demo Player** (with no on/off toggle there). Demo Mode is launched via the dedicated **Watch demo** button on the Start Screen (or automatically after 1 minute of idle time on the Start Screen), and displays a clickable `DEMO` HUD badge while active:
    -   **Planet Skipping (`off` / `opportunistic` / `aggressive`):** Controls whether the autopilot targets strictly the next sequential planet, takes occasional clean nearby skips (up to 1 skipped planet when visible), or maximizes skipped planets and early portal shots. Skips only target planets or portals currently visible in the viewport and are centered inside contiguous valid release windows for reliability.
    -   **Flight Style (`direct` / `stylish`):** Chooses between maximum stability/efficiency (`direct`) or physically real visual tricks (`stylish`) whenever a complete safe chain exists—including **Orbital Waves** (inter-orbit swings), **S-Curve / Figure-8 Ribbons** (alternating slingshot directions), **Free Slingshots** (gravity whips without Annihilating), **Solar Boomerang Whips**, **Hairpin Periapsis Whips**, and **Comet Express** ramps.
    -   **Avoid Full Orbits:** Prefers releasing within the first orbit rather than waiting for additional full revolutions.
    -   **Comet Slingshots:** Allows routing through a Comet's Atmosphere when it leads safely to the Target Portal (rejects locked Comet orbits that cannot exit).
    -   **Auto-Advance Levels:** Automatically advances to the next level after victory or restarts after game over following a brief observation delay.
    -   **Trajectory Overlay:** Renders the planned dashed flight path, release-point marker (hidden once released), and target ring marker inside the 3D scene.
-   **Scoring & Taking Control:** While the Demo Player is active, live score and floating score popups remain visible, but high-score recording (`allTime`, `atLevelFinish`, `inStableOrbit`) is paused. Clicking, tapping, pressing `Space`, pressing `R`, or clicking the `DEMO` HUD badge immediately stops the Demo Player and starts a fresh real game from Level 1.
-   **Idle Start Screen Auto-Start:** Sitting idle on the Start Screen for 1 minute (`DEMO_PLAYER_IDLE_START_DELAY_MS`) with no menus open automatically switches difficulty to `Hard` (`DEMO_PLAYER_IDLE_AUTO_START_DIFFICULTY`), enables the Demo Player, and launches the mission; any user interaction resets the countdown.

## Camera Modes

The system supports multiple camera behaviors to assist with navigation and immersion. All three modes keep the next mission target (the next unvisited active planet or the Target Portal) in frame across camera rotations and different viewport aspect ratios, using approach look-ahead blending as the Spaceship nears a planet's Atmosphere and smooth asymmetric zoom-out so orbit captures and target switches transition fluidly without sudden jumps. All three modes also gently zoom out further as the Spaceship's absolute velocity increases between `CAMERA_SPEED_ZOOM_MIN_VELOCITY` and `CAMERA_SPEED_ZOOM_MAX_VELOCITY` (adding up to `CAMERA_SPEED_ZOOM_MAX_ADD_DIST`), using its own slow smoothing (`CAMERA_SPEED_ZOOM_SMOOTHING`) so rapid speed changes glide smoothly without swinging. A shared maximum zoom-out cap (`CAMERA_MAX_DIST`) keeps the Spaceship and planets legible at extreme target separations, while a dynamic far-plane safety net (`CAMERA_FAR_DEPTH_MARGIN`) ensures the ecliptic plane and deep background layers are never clipped. Whenever the next target lies outside the viewport during active gameplay, a cockpit-styled edge chevron with a compact distance readout (cyan for planets, pink for the Target Portal) indicates its direction:

-   **Heliocentric:** Dynamically frames the Spaceship and its next target (planet or portal) using an adaptive bounding box and enforces a per-frame containment floor so smoothing lag cannot push the next target off-screen. When clamped at `CAMERA_MAX_DIST`, the focus center pulls toward the Spaceship just enough to keep it in frame while leaning toward the next target.
-   **Axis Alignment:** Dynamically rotates the view to keep the Sun and Target Portal aligned on a vertical axis. The camera center is projected from the midpoint between the Spaceship and the next target onto the Sun-Portal axis, allowing only minor lateral deviation, and zoom is computed in the rotated camera space so both the Spaceship and next target remain in frame (pulling toward the Spaceship if clamped at `CAMERA_MAX_DIST`).
-   **Orbital Tracking:** Locks the camera center and orientation to the Spaceship with high-responsiveness smoothing from a baseline zoom level, automatically zooming out up to `CAMERA_MAX_DIST` whenever needed to keep the next target in frame.
