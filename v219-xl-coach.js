/* ============================================================
 * XL Fitness Tablet Station — v219 XL COACH
 * ------------------------------------------------------------
 * Standalone additive patch. Load LAST (after all other scripts).
 * Supersedes v218 XL Coach — detects and silences it if present.
 *
 * The coach:
 *  1. LOGIN — fetches the member's history for this machine, finds
 *     their last session, and dials in their opening weight + reps
 *     using the REAL station controls (clicks the weight list item,
 *     taps the +/- rep buttons) so every display, slider and volume
 *     preview updates exactly as if the member did it.
 *  2. GREETS — toast: "Last time you did 3 sets... Set 1 was
 *     40kg × 10 — already dialled in for you. I got you."
 *  3. CHATS — persistent XL COACH widget in the right panel under
 *     Session Total: types out last session set-by-set with the day
 *     it happened, progress trend across recent sessions, and a
 *     PB proximity call-out when today could be a record day.
 *  4. COACHES LIVE — watches sets as they're submitted and reacts:
 *     beat last week's set → hype; matched it → consistency praise;
 *     then automatically pre-dials the NEXT set's weight/reps from
 *     last session ("Set 2 queued: 45kg × 8 — already set ⚡").
 *
 * Conventions: single IIFE, v219- CSS prefix, unique style ID,
 * window._v219* globals, respects _v205SwitchInProgress, never
 * calls renderFeed(), haptics 12-15ms / [10,30,10].
 * ============================================================ */
(function () {
  'use strict';

  if (window._v219XLCoachLoaded) return;
  window._v219XLCoachLoaded = true;

  var TAG = '[v219-coach]';
  var WIDGET_ID = 'v219-coach-widget';
  var STYLE_ID = 'v219-coach-styles';
  var TOAST_ID = 'v219-coach-toast';

  /* ---------------------------------------------------------
   * Internal state
   * --------------------------------------------------------- */
  var coach = {
    lastContact: null,
    lastMachineId: null,
    greeted: {},        // contactId -> true (per login lifetime)
    preselected: {},    // "contactId:machineId" -> true
    historyCache: {},   // "contactId:machineId" -> {at, session, trend}
    setBaseline: {},    // "contactId:machineId" -> live set count already seen
    bubbleTimers: [],
    watchdog: null
  };
  window._v219Coach = coach;

  function log() {
    try { console.log.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {}
  }

  function ck(contactId, machineId) { return contactId + ':' + machineId; }

  /* ---------------------------------------------------------
   * Silence the old v218 coach if it's bundled in another file
   * --------------------------------------------------------- */
  function silenceV218() {
    try {
      var old = window._v218Coach;
      if (old) {
        if (old.widgetInterval) { clearInterval(old.widgetInterval); old.widgetInterval = null; }
        var st = window.state, m = window.MACHINE;
        if (st && st.contactId) old.greetedContact = st.contactId; // block old toast
        if (m && m.id && old.preselected) old.preselected[m.id] = true; // block old preselect
      }
      var ids = ['v218-coach-widget', 'v218-coach-toast', 'v218-coach-styles'];
      for (var i = 0; i < ids.length; i++) {
        var el = document.getElementById(ids[i]);
        if (el) el.remove();
      }
    } catch (e) {}
  }

  /* ---------------------------------------------------------
   * CSS
   * --------------------------------------------------------- */
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = '' +
      '#' + WIDGET_ID + '{' +
        'margin-top:10px;padding:10px 10px 8px;border-radius:var(--radius-sm,14px);' +
        'background:var(--surface-elevated,#1A1F2C);border:1px solid var(--border-glass,rgba(255,255,255,0.08));' +
        'box-shadow:var(--shadow-card,0 4px 24px rgba(0,0,0,0.25));position:relative;overflow:hidden;flex-shrink:0;' +
        'animation:v219-fade-in 0.45s var(--transition-smooth,cubic-bezier(0.4,0,0.2,1)) both;' +
      '}' +
      '#' + WIDGET_ID + ':before{content:"";position:absolute;inset:0 0 auto 0;height:2px;' +
        'background:var(--accent-gradient,linear-gradient(135deg,#2E8FFF,#7AC0FF));opacity:0.8;}' +
      '.v219-coach-head{display:flex;align-items:center;gap:7px;margin-bottom:8px;}' +
      '.v219-coach-avatar{width:24px;height:24px;border-radius:9999px;flex:0 0 auto;' +
        'background:var(--accent-gradient,linear-gradient(135deg,#2E8FFF,#7AC0FF));' +
        'display:flex;align-items:center;justify-content:center;font-size:13px;' +
        'box-shadow:0 0 12px var(--accent-glow,rgba(46,143,255,0.35));}' +
      '.v219-coach-title{font-size:10px;font-weight:800;letter-spacing:0.13em;text-transform:uppercase;' +
        'color:var(--accent-text,#7AC0FF);display:flex;align-items:center;gap:5px;flex:1;min-width:0;}' +
      '.v219-coach-dot{width:5px;height:5px;border-radius:9999px;background:var(--success,#31C46C);' +
        'box-shadow:0 0 7px var(--success,#31C46C);animation:v219-pulse 2.2s ease-in-out infinite;flex:0 0 auto;}' +
      '.v219-coach-body{display:flex;flex-direction:column;gap:5px;max-height:172px;overflow-y:auto;' +
        'scrollbar-width:none;-ms-overflow-style:none;}' +
      '.v219-coach-body::-webkit-scrollbar{display:none;}' +
      '.v219-bubble{max-width:100%;padding:6px 9px;border-radius:11px 11px 11px 4px;' +
        'background:var(--accent-soft,rgba(46,143,255,0.08));border:1px solid var(--border-accent,rgba(46,143,255,0.25));' +
        'font-size:11px;line-height:1.45;color:var(--text-primary,#F8FAFC);' +
        'animation:v219-bubble-in 0.3s var(--transition-spring,cubic-bezier(0.34,1.56,0.64,1)) both;flex-shrink:0;}' +
      '.v219-bubble b{color:var(--accent-text,#7AC0FF);font-weight:700;}' +
      '.v219-set-row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:1px 0;}' +
      '.v219-set-row .v219-set-label{color:var(--text-secondary,#94A3B8);font-size:10px;}' +
      '.v219-set-row .v219-set-val{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;}' +
      '.v219-bubble-cta{background:var(--accent-medium,rgba(46,143,255,0.15));}' +
      '.v219-bubble-live{border-color:rgba(49,196,108,0.4);background:rgba(49,196,108,0.08);}' +
      '.v219-bubble-pb{border-color:rgba(255,184,77,0.45);background:rgba(255,184,77,0.08);}' +
      '.v219-typing{display:inline-flex;gap:3px;padding:7px 9px;border-radius:11px 11px 11px 4px;' +
        'background:var(--accent-soft,rgba(46,143,255,0.08));border:1px solid var(--border-subtle,rgba(255,255,255,0.03));' +
        'align-self:flex-start;flex-shrink:0;}' +
      '.v219-typing span{width:4px;height:4px;border-radius:9999px;background:var(--accent-text,#7AC0FF);' +
        'opacity:0.4;animation:v219-typing-dot 1s infinite;}' +
      '.v219-typing span:nth-child(2){animation-delay:0.15s;}' +
      '.v219-typing span:nth-child(3){animation-delay:0.3s;}' +
      /* login toast */
      '#' + TOAST_ID + '{position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(24px) scale(0.97);' +
        'z-index:99998;display:flex;align-items:center;gap:12px;max-width:560px;width:calc(100% - 48px);' +
        'padding:14px 18px;border-radius:20px;background:rgba(22,24,30,0.97);' +
        'border:1px solid var(--border-accent,rgba(46,143,255,0.25));' +
        'box-shadow:var(--shadow-float,0 20px 60px rgba(0,0,0,0.5)),0 0 30px var(--accent-glow,rgba(46,143,255,0.35));' +
        'backdrop-filter:blur(var(--blur-glass,20px));opacity:0;pointer-events:none;' +
        'transition:opacity 0.3s ease,transform 0.45s var(--transition-spring,cubic-bezier(0.34,1.56,0.64,1));}' +
      '#' + TOAST_ID + '.v219-show{opacity:1;pointer-events:auto;transform:translateX(-50%) translateY(0) scale(1);}' +
      '.v219-toast-avatar{width:44px;height:44px;border-radius:9999px;flex:0 0 auto;font-size:22px;' +
        'background:var(--accent-gradient,linear-gradient(135deg,#2E8FFF,#7AC0FF));' +
        'display:flex;align-items:center;justify-content:center;' +
        'box-shadow:0 0 20px var(--accent-glow,rgba(46,143,255,0.35));}' +
      '.v219-toast-text{flex:1;min-width:0;}' +
      '.v219-toast-name{font-size:10px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;' +
        'color:var(--accent-text,#7AC0FF);margin-bottom:3px;}' +
      '.v219-toast-msg{font-size:13.5px;line-height:1.45;color:var(--text-primary,#F8FAFC);}' +
      '.v219-toast-msg b{color:var(--accent-text,#7AC0FF);}' +
      '.v219-toast-close{flex:0 0 auto;width:30px;height:30px;border-radius:9999px;border:1px solid var(--border-glass,rgba(255,255,255,0.08));' +
        'background:transparent;color:var(--text-secondary,#94A3B8);font-size:14px;line-height:1;cursor:pointer;}' +
      /* preselect flash on the real controls */
      '.v219-dialed{animation:v219-dial-glow 1.4s ease both;}' +
      '@keyframes v219-dial-glow{0%{text-shadow:none;}30%{text-shadow:0 0 22px var(--accent-glow,rgba(46,143,255,0.6));}100%{text-shadow:none;}}' +
      '@keyframes v219-fade-in{from{opacity:0;transform:translateY(10px);}to{opacity:1;transform:translateY(0);}}' +
      '@keyframes v219-bubble-in{from{opacity:0;transform:translateY(8px) scale(0.97);}to{opacity:1;transform:translateY(0) scale(1);}}' +
      '@keyframes v219-pulse{0%,100%{opacity:1;}50%{opacity:0.35;}}' +
      '@keyframes v219-typing-dot{0%,100%{opacity:0.35;transform:translateY(0);}50%{opacity:1;transform:translateY(-2px);}}';
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  /* ---------------------------------------------------------
   * Parsing helpers — defensive against unknown API field names
   * --------------------------------------------------------- */
  function apiBase() { return window.GYMPULSE_API_BASE || 'https://gempulse-3tbrnb64.manus.space'; }

  function firstNum(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (v === null || v === undefined || v === '') continue;
      var n = parseFloat(v);
      if (!isNaN(n)) return n;
    }
    return null;
  }

  function firstDate(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (!v) continue;
      var d = new Date(v);
      if (!isNaN(d.getTime())) return d;
    }
    return null;
  }

  function parseSet(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var weight = firstNum(raw, ['weight', 'xl_weight', 'weightKg', 'weight_kg', 'kg', 'xl_weightkg']);
    var reps = firstNum(raw, ['reps', 'xl_reps', 'repCount', 'rep_count', 'repcount']);
    var date = firstDate(raw, ['date', 'createdOn', 'createdon', 'created_at', 'createdAt', 'timestamp', 'time', 'xl_date', 'loggedAt', 'ts']);
    if (weight === null && reps === null) return null;
    return { weight: weight, reps: reps, date: date };
  }

  function extractRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];
    var keys = ['sets', 'history', 'data', 'results', 'items', 'records'];
    for (var i = 0; i < keys.length; i++) {
      if (Array.isArray(payload[keys[i]])) return payload[keys[i]];
    }
    for (var k in payload) {
      if (payload[k] && typeof payload[k] === 'object') {
        for (var j = 0; j < keys.length; j++) {
          if (Array.isArray(payload[k][keys[j]])) return payload[k][keys[j]];
        }
      }
    }
    return [];
  }

  function dayKey(d) { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

  /* ---------------------------------------------------------
   * History → last session + progress trend
   * --------------------------------------------------------- */
  function groupByDay(sets) {
    var now = new Date();
    var cutoff = now.getTime() - 30 * 60 * 1000; // ignore current-session echo
    var groups = {};
    sets.forEach(function (s) {
      if (!s || !s.date) return;
      if (s.date.getTime() > cutoff) return;
      var k = dayKey(s.date);
      (groups[k] = groups[k] || []).push(s);
    });
    var days = Object.keys(groups).map(function (k) {
      var list = groups[k].slice().sort(function (a, b) { return a.date - b.date; });
      var top = null;
      list.forEach(function (s) { if (s.weight !== null && (top === null || s.weight > top)) top = s.weight; });
      return { key: k, date: list[0].date, sets: list, topWeight: top };
    }).sort(function (a, b) { return a.date - b.date; });
    return days;
  }

  function pickLastSession(days) {
    if (!days.length) return null;
    var todayKey = dayKey(new Date());
    for (var i = days.length - 1; i >= 0; i--) {
      if (days[i].key !== todayKey) return days[i];
    }
    return days[days.length - 1]; // only trained today — use it
  }

  // Progress across up to the last 5 sessions: first top-weight vs latest
  function computeTrend(days) {
    var recent = days.slice(-5).filter(function (d) { return d.topWeight !== null; });
    if (recent.length < 2) return null;
    var from = recent[0], to = recent[recent.length - 1];
    var gain = Math.round((to.topWeight - from.topWeight) * 100) / 100;
    if (gain <= 0) return null;
    var weeks = Math.max(1, Math.round((to.date - from.date) / (7 * 86400000)));
    return { from: from.topWeight, to: to.topWeight, gain: gain, weeks: weeks, sessions: recent.length };
  }

  function fetchCoachData(machine, contactId) {
    var key = ck(contactId, machine.id);
    var cached = coach.historyCache[key];
    if (cached && (Date.now() - cached.at) < 10 * 60 * 1000) return Promise.resolve(cached);
    var dvId = machine.dataverseId || machine.dataverseID || machine.dataverse_id;
    if (!dvId) {
      var miss = { at: Date.now(), session: null, trend: null };
      coach.historyCache[key] = miss;
      return Promise.resolve(miss);
    }
    var url = apiBase() + '/api/station/history/' + encodeURIComponent(contactId) + '/' + encodeURIComponent(dvId);
    return fetch(url)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) {
        var sets = extractRows(json).map(parseSet).filter(Boolean);
        var days = groupByDay(sets);
        var data = { at: Date.now(), session: pickLastSession(days), trend: computeTrend(days) };
        coach.historyCache[key] = data;
        log('history', machine.name || machine.id, '→', data.session ? data.session.sets.length + ' sets, ' + days.length + ' sessions' : 'none');
        return data;
      })
      .catch(function (e) {
        log('history fetch failed', e && e.message);
        var data = { at: Date.now(), session: null, trend: null };
        coach.historyCache[key] = data;
        return data;
      });
  }

  /* ---------------------------------------------------------
   * Formatting
   * --------------------------------------------------------- */
  var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function dayLabel(d) {
    if (!d) return 'last time';
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var diff = Math.round((today - that) / 86400000);
    if (diff <= 0) return 'earlier today';
    if (diff === 1) return 'yesterday';
    if (diff < 7) return 'on ' + DAY_NAMES[d.getDay()];
    if (diff < 14) return 'last week on ' + DAY_NAMES[d.getDay()];
    return Math.floor(diff / 7) + ' weeks ago';
  }

  function fmtW(w) {
    if (w === null || w === undefined) return '—';
    return (Math.round(w * 100) / 100) + 'kg';
  }

  function firstName() {
    var st = window.state || {};
    var tag = st.gamerTag || st.firstName || st.name || '';
    var n = String(tag).split(/\s+/)[0];
    return n || 'champ';
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------------------------------------------------
   * Weight snapping
   * --------------------------------------------------------- */
  function snapWeight(machine, w) {
    if (w === null || w === undefined) return null;
    try {
      if (machine && Array.isArray(machine.weights) && machine.weights.length) {
        var best = null, bd = Infinity;
        machine.weights.forEach(function (cand) {
          var n = parseFloat(cand && cand.value !== undefined ? cand.value : cand);
          if (isNaN(n)) return;
          var d = Math.abs(n - w);
          if (d < bd) { bd = d; best = n; }
        });
        if (best !== null) return best;
      }
      var inc = machine && parseFloat(machine.weightIncrement);
      if (inc && inc > 0) {
        var snapped = Math.round(w / inc) * inc;
        var min = parseFloat(machine.weightMin), max = parseFloat(machine.weightMax);
        if (!isNaN(min)) snapped = Math.max(min, snapped);
        if (!isNaN(max)) snapped = Math.min(max, snapped);
        return Math.round(snapped * 100) / 100;
      }
    } catch (e) {}
    return w;
  }

  /* ---------------------------------------------------------
   * Preselect — drive the REAL station controls
   * --------------------------------------------------------- */
  function flashEl(el) {
    if (!el) return;
    try {
      el.classList.remove('v219-dialed');
      void el.offsetWidth; // restart animation
      el.classList.add('v219-dialed');
    } catch (e) {}
  }

  // Click the matching item in the weight list so the host's own
  // selection logic runs (display, lbs, volume preview, highlight).
  function clickWeightItem(target) {
    try {
      var list = document.getElementById('xlsWeightList');
      if (!list || !list.children.length) return false;
      var best = null, bd = Infinity;
      for (var i = 0; i < list.children.length; i++) {
        var child = list.children[i];
        var n = parseFloat(String(child.textContent || '').replace(/[^\d.]/g, ''));
        if (isNaN(n)) continue;
        var d = Math.abs(n - target);
        if (d < bd) { bd = d; best = child; }
      }
      if (!best) return false;
      best.click();
      try { best.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
      return true;
    } catch (e) { return false; }
  }

  // Tap the host's +/- rep buttons to reach the target — every
  // display, slider fill and volume preview updates natively.
  function dialReps(target) {
    try {
      target = Math.max(1, Math.min(30, Math.round(target)));
      var disp = document.getElementById('xlsRepsDisplay');
      var plus = document.getElementById('xlsRepsPlus');
      var minus = document.getElementById('xlsRepsMinus');
      var cur = disp ? parseInt(disp.textContent, 10) : NaN;
      if (isNaN(cur) || !plus || !minus) {
        if (window.state) window.state.reps = target;
        return false;
      }
      var delta = target - cur;
      var btn = delta > 0 ? plus : minus;
      for (var i = 0; i < Math.abs(delta) && i < 40; i++) btn.click();
      flashEl(disp);
      return true;
    } catch (e) { return false; }
  }

  function currentDisplayedWeight() {
    try {
      var el = document.getElementById('xlsWeightDisplay');
      if (!el) return null;
      var n = parseFloat(String(el.textContent || '').replace(/[^\d.]/g, ''));
      return isNaN(n) ? null : n;
    } catch (e) { return null; }
  }

  function dialWeight(machine, target) {
    var w = snapWeight(machine, target);
    if (w === null || w === undefined) return;
    var freeweight = document.body.classList.contains('xls-freeweight-mode');
    var clicked = !freeweight && clickWeightItem(w);
    // Verify shortly after; fall back to state + updateDisplay if the
    // click path didn't take (plate-loaded / premium stack / dumbbell).
    setTimeout(function () {
      var shown = currentDisplayedWeight();
      if (shown === null || Math.abs(shown - w) > 0.01) {
        try {
          if (window.state) window.state.selectedWeight = w;
          if (typeof window.updateDisplay === 'function') window.updateDisplay();
          if (typeof window.updateStats === 'function') window.updateStats();
        } catch (e) {}
      }
      flashEl(document.getElementById('xlsWeightDisplay'));
    }, clicked ? 350 : 50);
  }

  function dialIn(machine, weight, reps) {
    try {
      if (weight !== null && weight !== undefined) dialWeight(machine, weight);
      if (reps !== null && reps !== undefined) dialReps(reps);
      try {
        document.dispatchEvent(new CustomEvent('v219-coach-preselect', {
          detail: { machineId: machine.id, weight: weight, reps: reps }
        }));
      } catch (e) {}
      log('dialled in', fmtW(weight), 'x', reps, 'on', machine.name || machine.id);
    } catch (e) {
      log('dialIn failed', e && e.message);
    }
  }

  /* ---------------------------------------------------------
   * PB awareness (reads the host's Personal Best panel)
   * --------------------------------------------------------- */
  function readPbWeight() {
    try {
      var el = document.getElementById('xlsPbWeight');
      if (!el) return null;
      var n = parseFloat(String(el.textContent || '').replace(/[^\d.]/g, ''));
      return (isNaN(n) || n <= 0) ? null : n;
    } catch (e) { return null; }
  }

  /* ---------------------------------------------------------
   * Login toast
   * --------------------------------------------------------- */
  function showToast(html) {
    try {
      var old = document.getElementById(TOAST_ID);
      if (old) old.remove();
      var toast = document.createElement('div');
      toast.id = TOAST_ID;
      toast.innerHTML =
        '<div class="v219-toast-avatar">⚡</div>' +
        '<div class="v219-toast-text">' +
          '<div class="v219-toast-name">XL Coach</div>' +
          '<div class="v219-toast-msg">' + html + '</div>' +
        '</div>' +
        '<button class="v219-toast-close" aria-label="Dismiss">✕</button>';
      document.body.appendChild(toast);
      var dismiss = function () {
        toast.classList.remove('v219-show');
        setTimeout(function () { try { toast.remove(); } catch (e) {} }, 350);
      };
      toast.querySelector('.v219-toast-close').addEventListener('click', function () {
        try { navigator.vibrate && navigator.vibrate(15); } catch (e) {}
        dismiss();
      });
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { toast.classList.add('v219-show'); });
      });
      try { navigator.vibrate && navigator.vibrate([10, 30, 10]); } catch (e) {}
      setTimeout(dismiss, 9000);
    } catch (e) {
      log('toast failed', e && e.message);
    }
  }

  /* ---------------------------------------------------------
   * Widget — lives under Session Total in the right panel
   * --------------------------------------------------------- */
  function ensureWidget() {
    var existing = document.getElementById(WIDGET_ID);
    if (existing && existing.isConnected) return existing;

    var panel = document.querySelector('.xls-panel-right');
    if (!panel) return null;

    var widget = document.createElement('div');
    widget.id = WIDGET_ID;
    widget.innerHTML =
      '<div class="v219-coach-head">' +
        '<div class="v219-coach-avatar">⚡</div>' +
        '<div class="v219-coach-title">XL Coach<span class="v219-coach-dot"></span></div>' +
      '</div>' +
      '<div class="v219-coach-body"></div>';

    // Directly under the Session Total volume cluster
    var anchor = panel.querySelector('.xls-mini-stats') || panel.querySelector('.xls-session-total');
    if (anchor && anchor.parentElement === panel) {
      panel.insertBefore(widget, anchor.nextSibling);
    } else {
      panel.appendChild(widget);
    }
    return widget;
  }

  function clearBubbleTimers() {
    coach.bubbleTimers.forEach(function (t) { clearTimeout(t); });
    coach.bubbleTimers = [];
  }

  function makeBubble(spec) {
    var b = document.createElement('div');
    b.className = 'v219-bubble' + (spec.cls ? ' ' + spec.cls : '');
    b.innerHTML = spec.html;
    return b;
  }

  function trimBubbles(body) {
    while (body.children.length > 10) body.removeChild(body.firstChild);
  }

  // Type bubbles out sequentially with a 3-dot indicator between them
  function typeBubbles(body, specs) {
    clearBubbleTimers();
    body.innerHTML = '';
    var delay = 150;
    specs.forEach(function (spec, idx) {
      coach.bubbleTimers.push(setTimeout(function () {
        var typing = body.querySelector('.v219-typing');
        if (typing) typing.remove();
        body.appendChild(makeBubble(spec));
        trimBubbles(body);
        body.scrollTop = body.scrollHeight;
        try { if (idx === specs.length - 1) navigator.vibrate && navigator.vibrate(12); } catch (e) {}
        if (idx < specs.length - 1) {
          var t = document.createElement('div');
          t.className = 'v219-typing';
          t.innerHTML = '<span></span><span></span><span></span>';
          body.appendChild(t);
          body.scrollTop = body.scrollHeight;
        }
      }, delay));
      delay += 620;
    });
  }

  // Append a live bubble (set reactions) after the intro sequence
  function addLiveBubble(html, cls) {
    var widget = ensureWidget();
    if (!widget) return;
    var body = widget.querySelector('.v219-coach-body');
    if (!body) return;
    var typing = document.createElement('div');
    typing.className = 'v219-typing';
    typing.innerHTML = '<span></span><span></span><span></span>';
    body.appendChild(typing);
    body.scrollTop = body.scrollHeight;
    coach.bubbleTimers.push(setTimeout(function () {
      try { typing.remove(); } catch (e) {}
      body.appendChild(makeBubble({ html: html, cls: cls }));
      trimBubbles(body);
      body.scrollTop = body.scrollHeight;
      try { navigator.vibrate && navigator.vibrate([10, 30, 10]); } catch (e) {}
    }, 550));
  }

  function buildIntroBubbles(machine, data, preset) {
    var name = esc(firstName());
    var machineName = esc(machine.name || 'this machine');
    var session = data.session;

    if (!session || !session.sets.length) {
      return [
        { html: 'Hey <b>' + name + '</b>! First time on <b>' + machineName + '</b>?' },
        { html: 'Set a baseline today — I’ll remember every set and have your numbers dialled in next time. 💪', cls: 'v219-bubble-cta' }
      ];
    }

    var when = dayLabel(session.date);
    var shown = session.sets.slice(0, 4);
    var rows = shown.map(function (s, i) {
      return '<div class="v219-set-row">' +
        '<span class="v219-set-label">Set ' + (i + 1) + '</span>' +
        '<span class="v219-set-val">' + fmtW(s.weight) +
        (s.reps !== null ? ' × ' + Math.round(s.reps) : '') + '</span>' +
      '</div>';
    }).join('');
    if (session.sets.length > shown.length) {
      rows += '<div class="v219-set-row"><span class="v219-set-label">+' + (session.sets.length - shown.length) + ' more sets</span></div>';
    }

    var bubbles = [
      { html: 'Hey <b>' + name + '</b>! Last time on <b>' + machineName + '</b> — <b>' + esc(when) + '</b> — you did:' },
      { html: rows }
    ];

    if (data.trend) {
      bubbles.push({
        html: '📈 You’ve gone <b>' + fmtW(data.trend.from) + ' → ' + fmtW(data.trend.to) + '</b> in ' +
          data.trend.weeks + ' week' + (data.trend.weeks > 1 ? 's' : '') + '. That’s real progress.'
      });
    }

    if (preset) {
      bubbles.push({
        html: 'Start at <b>' + fmtW(preset.weight) + '</b>' + (preset.reps ? ' × <b>' + preset.reps + '</b>' : '') +
          ' — weight and reps are <b>already set</b>. I got you. 💪',
        cls: 'v219-bubble-cta'
      });

      var pb = readPbWeight();
      if (pb !== null && preset.weight !== null) {
        var gap = Math.round((pb - preset.weight) * 100) / 100;
        if (gap <= 0) {
          bubbles.push({ html: '🏆 You’re opening <b>at your PB weight</b>. Legend behaviour.', cls: 'v219-bubble-pb' });
        } else if (gap <= 5) {
          bubbles.push({ html: '🏆 Only <b>' + fmtW(gap) + '</b> off your PB (' + fmtW(pb) + '). Today could be the day.', cls: 'v219-bubble-pb' });
        }
      }

      var allReps = session.sets.map(function (s) { return s.reps; }).filter(function (r) { return r !== null; });
      if (allReps.length >= 2 && Math.min.apply(null, allReps) >= 10) {
        var inc = parseFloat(machine.weightIncrement) || 2.5;
        bubbles.push({ html: 'You hit <b>10+ reps every set</b> ' + esc(when) + '. Feeling strong? Bump it +' + inc + 'kg. 🔥' });
      }
    } else {
      bubbles.push({ html: 'Warm up well — let’s beat those numbers today. 💪', cls: 'v219-bubble-cta' });
    }
    return bubbles;
  }

  function renderWidget(machine, contactId, data, preset) {
    var widget = ensureWidget();
    if (!widget) return false;
    var key = ck(contactId, machine.id) + ':' + (data.session && data.session.date ? data.session.date.getTime() : 'none');
    if (widget.getAttribute('data-v219-key') === key) return true;
    widget.setAttribute('data-v219-key', key);
    var body = widget.querySelector('.v219-coach-body');
    if (body) typeBubbles(body, buildIntroBubbles(machine, data, preset));
    return true;
  }

  /* ---------------------------------------------------------
   * Live set coaching — react as sets are submitted
   * --------------------------------------------------------- */
  function matchesMachine(rawSet, machine) {
    if (!rawSet) return false;
    var dvId = machine.dataverseId || machine.dataverseID;
    if (dvId && (rawSet.machineGuid === dvId || rawSet.machineId === dvId)) return true;
    var mName = machine.name;
    if (mName && (rawSet.machine === mName || rawSet.machineName === mName)) return true;
    // FIX D can rewrite set.machine to the exercise name — accept a very
    // recent timestamp as "submitted just now on this tablet".
    var p = parseSet(rawSet);
    if (p && p.date && (Date.now() - p.date.getTime()) < 20000) return true;
    return false;
  }

  function machineSets(machine) {
    var st = window.state;
    if (!st || !Array.isArray(st.sets)) return [];
    return st.sets.filter(function (s) { return matchesMachine(s, machine); });
  }

  function reactionFor(idx, todaySet, lastSet, lastSession) {
    var n = idx + 1;
    if (!lastSet) {
      if (lastSession && idx >= lastSession.sets.length) {
        return { html: '🚀 Set ' + n + ' — that’s <b>one more set</b> than last time. Extra credit.', cls: 'v219-bubble-live' };
      }
      return { html: '✅ Set ' + n + ' logged. Keep the rhythm.', cls: 'v219-bubble-live' };
    }
    var dW = (todaySet.weight !== null && lastSet.weight !== null) ? todaySet.weight - lastSet.weight : null;
    var dR = (todaySet.reps !== null && lastSet.reps !== null) ? todaySet.reps - lastSet.reps : null;
    if (dW !== null && dW > 0) {
      return { html: '🔥 Set ' + n + ': <b>+' + fmtW(dW) + '</b> on last time. That’s how PRs happen.', cls: 'v219-bubble-live' };
    }
    if (dW !== null && dW === 0 && dR !== null && dR > 0) {
      return { html: '💪 Set ' + n + ': same weight, <b>+' + Math.round(dR) + ' rep' + (dR > 1 ? 's' : '') + '</b>. Progress.', cls: 'v219-bubble-live' };
    }
    if (dW !== null && dW === 0 && dR !== null && dR === 0) {
      return { html: '✅ Set ' + n + ': matched last session exactly. Consistency builds strength.', cls: 'v219-bubble-live' };
    }
    return { html: '👊 Set ' + n + ' logged. Volume in the bank — listen to your body.', cls: 'v219-bubble-live' };
  }

  function checkLiveSets(machine, contactId) {
    try {
      var key = ck(contactId, machine.id);
      var sets = machineSets(machine);
      var baseline = coach.setBaseline[key];
      if (baseline === undefined) {
        coach.setBaseline[key] = sets.length;
        return;
      }
      if (sets.length <= baseline) {
        if (sets.length < baseline) coach.setBaseline[key] = sets.length; // deletes
        return;
      }
      // A bulk server refresh can add many at once — only narrate a real +1
      var burst = sets.length - baseline;
      coach.setBaseline[key] = sets.length;
      if (burst > 2) return;

      var idx = sets.length - 1;
      var today = parseSet(sets[idx]) || { weight: null, reps: null };
      var cached = coach.historyCache[key];
      var session = cached && cached.session;
      var lastSet = session && session.sets[idx] ? session.sets[idx] : null;

      var reaction = reactionFor(idx, today, lastSet, session);
      addLiveBubble(reaction.html, reaction.cls);

      // Queue up the NEXT set from last session — the coach dials it in
      var next = session && session.sets[idx + 1];
      if (next && (next.weight !== null || next.reps !== null)) {
        coach.bubbleTimers.push(setTimeout(function () {
          if (window._v205SwitchInProgress) return;
          var m = window.MACHINE;
          if (!m || m.id !== machine.id) return;
          dialIn(machine, next.weight, next.reps);
          addLiveBubble('⚡ Set ' + (idx + 2) + ' queued: <b>' + fmtW(snapWeight(machine, next.weight)) +
            (next.reps !== null ? ' × ' + Math.round(next.reps) : '') + '</b> — already set for you.', 'v219-bubble-cta');
        }, 1600));
      }
    } catch (e) {}
  }

  /* ---------------------------------------------------------
   * Orchestration
   * --------------------------------------------------------- */
  function runCoach(reason) {
    try {
      if (window._v205SwitchInProgress) {
        setTimeout(function () { runCoach(reason); }, 500);
        return;
      }
      var st = window.state;
      var machine = window.MACHINE;
      if (!st || !st.contactId || !machine || !machine.id) return;

      injectStyles();
      var contactId = st.contactId;
      var machineId = machine.id;
      var key = ck(contactId, machineId);

      fetchCoachData(machine, contactId).then(function (data) {
        if (!window.state || window.state.contactId !== contactId) return;
        if (!window.MACHINE || window.MACHINE.id !== machineId) return;
        if (window._v205SwitchInProgress) return;

        var preset = null;
        if (data.session && data.session.sets.length) {
          var first = data.session.sets[0];
          preset = {
            weight: snapWeight(machine, first.weight),
            reps: first.reps !== null ? Math.max(1, Math.round(first.reps)) : null
          };
        }

        // 1) Dial in weight + reps via the real controls (once per
        //    member per machine; never over sets already logged here)
        if (preset && !coach.preselected[key] && !machineSets(machine).length) {
          coach.preselected[key] = true;
          dialIn(machine, preset.weight, preset.reps);
        }

        // 2) One-time greeting toast per member
        if (!coach.greeted[contactId]) {
          coach.greeted[contactId] = true;
          if (data.session && preset) {
            showToast('Hey <b>' + esc(firstName()) + '</b>! Last time on <b>' + esc(machine.name || 'this machine') +
              '</b> ' + esc(dayLabel(data.session.date)) + ' you did <b>' + data.session.sets.length +
              ' sets</b>. Set 1 was <b>' + fmtW(preset.weight) +
              (preset.reps ? ' × ' + preset.reps : '') + '</b> — already dialled in for you. I got you. 💪');
          } else {
            showToast('Hey <b>' + esc(firstName()) + '</b>! First session on <b>' +
              esc(machine.name || 'this machine') + '</b> — set your baseline and I’ll have your numbers ready next time. 💪');
          }
        }

        // 3) Chat widget under Session Total
        renderWidget(machine, contactId, data, preset);

        // 4) Arm live coaching baseline
        if (coach.setBaseline[key] === undefined) {
          coach.setBaseline[key] = machineSets(machine).length;
        }
      });
    } catch (e) {
      log('runCoach error', e && e.message);
    }
  }

  function teardown() {
    clearBubbleTimers();
    coach.lastContact = null;
    coach.lastMachineId = null;
    coach.greeted = {};
    coach.preselected = {};
    coach.historyCache = {};
    coach.setBaseline = {};
    var w = document.getElementById(WIDGET_ID);
    if (w) { try { w.remove(); } catch (e) {} }
    var t = document.getElementById(TOAST_ID);
    if (t) { try { t.remove(); } catch (e) {} }
  }

  // Wrap showStation — this file loads last, so this is the outermost wrap
  function wrapShowStation() {
    var orig = window.showStation;
    if (typeof orig !== 'function' || orig._v219Wrapped) return false;
    var wrapped = function () {
      var result = orig.apply(this, arguments);
      setTimeout(function () { runCoach('showStation'); }, 900);
      return result;
    };
    wrapped._v219Wrapped = true;
    window.showStation = wrapped;
    log('showStation wrapped');
    return true;
  }

  // Watchdog: login/logout, partner + carousel switches, widget
  // resurrection after host re-renders, live set reactions.
  function startWatchdog() {
    if (coach.watchdog) return;
    coach.watchdog = setInterval(function () {
      try {
        silenceV218();

        var st = window.state;
        var machine = window.MACHINE;
        var loggedIn = !!(st && st.contactId && machine && machine.id);

        if (!loggedIn) {
          if (coach.lastContact) { log('session ended — teardown'); teardown(); }
          return;
        }
        if (window._v205SwitchInProgress) return;

        var contactChanged = coach.lastContact !== st.contactId;   // login OR partner switch
        var machineChanged = coach.lastMachineId !== machine.id;   // carousel switch
        coach.lastContact = st.contactId;
        coach.lastMachineId = machine.id;

        if (contactChanged || machineChanged) {
          runCoach(contactChanged ? 'member' : 'machine-switch');
          return;
        }

        // Host re-render wiped the widget? Restore it from cache.
        if (!document.getElementById(WIDGET_ID)) {
          var cached = coach.historyCache[ck(st.contactId, machine.id)];
          if (cached) {
            var preset = null;
            if (cached.session && cached.session.sets.length) {
              var first = cached.session.sets[0];
              preset = {
                weight: snapWeight(machine, first.weight),
                reps: first.reps !== null ? Math.round(first.reps) : null
              };
            }
            renderWidget(machine, st.contactId, cached, preset);
          } else {
            runCoach('widget-restore');
          }
          return;
        }

        // Live coaching: react to newly submitted sets
        checkLiveSets(machine, st.contactId);
      } catch (e) {}
    }, 1000);
  }

  /* ---------------------------------------------------------
   * Boot
   * --------------------------------------------------------- */
  function boot() {
    injectStyles();
    silenceV218();
    if (!wrapShowStation()) {
      var tries = 0;
      var iv = setInterval(function () {
        if (wrapShowStation() || ++tries > 60) clearInterval(iv);
      }, 500);
    }
    startWatchdog();
    setTimeout(function () { runCoach('boot'); }, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  console.log(TAG + ' XL Coach v219 on the floor — dialled in and watching every set ⚡');
})();
