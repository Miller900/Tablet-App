/* ============================================================
 * XL Fitness Tablet Station — v218 XL COACH
 * ------------------------------------------------------------
 * Standalone additive patch. Load AFTER v217-workout-program.js.
 *
 * What it does:
 *  1. When a member logs in on a machine (or switches to one via
 *     the carousel), fetches their history for that machine and
 *     finds their most recent previous session on it.
 *  2. Pre-selects the weight + reps they started with last time
 *     (snapped to the machine's valid weight steps).
 *  3. Shows a one-time coach greeting toast: "Hey! Last time you
 *     did this... your weight and reps are preselected — I got you."
 *  4. Injects a persistent "XL COACH" chat widget in the right
 *     stats panel (under Total Volume) that types out last
 *     session's sets and today's starting suggestion.
 *
 * Conventions honoured:
 *  - Single IIFE, no bare globals (exposed under window._v218*)
 *  - CSS injected once via a uniquely-ID'd <style>
 *  - Never mutates host app files; wraps via window functions only
 *  - Respects window._v205SwitchInProgress before DOM work
 *  - Never calls renderFeed() directly
 *  - Haptics: navigator.vibrate 12-15ms taps, [10,30,10] success
 * ============================================================ */
(function () {
  'use strict';

  if (window._v218XLCoachLoaded) return;
  window._v218XLCoachLoaded = true;

  var TAG = '[v218-coach]';
  var WIDGET_ID = 'v218-coach-widget';
  var STYLE_ID = 'v218-coach-styles';
  var TOAST_ID = 'v218-coach-toast';

  /* ---------------------------------------------------------
   * Internal state
   * --------------------------------------------------------- */
  var coach = {
    contactId: null,          // contact we last ran for (null = logged out)
    greetedContact: null,     // contact that already got the login toast
    preselected: {},          // machineId -> true (once per machine per login)
    historyCache: {},         // machineId -> { at:ms, session:{...}|null }
    lastMachineId: null,      // to detect carousel switches
    renderedFor: null,        // machineId the widget bubbles currently show
    bubbleTimers: [],         // pending typing-animation timers
    widgetInterval: null
  };
  window._v218Coach = coach; // debugging hook

  function log() {
    try { console.log.apply(console, [TAG].concat([].slice.call(arguments))); } catch (e) {}
  }

  /* ---------------------------------------------------------
   * CSS
   * --------------------------------------------------------- */
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = '' +
      /* ---- widget card ---- */
      '#' + WIDGET_ID + '{' +
        'margin-top:12px;padding:12px 12px 10px;border-radius:var(--radius-sm,14px);' +
        'background:var(--surface-elevated,#1A1F2C);border:1px solid var(--border-glass,rgba(255,255,255,0.08));' +
        'box-shadow:var(--shadow-card,0 4px 24px rgba(0,0,0,0.25));position:relative;overflow:hidden;' +
        'animation:v218-fade-in 0.45s var(--transition-smooth,cubic-bezier(0.4,0,0.2,1)) both;' +
      '}' +
      '#' + WIDGET_ID + ':before{content:"";position:absolute;inset:0 0 auto 0;height:2px;' +
        'background:var(--accent-gradient,linear-gradient(135deg,#2E8FFF,#7AC0FF));opacity:0.8;}' +
      '.v218-coach-head{display:flex;align-items:center;gap:8px;margin-bottom:10px;}' +
      '.v218-coach-avatar{width:26px;height:26px;border-radius:9999px;flex:0 0 auto;' +
        'background:var(--accent-gradient,linear-gradient(135deg,#2E8FFF,#7AC0FF));' +
        'display:flex;align-items:center;justify-content:center;font-size:14px;' +
        'box-shadow:0 0 14px var(--accent-glow,rgba(46,143,255,0.35));}' +
      '.v218-coach-title{font-size:11px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;' +
        'color:var(--accent-text,#7AC0FF);display:flex;align-items:center;gap:6px;}' +
      '.v218-coach-dot{width:6px;height:6px;border-radius:9999px;background:var(--success,#31C46C);' +
        'box-shadow:0 0 8px var(--success,#31C46C);animation:v218-pulse 2.2s ease-in-out infinite;}' +
      /* ---- chat bubbles ---- */
      '.v218-coach-body{display:flex;flex-direction:column;gap:6px;}' +
      '.v218-bubble{max-width:100%;padding:7px 10px;border-radius:12px 12px 12px 4px;' +
        'background:var(--accent-soft,rgba(46,143,255,0.08));border:1px solid var(--border-accent,rgba(46,143,255,0.25));' +
        'font-size:11.5px;line-height:1.45;color:var(--text-primary,#F8FAFC);' +
        'animation:v218-bubble-in 0.3s var(--transition-spring,cubic-bezier(0.34,1.56,0.64,1)) both;}' +
      '.v218-bubble b{color:var(--accent-text,#7AC0FF);font-weight:700;}' +
      '.v218-bubble-sets{padding:7px 10px;}' +
      '.v218-set-row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:2px 0;}' +
      '.v218-set-row .v218-set-label{color:var(--text-secondary,#94A3B8);font-size:10.5px;}' +
      '.v218-set-row .v218-set-val{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;}' +
      '.v218-bubble-cta{background:var(--accent-medium,rgba(46,143,255,0.15));}' +
      /* ---- typing indicator ---- */
      '.v218-typing{display:inline-flex;gap:3px;padding:8px 10px;border-radius:12px 12px 12px 4px;' +
        'background:var(--accent-soft,rgba(46,143,255,0.08));border:1px solid var(--border-subtle,rgba(255,255,255,0.03));' +
        'align-self:flex-start;}' +
      '.v218-typing span{width:5px;height:5px;border-radius:9999px;background:var(--accent-text,#7AC0FF);' +
        'opacity:0.4;animation:v218-typing-dot 1s infinite;}' +
      '.v218-typing span:nth-child(2){animation-delay:0.15s;}' +
      '.v218-typing span:nth-child(3){animation-delay:0.3s;}' +
      /* ---- login toast ---- */
      '#' + TOAST_ID + '{position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(24px) scale(0.97);' +
        'z-index:99998;display:flex;align-items:center;gap:12px;max-width:560px;width:calc(100% - 48px);' +
        'padding:14px 18px;border-radius:20px;background:rgba(22,24,30,0.97);' +
        'border:1px solid var(--border-accent,rgba(46,143,255,0.25));' +
        'box-shadow:var(--shadow-float,0 20px 60px rgba(0,0,0,0.5)),0 0 30px var(--accent-glow,rgba(46,143,255,0.35));' +
        'backdrop-filter:blur(var(--blur-glass,20px));opacity:0;pointer-events:none;' +
        'transition:opacity 0.3s ease,transform 0.45s var(--transition-spring,cubic-bezier(0.34,1.56,0.64,1));}' +
      '#' + TOAST_ID + '.v218-show{opacity:1;pointer-events:auto;transform:translateX(-50%) translateY(0) scale(1);}' +
      '.v218-toast-avatar{width:44px;height:44px;border-radius:9999px;flex:0 0 auto;font-size:22px;' +
        'background:var(--accent-gradient,linear-gradient(135deg,#2E8FFF,#7AC0FF));' +
        'display:flex;align-items:center;justify-content:center;' +
        'box-shadow:0 0 20px var(--accent-glow,rgba(46,143,255,0.35));}' +
      '.v218-toast-text{flex:1;min-width:0;}' +
      '.v218-toast-name{font-size:10px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;' +
        'color:var(--accent-text,#7AC0FF);margin-bottom:3px;}' +
      '.v218-toast-msg{font-size:13.5px;line-height:1.45;color:var(--text-primary,#F8FAFC);}' +
      '.v218-toast-msg b{color:var(--accent-text,#7AC0FF);}' +
      '.v218-toast-close{flex:0 0 auto;width:30px;height:30px;border-radius:9999px;border:1px solid var(--border-glass,rgba(255,255,255,0.08));' +
        'background:transparent;color:var(--text-secondary,#94A3B8);font-size:14px;line-height:1;cursor:pointer;}' +
      /* ---- keyframes ---- */
      '@keyframes v218-fade-in{from{opacity:0;transform:translateY(10px);}to{opacity:1;transform:translateY(0);}}' +
      '@keyframes v218-bubble-in{from{opacity:0;transform:translateY(8px) scale(0.97);}to{opacity:1;transform:translateY(0) scale(1);}}' +
      '@keyframes v218-pulse{0%,100%{opacity:1;}50%{opacity:0.35;}}' +
      '@keyframes v218-typing-dot{0%,100%{opacity:0.35;transform:translateY(0);}50%{opacity:1;transform:translateY(-2px);}}';
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  /* ---------------------------------------------------------
   * Data helpers — defensive against unknown API field names
   * --------------------------------------------------------- */
  function apiBase() {
    return window.GYMPULSE_API_BASE || '';
  }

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

  // Normalise one raw history record to {weight, reps, date, exercise}
  function parseSet(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var weight = firstNum(raw, ['weight', 'xl_weight', 'weightKg', 'weight_kg', 'kg', 'xl_weightkg']);
    var reps = firstNum(raw, ['reps', 'xl_reps', 'repCount', 'rep_count', 'repcount']);
    var date = firstDate(raw, ['date', 'createdOn', 'createdon', 'created_at', 'createdAt', 'timestamp', 'time', 'xl_date', 'loggedAt']);
    if (weight === null && reps === null) return null;
    return {
      weight: weight,
      reps: reps,
      date: date,
      exercise: raw.exercise || raw.exerciseName || raw.xl_exercise || null
    };
  }

  // Accept any of: [...], {sets:[...]}, {history:[...]}, {data:[...]}, {results:[...]}
  function extractRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];
    var keys = ['sets', 'history', 'data', 'results', 'items', 'records'];
    for (var i = 0; i < keys.length; i++) {
      if (Array.isArray(payload[keys[i]])) return payload[keys[i]];
    }
    // single level of nesting, e.g. {history:{sets:[...]}}
    for (var k in payload) {
      if (payload[k] && typeof payload[k] === 'object') {
        for (var j = 0; j < keys.length; j++) {
          if (Array.isArray(payload[k][keys[j]])) return payload[k][keys[j]];
        }
      }
    }
    return [];
  }

  function dayKey(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  // From a flat list of sets, pick the most recent PREVIOUS session:
  // group by calendar day, prefer the latest day before today; if the
  // member has only ever trained today, use today's earlier sets.
  function pickLastSession(sets) {
    var dated = sets.filter(function (s) { return s && s.date; });
    if (!dated.length) {
      // No usable dates — treat the whole list as one session (last 6 sets)
      var tail = sets.slice(-6);
      return tail.length ? { date: null, sets: tail } : null;
    }
    var now = new Date();
    var cutoff = now.getTime() - 30 * 60 * 1000; // ignore sets from the last 30min (current session echo)
    var groups = {};
    dated.forEach(function (s) {
      if (s.date.getTime() > cutoff) return;
      var k = dayKey(s.date);
      (groups[k] = groups[k] || []).push(s);
    });
    var keys = Object.keys(groups);
    if (!keys.length) return null;
    var todayKey = dayKey(now);
    var best = null;
    keys.forEach(function (k) {
      var t = groups[k][0].date.getTime();
      var isToday = (k === todayKey);
      if (!best) { best = { key: k, t: t, isToday: isToday }; return; }
      // prefer non-today days; among same kind prefer latest
      if (best.isToday && !isToday) { best = { key: k, t: t, isToday: isToday }; return; }
      if (best.isToday === isToday && t > best.t) { best = { key: k, t: t, isToday: isToday }; }
    });
    var sessionSets = groups[best.key].slice().sort(function (a, b) { return a.date - b.date; });
    return { date: sessionSets[0].date, sets: sessionSets };
  }

  function fetchLastSession(machine, contactId) {
    var mid = machine && machine.id;
    var dvId = machine && (machine.dataverseId || machine.dataverseID || machine.dataverse_id);
    if (!mid || !dvId || !contactId) return Promise.resolve(null);
    var cached = coach.historyCache[mid];
    if (cached && (Date.now() - cached.at) < 10 * 60 * 1000) {
      return Promise.resolve(cached.session);
    }
    var url = apiBase() + '/api/station/history/' + encodeURIComponent(contactId) + '/' + encodeURIComponent(dvId);
    return fetch(url)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) {
        var sets = extractRows(json).map(parseSet).filter(Boolean);
        var session = pickLastSession(sets);
        coach.historyCache[mid] = { at: Date.now(), session: session };
        log('history for', machine.name || mid, '→', session ? session.sets.length + ' sets' : 'none');
        return session;
      })
      .catch(function (e) {
        log('history fetch failed', e && e.message);
        coach.historyCache[mid] = { at: Date.now(), session: null };
        return null;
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
    var weeks = Math.floor(diff / 7);
    return weeks + ' weeks ago';
  }

  function fmtWeight(w) {
    if (w === null || w === undefined) return '—';
    return (Math.round(w * 100) / 100) + 'kg';
  }

  function firstName() {
    var st = window.state || {};
    var tag = st.gamerTag || st.firstName || st.name || '';
    return String(tag).split(/\s+/)[0] || 'champ';
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------------------------------------------------
   * Weight snapping + preselect
   * --------------------------------------------------------- */
  function snapWeight(machine, w) {
    if (w === null || w === undefined) return null;
    try {
      if (machine && Array.isArray(machine.weights) && machine.weights.length) {
        var best = machine.weights[0], bd = Infinity;
        machine.weights.forEach(function (cand) {
          var n = parseFloat(cand && cand.value !== undefined ? cand.value : cand);
          if (isNaN(n)) return;
          var d = Math.abs(n - w);
          if (d < bd) { bd = d; best = n; }
        });
        return best;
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

  // Member already worked on this machine this session → don't override
  function hasSetsThisSession(machine) {
    try {
      var st = window.state;
      if (!st || !Array.isArray(st.sets) || !st.sets.length) return false;
      var dvId = machine.dataverseId || machine.dataverseID;
      var name = machine.name;
      return st.sets.some(function (s) {
        if (!s) return false;
        if (dvId && (s.machineGuid === dvId || s.machineId === dvId)) return true;
        if (name && s.machine === name) return true;
        return false;
      });
    } catch (e) { return false; }
  }

  function applyPreselect(machine, weight, reps) {
    var st = window.state;
    if (!st) return false;
    try {
      var w = snapWeight(machine, weight);
      if (w !== null && w !== undefined) st.selectedWeight = w;
      if (reps !== null && reps !== undefined) st.reps = Math.max(1, Math.round(reps));

      if (typeof window.updateDisplay === 'function') { try { window.updateDisplay(); } catch (e1) {} }
      if (typeof window.updateStats === 'function') { try { window.updateStats(); } catch (e2) {} }

      // Best-effort: sync a reps slider/display if one exists in the DOM
      try {
        var repEls = document.querySelectorAll('input[type="range"]');
        for (var i = 0; i < repEls.length; i++) {
          var el = repEls[i];
          var idc = ((el.id || '') + ' ' + (el.className || '')).toLowerCase();
          if (idc.indexOf('rep') !== -1 && st.reps !== undefined) {
            el.value = st.reps;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            break;
          }
        }
      } catch (e3) {}

      try {
        document.dispatchEvent(new CustomEvent('v218-coach-preselect', {
          detail: { machineId: machine.id, weight: w, reps: st.reps }
        }));
      } catch (e4) {}

      log('preselected', fmtWeight(w), 'x', st.reps, 'on', machine.name || machine.id);
      return true;
    } catch (e) {
      log('preselect failed', e && e.message);
      return false;
    }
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
        '<div class="v218-toast-avatar">⚡</div>' +
        '<div class="v218-toast-text">' +
          '<div class="v218-toast-name">XL Coach</div>' +
          '<div class="v218-toast-msg">' + html + '</div>' +
        '</div>' +
        '<button class="v218-toast-close" aria-label="Dismiss">✕</button>';
      document.body.appendChild(toast);

      var dismiss = function () {
        toast.classList.remove('v218-show');
        setTimeout(function () { try { toast.remove(); } catch (e) {} }, 350);
      };
      toast.querySelector('.v218-toast-close').addEventListener('click', function () {
        try { navigator.vibrate && navigator.vibrate(15); } catch (e) {}
        dismiss();
      });
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { toast.classList.add('v218-show'); });
      });
      try { navigator.vibrate && navigator.vibrate([10, 30, 10]); } catch (e) {}
      setTimeout(dismiss, 9000);
    } catch (e) {
      log('toast failed', e && e.message);
    }
  }

  /* ---------------------------------------------------------
   * Right-panel chat widget
   * --------------------------------------------------------- */
  // Find the "Total Volume" stat so the widget sits directly under it.
  function findVolumeAnchor() {
    try {
      var els = document.querySelectorAll('div,section,span,p,h1,h2,h3,h4');
      var match = null;
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        var t = el.textContent;
        if (t && t.length < 120 && /total\s*volume/i.test(t)) match = el; // deepest match wins
      }
      if (!match) return null;
      // climb out of single-child wrappers so we insert between siblings
      var node = match;
      while (node.parentElement && node.parentElement !== document.body &&
             node.parentElement.children.length === 1) {
        node = node.parentElement;
      }
      return node;
    } catch (e) { return null; }
  }

  // Fallback: last column of the main 3-column grid
  function findRightPanel() {
    try {
      var divs = document.body.children.length ? document.querySelectorAll('body *') : [];
      for (var i = 0; i < divs.length; i++) {
        var el = divs[i];
        if (el.children.length < 2 || el.children.length > 6) continue;
        var cs = window.getComputedStyle(el);
        if (cs.display === 'grid' && /px.+1fr.+px/.test(cs.gridTemplateColumns || '')) {
          return el.children[el.children.length - 1];
        }
      }
    } catch (e) {}
    return null;
  }

  function ensureWidget() {
    var existing = document.getElementById(WIDGET_ID);
    if (existing && existing.isConnected) return existing;

    var widget = document.createElement('div');
    widget.id = WIDGET_ID;
    widget.innerHTML =
      '<div class="v218-coach-head">' +
        '<div class="v218-coach-avatar">⚡</div>' +
        '<div class="v218-coach-title">XL Coach<span class="v218-coach-dot"></span></div>' +
      '</div>' +
      '<div class="v218-coach-body"></div>';

    var anchor = findVolumeAnchor();
    if (anchor && anchor.parentElement) {
      anchor.parentElement.insertBefore(widget, anchor.nextSibling);
      return widget;
    }
    var panel = findRightPanel();
    if (panel) {
      panel.appendChild(widget);
      return widget;
    }
    return null;
  }

  function clearBubbleTimers() {
    coach.bubbleTimers.forEach(function (t) { clearTimeout(t); });
    coach.bubbleTimers = [];
  }

  // Type bubbles out one by one, with a 3-dot typing indicator between them
  function typeBubbles(body, bubbles) {
    clearBubbleTimers();
    body.innerHTML = '';
    var delay = 150;
    bubbles.forEach(function (html, idx) {
      coach.bubbleTimers.push(setTimeout(function () {
        var typing = body.querySelector('.v218-typing');
        if (typing) typing.remove();
        var b = document.createElement('div');
        b.className = 'v218-bubble' + (idx === bubbles.length - 1 ? ' v218-bubble-cta' : '') +
                      (html.indexOf('v218-set-row') !== -1 ? ' v218-bubble-sets' : '');
        b.innerHTML = html;
        body.appendChild(b);
        try { if (idx === bubbles.length - 1) navigator.vibrate && navigator.vibrate(12); } catch (e) {}
        // show typing dots before the next bubble
        if (idx < bubbles.length - 1) {
          var t = document.createElement('div');
          t.className = 'v218-typing';
          t.innerHTML = '<span></span><span></span><span></span>';
          body.appendChild(t);
        }
      }, delay));
      delay += 650;
    });
  }

  function buildBubbles(machine, session, preset) {
    var name = esc(firstName());
    var machineName = esc(machine.name || 'this machine');
    if (!session || !session.sets || !session.sets.length) {
      return [
        'Hey <b>' + name + '</b>! First time on <b>' + machineName + '</b>?',
        'Set a baseline today — I’ll remember every set and have your numbers ready next time. 💪'
      ];
    }
    var when = dayLabel(session.date);
    var shown = session.sets.slice(0, 4);
    var rows = shown.map(function (s, i) {
      return '<div class="v218-set-row">' +
        '<span class="v218-set-label">Set ' + (i + 1) + '</span>' +
        '<span class="v218-set-val">' + fmtWeight(s.weight) +
        (s.reps !== null && s.reps !== undefined ? ' × ' + Math.round(s.reps) : '') + '</span>' +
      '</div>';
    }).join('');
    var extra = session.sets.length > shown.length
      ? '<div class="v218-set-row"><span class="v218-set-label">+' + (session.sets.length - shown.length) + ' more sets</span></div>'
      : '';

    var bubbles = [
      'Hey <b>' + name + '</b>! Last time on <b>' + machineName + '</b> — <b>' + esc(when) + '</b> — you did:',
      rows + extra
    ];

    if (preset && preset.weight !== null && preset.weight !== undefined) {
      var cta = 'Start at <b>' + fmtWeight(preset.weight) + '</b>' +
        (preset.reps ? ' × <b>' + preset.reps + '</b>' : '') +
        ' — your weight and reps are preselected. I got you. 💪';
      bubbles.push(cta);
      // gentle progressive-overload nudge when last session was strong
      var allReps = session.sets.map(function (s) { return s.reps; }).filter(function (r) { return r !== null && r !== undefined; });
      if (allReps.length >= 2 && Math.min.apply(null, allReps) >= 10) {
        var inc = parseFloat(machine.weightIncrement) || 2.5;
        bubbles.push('You hit ' + Math.min.apply(null, allReps) + '+ reps on every set ' + esc(when) +
          '. Feeling strong? Bump it up by <b>' + inc + 'kg</b> today. 🔥');
      }
    } else {
      bubbles.push('Warm up well and let’s beat those numbers today. 💪');
    }
    return bubbles;
  }

  function renderWidget(machine, session, preset) {
    var widget = ensureWidget();
    if (!widget) return false;
    var key = (machine.id || '') + ':' + (session && session.date ? session.date.getTime() : 'none');
    if (widget.getAttribute('data-v218-key') === key) return true; // already showing this
    widget.setAttribute('data-v218-key', key);
    var body = widget.querySelector('.v218-coach-body');
    if (body) typeBubbles(body, buildBubbles(machine, session, preset));
    return true;
  }

  /* ---------------------------------------------------------
   * Orchestration
   * --------------------------------------------------------- */
  function currentMachine() {
    return window.MACHINE || null;
  }

  function runCoach(reason) {
    try {
      if (window._v205SwitchInProgress) {
        // machine switch mid-flight — try again shortly
        setTimeout(function () { runCoach(reason); }, 500);
        return;
      }
      var st = window.state;
      var machine = currentMachine();
      if (!st || !st.contactId || !machine || !machine.id) return;

      injectStyles();
      var contactId = st.contactId;
      var machineId = machine.id;

      fetchLastSession(machine, contactId).then(function (session) {
        // session may have ended / machine switched while fetching
        if (!window.state || window.state.contactId !== contactId) return;
        if (!currentMachine() || currentMachine().id !== machineId) return;
        if (window._v205SwitchInProgress) return;

        var preset = null;
        if (session && session.sets && session.sets.length) {
          var first = session.sets[0];
          preset = {
            weight: snapWeight(machine, first.weight),
            reps: (first.reps !== null && first.reps !== undefined) ? Math.max(1, Math.round(first.reps)) : null
          };
        }

        // 1) Preselect weight + reps (once per machine per login, and only
        //    when the member hasn't already logged sets here this session)
        if (preset && !coach.preselected[machineId] && !hasSetsThisSession(machine)) {
          coach.preselected[machineId] = true;
          applyPreselect(machine, preset.weight, preset.reps);
        }

        // 2) One-time login greeting toast
        if (coach.greetedContact !== contactId) {
          coach.greetedContact = contactId;
          if (session && preset) {
            showToast('Hey <b>' + esc(firstName()) + '</b>! Last time on <b>' + esc(machine.name || 'this machine') +
              '</b> ' + esc(dayLabel(session.date)) + ' you did <b>' + session.sets.length +
              ' sets</b>. I’ve preset <b>' + fmtWeight(preset.weight) +
              (preset.reps ? ' × ' + preset.reps : '') + '</b> for you — I got you. 💪');
          } else {
            showToast('Hey <b>' + esc(firstName()) + '</b>! First session on <b>' +
              esc(machine.name || 'this machine') + '</b> — set your baseline and I’ll have your numbers ready next time. 💪');
          }
        }

        // 3) Right-panel chat widget
        renderWidget(machine, session, preset);
      });
    } catch (e) {
      log('runCoach error', e && e.message);
    }
  }

  function teardown() {
    clearBubbleTimers();
    coach.contactId = null;
    coach.greetedContact = null;
    coach.preselected = {};
    coach.historyCache = {};
    coach.lastMachineId = null;
    var w = document.getElementById(WIDGET_ID);
    if (w) { try { w.remove(); } catch (e) {} }
    var t = document.getElementById(TOAST_ID);
    if (t) { try { t.remove(); } catch (e) {} }
  }

  // Wrap showStation (outermost — this file loads last) so the coach fires
  // right after the station UI is (re)built on login and carousel switches.
  function wrapShowStation() {
    var orig = window.showStation;
    if (typeof orig !== 'function' || orig._v218Wrapped) return false;
    var wrapped = function () {
      var result = orig.apply(this, arguments);
      setTimeout(function () { runCoach('showStation'); }, 900);
      return result;
    };
    wrapped._v218Wrapped = true;
    window.showStation = wrapped;
    log('showStation wrapped');
    return true;
  }

  // Watchdog: handles login/logout, carousel switches that bypass our wrap,
  // and the stats panel re-rendering over the widget.
  function startWatchdog() {
    if (coach.widgetInterval) return;
    coach.widgetInterval = setInterval(function () {
      try {
        var st = window.state;
        var machine = currentMachine();
        var loggedIn = !!(st && st.contactId && machine && machine.id);

        if (!loggedIn) {
          if (coach.contactId) { log('session ended — teardown'); teardown(); }
          return;
        }
        if (window._v205SwitchInProgress) return;

        var isNewLogin = coach.contactId !== st.contactId;
        var isNewMachine = coach.lastMachineId !== machine.id;
        if (isNewLogin) {
          teardown();
          coach.contactId = st.contactId;
        }
        coach.lastMachineId = machine.id;

        if (isNewLogin || isNewMachine) {
          runCoach(isNewLogin ? 'login' : 'machine-switch');
        } else if (!document.getElementById(WIDGET_ID)) {
          // stats panel re-render wiped the widget — restore it
          var cached = coach.historyCache[machine.id];
          if (cached) {
            var session = cached.session;
            var preset = null;
            if (session && session.sets && session.sets.length) {
              var first = session.sets[0];
              preset = { weight: snapWeight(machine, first.weight), reps: first.reps ? Math.round(first.reps) : null };
            }
            renderWidget(machine, session, preset);
          } else {
            runCoach('widget-restore');
          }
        }
      } catch (e) {}
    }, 2000);
  }

  /* ---------------------------------------------------------
   * Boot
   * --------------------------------------------------------- */
  function boot() {
    injectStyles();
    if (!wrapShowStation()) {
      // host not ready yet — retry until it is (max ~30s)
      var tries = 0;
      var iv = setInterval(function () {
        if (wrapShowStation() || ++tries > 60) clearInterval(iv);
      }, 500);
    }
    startWatchdog();
    // If the member is already mid-session when this script loads
    setTimeout(function () { runCoach('boot'); }, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  console.log(TAG + ' XL Coach loaded — your AI training partner is on the floor ⚡');
})();
