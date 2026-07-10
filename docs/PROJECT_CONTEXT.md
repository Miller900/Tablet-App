# XL Fitness — Tablet Station Project Context Export

**Version:** v217 (Current Production)
**Last Updated:** 9 July 2026
**Purpose:** Enable seamless continuation in a new Manus chat with zero regression.

---

## 1. Project Overview

The XL Fitness Tablet Station is a gym-floor kiosk application running on Android tablets mounted to exercise machines. Members authenticate via NFC wristband, then interact with a touch-optimized UI to log sets (weight, reps, exercise), view session stats, switch between recently-used machines, and compete on leaderboards.

The application is a **vanilla JavaScript** single-page app hosted as a **Shopify page** (wrapped in `{% raw %}...{% endraw %}` Liquid tags). All JS/CSS assets are served from `gympulse.io/manus-storage/` via CDN. The backend is a Node.js/Express API at `https://gempulse-3tbrnb64.manus.space` backed by Microsoft Dataverse.

---

## 2. Architecture

| Layer | Technology | Notes |
|-------|-----------|-------|
| Frontend | Vanilla JS (IIFE modules) | No framework. All DOM manipulation is direct. |
| Hosting | Shopify Page | HTML is a Liquid template. No build step. |
| CDN | `gympulse.io/manus-storage/` | Files uploaded via `manus-upload-file --webdev` |
| Backend API | Node.js/Express (Manus-hosted) | `GYMPULSE_API_BASE = 'https://gempulse-3tbrnb64.manus.space'` |
| Database | Microsoft Dataverse | Accessed via REST API endpoints |
| Auth | NFC wristband scan → member lookup → session cookie | No OAuth; session is tablet-local |
| Machine Identity | URL param `?xl_machineid=<id>` | Each tablet knows its physical machine |

---

## 3. File Manifest (Current Production)

Scripts load in this exact order in the HTML template:

| # | File | CDN URL | Lines | Purpose | Status |
|---|------|---------|-------|---------|--------|
| 1 | CSS | `xl-station-tablet-v130_46bce198.css` | ~3000 | Base stylesheet & design tokens | Stable |
| 2 | Main JS | `tablet-v188-main_beff611d.js` | 22,746 | Core station logic (NFC, state, feed, weight, reps, submit) | Stable |
| 3 | Exercise Modal | `exercise-modal-v157_88002350.js` | ~45,000 | Freeweight/dumbbell exercise picker modal | Stable |
| 4 | Layout Engine | `/api/station/layout-engine.js` (served from API) | Variable | Per-machine custom layout overrides | Stable |
| 5 | Carousel v6 | `v176-carousel-v6_19023875.js` | ~17,500 | Machine info carousel/overlay | Stable |
| 6 | v173 Fixes | `v173-fixes_9f4c1be9.js` | ~6,000 | Early patches | Stable |
| 7 | v174 Fixes | `v174-fixes_fe38e7ce.js` | ~5,800 | Early patches | Stable |
| 8 | v177 Machine Select | `v177-machine-select_d6bbde6a.js` | ~27,000 | Machine selection logic | Stable |
| 9 | v180 Exercise Select | `v180-exercise-select_cb9b770f.js` | ~37,600 | Non-dumbbell exercise selection + machine info overlay | Stable |
| **10** | **v217 Workout Program** | `v217-workout-program_0ad6b726.js` | **5,082** | **MAIN PATCH FILE — all recent features** | **Active** |

**HTML Template:** `v217-full-html_b9df9933.html` (389 lines)

All CDN URLs are prefixed with `https://gympulse.io/manus-storage/`.

---

## 4. Development Workflow

1. Copy previous version: `cp v216-workout-program.js v217-workout-program.js`
2. Add new features at the end of the IIFE (before the final `console.log`)
3. Update version badge in `updateVersionBadge` function
4. Validate syntax: `node --check v217-workout-program.js`
5. Upload JS: `cd /home/ubuntu && manus-upload-file --webdev v217-workout-program.js`
6. Create HTML: `sed 's|/manus-storage/v216-workout-program_OLDHASH.js|/manus-storage/v217-workout-program_NEWHASH.js|' v216-full-html.html > v217-full-html.html`
7. Upload HTML: `manus-upload-file --webdev v217-full-html.html`
8. Deliver HTML file to user for deployment to Shopify

**Key principle:** The patch file monkey-patches host app functions (`renderFeed`, `submitSet`, `showStation`, etc.) via wrapping. CSS is injected via `document.createElement('style')` with unique IDs to avoid duplicates.

---

## 5. Key Global Variables

| Variable | Type | Description |
|----------|------|-------------|
| `window.MACHINE` | Object | Current machine config `{id, name, type, imageUrl, dataverseId, exercises[], weights[], weightMin, weightMax, weightIncrement, multiArmed, isAssisted, ...}` |
| `window.state` | Object | Session state `{contactId, gamerTag, sets[], selectedWeight, selectedExerciseId, selectedExerciseName, reps, armMode, ...}` |
| `window.partnerState` | Object | Multi-partner `{active, users[], activeIndex}` |
| `window.GYMPULSE_API_BASE` | String | API base URL |
| `window.renderFeed` | Function | Re-renders the session feed (left panel) |
| `window.submitSet` | Function | Submits a set to the server |
| `window.showStation` | Function | Shows main station UI after login |
| `window.updateStats` | Function | Updates right panel stats |
| `window.updateDisplay` | Function | Updates weight display |
| `window.getEffectiveWeight` | Function | Returns current effective weight (base + addons) |
| `window.__machineNameToImage` | Map | Machine name → image URL (for feed heading images) |
| `window._v201PhysicalMachineId` | String | The REAL physical machine ID (never changes on carousel switch) |
| `window._originalMachine` | Object | Reference to the original physical MACHINE object |
| `window._v205SwitchInProgress` | Boolean | True during carousel machine switch (blocks feed re-render) |
| `window._v211SaveMachineState` | Function | Saves exercise/weight/reps per machine for session |
| `window._v211RestoreMachineState` | Function | Restores cached state when switching back to a machine |
| `window._v201AddMachineToRecent` | Function | Adds a machine to the carousel's recent list |

---

## 6. Storage Keys

| Key Pattern | Storage | Purpose |
|-------------|---------|---------|
| `xl_recent_machines_<contactId>` | sessionStorage | Recent machines carousel (versioned JSON: `{_v:217, _date:'YYYY-MM-DD', machines:[]}`) |
| `xls_session_<machineId>` | localStorage | Session data per machine |
| `v189_plan_<gamerTag>` | localStorage | Planned sets per player (3hr expiry) |
| `xls_nfc_log` | localStorage | NFC scan log |
| `xls_session_sets_cache` | localStorage | Cached session sets from server |

---

## 7. API Endpoints

### Machine Config & Info
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/station/machine-config?xl_machineid=<id>` | Get machine config (weight stack, exercises, type) |
| GET | `/api/station/machine-list` | Get all machines in gym |
| GET | `/api/station/machine-rating/<machineId>` | Get machine rating |
| POST | `/api/station/machine-rating` | Submit machine rating |
| GET | `/api/station/idle-video` | Get idle screen video URL |
| GET | `/api/station/idle-volume-stats` | Get volume stats for idle screen |
| GET | `/api/station/nav-config` | Get navigation/drawer config |
| GET | `/api/station/pages/<slug>` | Get custom page content |
| GET | `/api/station/exercises-by-bodypart` | Get exercises grouped by body part |
| GET | `/api/station/layout?machineId=<id>` | Get custom layout overrides for machine |

### NFC & Session
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/station-nfc/members` | Get all NFC member mappings |
| POST | `/api/station-nfc/start-session` | Start a new session after NFC scan |
| GET | `/api/station-nfc/session-sets?contactId=<id>` | Get all sets for this session |
| POST | `/api/station-nfc/log-set` | Submit a new set |
| POST | `/api/station-nfc/edit-set` | Edit an existing set |
| POST | `/api/station-nfc/delete-set` | Delete a set |
| POST | `/api/station-nfc/end-session` | End session (logout) |
| POST | `/api/station-nfc/feedback` | Submit feedback |
| GET | `/api/station-nfc/rank?contactId=<id>` | Get member rank |
| GET | `/api/station-nfc/analytics?contactId=<id>` | Get member analytics |
| GET | `/api/station-nfc/whats-new` | Get what's new content |
| POST | `/api/station-nfc/body-weight` | Save body weight |
| GET | `/api/station-nfc/body-weight?contactId=<id>` | Get body weight |
| GET | `/api/station/exercise-stats?contactId=<id>&machineId=<id>` | Get exercise usage stats |

### Stats & Leaderboard
| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/station/history/<contactId>/<machineDataverseId>` | Get machine history for member |
| GET | `/api/station/analytics/<contactId>` | Get detailed analytics |
| GET | `/api/station/rank/<memberId>` | Get rank |
| GET | `/api/station/vibe-meter` | Get gym vibe/activity level |
| GET | `/api/station/leaderboard-feed` | Get live leaderboard ticker |
| GET | `/api/leaderboard` | Get full leaderboard |
| GET | `/api/station/session-local/<contactId>/<date>` | Get local session data |
| POST | `/api/station/activity` | Log activity event |

### Battle System
| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/api/station/battle/create` | Create a battle challenge |
| GET | `/api/station/battle/status/<matchId>` | Get battle status |
| POST | `/api/station/battle/start` | Start a battle |
| POST | `/api/station/battle/cancel` | Cancel a battle |
| POST | `/api/station/battle/forfeit` | Forfeit a battle |
| POST | `/api/station/battle/submit-volume` | Submit volume to battle |
| GET | `/api/station/battle/open-challenges` | Get open challenges |
| POST | `/api/station/battle/join` | Join a battle |

---

## 8. Design System

### CSS Custom Properties (from `:root`)

```css
--bg: #0B0D12;
--bg-subtle: #0E1117;
--surface: #12161F;
--surface-elevated: #1A1F2C;
--surface-glass: rgba(18,22,31,0.65);
--surface-glass-strong: rgba(18,22,31,0.82);
--accent: #2E8FFF;
--accent-glow: rgba(46,143,255,0.35);
--accent-soft: rgba(46,143,255,0.08);
--accent-medium: rgba(46,143,255,0.15);
--accent-text: #7AC0FF;
--accent-gradient: linear-gradient(135deg, #2E8FFF, #7AC0FF);
--border: rgba(255,255,255,0.06);
--border-glass: rgba(255,255,255,0.08);
--border-accent: rgba(46,143,255,0.25);
--border-subtle: rgba(255,255,255,0.03);
--text-primary: #F8FAFC;
--text-secondary: #94A3B8;
--text-muted: rgba(255,255,255,0.25);
--success: #31C46C;
--warning: #FFB84D;
--danger: #FF5C5C;
--radius-sm: 14px;
--radius-md: 22px;
--radius-lg: 28px;
--radius-xl: 32px;
--radius-pill: 9999px;
--shadow-card: 0 4px 24px rgba(0,0,0,0.25), 0 1px 6px rgba(0,0,0,0.15);
--shadow-elevated: 0 12px 40px rgba(0,0,0,0.45), 0 4px 12px rgba(0,0,0,0.25);
--shadow-float: 0 20px 60px rgba(0,0,0,0.5), 0 8px 20px rgba(0,0,0,0.3);
--shadow-glow: 0 0 30px var(--accent-glow), 0 4px 20px rgba(0,0,0,0.3);
--blur-glass: 20px;
--blur-heavy: 32px;
--blur-overlay: 16px;
--transition-spring: cubic-bezier(0.34,1.56,0.64,1);
--transition-smooth: cubic-bezier(0.4,0,0.2,1);
--transition-bounce: cubic-bezier(0.68,-0.55,0.265,1.55);
--font-family: 'Inter', -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
```

### Layout

The main grid is a 3-column layout: `grid-template-columns: 260px 1fr 250px; gap:16px; padding:16px;`

- **Left Panel** (260px): Session feed — glassmorphism card, shows submitted sets grouped by machine
- **Center Panel** (flex): Weight selection + reps controls + submit button
- **Right Panel** (250px): Stats dashboard — volume leaders, profile stats, partner avatars

All panels use `backdrop-filter:blur(20px)` with glassmorphism surfaces.

### Component Patterns

| Component | Styling |
|-----------|---------|
| Overlays | `position:fixed; z-index:99999; background:rgba(0,0,0,0.7); backdrop-filter:blur(8px)` |
| Modals | `border-radius:20px; background:rgba(22,24,30,0.97); box-shadow:0 24px 80px rgba(0,0,0,0.6)` |
| Buttons | Pill-shaped (`border-radius:9999px`), accent gradient, glow shadow |
| Cards | `border-radius:14px; background:var(--surface-elevated); border:1px solid var(--border-glass)` |
| Feed items | `border-radius:14px; hover:translateX(2px)` |
| Submit button | `height:52px; border-radius:9999px; background:var(--accent-gradient); text-transform:uppercase` |

### Haptics

- `navigator.vibrate(12)` — slider ticks
- `navigator.vibrate(15)` — button taps
- `navigator.vibrate([10,30,10])` — success feedback

### Animations

- Modal entrance: `translateY(20px) scale(0.97)` → `translateY(0) scale(1)`, using `--transition-spring`
- Feed items: `0.3s var(--transition-smooth)`
- Slider thumb: `0.08s` for position, `0.15s spring` for scale
- Overlays: `0.25s ease` opacity

---

## 9. Naming Conventions

| Scope | Pattern | Example |
|-------|---------|---------|
| Host CSS classes | `xls-` prefix | `xls-feed-item`, `xls-submit-btn` |
| Patch modal CSS | `v188-` prefix | `v188-overlay`, `v188-modal` |
| Version-specific CSS | `v2XX-` prefix | `v215-ss-header`, `v216-fade-mask` |
| HTML IDs | `xls` prefix, camelCase | `xlsFeed`, `xlsSubmitBtn`, `xlsRestTimer` |
| JS globals (version-specific) | `window._v201*` | `window._v201PhysicalMachineId` |
| JS globals (cross-version) | `window._xl*` | `window._xlAddonActive` |
| IIFE pattern | Single wrapping function | `(function(){ 'use strict'; ... })();` |

---

## 10. Machine Carousel Architecture

The "Quick-Switch Machine Carousel" is a circular avatar-style swipeable carousel in the top-left panel header. It allows users to submit sets on recently-used machines without physically walking back to them.

**Key mechanics:**
- Physical machine is always the RIGHTMOST item in the carousel
- Recent machines appear to the LEFT (max 2 recent + 1 current = 3 total)
- Swiping/tapping triggers `fetchAndApplyMachine(machineId)` which:
  1. Saves current machine state (`_v211SaveMachineState`)
  2. Shows skeleton overlay (if cache is cold)
  3. Fetches machine config from API (or uses warm cache)
  4. Resets center panel to `BASE_CENTER_HTML`
  5. Calls `showStation()` to rebuild controls
  6. Applies machine-type-specific UI (dumbbell mode, plate-loaded, pin-loaded)
  7. Restores cached state if previously visited (`_v211RestoreMachineState`)
  8. Removes skeleton

**Session scoping (v217):** Storage includes a date stamp. On load, if stored data is from a different day, it's cleared. Both `trackSessionMachines` and `directFetchSessionMachines` filter out sets older than 12 hours.

**Machine discovery:** Machines are added to the carousel from:
1. `trackSessionMachines()` — polls `state.sets` every 2s for machines with `machineGuid`
2. `directFetchSessionMachines()` — backup API fetch at 5s, 12s, 25s after login

---

## 11. Feed Rendering Chain

`window.renderFeed` is wrapped multiple times by different patches. The wrapping order matters:

1. **Host app** defines base `renderFeed` (renders `state.sets` into `.xls-feed`)
2. **v204** wraps to add exercise subtitle under machine name headings
3. **v207** wraps to block rendering during machine switch (`_v205SwitchInProgress`)
4. **v213** wraps with debounce (150ms minimum between calls)
5. **v214** wraps to apply superset visuals after each render (120ms delay)
6. **v216** wraps with opacity transition for anti-glitch

The host app's image injector for feed headings runs on a timeout and can race with the subtitle injector.

---

## 12. Machine Types & UI Modes

| Type | Center Panel UI | Key Behavior |
|------|----------------|--------------|
| **Freeweight/Dumbbell** | Dumbbell image with weight overlay, arm toggle (Left/Both/Right), weight slider | `document.body.classList.add('xls-freeweight-mode')` |
| **Plate-loaded** | Horn visualization with plate images, plate selector buttons, Clear All | `buildPlateUI()` triggered by `showStation` |
| **Pin-loaded** | Premium weight stack (scrollable list), addon chips | `xls-pws2-active` class on weight area |

When switching via carousel:
- Freeweight: calls `applyDumbbellMode()` which builds the full dumbbell page
- Plate-loaded: `buildPlateUI()` fires after 150ms, then Clear All clicked at 300ms
- Pin-loaded: `v200BuildPlateUI()` called at 250ms (custom plate UI for carousel-switched machines)

---

## 13. Recent Features (v213–v217)

### v213 — Performance Optimizations
- Image preloading for carousel machine images
- Config cache warming (background fetch for recent machines)
- Debounced state saves (300ms batching)
- DOM mutation batching with `requestAnimationFrame`
- Skeleton skip when config cache is warm
- Feed subtitle processing cache (signature-based)
- Touch passive listener audit
- Storage version marker (forward-compatible format)

### v214 — Rest Timer + Superset Linking
- **Rest Timer:** Unhides host's hidden `#xlsRestTimer`, moves above View History button, color-shifts (green < 1min, yellow 1-3min, orange 3min+)
- **Superset Linking:** Detects alternating machine patterns (A→B→A minimum, all gaps < 90s), shows purple "Superset · X rounds" header with per-round containers

### v215 — UI Refinements
- Rest timer relocated above View History (inline, not floating)
- Calories stat replaced with volume/minute intensity metric
- Purple glow box bug fixed (let host's image-based glow work)
- Faster machine login (parallel config pre-fetch)
- Superset UX improved (numbered round badges, separators)
- Feed heading layout (flexbox row for long machine names)
- Haptic feedback on all rep/weight sliders (12ms vibrate on value change)

### v216 — Stability
- Left panel anti-glitch (debounced renderFeed, opacity transition during switch, CSS `contain: layout style`)
- Carousel overflow constraint (CSS mask-image gradient fade at edges)
- Pagination dots moved below Give Feedback button

### v217 — Session Scoping + Feed Layout
- Carousel session scoping (date-stamped storage, 12hr cutoff filter)
- Feed heading layout (left-align, hide emoji fallback, smaller subtitle text)

---

## 14. Known Issues & Fragile Areas

1. **renderFeed wrapping chain** — Multiple patches wrap this function. Adding a new wrapper must go at the END of the file to be the outermost layer.
2. **window.MACHINE mutation** — Changes when user switches via carousel. Always use `window._originalMachine` for the physical machine reference.
3. **sessionStorage persistence** — Browser tabs that stay open between days retain stale data. v217 added date-check but edge cases may exist.
4. **Feed image injector race** — Host app's image injector runs on a timeout and can race with the subtitle injector from v204.
5. **state.sets dual population** — Can be populated from local submission OR from server fetch. Both paths need handling.
6. **Dual-stack weight override** — Home machine's `getEffectiveWeight` override persists after carousel switch if not cleared. v199 added a guard but it's fragile.
7. **Exercise name vs machine name** — FIX D in host app can overwrite `set.machine` with `selectedExerciseName`. The polling guard in v199 continuously fixes this.
8. **Layout Engine timing** — Wraps `showStation` and applies absolute positioning. Carousel switches that call `showStation` will re-trigger layout application.

---

## 15. Pending/Incomplete Features (from todo.md)

- v189: Fix planned sets not rendering on initial page load
- v189: Fix plate images broken on Nautilus Explode Incline Chest Press
- v189: Combat Record time period filters
- v189: Combat Record Top Machines and Recent Sessions respect time filter
- Dynamic birthday check from member API data (remove hardcoded array)

---

## 16. File Locations in Sandbox

| Path | Purpose |
|------|---------|
| `/home/ubuntu/v217-workout-program.js` | Latest patch file (actively edited) |
| `/home/ubuntu/v217-full-html.html` | Latest HTML template |
| `/home/ubuntu/v200-full-html.html` | Base HTML template (used as `sed` source) |
| `/home/ubuntu/webdev-static-assets/tablet-v157-main.js` | Host app source (reference only, renamed from v188) |
| `/home/ubuntu/webdev-static-assets/xl-station-tablet-v130.css` | Base CSS (reference only) |
| `/home/ubuntu/webdev-static-assets/exercise-modal-v157.js` | Exercise modal source (reference) |
| `/home/ubuntu/webdev-static-assets/v180-exercise-select.js` | Exercise select source (reference) |
| `/home/ubuntu/gym-pulse/todo.md` | Full feature history and pending items |

---

## 17. Critical Rules for New Chat

1. **Never edit the host app files** (tablet-v188-main, exercise-modal-v157, etc.) — only the patch file.
2. **Always copy previous version** before making changes (e.g., `cp v217 v218`).
3. **New code goes before the final `console.log`** at the end of the IIFE.
4. **Test with `node --check`** before uploading — syntax errors brick the tablet.
5. **The patch file is a single IIFE** — all variables are scoped, globals must be explicitly set on `window`.
6. **Machine switch = fragile** — always check `window._v205SwitchInProgress` before DOM mutations.
7. **Feed rendering = debounced** — don't call `renderFeed()` directly during switch; let the debounce handle it.
8. **Deliver the HTML file** — the user deploys it to Shopify manually.
9. **CSS injection** — use unique style element IDs to prevent duplicates on hot-reload.
10. **Haptics** — always use `navigator.vibrate()` with short durations (12-15ms).

---

## 18. Superset Detection Algorithm

The superset detector scans `state.sets` for alternating machine patterns:

1. Build "blocks" — consecutive sets on the same machine
2. Scan for alternating patterns: A-B-A (minimum 3 blocks)
3. Verify all gaps between blocks are < 90 seconds
4. Group into rounds (each round = A block + B block)
5. Apply visual markers: purple header, round containers with numbered badges, separators

**Conservative by design** — avoids false positives from sequential machine use with longer rest periods.

---

## 19. Carousel Constants

```javascript
var ITEM_SIZE_ACTIVE = 64;   // Selected circle diameter (px)
var ITEM_SIZE_INACTIVE = 40; // Adjacent circle diameter (px)
var SPACING = 70;            // Distance between centers
var CONTAINER_W = 240;       // Usable width in left panel header
var COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444']; // Blue, Green, Amber, Red
```

---

## 20. Weight Systems

| Type | Data Source | UI |
|------|------------|-----|
| Pin-loaded | `machine.weights[]` (pre-computed from API) | Scrollable weight list with highlight |
| Plate-loaded | Plate images (20, 15, 10, 5, 2.5, 1.25 kg) | Horn visualization + plate selector buttons |
| Freeweight/Dumbbell | `DB_WEIGHTS` array (1-10 by 1, 12.5-50 by 2.5, 52-80 by 2) | Slider with dumbbell image overlay |

**Addon weights:** Some machines support addon chips (e.g., +2.5kg, +5kg). These are toggled via `window._xlAddonActive` array and added to `getEffectiveWeight()`.

---

*End of Project Context Export*
