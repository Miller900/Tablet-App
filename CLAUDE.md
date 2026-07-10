# XL Fitness — Tablet Station

Gym-floor kiosk app running on Android tablets mounted to exercise machines. Members
authenticate via NFC wristband, log sets (weight/reps/exercise), view session stats,
switch between recently-used machines via a carousel, and compete on leaderboards.

**Read `docs/PROJECT_CONTEXT.md` before making any change.** It is the full project
context export (v217) — architecture, API endpoints, design system, feed rendering
chain, known fragile areas, and the superset/carousel algorithms.

## Architecture (short version)

- **Frontend:** vanilla JS single-page app, no framework, no build step. One IIFE per file.
- **Hosting:** Shopify page (Liquid template wrapping raw HTML). Assets served from
  `https://gympulse.io/manus-storage/` CDN.
- **Backend:** Node.js/Express at `https://gempulse-3tbrnb64.manus.space`, backed by
  Microsoft Dataverse.
- **Patch model:** the active development file is a single versioned patch file
  (`vNNN-workout-program.js`, currently **v217**) that monkey-patches host app
  functions (`renderFeed`, `submitSet`, `showStation`, …) by wrapping them. Host app
  files (`tablet-v188-main`, `exercise-modal-v157`, etc.) are **never edited**.

## Critical rules

1. **Never edit host app files** — only the patch file.
2. **Always copy the previous version first**: `cp v217-workout-program.js v218-workout-program.js`.
3. New code goes at the **end of the IIFE, before the final `console.log`**. New
   `renderFeed` wrappers must be outermost (end of file).
4. **Validate with `node --check`** before shipping — a syntax error bricks every tablet.
5. The patch file is a single IIFE; anything global must be explicitly set on `window`.
6. Machine switching is fragile — check `window._v205SwitchInProgress` before DOM
   mutations; never call `renderFeed()` directly during a switch (it's debounced).
7. Use `window._originalMachine` for the physical machine — `window.MACHINE` mutates
   on carousel switch.
8. Inject CSS via `document.createElement('style')` with a unique element ID to
   prevent duplicates.
9. Haptics: `navigator.vibrate()` with short durations only (12–15ms; `[10,30,10]` for success).
10. Deployment = upload JS + HTML to CDN, then deliver the HTML file to the user for
    manual deployment to Shopify.

## Naming conventions

- Host CSS: `xls-` prefix. Patch CSS: `vNNN-` prefix (e.g. `v215-ss-header`).
- HTML IDs: `xls` prefix, camelCase (`xlsFeed`, `xlsSubmitBtn`).
- Version-scoped JS globals: `window._vNNN*`; cross-version globals: `window._xl*`.

## Repository layout

- `docs/PROJECT_CONTEXT.md` — full context export (source of truth for project knowledge).
- Source files (patch JS, HTML template, host app references) are being migrated here
  from the original Manus sandbox; see §16 of the context doc for the original file
  locations. If a file you need is missing, ask the user to upload it rather than
  recreating it from memory.
