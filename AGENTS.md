# Agent Instructions - Slingularity

## 1. Core Mandates

-   **Strict adherence:** Do exactly what is requested. No unrequested tasks, refactoring, or cleanup once the request is complete.
-   **Performance:** Never regress existing optimizations (zero-allocation hot paths, scratchpad vectors, `InstancedMesh` compaction, throttling budgets, ref-based imperative updates, Web Worker offloading). See [docs/architecture.md](docs/architecture.md).
-   **Hot-path side-effect audit:** Before changing per-frame loops, store actions, or scene lifecycles, trace the whole call stack (third-party libraries, middleware, browser APIs) for side effects that hurt frame pacing or cause mobile thermal, battery, or storage wear: synchronous storage writes on non-persisted updates, per-frame typed-array or GPU buffer allocations, lazy shader recompilation, forced DOM reflows.
-   **Security:** Never log, print, or commit secrets, API keys, or credentials.
-   **Source control:** Read-only Git commands only (`git status`, `git diff`, `git log`). Never stage, commit, or modify branches or history.
-   **Commit messages:** Conventional Commits, subject at most 50 characters, body wrapped at 72, with a `Co-authored-by:` trailer for AI-assisted commits.
-   **Efficiency:** Minimize turns. Run searches and reads in parallel, and narrow scope with `grep_search` and `glob`.
-   **Communication:** Use tool calls for actions and text for technical rationale. Be concise, without filler or progress commentary. Briefly explain the purpose and impact of shell commands that modify state before running them.

## 2. Project Knowledge

Read only the docs relevant to the task:

| Task area                                                                  | Read                                         |
| -------------------------------------------------------------------------- | -------------------------------------------- |
| Gameplay, audio, visuals, HUD, camera                                      | [docs/requirements.md](docs/requirements.md) |
| Physics, rendering, performance, hooks, store, Strudel, build/dependencies | [docs/architecture.md](docs/architecture.md) |
| UI components, CSS, tokens, cockpit layout                                 | [docs/style-guide.md](docs/style-guide.md)   |
| Roadmap and future enhancements                                            | [docs/next-steps.md](docs/next-steps.md)     |

### Terminology

Use these terms in code, docs, and communication:

-   **Spaceship:** The player-controlled entity (not "ship" or "spacecraft").
-   **Annihilate:** Removing or destroying a Planet or the Spaceship (not "destroy", "disintegrate", or "death").
-   **Atmosphere:** The zone around a planet where its gravity affects the Spaceship, shown as a faint white glow, with drag increasing deeper inside (not "gravitational zone", "sphere of influence", or "gravity well").
-   **Comet:** A fast-moving, high-eccentricity body that serves as a high-reward skip target. **Comet Tail:** its dynamic, physics-driven particle trail.
-   **Luminance Rings:** Multi-layered planar glow layers centered on the sun that scale with its radius (not "glow spheres" or "halo").
-   **Inclusivity:** Always use inclusive, neutral terms (e.g., "primary", "replica").

## 3. Development Lifecycle

Follow **Plan → Act → Validate** and map the codebase with targeted reads before major changes:

1.  **Plan:** Define the implementation and testing strategy.
2.  **Act:** Make surgical changes that follow local conventions, and add or update tests. For bugs, reproduce the failure with a test before fixing.
3.  **Validate:** All checks must pass:
    -   `npx tsc --noEmit` (types)
    -   `npx biome check .` (lint and formatting, 2-space indentation)
    -   `npx vitest run` (all tests; `npm test` is watch mode and never exits)
    -   `npm run build` (build integrity)
    -   Never remove existing test cases unless the code they cover was explicitly removed and is verifiably obsolete.

## 4. Coding & Documentation Standards

-   **TypeScript:** Full type safety. No `any` or cast hacks unless strictly necessary for performance.
-   **Imports:** No re-exports (`export *`, `export { x }`). Always import from the defining file.
-   **File naming:** `kebab-case` (`my-file-name.ts`, adjacent `my-component.css`, `XYZ.config.ts`).
-   **Architecture and subsystem rules:** Follow [docs/architecture.md](docs/architecture.md) (Hook-Driver / Store-Referee, `useFrame` priorities, `InstancedMesh` compaction, throttling, performance over linter rules in hot paths, React immutability, Strudel.js, dependency pins).
-   **UI and styling:** Follow [docs/style-guide.md](docs/style-guide.md) (`src/theme.css` tokens, RGBA-only colors, cockpit MFD patterns, no inline `style` except high-frequency `useFrame`/`requestAnimationFrame` updates).
-   **JSDoc:**
    -   Normal English sentences starting with a capital letter.
    -   The first line is a short description without ending punctuation. Further detail follows as prose with proper punctuation.
    -   End with `@param` for every parameter, and use `@see` where useful.
-   **Inline comments:** Use them extensively. Keep them short, starting lowercase, without ending punctuation.

## 5. Documentation Ownership

Keep each file focused on its single responsibility and update it with every relevant change:

| File                   | Responsibility                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| `README.md`            | Public overview, qualitative features and difficulty modes, setup, scripts, credits, license |
| `AGENTS.md`            | Agent workflow, mandates, terminology, coding and doc standards                              |
| `CHANGELOG.md`         | Release history                                                                              |
| `docs/requirements.md` | Product, gameplay, audio, visual, HUD, and camera requirements                               |
| `docs/architecture.md` | Technical architecture, performance, React/immutability rules, Strudel.js, dependency pins   |
| `docs/style-guide.md`  | Visual design system, cockpit MFD patterns, CSS rules, token reference                       |
| `docs/next-steps.md`   | Prioritized queue of future enhancements                                                     |
