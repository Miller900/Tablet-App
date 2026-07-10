# Deploying v218 — XL Coach

XL Coach ships as a **standalone additive patch file** (`v218-xl-coach.js`). It does
not modify `v217-workout-program.js` — it loads after it and hooks the same `window`
globals, so v217 stays untouched in production.

## Steps

1. Upload the JS to the CDN:

   ```
   manus-upload-file --webdev v218-xl-coach.js
   ```

   Note the hashed filename it returns (e.g. `v218-xl-coach_ab12cd34.js`).

2. Add ONE script tag to the HTML template, directly **after** the
   v217-workout-program script tag (it must be the last script so its
   `showStation` wrapper is outermost):

   ```html
   <script src="https://gympulse.io/manus-storage/v218-xl-coach_<HASH>.js"></script>
   ```

3. Upload the updated HTML (`manus-upload-file --webdev v218-full-html.html`) and
   deploy it to the Shopify page as usual.

## What to verify on a tablet

- Scan in on a machine you've used before → weight + reps jump to your last
  session's opening set, and a coach toast slides up from the bottom:
  "Hey <name>! Last time on <machine> ... I've preset <w>kg × <r> — I got you. 💪"
- Right panel, under Total Volume → "XL COACH" chat card types out last
  session's sets ("Set 1 — 40kg × 10 ...", "last week on Wednesday") and the
  starting suggestion.
- Switch machines via the carousel → the coach re-runs for the new machine
  (per-machine preselect happens once per login; it never overrides a machine
  you've already logged sets on this session).
- Scan in on a machine you've never used → "First time on this machine?
  Set a baseline today" message instead.
- Log out → widget and toast disappear; next member gets their own numbers.

## Console tag

All logging is prefixed `[v218-coach]`. `window._v218Coach` exposes internal
state for debugging on-device.
