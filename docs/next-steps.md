# Next Steps for Slingularity

This document outlines potential improvements for Slingularity across visual, gameplay, and audio categories.

## 1. Visual & Atmospheric Polish

-   **Engine Thruster Particles:** Implement a high-performance particle system using instanced meshes. These particles should activate during free flight to provide dynamic visual feedback on the Spaceship's orientation and current speed.
-   **Procedural Planet Shaders:** Replace static colors with noise-based custom shaders. This allows for unique, animated surface textures such as swirling gas clouds for giants or detailed terrain for rocky planets.

## 2. Gameplay Depth

-   **Gravity Anomalies:** Add localized gravitational anomalies or asteroid belts that introduce turbulence. This requires players to be more proactive with their steering during long-distance transits.
-   **Efficiency Ranks:** Implement a medal system (Bronze, Silver, Gold) for each level. Ranks are determined by the remaining score, encouraging players to master aggressive skip routes and optimized trajectories.
-   **Atmospheric Entry Refinement:** Revisit the steep entry "dive and swing" mechanics. While the current artificial centripetal hook (gated to ascent) and `V_entry` radius coupling are stable, further playtesting may be needed to fine-tune the feel of high-speed U-turns and ensure the transition to a locked orbit remains perfectly fluid across all entry speeds.
-   **Visual Velocity Persistence:** Consider adding the planet's _visual_ velocity (derived from its slowed-down `omega` rotation) to the Spaceship upon annihilation in a future update. This would provide more continuity without the extreme jumps caused by the high analytical orbital velocities.

## 3. Demo Player & Balance Tuning

-   **Deep-Level Lookahead & Portal Reachability:** On deep systems (10–12+ planets, such as Normal Level 9), the Demo Player's beam-search budget (`DEMO_PLAYER_BEAM_MAX_EXPANSIONS = 600`) can cap lookahead at ~7–8 hops so early planets cannot see all the way to the Target Portal, leaving the final planet with an awkward geometry (e.g., passing 11.31u from the Target Portal center vs. the 11.0u planner hit radius and 12.0u live capture radius). Benchmark completion rates across Normal and Hard with the headless fuzzer (`DEMO_FUZZ=1`), then evaluate scaling `DEMO_PLAYER_BEAM_MAX_EXPANSIONS` with planet count and/or slightly widening the Target Portal capture margin for long outer-system shots.
