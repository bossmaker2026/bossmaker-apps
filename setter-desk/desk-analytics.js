/* Boss Maker desk analytics v1.2.0 (Dec 20, 2026)
   Shared by the Closing Desk, the Setter Desk and the Command Center.
   Source of truth: shared/desk-analytics.js. tools/sync-shared.py copies it into each app. Edit it only in shared/.

   What it does
   - Loads PostHog (the same project the ad funnel uses) and tags every event with app and app_version,
     so each desk can be looked at separately.
   - Sends screen changes (desk_screen), call_started / call_ended / call_outcome_logged, and ordinary clicks.
   - v1.1.0: Closing Desk call events carry contact_id and appointment_id (HighLevel ids, never names), and the
     Closing Desk also sends sale_logged (amount, plan type) and follow_up_scheduled when a wrap-up is completed.
     Practice calls get no ids and neither of the two new events.
   - v1.2.0: Setter Desk lead_opened and lead_work_started carry contact_id (the HighLevel id, read from the row).
     A page that leaves data-version off its script tag reports the version shown in its own header line, so the
     number in PostHog cannot fall behind the desk. (dial_placed, dial_result_logged and desk_text_sent are sent by
     the Setter Desk page itself.)
   - Session recordings stay OFF until work on a call starts:
       Closing Desk: "Start the call" (or a practice call). Private calls are never recorded or tracked.
       Setter Desk: the first action on a lead, or a practice call. The Setter Desk has no Start button.
       Command Center: no recordings (it shows pay and revenue figures). Screens and clicks only.
   - Privacy, all done in the browser before anything is sent:
       typed fields are always masked by PostHog (passwords and codes included);
       phone numbers and emails are starred out everywhere;
       the names, notes and message text of prospects the desk has loaded are starred out.
   - The key below is PostHog's public browser key. It can only send events, so it is safe in page source.

   Turn it off on one browser: open the desk once with ?bma=off (back on with ?bma=on). */
(function () {
  'use strict';
  if (window.BMA) return;
  var VERSION = '1.2.0';
  var KEY = 'phc_nuvjEX4VzyBHqE3CsEt6XY6fYSXvkUMj3PKM4mbYc8vS', HOST = 'https://us.i.posthog.com';
  var tag = document.currentScript, attr = function (n) { try { return (tag && tag.getAttribute(n)) || ''; } catch (e) { return ''; } };
  var APP = attr('data-app') || 'unknown', PAGE = attr('data-page') || '';
  // v1.2.0: with no data-version on the tag, the version comes from the page: window.BM_VERSION, else its header line (.ver)
  function pageVersion() {
    try {
      if (window.BM_VERSION) return String(window.BM_VERSION);
      var v = document.querySelector('.ver'), m = v && String(v.textContent || '').match(/v?(\d+\.\d+\.\d+)/);
      return m ? m[1] : '';
    } catch (e) { return ''; }
  }
  var APPVER = attr('data-version') || pageVersion();
  var BMA = window.BMA = { version: VERSION, app: APP, on: false, recording: false };

  // ---------- on / off ----------
  var off = false;
  try {
    var q = String(location.search || '');
    if (/[?&]bma=off\b/.test(q)) localStorage.setItem('bma.off', '1');
    if (/[?&]bma=on\b/.test(q)) localStorage.removeItem('bma.off');
    off = localStorage.getItem('bma.off') === '1';
  } catch (e) { }
  if (!/(^|\.)thebossmaker\.com$/.test(String(location.hostname || ''))) off = true; // only the live desks send data
  BMA.track = BMA.screen = BMA.startRecording = BMA.stopRecording = function () { };
  if (off) return;

  // ---------- scrubbing: what a prospect typed or is called never leaves the browser ----------
  var NAMES = Object.create(null), nameCount = 0, TEXTS = Object.create(null), PREF = Object.create(null), textCount = 0, longTexts = [], gen = 0;
  var CACHE = Object.create(null), cacheN = 0, cacheGen = 0;
  var STOP = Object.create(null);
  ('the and for you not new test lead call none unknown unnamed name phone email boss maker team closer setter desk can one two three mrs miss sir ' +
    'with from this that your yes home work none null true false user guest admin sales owner coach client prospect contact applicant ' +
    'facebook instagram google linkedin tiktok youtube meta sean errol practice').split(' ').forEach(function (w) { STOP[w] = 1; });
  var LETTER = 'A-Za-z\\u00C0-\\u024F';
  var WORD = new RegExp('[' + LETTER + '][' + LETTER + '\'\\u2019-]*', 'g');
  var EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  var PHONE = /\+?\(?\d[\d\s().-]{7,}\d/g;
  var MONEY = /\$\s?\d[\d,]*(\.\d+)?(\s?[kKmM]\b)?/g;
  function stars(s) { return String(s).replace(/[^\s]/g, '*'); }
  function squash(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function addName(v) {
    v = squash(v == null ? '' : v); if (v.length < 3 || v.length > 80) return;
    var parts = v.split(/[\s,/&]+/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].replace(new RegExp('^[^' + LETTER + ']+|[^' + LETTER + ']+$', 'g'), '').toLowerCase();
      if (p.length < 3 || STOP[p] || NAMES[p] || nameCount >= 6000) continue;
      NAMES[p] = 1; nameCount++; gen++;
    }
  }
  function addOneText(t) {
    if (t.length < 8 || TEXTS[t] || textCount >= 3000) return;
    if (/^https?:\/\/\S+$/.test(t) || /^\d{4}-\d\d-\d\d[T ][\d:.]+Z?$/.test(t)) return;
    TEXTS[t] = 1; textCount++; gen++;
    if (t.length >= 16 && longTexts.length < 800) longTexts.push(t);
    var k = t.slice(0, 12).toLowerCase(); (PREF[k] = PREF[k] || []).push(t);
  }
  function addText(v) {
    v = String(v == null ? '' : v); if (v.length < 8 || v.length > 20000) return;
    addOneText(squash(v));
    var lines = v.split(/\r?\n+/);
    if (lines.length > 1) for (var i = 0; i < lines.length && i < 60; i++) addOneText(squash(lines[i]));
  }
  function scrubNames(s) {
    if (!nameCount) return s;
    return s.replace(WORD, function (w) {
      var k = w.toLowerCase(); if (NAMES[k]) return stars(w);
      var b = k.replace(/['\u2019]s$/, ''); return b !== k && NAMES[b] ? stars(w) : w;
    });
  }
  function scrubPhone(m) { return m.replace(/\D/g, '').length >= 10 ? stars(m) : m; }
  // level 'rec' keeps prices readable in recordings (the scripts quote them); 'event' stars money too.
  function scrub(s, level) {
    if (typeof s !== 'string' || s.length < 3) return s;
    if (cacheGen !== gen) { CACHE = Object.create(null); cacheN = 0; cacheGen = gen; }
    var ck = (level === 'event' ? 'e' : 'r') + s, hit = CACHE[ck]; if (hit !== undefined) return hit;
    var o = s, t = squash(s);
    if (t.length >= 8 && textCount) {
      if (TEXTS[t]) o = stars(s);
      else {
        var c = PREF[t.slice(0, 12).toLowerCase()];
        if (c) { var core = t.replace(/(\u2026|\.\.\.)$/, ''); for (var i = 0; i < c.length; i++) if (c[i].indexOf(core) === 0 || core.indexOf(c[i]) === 0) { o = stars(s); break; } }
        if (o === s && t.length >= 24) for (var j = 0; j < longTexts.length; j++) { var x = longTexts[j]; if (x.length <= t.length && t.indexOf(x) >= 0) { o = stars(s); break; } }
      }
    }
    if (o === s) {
      o = scrubNames(o.replace(EMAIL, stars).replace(PHONE, scrubPhone));
      if (level === 'event') o = o.replace(MONEY, '$***');
    }
    if (cacheN < 20000) { CACHE[ck] = o; cacheN++; }
    return o;
  }
  BMA._scrub = scrub;

  // ---------- harvest: learn which strings belong to prospects ----------
  var NAME_KEYS = /^(name|firstName|lastName|fullName|contactName|prospectName|first_name|last_name|full_name|contact_name|pname)$/;
  var PERSON_KEYS = /^(phone|email|contactId|contact_id|ghlId|prospectId)$/;
  var PERSON_PARENT = /^(prospect|contact|lead|applicant|person|client)s?$/i;
  var ALWAYS_TEXT = /^(body|transcript|lastMessageBody|lastMessage)$/;
  var MSG_HINT = /^(direction|dateAdded|messageType|contactId|conversationId|threadId)$/;
  var MSG_TEXT = /^(message|text|note|notes|answer|summary|preview|snippet)$/;
  var NOT_FREE_TEXT = /title|label|status|stage|type|source|calendar|zone|url|link|id$|Id$|At$|date|time|tag|closer|Email$|outcome|plan|lane|reason/i; // settings and labels, not what a prospect said
  function isTeam(o) { var e = o && (o.email || o.closerEmail); return typeof e === 'string' && /@thebossmaker\.com$/i.test(e) && !o.prospect; }
  function harvest(v, parentKey, inPerson, budget, depth) {
    if (!v || typeof v !== 'object' || depth > 12 || budget.n <= 0) return;
    if (Array.isArray(v)) { for (var i = 0; i < v.length && budget.n > 0; i++) { budget.n--; harvest(v[i], parentKey, inPerson, budget, depth + 1); } return; }
    var keys = Object.keys(v), person = PERSON_PARENT.test(parentKey || ''), msg = false, k, x;
    for (var a = 0; a < keys.length; a++) { if (PERSON_KEYS.test(keys[a])) person = true; if (MSG_HINT.test(keys[a])) msg = true; }
    if (person && isTeam(v)) person = false;
    for (var b = 0; b < keys.length && budget.n > 0; b++) {
      k = keys[b]; x = v[k]; budget.n--;
      if (typeof x === 'string') {
        if (!x) continue;
        if (k === 'contactName' || k === 'prospectName' || (person && NAME_KEYS.test(k))) addName(x);
        else if (ALWAYS_TEXT.test(k)) addText(x);
        else if ((msg || person || inPerson) && MSG_TEXT.test(k)) addText(x);
        else if ((person || inPerson) && x.length >= 12 && /\s/.test(x) && !NOT_FREE_TEXT.test(k)) addText(x);
      } else if (x && typeof x === 'object') harvest(x, k, person || inPerson, budget, depth + 1);
    }
  }
  function harvestJSON(text, hint) {
    try {
      if (!text || text.length > 4e6) return;
      var c = text.charAt(0); if (c !== '{' && c !== '[') return;
      harvest(JSON.parse(text), hint || '', false, { n: 60000 }, 0);
    } catch (e) { }
  }
  BMA._harvest = function (obj, hint) { try { harvest(obj, hint || '', false, { n: 60000 }, 0); } catch (e) { } };
  BMA._addName = addName;

  // what this browser already keeps (the desks cache calls and leads in localStorage)
  var lsSeen = Object.create(null);
  function harvestStorage() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i); if (!k || /^ph_|posthog|^bma\./.test(k)) continue;
        var v = localStorage.getItem(k); if (!v || v.length < 20) continue;
        var sig = v.length + ':' + v.slice(-24); if (lsSeen[k] === sig) continue; lsSeen[k] = sig;
        harvestJSON(v, /lead/i.test(k) ? 'leads' : '');
      }
    } catch (e) { }
  }
  harvestStorage();
  try { // new saves are read the moment they happen, so a name typed by hand is known before the screen redraws
    var lastSet = Object.create(null), setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      var r = setItem.apply(this, arguments);
      try {
        if (this === window.localStorage && typeof v === 'string' && v.length >= 20 && !/^ph_|posthog|^bma\./.test(String(k))) {
          var now = Date.now(), key = String(k);
          if (!lastSet[key] || now - lastSet[key] > 1500) { lastSet[key] = now; lsSeen[key] = v.length + ':' + v.slice(-24); harvestJSON(v, /lead/i.test(key) ? 'leads' : ''); }
        }
      } catch (e) { }
      return r;
    };
  } catch (e) { }
  setInterval(harvestStorage, 20000);

  // what the desk's own server sends back. The response is handed to the desk only after it has been read here,
  // so names are known before they are drawn.
  var ident = null;
  function identify(j, path) {
    try {
      if (!j || typeof j !== 'object') return;
      var email = String(j.email || '').toLowerCase(), name = String(j.name || '');
      if (!email || ident === email) return;
      ident = email;
      var props = { email: email, team_member: true };
      if (name) props.name = name;
      if (j.role) props.desk_role = String(j.role); else if (j.owner) props.desk_role = 'owner';
      ph(function (p) { p.identify(email, props); });
    } catch (e) { }
  }
  try {
    var realFetch = window.fetch;
    if (typeof realFetch === 'function') {
      window.fetch = function (input, init) {
        var p = realFetch.apply(this, arguments);
        try {
          var url = typeof input === 'string' ? input : (input && input.url) || '';
          var path = url.replace(/^https?:\/\/[^/]+/, '');
          var same = url.charAt(0) === '/' || url.indexOf(location.origin + '/') === 0;
          if (!same || path.indexOf('/api/') !== 0) return p;
          return p.then(function (res) {
            try {
              var ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
              if (!res.ok || ct.indexOf('json') < 0) return res;
              var who = /^\/api\/(whoami|me)(\?|$)/.test(path);
              return res.clone().text().then(function (t) {
                try { if (who) identify(JSON.parse(t), path); else harvestJSON(t, ''); } catch (e) { }
                return res;
              }, function () { return res; });
            } catch (e) { return res; }
          });
        } catch (e) { return p; }
      };
    }
  } catch (e) { }

  // ---------- PostHog ----------
  /* eslint-disable */
  !function (t, e) { var o, n, p, r; e.__SV || (window.posthog = e, e._i = [], e.init = function (i, s, a) { function g(t, e) { var o = e.split("."); 2 == o.length && (t = t[o[0]], e = o[1]), t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))) } } (p = t.createElement("script")).type = "text/javascript", p.crossOrigin = "anonymous", p.async = !0, p.src = s.api_host.replace(".i.posthog.com", "-assets.i.posthog.com") + "/static/array.js", (r = t.getElementsByTagName("script")[0]).parentNode.insertBefore(p, r); var u = e; for (void 0 !== a ? u = e[a] = [] : a = "posthog", u.people = u.people || [], Object.defineProperty(u, "toString", { configurable: !0, enumerable: !0, writable: !0, value: function (t) { var e = "posthog"; return "posthog" !== a && (e += "." + a), t || (e += " (stub)"), e } }), Object.defineProperty(u.people, "toString", { configurable: !0, enumerable: !0, writable: !0, value: function () { return u.toString(1) + ".people (stub)" } }), o = "init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagResult isFeatureEnabled reloadFeatureFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSessionId getSurveys getActiveMatchingSurveys renderSurvey canRenderSurvey getNextSurveyStep identify setPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException loadToolbar get_property getSessionProperty createPersonProfile opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing debug".split(" "), n = 0; n < o.length; n++)g(u, o[n]); e._i.push([i, s, a]) }, e.__SV = 1) }(document, window.posthog || []);
  /* eslint-enable */
  function ph(fn) { try { if (window.posthog) fn(window.posthog); } catch (e) { } }
  // Only the fields that can carry page text or addresses are touched; ids and PostHog's own fields are left alone.
  var TEXT_PROP = /^(\$el_text|\$elements_chain|\$current_url|\$pathname|\$referrer|\$prev_pageview_pathname|\$initial_current_url|\$initial_pathname|\$initial_referrer|title|\$title|\$external_click_url)$/;
  function beforeSend(ev) {
    try {
      if (!ev || !ev.properties) return ev;
      var n = ev.event;
      if (n === '$snapshot') return ev; // recordings are masked by maskTextFn below
      var p = ev.properties, keys = Object.keys(p), i, k;
      for (i = 0; i < keys.length; i++) { k = keys[i]; if (typeof p[k] === 'string' && TEXT_PROP.test(k)) p[k] = scrub(p[k], 'event'); }
      var els = p.$elements;
      if (els && els.length) for (i = 0; i < els.length; i++) {
        var el = els[i]; if (!el || typeof el !== 'object') continue;
        for (k in el) if (typeof el[k] === 'string' && (k === '$el_text' || k === 'text' || /^attr__(title|aria-label|placeholder|alt|href|value|data-)/.test(k))) el[k] = scrub(el[k], 'event');
      }
    } catch (e) { }
    return ev;
  }
  try {
    window.posthog.init(KEY, {
      api_host: HOST,
      person_profiles: 'identified_only',
      persistence: 'localStorage',
      autocapture: true,
      capture_pageview: true,
      capture_pageleave: true,
      disable_session_recording: true, // recordings start from code, when a call starts
      enable_recording_console_log: false, // console lines can carry lead details
      capture_performance: false,          // no network timing: request addresses can carry a searched name
      capture_exceptions: false,
      session_recording: { maskAllInputs: true, maskTextSelector: '*', maskTextFn: function (text) { return scrub(text, 'rec'); } },
      before_send: beforeSend
    });
    var reg = { app: APP, app_version: APPVER, analytics_version: VERSION }; if (PAGE) reg.app_page = PAGE;
    window.posthog.register(reg);
    BMA.on = true;
  } catch (e) { return; }

  BMA.track = function (name, props) { ph(function (p) { p.capture(name, props || {}); }); };
  var lastScreen = null;
  BMA.screen = function (name, extra) {
    name = String(name || ''); var key = name + '|' + JSON.stringify(extra || {});
    if (!name || key === lastScreen) return; lastScreen = key;
    var props = { screen: name }; if (extra) for (var k in extra) props[k] = extra[k];
    BMA.track('desk_screen', props);
  };
  var stopTimer = null;
  BMA.startRecording = function (reason, extra) {
    clearTimeout(stopTimer); stopTimer = null;
    if (BMA.recording) return;
    BMA.recording = true;
    ph(function (p) { p.startSessionRecording(true); });
    var props = { reason: String(reason || '') };
    if (extra) for (var k in extra) props[k] = extra[k]; // v1.1.0: ids of the call the recording belongs to
    BMA.track('recording_started', props);
  };
  function stopNow() { clearTimeout(stopTimer); stopTimer = null; if (!BMA.recording) return; BMA.recording = false; ph(function (p) { p.stopSessionRecording(); }); }
  BMA.stopRecording = function (afterMs) {
    if (!BMA.recording) return;
    if (!afterMs) return stopNow();
    if (!stopTimer) stopTimer = setTimeout(stopNow, afterMs);
  };
  function seen(id) { // one call_started per call, even after a reload
    try { var a = JSON.parse(sessionStorage.getItem('bma.calls') || '[]'); if (a.indexOf(id) >= 0) return true; a.push(id); sessionStorage.setItem('bma.calls', JSON.stringify(a.slice(-50))); } catch (e) { }
    return false;
  }

  // ---------- Closing Desk ----------
  function closingDesk() {
    var live = null, liveMeta = null, doneSent = Object.create(null), stamp = '', watch = null;
    // v1.1.0: HighLevel ids on call events, so a call in PostHog can be matched to its contact and booking. Ids only.
    function ids(c) {
      var ok = /^[A-Za-z0-9_-]{6,40}$/;
      if (!c || c.practice) return { contact_id: '', appointment_id: '' };
      return { contact_id: ok.test(String(c.contactId || '')) ? String(c.contactId) : '', appointment_id: ok.test(String(c.apptId || '')) ? String(c.apptId) : '' };
    }
    setInterval(function () {
      try {
        var CD = window.CD; if (!CD || !CD.S) return;
        var S = CD.S, c = CD.cur ? CD.cur() : null;
        if (c && c.prospect) { addName(c.prospect.name); if (c.updatedAt !== stamp) { stamp = c.updatedAt; BMA._harvest(c, 'call'); } }
        var hidden = !!(c && c.private && !c.practice) || (!!S.private && !(c && c.practice)); // Private mode: nothing is sent
        if (hidden) { if (BMA.recording) BMA.stopRecording(0); live = null; return; }
        var onCall = (S.screen === 'live' || S.screen === 'wrap' || S.screen === 'prep') && c;
        BMA.screen(S.screen, onCall ? { call_type: c.type || '', practice: !!c.practice, step: S.screen === 'live' ? String(c.stage || '') : '' } : null);
        var isLive = !!(c && c.status === 'live' && S.screen === 'live');
        if (isLive) {
          if (live !== c.id) {
            live = c.id; liveMeta = { call_type: c.type || '', practice: !!c.practice, has_appointment: !!c.apptId };
            var li = ids(c); liveMeta.contact_id = li.contact_id; liveMeta.appointment_id = li.appointment_id;
            if (!seen(c.id)) BMA.track('call_started', liveMeta);
          }
          BMA.startRecording(c.practice ? 'practice call started' : 'call started', ids(c));
        } else if (live) {
          var was = S.calls && S.calls[live];
          if (was && was.status !== 'live') {
            var end = { duration_s: Math.round((CD.elapsed ? CD.elapsed(was) : 0) / 1000), outcome: String(was.outcome || '') };
            for (var k in liveMeta) end[k] = liveMeta[k];
            BMA.track('call_ended', end); live = null;
          } else if (!was) live = null;
        }
        if (onCall) watch = c.id;
        var w = watch && S.calls ? S.calls[watch] : null; // the wrap-up saves and goes straight home, so the last call is checked by id
        if (w && w.status === 'done' && w.outcome && !doneSent[w.id]) {
          doneSent[w.id] = 1;
          if (!seen('done:' + w.id) && Date.now() - Date.parse(w.updatedAt || 0) < 10 * 60000) {
            var wi = ids(w);
            BMA.track('call_outcome_logged', { outcome: String(w.outcome), call_type: w.type || '', practice: !!w.practice, contact_id: wi.contact_id, appointment_id: wi.appointment_id });
            if (!w.practice) { // v1.1.0: the sale and the agreed next step, at the moment the wrap-up is completed
              var en = w.enrolled, fu = w.followUp || {};
              if (w.outcome === 'Enrolled' && en && typeof en.total === 'number' && isFinite(en.total)) {
                var plan = null; try { plan = CD.plans && CD.plans.get ? CD.plans.get(en.planId) : null; } catch (e2) { }
                BMA.track('sale_logged', { amount: en.total, first_payment: typeof en.due === 'number' ? en.due : null, plan_type: plan ? String(plan.type || '') : '', plan_id: String(en.planId || ''), promo: !!en.promo, call_type: w.type || '', contact_id: wi.contact_id, appointment_id: wi.appointment_id });
              }
              var openOut = w.outcome === 'Follow-up required' || w.outcome === 'Payment pending' || w.outcome === 'Reserved with deposit';
              if (openOut && fu.date && /^\d{4}-\d\d-\d\d/.test(String(fu.date))) BMA.track('follow_up_scheduled', { outcome: String(w.outcome), due: String(fu.date).slice(0, 16), owner: String(fu.owner || ''), call_type: w.type || '', contact_id: wi.contact_id, appointment_id: wi.appointment_id });
            }
          }
        }
        // the recording runs through the call and the wrap-up, then stops two minutes after the closer leaves them
        if (BMA.recording && !isLive && S.screen !== 'wrap') BMA.stopRecording(120000);
        else if (BMA.recording && S.screen === 'wrap') { clearTimeout(stopTimer); stopTimer = null; }
      } catch (e) { }
    }, 500);
  }

  // ---------- Setter Desk ----------
  function setterDesk() {
    var LEAD = '.qrow, .bmprof, .bmcomp, .nl-row, .dg-row, .bmcalls, .bmtri, .bmqc, .bmsla', lastAct = 0, openKey = '', practiceOn = false;
    // v1.2.0: the HighLevel contact id of a queue row (row ids read hl-<contact id>-<lane>), or of the profile opened by #contact=<id>. Ids only.
    function rowContact(row) {
      try {
        var m = row && /^hl-([A-Za-z0-9]{10,40})-/.exec(String(row.getAttribute('data-dg-id') || ''));
        if (m) return m[1];
        if (!row || row.id === 'bmhashprof') { var h = /^#contact=([A-Za-z0-9]{10,40})$/.exec(String(location.hash || '')); if (h && document.getElementById('bmhashprof')) return h[1]; }
      } catch (e) { }
      return '';
    }
    document.addEventListener('click', function (e) {
      try {
        var t = e.target; if (!t || !t.closest) return;
        var hit = t.closest(LEAD);
        if (hit) {
          lastAct = Date.now();
          var lr = t.closest('.qrow[data-dg-id], #bmhashprof');
          if (!BMA.recording) { BMA.track('lead_work_started', { area: String(hit.className || '').split(' ')[0], contact_id: lr ? rowContact(lr) : '' }); BMA.startRecording('first action on a lead'); }
        } else if (BMA.recording) lastAct = Math.max(lastAct, Date.now() - 10 * 60000); // other clicks keep it going a little
      } catch (err) { }
    }, true);
    setInterval(function () {
      try {
        var tab = document.querySelector('.bmtabs .bmtab.on'), scr = window.BM_SCREEN ? String(window.BM_SCREEN) : '';
        // v1.0.1: a practice call is on from Start the call until it ends (before, opening the prospect counted as the start)
        var box = PAGE === 'practice' ? document.getElementById('st-call') : null;
        var prac = !!(box && box.classList && !box.classList.contains('hidden'));
        if (PAGE === 'practice') BMA.screen(prac ? 'Practice call' : (/^Practice: /.test(scr) ? 'Practice prospect' : (scr || 'Practice')));
        else BMA.screen(tab ? (tab.getAttribute('data-t') || 'queue') : 'queue');
        // v1.0.2: a lead counts as opened when its row is open (the profile box sits in every row, open or not). The row id stays in the browser.
        var orow = document.querySelector('#qrows .qrow.bmf-open');
        var okey = orow ? (orow.getAttribute('data-dg-id') || 'row') : (document.getElementById('bmhashprof') ? 'hash' : '');
        if (okey !== openKey) { openKey = okey; if (okey) BMA.track('lead_opened', { contact_id: rowContact(orow) }); }
        if (prac && !practiceOn) { practiceOn = true; BMA.track('call_started', { practice: true, call_type: 'practice' }); BMA.startRecording('practice call started'); lastAct = Date.now(); }
        else if (!prac && practiceOn) { practiceOn = false; BMA.track('call_ended', { practice: true, call_type: 'practice' }); }
        if (prac) lastAct = Date.now();
        // stop after 15 minutes with no work on a lead; the next action on a lead starts it again
        if (BMA.recording && lastAct && Date.now() - lastAct > 15 * 60000) BMA.stopRecording(0);
      } catch (e) { }
    }, 1000);
  }

  // ---------- Command Center ----------
  function commandCenter() {
    setInterval(function () {
      try {
        var t = document.querySelector('.bm-tab[aria-selected="true"]');
        if (t) BMA.screen(squash(t.textContent || '').slice(0, 40) || 'home');
      } catch (e) { }
    }, 1000);
  }

  try {
    if (APP === 'closing-desk') closingDesk();
    else if (APP === 'setter-desk' && PAGE !== 'team') setterDesk();
    else if (APP === 'command-center') commandCenter();
  } catch (e) { }
})();
