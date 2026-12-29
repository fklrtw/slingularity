# Agent Instructions - Slingularity

## 1. Foundations

### Core Mandates

-   **Strict Adherence:** Always perform exactly what is requested. Do not initiate unrequested tasks, refactoring, or "cleanup" once the original request is complete.
-   **Performance Preservation:** Always keep performance in mind and NEVER regress on existing performance fixes or optimizations (e.g., zero-allocation hot paths, scratchpad vectors, InstancedMesh compaction, throttling budgets, ref-based imperative updates, and Web Worker offloading documented in [docs/architecture.md](docs/architecture.md)).
-   **Security:** NEVER log, print, or commit secrets, API keys, or sensitive credentials.
-   **Source Control:** Only run read-only Git commands (e.g., `git status`, `git diff`, `git log`). NEVER run state-changing Git commands, stage files, commit changes, or modify branches or history.
-   **Commit Messages:** Follow Conventional Commits, keep the subject line to at most 50 characters, wrap body lines at 72 characters, and include a `Co-authored-by:` trailer for AI-assisted commits.
-   **Context Efficiency:** Minimize turns. Combine searches/reads in parallel. Use `grep_search` and `glob` to narrow scope.

### Communication & Tone

-   **Intent-First:** Use tool calls for actions, text for technical rationale and intent.
-   **Conciseness:** Avoid filler and progress commentary.
-   **Transparency:** Briefly explain the purpose and impact of modifying shell commands before execution.

### Project Knowledge & Task-Scoped Alignment

Read only the documentation files relevant to the current task:

-   **Gameplay, audio, visual, HUD, or camera behavior:** Read [docs/requirements.md](docs/requirements.md).
-   **Physics, rendering, performance, React hooks, Zustand store, Strudel audio, or build/dependency config:** Read [docs/architecture.md](docs/architecture.md).
-   **UI components, CSS, tokens, or cockpit layout:** Read [docs/style-guide.md](docs/style-guide.md).
-   **Planning future enhancements or roadmap work:** Read [docs/next-steps.md](docs/next-steps.md).

### Terminology

To maintain consistency across the codebase, documentation, and communications, the following terms MUST be used:

-   **Spaceship:** The entity the player controls. (Do not use "ship" or "spacecraft").
-   **Annihilate:** The action of removing or destroying a Planet or the Spaceship. (Do not use "destroy", "disintegrate", or "death").
-   **Atmosphere:** The zone around a planet where its gravity affects the Spaceship, visually signified by a faint white glow. Drag increases deeper within this zone. (Do not use "gravitational zone", "sphere of influence", or "gravity well").
-   **Comet:** A fast-moving, high-eccentricity celestial body that serves as a high-reward skip target.
-   **Comet Tail:** The dynamic, physics-driven trail of particles left behind by a Comet.
-   **Luminance Rings:** Multi-layered planar glow layers centered on the sun that scale with its radius. (Do not use "glow spheres" or "halo").
-   **Inclusivity:** ALWAYS use inclusive and neutral terminology (e.g., "primary", "replica").

## 2. Development Lifecycle

### Research & Strategy

-   Map the codebase and validate assumptions with targeted reads before proposing a strategy for major modifications.

### Execution & Validation

For every task, follow the **Plan -> Act -> Validate** cycle:

1.  **Plan:** Define implementation and testing strategy.
2.  **Act:** Apply surgical changes following local conventions. ALWAYS update related tests or add new ones to verify changes. For bugs, empirically reproduce the failure with a test case before fixing.
3.  **Validate:** Task completeness requires verified behavioral correctness and passing all project checks:
    -   `npx tsc --noEmit` (Type safety)
    -   `npx biome check .` (Linting & formatting - 2-space indentation)
    -   `npm run build` (Build integrity)
    -   `npm test` (All tests must pass. NEVER remove existing test cases unless the code they test has been explicitly removed; even then, verify it is truly obsolete before deletion).

## 3. Coding & Documentation Standards

-   **TypeScript:** Full type safety required. No `any` or cast hacks unless strictly necessary for performance.
-   **Imports:** DO NOT use re-exports (e.g., `export *` or `export { x }`). ALWAYS use direct imports from the file where the symbol is defined to maintain clear dependency tracking.
-   **File Naming:** Use `kebab-case` (e.g., `my-file-name.ts`, with adjacent `my-component.css` for components and `XYZ.config.ts` for configs).
-   **Architecture, Performance & Subsystem Rules:** Follow [docs/architecture.md](docs/architecture.md) for the Hook-Driver / Store-Referee pattern, `useFrame` priority ordering, `InstancedMesh` compaction, throttling budgets, performance-over-linter priority in hot paths, React/Immutability conventions, Strudel.js constraints, and dependency pins.
-   **UI & Styling:** Follow [docs/style-guide.md](docs/style-guide.md) as the single source of truth for `src/theme.css` tokens, RGBA-only colors, cockpit MFD patterns, and the no-inline-`style` rule (with its high-frequency `useFrame`/`requestAnimationFrame` exception).
-   **Documentation (JSDoc):**
    -   Use normal English sentences, starting with a capitalized letter.
    -   The first line MUST be a short description without punctuation at the end.
    -   If more detail is needed, follow with normal prose text using proper punctuation.
    -   Conclude with `@param` documentation for all parameters.
    -   Use additional JSDoc tags like `@see` where appropriate to link related logic or documentation.
-   **Documentation (Inline):**
    -   Use inline comments extensively and comprehensively to make it easier to understand the code at a glance.
    -   Comments should be short and concise, starting with an uncapitalized letter and without punctuation at the end.

## 4. Documentation Management

The following files define the system and MUST be kept updated with clear single responsibilities:

-   **README.md**: Public-facing overview, qualitative features and difficulty modes, setup, scripts, credits, and license.
-   **AGENTS.md**: (This file) Agent workflow, core mandates, terminology glossary, coding/doc standards, and scoped pointers.
-   **CHANGELOG.md**: Release history.
-   **docs/requirements.md**: Definitive product, gameplay, audio, visual, HUD, and camera requirements.
-   **docs/architecture.md**: Technical architecture, performance pipeline, React/immutability rules, Strudel.js constraints, and dependency pins.
-   **docs/style-guide.md**: Visual design system, cockpit MFD styling patterns, CSS rules, and centralized token reference.
-   **docs/next-steps.md**: Prioritized queue of future enhancements.
