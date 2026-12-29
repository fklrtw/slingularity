# Slingularity UI Style Guide

This document defines the unified visual language, design tokens, and CSS patterns for Slingularity's **delicate cockpit MFD (Multi-Function Display)** interface. Every new screen, modal, HUD instrument, or control must follow these guidelines and read its values from [src/theme.css](../src/theme.css).

## 1. Design Philosophy

Slingularity's interface mimics a lightweight orbital Spaceship canopy HUD:

-   **Delicate, not chunky:** Use crisp `1px` outer borders (`--ui-border-width`) and subtle translucent dark-cyan glass (`--ui-panel-bg`, 90% opaque) rather than heavy `2px` opaque grey boxes or solid neon fills.
-   **Sharp outer frames, soft inner bays:** Outer panels and overlays use sharp `90°` corners (`--border-radius-panel: 0px`) accented by glowing `18px` L-bracket corners (`--ui-corner-size`, `--ui-corner-width`). Inner recessed bays and controls use subtle rounding (`--border-radius-sm: 4px`).
-   **Visual depth via layering:** Place recessed instrument bays (`--ui-bay-bg`) and interactive controls (`--ui-control-bg`) inside outer glass panels (`--ui-panel-bg`) over dimmed backdrops (`--ui-overlay-bg`).
-   **Restrained glows:** Prefer soft, low-alpha glows (`--shadow-panel`, `--shadow-primary`, `--shadow-button`) so telemetry stays legible over stars and bright solar flares.
-   **Consistent typography:** Use `Tiny5` (`--font-main`) for display labels, headings, and HUD readouts; uppercase with tracked letter spacing (`--spacing-ls`, `--spacing-ls-tight`, `--spacing-ls-wide`). Use `--font-mono` only for numeric slider readouts that require tabular alignment.

## 2. Single Source of Truth: `src/theme.css`

All colors, shadows, borders, radii, spacing, motion, and scrollbar styles are centralized in [src/theme.css](../src/theme.css) (imported by [src/app.css](../src/app.css)).

### Color Rules

-   **RGBA exclusively:** Every color in CSS must use `rgba(r, g, b, a)`. Do not introduce hex codes (`#fff`, `#000`, `#05050f`), named colors (`white`, `black`), or `hsl()` values.
-   **No raw literals in component CSS:** Component stylesheets must reference semantic `var(--...)` tokens from `src/theme.css`.
-   **Semantic naming:** CSS variables must use semantic names describing their purpose (e.g., `--theme-primary`, `--bg-overlay`) rather than their literal color value (e.g., `--color-cyan`).
-   **3D parity rule:** Tokens read by `useThemeColors()` (such as `--bg-app`, `--bg-overlay`, `--hud-panel-bg`, `--theme-*`, `--env-*`, `--planet-*`, and `--hud-velocity-*`) must remain direct `rgba(...)` values (not `var(...)` aliases to other custom properties) so Three.js color parsing and tests work reliably.

### Token Reference

| Category               | Tokens                                                                                                                                                                                                                                             | Usage                                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Typography**         | `--font-main`, `--font-mono`, `--spacing-ls-tight`, `--spacing-ls`, `--spacing-ls-wide`                                                                                                                                                            | Fonts and uppercase tracking                                                                                                                          |
| **Surfaces**           | `--ui-overlay-bg`, `--ui-panel-bg`, `--ui-panel-danger-bg`, `--ui-bay-bg`, `--ui-bay-hover-bg`, `--ui-bay-danger-bg`, `--ui-control-bg`, `--ui-control-hover-bg`, `--ui-control-active-bg`, `--ui-control-danger-hover-bg`                         | Backdrops, outer panels, recessed bays, interactive controls                                                                                          |
| **Borders & Dividers** | `--ui-border-width`, `--ui-corner-size`, `--ui-corner-width`, `--ui-border`, `--ui-border-strong`, `--ui-divider`, `--ui-divider-subtle`, `--ui-border-muted`, `--ui-border-danger`, `--ui-divider-danger`                                         | `1px` panel outlines, `2px` L-bracket corners, subtle internal separators                                                                             |
| **Text Hierarchy**     | `--text-main`, `--text-secondary`, `--text-muted`, `--text-subtle`, `--text-inverse`                                                                                                                                                               | Primary values, descriptions, micro-labels, footers, inverted text                                                                                    |
| **Glows & Shadows**    | `--shadow-primary`, `--shadow-primary-large`, `--shadow-panel`, `--shadow-panel-danger`, `--shadow-button`, `--shadow-warning`, `--shadow-danger`                                                                                                  | Restrained text and surface glows                                                                                                                     |
| **Layout & Motion**    | `--border-radius-panel`, `--border-radius-sm`, `--border-radius-md`, `--spacing-inset`, `--spacing-panel-padding`, `--spacing-bay-padding`, `--spacing-gap-sm`, `--spacing-gap-md`, `--spacing-gap-lg`, `--transition-fast`, `--transition-normal` | Radii, safe-area offsets, internal gaps, hover transitions                                                                                            |
| **Scrollbars**         | `--scrollbar-width`, `--scrollbar-track`                                                                                                                                                                                                           | Thin `4px` cyan scrollbars for scrollable modals and lists                                                                                            |
| **HUD Telemetry**      | `--hud-tick-color`, `--hud-sun-tick-color`, `--hud-planet-marker-border`, `--hud-difficulty-*`, `--hud-velocity-*`, `--hud-demo-badge*`                                                                                                            | Gauge ticks, planet markers, difficulty badges, velocity arc gradient (`0%` blue → `33%` green → `66%` yellow → `100%` red), active Demo Player badge |
| **Demo Player**        | `--demo-trajectory-line`, `--demo-release-marker`                                                                                                                                                                                                  | 3D planned trajectory dashed path, target ring, and release-point ring marker                                                                         |
| **Soundboard Accents** | `--soundboard-visualizer-bg`, `--soundboard-orbit-*`, `--soundboard-skip-*`, `--soundboard-victory-*`, `--soundboard-continuous-*`                                                                                                                 | Soundboard visualizers and music trigger button accents                                                                                               |
| **Celestial Accents**  | `--theme-interstellar-comet`                                                                                                                                                                                                                       | Icy cyan tint for interstellar Comet cores, Comet Tails, and open hyperbolic trajectory lines                                                         |
| **Milky Way**          | `--env-milky-way`, `--env-milky-way-core`, `--env-milky-way-halo`, `--env-milky-way-dust`                                                                                                                                                          | Primary star-cloud band, warm galactic core bulge, deep indigo outer halo, and dust-edge reddening                                                    |

## 3. Component Patterns

### Outer Cockpit Panel (Standard Cyan)

Every floating panel (HUD bar, Settings, Credits, Privacy, Finish Stats, Level Loading) uses a sharp outer frame with glowing `18px` L-bracket corners:

```css
.my-panel {
  position: relative;
  background: var(--ui-panel-bg);
  border: var(--ui-border-width) solid var(--ui-border);
  border-radius: var(--border-radius-panel);
  padding: var(--spacing-panel-padding);
  box-shadow: var(--shadow-panel);
  box-sizing: border-box;
}

.my-panel::before {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: var(--border-radius-panel);
  border-top: var(--ui-corner-width) solid var(--ui-border-strong);
  border-left: var(--ui-corner-width) solid var(--ui-border-strong);
  clip-path: polygon(
    0 0,
    var(--ui-corner-size) 0,
    var(--ui-corner-size) var(--ui-corner-size),
    0 var(--ui-corner-size)
  );
  pointer-events: none;
}

.my-panel::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: var(--border-radius-panel);
  border-bottom: var(--ui-corner-width) solid var(--ui-border-strong);
  border-right: var(--ui-corner-width) solid var(--ui-border-strong);
  clip-path: polygon(
    calc(100% - var(--ui-corner-size)) calc(100% - var(--ui-corner-size)),
    100% calc(100% - var(--ui-corner-size)),
    100% 100%,
    calc(100% - var(--ui-corner-size)) 100%
  );
  pointer-events: none;
}
```

### Danger Panel (Game Over / Destructive States)

Swap only the semantic danger tokens while preserving identical geometry:

-   Background: `var(--ui-panel-danger-bg)`
-   Border: `var(--ui-border-width) solid var(--ui-border-danger)`
-   Shadow: `var(--shadow-panel-danger)`
-   Corner accents: `var(--theme-danger)`
-   Inner recessed bay: `var(--ui-bay-danger-bg)` with `var(--ui-divider-danger)`

### Recessed Inner Bay

Use for grouped rows, HUD instrument cells, stats boxes, and cards inside an outer panel:

```css
.my-bay {
  background: var(--ui-bay-bg);
  border: var(--ui-border-width) solid var(--ui-divider-subtle);
  border-radius: var(--border-radius-sm);
  padding: var(--spacing-bay-padding);
  box-sizing: border-box;
}
```

### Controls & Buttons

-   **Secondary / standard control:** `--ui-control-bg` fill, `1px solid var(--ui-border)`, `--border-radius-sm`, transitioning via `--transition-fast` to `--ui-control-hover-bg`, `--ui-border-strong`, and `--shadow-primary`.
-   **Primary CTA / active toggle:** `--ui-control-active-bg` fill, `1px solid var(--ui-border-strong)`, `--theme-primary` text, `--shadow-button`.
-   **Inactive toggle / preset:** `--ui-control-bg` fill, `1px solid var(--ui-border-muted)`, `--text-secondary` text, no glow.
-   **Destructive button:** `--ui-border-danger` border, `--theme-danger` text, hovering to `--ui-control-danger-hover-bg`, `--theme-danger` border, and `--shadow-danger`.

### Safe-Area Insets & Responsiveness

-   Anchor edge-pinned overlays using `max(env(safe-area-inset-*), var(--spacing-inset))`.
-   Keep HUD panels compact and responsive (`@media (max-width: 720px)` for the canopy bar, `@media (max-width: 480px)` for modals).

### Thin Cockpit Scrollbars

```css
.my-scrollable {
  scrollbar-width: thin;
  scrollbar-color: var(--ui-border) var(--scrollbar-track);
}
.my-scrollable::-webkit-scrollbar {
  width: var(--scrollbar-width);
}
.my-scrollable::-webkit-scrollbar-track {
  background: var(--scrollbar-track);
}
.my-scrollable::-webkit-scrollbar-thumb {
  background: var(--ui-border);
}
```

## 4. Checklist for New UI Additions

1. Create a dedicated adjacent `my-component.css` file using kebab-case (no inline `style` props in JSX except imperative `useFrame`/`requestAnimationFrame` mutations, and no CSS-in-JS).
2. Use only semantic CSS variables from `src/theme.css` — zero hex codes or raw `rgba(...)` literals in component CSS.
3. Match the delicate cockpit geometry: `1px` outer border + `18px` L-bracket corners + sharp `0px` outer radius + `4px`-radius recessed bays.
4. Keep transitions fast (`--transition-fast`) and glows restrained (`--shadow-primary`, `--shadow-panel`).
5. Respect safe-area insets and test layout on narrow viewports (`<= 480px` and `<= 720px`).
6. If a new semantic token is genuinely needed, add it as an `rgba(...)` variable in `src/theme.css` and document it in this guide.
