# Next Steps for Slingularity

Prioritized ideas for visual, gameplay, and balance improvements.

## 1. Visual & Atmospheric Polish

-   **Engine thruster particles:** A high-performance instanced-mesh particle system that activates in free flight and shows the Spaceship's orientation and speed.
-   **Procedural planet shaders:** Replace remaining static colors with noise-based shaders, such as swirling gas clouds for giants and detailed terrain for rocky planets.

## 2. Gameplay Depth

-   **Gravity anomalies:** Localized anomalies or asteroid belts that add turbulence and demand proactive steering on long transits.
-   **Efficiency ranks:** Bronze, Silver, and Gold medals per level, based on remaining score, to reward aggressive skip routes and optimized trajectories.
-   **Atmospheric entry refinement:** The steep-entry "dive and swing" mechanics are stable (the centripetal hook is gated to ascent, with `V_entry` radius coupling), but high-speed U-turns and the transition to a locked orbit need more playtesting across all entry speeds.
-   **Visual velocity persistence:** Consider adding a planet's _visual_ velocity (derived from its slowed `omega` rotation) to the Spaceship on Annihilation. It would improve continuity without the extreme jumps of the high analytical orbital velocities.

## 3. Demo Player & Balance Tuning

-   **Deep-level lookahead and Portal reachability:** On deep systems (10–12+ planets, e.g., Normal Level 9), the beam-search budget (`DEMO_PLAYER_BEAM_MAX_EXPANSIONS = 600`) caps lookahead at ~7–8 hops. Early planets then cannot see the Target Portal, and the final planet can end up with awkward geometry (e.g., passing 11.31u from the Portal center against the 11.0u planner hit radius and the 12.0u live capture radius).
    -   Benchmark completion rates on Normal and Hard with the headless fuzzer (`DEMO_FUZZ=1`).
    -   Then evaluate scaling `DEMO_PLAYER_BEAM_MAX_EXPANSIONS` with planet count and/or slightly widening the Portal capture margin for long outer-system shots.
