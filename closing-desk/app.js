/* Closing Desk V6 (v6.0.1: add-on download link in Hearing the call) — home, prepare, wrap-up, results, boot. v6.0.0 (Errol, Dec 17): one "Do this now" line, follow-ups one per person, a first-call guide, Start a call at the top, a More menu, the Fathom recording found by itself after the call, and the add-on opens the right call by itself. v5.12.0: My numbers (coach.js), Inbox button, closers see only their own results. v5.13.0: post-call follow-ups follow the 7-point prospect standard (coach.js). */
(function () {
  'use strict';
  var CD = window.CD, BM = CD.BM, h = CD.h, S = CD.S, P = CD.plans, L = CD.live;
  var root = document.getElementById('app');
  var TYPES = { first: 'Initial consultation', followup: 'Follow-up', payment: 'Payment' };
  var OUTCOMES = ['Enrolled', 'Reserved with deposit', 'Follow-up required', 'Payment pending', 'Not moving forward', 'Not a fit', 'No-show'];
  function R() { CD.render(); }
  function calls() { return Object.keys(S.calls).map(function (k) { return S.calls[k]; }).filter(function (c) { return !c.practice; }); } // v6.2.0: practice calls never show as real calls
  CD.go = go;
  function go(screen, id) { S.screen = screen; if (id !== undefined) S.cur = id; S.drawer = null; R(); window.scrollTo(0, 0); }

  // ---------- data ----------
  function loadAppts() {
    S.appts = null; S.apptErr = '';
    return CD.api('/api/appointments?date=' + encodeURIComponent(S.day)).then(function (j) { S.appts = j.appointments || []; }, function (e) { S.appts = []; S.apptErr = e.message; }).then(R);
  }
  function callForAppt(a) { return calls().find(function (c) { return c.apptId === a.id; }); }
  function apptName(a) { return String(a.title || '').replace(/^.*?:\s*/, '') || 'Unnamed'; }
  // v6.0.0: one row per person. Only the newest finished call counts: an older follow-up for the same person (or one
  // whose newest call closed them out) no longer shows. Nothing is deleted; the older calls stay in search and results.
  function personKey(c) {
    var p = c.prospect || {};
    if (c.contactId) return 'id:' + c.contactId;
    var n = String(p.name || '').toLowerCase().replace(/\b(follow[- ]?up|payment|call|re-?book(ed)?)\b/g, ' ').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
    return n ? 'n:' + n : (p.phone ? 'p:' + String(p.phone).replace(/\D+/g, '').slice(-10) : 'c:' + c.id);
  }
  function when(c) { return String(c.updatedAt || c.createdAt || ''); }
  function queue() {
    var newest = {}, older = {};
    calls().filter(function (c) { return c.status === 'done'; }).forEach(function (c) {
      var k = personKey(c);
      if (!newest[k] || when(c) > when(newest[k])) { if (newest[k]) older[k] = (older[k] || 0) + 1; newest[k] = c; } else older[k] = (older[k] || 0) + 1;
    });
    return Object.keys(newest).map(function (k) { var c = newest[k]; c._older = older[k] || 0; return c; })
      .filter(function (c) { return !c.closed && CD.OPEN_OUTCOMES.indexOf(c.outcome) >= 0; })
      .sort(function (a, b) { return String(a.followUp.date || '9').localeCompare(String(b.followUp.date || '9')); });
  }
  CD.queue = queue;
  function isEmptyCall(c) { // v6.0.0: a call opened by mistake: no name, nothing typed, nothing heard
    var w = c.w || {};
    return !String((c.prospect || {}).name || '').trim() && !String(c.notes || '').trim() && !String(c.transcript || '').trim() && !Object.keys(w).some(function (k) { return String(w[k] || '').trim(); }) && !c.enrolled;
  }
  function dueState(c) {
    if (!c.followUp.date) return ['No date', 'amber'];
    var d = new Date(c.followUp.date), now = new Date(), day = function (x) { return x.toDateString(); };
    if (d < now && day(d) !== day(now)) return ['Overdue', 'red'];
    if (day(d) === day(now)) return ['Due today', 'amber'];
    return [CD.fmtDay(c.followUp.date), ''];
  }
  // v6.9.0 (Errol, Dec 24: "We need to be able to look at closer or GHL and see it's a follow up"): what kind of
  // booking this is, worked out by the server from the person's own bookings in HighLevel (kind on each appointment).
  var KIND_TONE = { followup: 'blue', noshow: 'red', unmarked: 'amber', rescheduled: 'amber' };
  function kindBadge(kd, always) {
    if (!kd || !kd.key || (kd.key === 'first' && !always)) return null;
    return h('span', { class: 'badge ' + (KIND_TONE[kd.key] || ''), title: kd.line || '', text: kd.label || kd.key });
  }
  function openCall(a) {
    var c = callForAppt(a);
    if (!c) { c = CD.newCall({ apptId: a.id, apptTime: a.startTime, contactId: a.contactId }); c.prospect.name = apptName(a); CD.save(c); }
    // v6.9.0: keep the booking's kind on the call. A follow-up opens as a follow-up call even when this desk has no
    // record of the first call. A type the closer picked by hand is never changed, and neither is a started call.
    if (a.kind && JSON.stringify(c.kind || null) !== JSON.stringify(a.kind)) {
      c.kind = a.kind;
      if (a.kind.key === 'followup' && !c.typeSet && c.type === 'first' && c.status === 'prep') c.type = 'followup';
      CD.save(c);
    }
    if (a.meetLink && c.meetLink !== a.meetLink) { c.meetLink = a.meetLink; CD.save(c); }
    if (a.startTime && c.apptTime !== a.startTime && c.status === 'prep') { c.apptTime = a.startTime; CD.save(c); } // v5.9.1: moved elsewhere
    // v6.7.0: how the booking was made (booking page, DM chat with Sean, the team), for the "Where they came from" lines
    if (a.bookedHow !== undefined && (c.bookedHow !== a.bookedHow || c.bookedAt !== a.bookedAt)) { c.bookedBy = a.bookedBy || ''; c.bookedHow = a.bookedHow || ''; c.bookedAt = a.bookedAt || ''; CD.save(c); }
    go(c.status === 'live' ? 'live' : c.status === 'wrap' || c.status === 'done' ? 'wrap' : 'prep', c.id);
    // v6.7.0: details are pulled again every time a call is opened before it starts (not once, ever), so setter notes
    // typed after the first look and a load that failed both get picked up. Was: only when never loaded.
    if (c.contactId && ((c.status === 'prep' && (!c.loaded || c.loadErr || Date.now() - (c.loadedAt || 0) > 2 * 60000)) || (c.status === 'live' && !c.loaded))) importContact(c);
  }
  var importing = {}, convBusy = {};
  function quietRender() { // do not pull the page out from under someone who is typing
    var ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && root.contains(ae)) return;
    R();
  }
  function importContact(c) {
    if (importing[c.id]) return importing[c.id];
    c.loading = true; R();
    var by = c.bookedBy ? '?by=' + encodeURIComponent(c.bookedBy) : '';
    return importing[c.id] = CD.api('/api/contact/' + encodeURIComponent(c.contactId) + by).then(function (j) {
      var raw = j.fields || {}, f = {}, p = c.prospect, hd = CD.parseHandoff(j.handoff), was = c.imp || {}, now = {}, first = !c.loaded;
      Object.keys(raw).forEach(function (k) { f[k.trim()] = raw[k]; f[k.trim().toLowerCase()] = raw[k]; }); // HighLevel field names vary in case and spacing
      // A fresh HighLevel value replaces what the last load put there. Something the closer typed over by hand stays.
      var put = function (k, v) { v = v || ''; now[k] = v; if (v && (!p[k] || (c.imp ? p[k] === was[k] : first))) p[k] = v; };
      p.name = j.name || p.name; p.phone = j.phone || p.phone || ''; p.email = j.email || p.email || ''; p.timezone = j.timezone || p.timezone || '';
      put('background', f['App: Background'] || hd['Professional situation']); put('thinkingFor', f['App: Start Timing'] || hd['Timeline']);
      put('role', f['App: Career Stage']);
      put('commitment', CD.commitment(f['App: Investment Readiness'] || hd['Commitment answer']));
      put('adSource', j.utmContent); put('origin', j.origin); put('leadSource', CD.leadSource(hd['Lead source'] || f['utm_source'] || ''));
      put('webinarWatch', f['webinar max percent'] ? String(f['webinar max percent']).replace(/%$/, '') + '%' : '');
      put('helpType', f['App: Help Type']);
      now.handoff = j.handoff || '';
      if (first || !c.handoff || c.handoff === was.handoff || (!c.imp && j.handoff)) c.handoff = j.handoff || c.handoff || '';
      // v6.7.0: where they came from, the rest of the application, call tries, and what is plainly not on file
      c.info = j.info || {};
      c.info.app = [['Problems they solve', f['App: Problems Solved']], ['Decision makers', f['App: Decision Makers']], ['Can attend 45 minutes', f['App: Can Attend 45 Min']], ['Payment answer', f['App: Payment Option After FAQ'] || f['App: Payment Option'] || f['App: Current Payment Answer']]].filter(function (r) { return r[1]; });
      c.touches = j.touches || [];
      c.lastOutcome = f['Last Call Outcome'] ? f['Last Call Outcome'] + (f['Last Call Outcome Date'] ? ', ' + f['Last Call Outcome Date'] : '') : ''; // v6.9.0
      c.imp = now; c.loaded = true; c.loadErr = ''; c.loadedAt = Date.now();
      var prev = CD.prevCalls(c)[0];
      if (prev && !c.typeSet) { c.prevId = prev.id; c.type = (prev.outcome === 'Payment pending' || prev.outcome === 'Reserved with deposit') ? 'payment' : 'followup'; carry(c, prev); }
      loadConv(c);
    }, function (e) { c.loadErr = e.message; }).then(function () { delete importing[c.id]; c.loading = false; CD.save(c); R(); });
  }
  // v6.7.0: what they wrote in DMs and texts, in a few lines, plus their phone calls. Comes in a few seconds after the rest.
  function loadConv(c) {
    if (!c.contactId || convBusy[c.id]) return;
    convBusy[c.id] = true;
    CD.api('/api/contact/' + encodeURIComponent(c.contactId) + '/conversation').then(function (j) {
      c.conv = { at: j.at || '', found: !!j.found, dm: j.dm || '', inbound: j.inbound || 0, lastInbound: j.lastInbound || null, channels: j.channels || {}, summary: j.summary || [], quotes: j.quotes || [], calls: j.calls || [], callCount: j.callCount || 0 };
      c.convErr = '';
    }, function (e) { c.convErr = e.message; }).then(function () { delete convBusy[c.id]; CD.save(c); quietRender(); });
  }
  CD.refreshContact = function (c) { if (c && c.contactId) return importContact(c); };
  function carry(c, prev) {
    ['w', 'beliefs'].forEach(function (k) { c[k] = JSON.parse(JSON.stringify(prev[k] || {})); });
    c.prospect.startingPoint = prev.prospect.startingPoint; c.prospect.fitRead = prev.prospect.fitRead; c.priceShown = prev.priceShown; c.planId = prev.planId || ''; c.certainty = prev.certainty || 0; c.moneyOnly = !!prev.moneyOnly;
    if (c.type === 'payment') c.decide = 'enroll';
  }
  function startFollowUp(prev) {
    var c = CD.newCall({ contactId: prev.contactId, prevId: prev.id, type: prev.outcome === 'Follow-up required' ? 'followup' : 'payment', typeSet: true, loaded: true, handoff: prev.handoff });
    c.prospect = JSON.parse(JSON.stringify(prev.prospect)); carry(c, prev);
    prev.closed = 'Continued in a new call'; CD.save(prev); CD.save(c); go('prep', c.id);
  }
  // Start over: wipe everything captured on this call and go back to Prepare.
  // v6.8.1: a showed or no-show mark in HighLevel is only put back to confirmed while the call time is still
  // ahead. Once the call time has passed the mark stays, because putting it back re-starts the booking
  // texts and leaves a held or missed call looking unmarked (Datus Dec 3, Tami Dec 4, Jerald Dec 8).
  function canUnmark(c) { var t = c.apptTime ? new Date(c.apptTime).getTime() : NaN; return !isNaN(t) && t > Date.now(); }
  function restoreAppt(c) {
    if (!(c.apptId && c.apptStatus && c.apptStatus !== 'confirmed')) return;
    if (canUnmark(c)) return setStatus(c, 'confirmed');
    CD.log(c, 'HighLevel kept as ' + c.apptStatus + ' (the call time has passed)');
  }
  CD.resetCall = function (c) {
    if (c.enrolled) return CD.toast('This call has a logged enrollment. Reopen it from the Decide step instead.');
    var keep = { id: c.id, createdAt: c.createdAt, apptId: c.apptId, apptTime: c.apptTime, contactId: c.contactId, type: c.type, typeSet: c.typeSet, prevId: c.prevId, handoff: c.handoff, loaded: c.loaded, everSaved: c.everSaved, private: c.private, apptStatus: c.apptStatus };
    var p = JSON.parse(JSON.stringify(c.prospect)); p.startingPoint = ''; p.fitRead = '';
    var fresh = CD.newCall(keep); fresh.prospect = p;
    var prev = fresh.prevId ? S.calls[fresh.prevId] : null; if (prev) carry(fresh, prev);
    delete CD.fin[c.id];
    var kept = fresh.apptId && fresh.apptStatus && fresh.apptStatus !== 'confirmed' && !canUnmark(fresh) ? fresh.apptStatus : '';
    restoreAppt(fresh); CD.log(fresh, 'Call started over'); CD.save(fresh); go('prep', fresh.id); loadAppts();
    CD.toast(kept ? 'Call reset. HighLevel still shows ' + (kept === 'noshow' ? 'no-show' : kept) + ' because the call time has passed.' : 'Call reset');
  };
  CD.deleteCall = function (c) {
    if (c.enrolled) return CD.toast('This call has a logged enrollment and cannot be deleted here.');
    if (c.apptId && c.apptStatus && c.apptStatus !== 'confirmed' && canUnmark(c)) { // direct call: setStatus would save the call back after it is deleted. v6.8.1: only before the call time
      CD.api('/api/appointments/' + encodeURIComponent(c.apptId) + '/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'confirmed' }) })
        .then(function () { loadAppts(); }, function (e) { CD.toast('HighLevel was not updated: ' + e.message); });
    }
    var prev = c.prevId ? S.calls[c.prevId] : null; if (prev && prev.closed === 'Continued in a new call') { prev.closed = ''; CD.save(prev); }
    delete S.calls[c.id]; delete CD.fin[c.id]; CD.forget(c.id);
    go('home', null); loadAppts(); CD.toast(c.apptId && c.apptStatus && c.apptStatus !== 'confirmed' && !canUnmark(c) ? 'Call removed. HighLevel keeps its ' + (c.apptStatus === 'noshow' ? 'no-show' : c.apptStatus) + ' mark because the call time has passed.' : 'Call cancelled and removed');
  };
  function armed(label, sure, cls, fn) { // two clicks, so nothing is wiped by accident
    var on = false, b = h('button', { class: 'btn sm ' + (cls || ''), onclick: function () { if (!on) { on = true; b.textContent = sure; setTimeout(function () { on = false; b.textContent = label; }, 4000); return; } fn(); } }, label);
    return b;
  }  CD.endCall = function (c) {
    if (c.timer.running) { c.timer.base = CD.elapsed(c); c.timer.running = false; c.timer.since = null; }
    try { window.bmEnd(); } catch (e) { }
    try { if (CD.stopListening) CD.stopListening(); } catch (e) { }
    try { if (c.practice && CD.practiceStop) CD.practiceStop(); } catch (e) { }
    c.endedAt = new Date().toISOString(); // v6.1.1: the follow-up check looks for messages sent after this
    c.status = 'wrap'; CD.save(c); go('wrap', c.id);
  };

  // ---------- header ----------
  // V5.1: one "Switch view" button. The choice is remembered on this device; /?view=new always opens this desk.
  function setView(v) {
    try { localStorage.setItem('bmcd.view', v); if (v !== 'new') localStorage.setItem('cd-simple-view', v === 'simple' ? 'on' : 'off'); } catch (e) { }
    if (v !== 'new') location.href = '/v4/'; else { S.viewMenu = false; R(); }
  }
  function viewSwitch() {
    var opts = [['new', 'New desk', 'This desk (V5.1): one step at a time with the live pillars'], ['simple', 'Simple view', 'The previous desk, one section at a time'], ['classic', 'Classic view', 'The previous desk, everything on one screen']];
    return h('div', { class: 'vsw' }, h('button', { class: 'btn sm' + (S.viewMenu ? ' on' : ''), onclick: function () { S.viewMenu = !S.viewMenu; R(); } }, 'Switch view ▾'),
      S.viewMenu ? h('div', { class: 'vmenu' }, opts.map(function (o) {
        return h('button', { class: o[0] === 'new' ? 'cur' : '', onclick: function () { setView(o[0]); } }, h('b', { text: (o[0] === 'new' ? '✓ ' : '') + o[1] }), h('span', { text: o[2] }));
      })) : null);
  }
  // v6.0.0: the buttons used now and then (Inbox, Private, the old desks, the guide) sit under one More menu.
  function moreMenu() {
    var close = function () { S.moreMenu = false; };
    var item = function (label, sub, fn, cur) { return h('button', { class: cur ? 'cur' : '', onclick: function () { close(); fn(); } }, h('b', { text: label }), sub ? h('span', { text: sub }) : null); };
    return h('div', { class: 'vsw' }, h('button', { class: 'btn sm' + (S.moreMenu ? ' on' : ''), onclick: function () { S.moreMenu = !S.moreMenu; R(); } }, 'More ▾'),
      S.moreMenu ? h('div', { class: 'vmenu' },
        item('Inbox', 'Your Boss Maker Gmail in a new tab', function () { if (CD.openInbox) CD.openInbox(); R(); }),
        item(S.private ? 'Private: on (turn off)' : 'Private call', 'Calls started while on are not saved anywhere', function () { CD.setPrivate(!S.private); R(); }, S.private),
        item('How a call works', 'The 4-step guide for a first call', function () { try { localStorage.removeItem('bmcd6.guide'); } catch (e) { } go('home', null); }),
        item('How texting works', 'Send text: iMessage first, else a text from (347) 801-0920', function () { S.helpText = true; go('home', null); }),
        item('Hearing the call', 'Set up the listener add-on', function () { S.helpListen = true; go('home', null); }),
        item('Simple view (old desk)', 'The previous desk, one section at a time', function () { setView('simple'); }),
        item('Classic view (old desk)', 'The previous desk, everything on one screen', function () { setView('classic'); })) : null);
  }
  function header() {
    var c = S.screen !== 'home' && S.screen !== 'results' && S.screen !== 'coach' && S.screen !== 'practice' ? CD.cur() : null, kids = [h('div', { class: 'brand', html: 'BOSS MAKER <span>CLOSING DESK</span> <span class="faint" style="font-weight:600">V6.8.4</span>' })];
    if (c && S.screen === 'live') {
      var t = h('span', { class: 'timer' }); var upd = function () { var ms = CD.elapsed(c), m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60; t.textContent = ('0' + m).slice(-2) + ':' + ('0' + s).slice(-2); }; upd();
      clearInterval(CD._tick); CD._tick = setInterval(upd, 1000);
      kids.push(h('b', { text: c.prospect.name || 'Call' }), c.practice ? h('span', { class: 'badge amber', text: 'Practice call' }) : h('span', { class: 'badge blue', text: TYPES[c.type] }), t,
        h('button', { class: 'btn sm', onclick: function () { if (c.timer.running) { c.timer.base = CD.elapsed(c); c.timer.running = false; c.timer.since = null; } else { c.timer.running = true; c.timer.since = Date.now(); } CD.save(c); R(); } }, c.timer.running ? 'Pause' : 'Start timer'));
    } else clearInterval(CD._tick);
    kids.push(h('span', { class: 'spacer' }));
    if (S.screen !== 'home') kids.push(h('button', { class: 'btn sm', onclick: function () { go('home', null); } }, 'Today'));
    kids.push(h('button', { class: 'btn sm' + (S.screen === 'results' ? ' on' : ''), onclick: function () { go('results', null); loadScores(); } }, 'My results'));
    // v5.12.0: the coaching board (coach.js) and a one-click Boss Maker inbox
    kids.push(h('button', { id: 'cb-btn', class: 'btn sm' + (S.screen === 'coach' ? ' on' : ''), onclick: function () { go('coach', null); if (CD.coachLoad) CD.coachLoad(); } }, 'My numbers'));
    kids.push(h('input', { class: 'who' + (S.closer ? '' : ' need'), style: 'width:160px;padding:5px 9px', placeholder: 'Your name', title: (S.me && S.me.email ? 'Signed in as ' + S.me.email + '. ' : '') + BM.q.closer.why, value: S.closer, onchange: function (e) { CD.setCloser(e.target.value); var cc = CD.cur(); if (cc && !cc.enrolled) { cc.closer = S.closer; if (S.me && S.me.email) cc.closerEmail = S.me.email; CD.save(cc); } R(); } }));
    // v6.2.0: Practice (made-up prospects) and Feedback ("What would you change?") are always one click away.
    kids.push(h('button', { class: 'btn sm' + (S.screen === 'practice' || (c && c.practice) ? ' on' : ''), title: 'Practice calls with made-up prospects. Nothing is texted or saved as a real call.', onclick: function () { if (CD.openPractice) CD.openPractice(); } }, 'Practice'));
    kids.push(moreMenu());
    kids.push(h('button', { class: 'btn sm', title: 'What would you change? Tell Errol.', onclick: function () { if (CD.feedbackOpen) CD.feedbackOpen(S.screen); } }, 'Feedback'));
    if (S.private) kids.push(h('span', { class: 'badge red', text: 'Not saving' })); else
    kids.push(h('span', { class: 'badge ' + (S.sync === 'shared' ? 'green' : 'amber'), title: S.sync === 'shared' ? 'Calls are saved to the shared store.' : 'Shared store not reachable. Calls are saved on this device only.', text: S.sync === 'shared' ? 'Saved · shared' : 'Saved · this device' }));
    return h('header', { class: 'top' }, kids);
  }

  // ---------- V5.3: find a person (every saved call, the day's calendar, and Qualified-didn't-book) ----------
  function digits(t) { return String(t || '').replace(/\D+/g, ''); }
  function hit(q, fields) {
    var qn = q.toLowerCase(), qd = digits(q);
    return fields.some(function (f) { f = String(f || ''); return f.toLowerCase().indexOf(qn) >= 0 || (qd.length >= 3 && digits(f).indexOf(qd) >= 0); });
  }
  function searchResults() {
    var q = String(S.q || '').trim(); if (!q) return h('div', { id: 'cd-find' });
    var found = calls().filter(function (c) { var p = c.prospect || {}; return hit(q, [p.name, p.phone, p.email, c.closer]); })
      .sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); }).slice(0, 25);
    var ap = (S.appts || []).filter(function (a) { return hit(q, [apptName(a), a.title]); });
    var fu = ((CD.fu && CD.fu.items) || []).filter(function (i) { return hit(q, [i.name, i.phone, i.email]); }).slice(0, 15);
    var rows = [];
    ap.forEach(function (a) { var c = callForAppt(a); rows.push(h('div', { class: 'item' }, h('div', { class: 't', text: CD.fmtTime(a.startTime) }), h('div', { class: 'n' }, h('b', { text: apptName(a) }), h('div', { class: 'small muted', text: 'On the calendar ' + CD.fmtDay(a.startTime) })), h('button', { class: 'btn sm primary', onclick: function () { openCall(a); } }, c && c.status === 'done' ? 'View' : 'Open'))); });
    found.forEach(function (c) { rows.push(h('div', { class: 'item' }, h('div', { class: 't', text: CD.fmtDay(c.updatedAt || c.createdAt) }), h('div', { class: 'n' }, h('b', { text: c.prospect.name || 'Unnamed' }), h('div', { class: 'small muted', text: [TYPES[c.type], c.status === 'done' ? (c.outcomeLabel || c.outcome) : c.status === 'live' ? 'Call in progress' : c.status === 'wrap' ? 'Wrap-up not done' : 'Prepared', c.closer ? 'Closer: ' + c.closer : ''].filter(Boolean).join(' · ') })), h('button', { class: 'btn sm', onclick: function () { go(c.status === 'done' ? 'wrap' : c.status, c.id); } }, 'Open'))); });
    fu.forEach(function (i) { rows.push(h('div', { class: 'item' }, h('div', { class: 't', text: 'No call' }), h('div', { class: 'n' }, h('b', { text: i.name || 'Unnamed' }), h('div', { class: 'small muted' }, 'Qualified, didn\'t book', i.phone ? [' · ', h('a', { href: 'tel:' + i.phone, text: i.phone })] : null)),
      h('a', { class: 'btn sm', target: '_blank', rel: 'noopener', href: 'https://app.gohighlevel.com/v2/location/WvkHlM6U3y7H35pOKYLg/contacts/detail/' + encodeURIComponent(i.contactId) }, 'Open in HighLevel'))); });
    return h('div', { id: 'cd-find', class: 'card', style: 'margin-bottom:12px' }, h('div', { class: 'row' }, h('h2', { text: rows.length ? rows.length + ' match' + (rows.length === 1 ? '' : 'es') + ' for "' + q + '"' : 'No one matches "' + q + '"' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { S.q = ''; R(); } }, 'Clear')),
      rows.length ? h('div', { class: 'list', style: 'margin-top:6px' }, rows) : h('p', { class: 'muted small', text: 'Searched every saved call, this day\'s calendar and the Qualified, didn\'t book list. Try part of the name or the last 4 digits of the phone.' }));
  }
  function searchBox() {
    return h('input', { id: 'cd-q', type: 'search', style: 'width:260px', placeholder: 'Find a person: name, phone, email  ( / )', value: S.q || '',
      oninput: function (e) { S.q = e.target.value; var old = document.getElementById('cd-find'); if (old) old.replaceWith(searchResults()); },
      onkeydown: function (e) { if (e.key === 'Escape') { S.q = ''; e.target.value = ''; var old = document.getElementById('cd-find'); if (old) old.replaceWith(searchResults()); } } });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return; var a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
    if (S.screen !== 'home') return; var i = document.getElementById('cd-q'); if (i) { e.preventDefault(); i.focus(); i.select(); }
  });

  // ---------- v6.0.0: the one thing to do now, the first-call guide, the listener help ----------
  function doNow(unfinished, next, overdue, isToday) {
    var t, btn, fn, now = Date.now();
    var live = unfinished.filter(function (c) { return c.status === 'live'; })[0], wr = unfinished.filter(function (c) { return c.status === 'wrap'; })[0];
    var soon = next && isToday && new Date(next.startTime).getTime() - now < 90 * 60000;
    if (live) { t = 'Your call with ' + (live.prospect.name || 'someone') + ' is still open.'; btn = 'Resume call'; fn = function () { go('live', live.id); }; }
    else if (soon) { var mins = Math.round((new Date(next.startTime).getTime() - now) / 60000); t = 'Get ready for ' + apptName(next) + (mins > 1 ? ' in ' + mins + ' min (' + CD.fmtTime(next.startTime) + ').' : mins >= -45 ? ', starting now.' : '.'); btn = 'Prepare for this call'; fn = function () { openCall(next); }; }
    else if (wr) { t = 'Finish the wrap-up for ' + (wr.prospect.name || 'your last call') + ' so the follow-up goes out.'; btn = 'Finish wrap-up'; fn = function () { go('wrap', wr.id); }; }
    else if (overdue.length) { var o = overdue[0]; t = 'Follow up with ' + (o.prospect.name || 'a prospect') + (o.followUp.date ? ' (was due ' + CD.fmtDay(o.followUp.date) + ').' : ' (no date was set).'); btn = o.outcome === 'Follow-up required' ? 'Start follow-up' : 'Start payment call'; fn = function () { startFollowUp(o); }; }
    else if (next) { t = 'Next call: ' + apptName(next) + ' at ' + CD.fmtTime(next.startTime) + '.'; btn = 'Prepare for this call'; fn = function () { openCall(next); }; }
    else return h('div', { class: 'card donow' }, h('span', { class: 'label', text: 'Do this now' }), h('div', { class: 'dn-t', text: 'Nothing is waiting on you. Work the Qualified, didn\'t book list below.' }));
    return h('div', { class: 'card donow' }, h('span', { class: 'label', text: 'Do this now' }), h('div', { class: 'row', style: 'margin-top:4px' }, h('div', { class: 'dn-t', text: t }), h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: fn }, btn)));
  }
  function guideCard() {
    var seen = false; try { seen = localStorage.getItem('bmcd6.guide') === 'done'; } catch (e) { }
    if (seen) return null;
    var hasAddon = !!document.documentElement.getAttribute('data-bmcd-listener');
    var step = function (n, t, d) { return h('div', { class: 'g-step' }, h('span', { class: 'g-n', text: String(n) }), h('div', null, h('b', { text: t }), h('div', { class: 'small muted', text: d }))); };
    return h('div', { class: 'card guide' }, h('div', { class: 'row' }, h('h2', { text: 'How a call works' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { try { localStorage.setItem('bmcd6.guide', 'done'); } catch (e) { } R(); } }, 'Got it, hide this')),
      h('div', { class: 'g-steps' },
        step(1, 'Prepare', 'Open the call from Do this now. Read the brief and the setter notes, check the name, then send the Meet link if they need it.'),
        step(2, 'Start and listen', hasAddon ? 'Join the Meet. On the Meet tab, click the Closing Desk Listener button. The desk opens the right call and starts hearing both sides.' : 'Press Start the call. To have the desk hear the call, set up the listener once: More, then Hearing the call.'),
        step(3, 'Follow the line', 'Read the Say next line out loud, press Said it for the next one. The pillars tick and the fields fill as they talk. Objections and Pricing are in the bar at the bottom.'),
        step(4, 'Wrap up', 'Press End call, pick what happened, check the lines the recording filled, then Complete. The follow-up email and text are written for you to send.'),
        step(5, 'Text them', 'Press Send text (next to their name, on the Meet card, on the written follow-up, or Text on a follow-up row). It goes by iMessage first, else as a text from (347) 801-0920, and shows in HighLevel.')),
      CD.textDemo ? CD.textDemo() : null,
      h('div', { class: 'small faint', style: 'margin-top:8px', text: 'You can bring this back any time: More, then How a call works.' }));
  }
  // v6.1.0: one-time card for closers who already hid the guide. Comes back from More, then How texting works.
  function textNewCard() {
    var seen = false; try { seen = localStorage.getItem('bmcd61.textnew') === 'done'; } catch (e) { }
    if (seen && !S.helpText) return null;
    var hide = function () { try { localStorage.setItem('bmcd61.textnew', 'done'); } catch (e) { } S.helpText = false; R(); };
    var step = function (n, t, d) { return h('div', { class: 'g-step' }, h('span', { class: 'g-n', text: String(n) }), h('div', null, h('b', { text: t }), h('div', { class: 'small muted', text: d }))); };
    return h('div', { class: 'card guide' }, h('div', { class: 'row' }, h('h2', { text: 'New: text from the desk' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: hide }, 'Got it, hide this')),
      CD.textDemo ? CD.textDemo() : null,
      h('div', { class: 'g-steps' },
        step(1, 'Press Send text', 'Next to their name on Prepare, on the Meet card, under your written follow-up, or Text on a follow-up row.'),
        step(2, 'Read the checks', 'The desk checks HighLevel first: not opted out, not on Do Not Disturb, and 8 AM to 9 PM their time. Red means it won\'t send.'),
        step(3, 'Write and send', 'Keep it short and end with a question. Press Send text. It goes by iMessage first; if iMessage can\'t reach them, the same words go as a text from (347) 801-0920.'),
        step(4, 'Watch for the reply', 'A green check says which way it went. The text and their reply are in the contact\'s HighLevel conversation. Calls back to that number ring Andrae in HighLevel.')));
  }
  function listenHelp() {
    if (!S.helpListen) return null;
    var v = document.documentElement.getAttribute('data-bmcd-listener');
    return h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { text: 'Hearing the call' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { S.helpListen = false; R(); } }, 'Close')),
      v ? h('div', { class: 'banner green', style: 'margin-top:8px', text: 'The listener add-on ' + v + ' is installed on this browser.' }) : h('div', { class: 'banner amber', style: 'margin-top:8px', text: 'The listener add-on is not on this browser yet.' }),
      h('ol', { class: 'small', style: 'margin:10px 0 0 18px;line-height:1.6' },
        h('li', null, 'Install the Closing Desk Listener in Chrome once: ', h('a', { href: '/closing-desk-listener-1.1.0.zip', download: '' }, 'download the add-on'), ', unzip it, open chrome://extensions, turn on Developer mode, press Load unpacked and pick the unzipped closing-desk-listener folder.'),
        h('li', { text: 'Pin it: click the puzzle piece next to the address bar, then the pin next to Closing Desk Listener.' }),
        h('li', { text: 'On a call, go to the Google Meet tab and click the Listener button. You do not need the desk open first: it opens the call that matches the Meet room.' }),
        h('li', { text: 'Wear headphones. The prospect\'s voice plays through the desk tab while it listens.' }),
        h('li', { text: 'Click the button again, or press Stop on the desk, to stop.' })),
      h('div', { class: 'small muted', style: 'margin-top:8px', text: 'No add-on? On the call screen use Listen to the call (share the Meet tab with its audio) or Listen to my mic. After the call the Fathom recording fills what was missed.' }));
  }

  // ---------- v6.0.0: the add-on can start listening from the Meet tab with no call open ----------
  // Picks the call that matches the Meet room, else the booked call nearest now, else the call open on Prepare,
  // else a new unscheduled call. Moves it to the live screen and returns it.
  function meetCode(u) { var m = String(u || '').toLowerCase().match(/[a-z]{3}-[a-z]{4}-[a-z]{3}/); return m ? m[0] : ''; }
  CD.callForListen = function (meetUrl) {
    var ready = S.appts && S.day === CD.today() ? Promise.resolve() : (S.day = CD.today(), loadAppts());
    return ready.then(function () {
      var code = meetCode(meetUrl), now = Date.now(), appts = (S.appts || []).filter(function (a) { return a.status !== 'cancelled'; }), a = null, c = null;
      if (code) a = appts.filter(function (x) { return meetCode(x.meetLink) === code; })[0] || null;
      if (!a) a = appts.filter(function (x) { var t = new Date(x.startTime).getTime(), cc = callForAppt(x); return t - now < 20 * 60000 && now - t < 60 * 60000 && !(cc && cc.status === 'done'); })
        .sort(function (x, y) { return Math.abs(new Date(x.startTime) - now) - Math.abs(new Date(y.startTime) - now); })[0] || null;
      if (!a && code) c = calls().filter(function (x) { return x.status !== 'done' && meetCode(x.meetLink) === code; })[0] || null;
      if (!a && !c && S.screen === 'prep' && CD.cur() && CD.cur().status === 'prep') c = CD.cur();
      if (a) {
        c = callForAppt(a);
        if (!c) { c = CD.newCall({ apptId: a.id, apptTime: a.startTime, contactId: a.contactId }); c.prospect.name = apptName(a); }
        if (a.meetLink) c.meetLink = a.meetLink;
        if (c.contactId && !c.loaded) importContact(c);
      }
      if (!c) { c = CD.newCall({ typeSet: true, loaded: true }); if (meetUrl) c.meetLink = String(meetUrl).split('?')[0]; }
      if (c.status !== 'live') { c.status = 'live'; c.timer.running = true; c.timer.since = Date.now(); }
      c.closer = c.closer || S.closer; if (!c.closerEmail && S.me && S.me.email) c.closerEmail = S.me.email;
      CD.save(c); go('live', c.id);
      if (!c.prospect.name) CD.toast('Listening. Put their name in the Prospect tab when you can.');
      return c;
    });
  };

  // ---------- home ----------
  function home() {
    var q = queue(), appts = S.appts || [], now = Date.now(), isToday = S.day === CD.today();
    var upcoming = appts.filter(function (a) { var c = callForAppt(a); return !(c && c.status === 'done') && a.status !== 'cancelled' && a.status !== 'noshow'; });
    var next = upcoming.find(function (a) { return !isToday || new Date(a.startTime).getTime() > now - 45 * 60000; }) || upcoming[0];
    var openOnes = calls().filter(function (c) { return c.status === 'wrap' || c.status === 'live'; });
    var empty = openOnes.filter(isEmptyCall), unfinished = openOnes.filter(function (c) { return !isEmptyCall(c); });
    var overdue = q.filter(function (c) { return dueState(c)[0] === 'Overdue' || dueState(c)[0] === 'No date'; });
    var nameIn = h('input', { style: 'max-width:260px', placeholder: 'e.g. Errol', value: '' });
    var who = S.closer ? null : h('div', { class: 'card need-card' }, h('h2', { text: 'Who is on the desk?' }),
      h('div', { class: 'small muted', style: 'margin-top:4px', text: 'Your calls, closes and results are saved under this name' + (S.me && S.me.email ? ' and your sign-in (' + S.me.email + ')' : '') + ', so they follow you to any computer.' }),
      h('div', { class: 'row', style: 'margin-top:10px' }, nameIn, h('button', { class: 'btn primary', onclick: function () { if (nameIn.value.trim().length < 2) { CD.toast('Type your name'); return; } CD.setCloser(nameIn.value); R(); } }, 'Save')));
    var startNow = function () { var c = CD.newCall({ typeSet: true, loaded: true }); CD.save(c); go('prep', c.id); };
    var k = [who, guideCard(), textNewCard(), listenHelp(), doNow(unfinished, next, overdue, isToday), h('div', { class: 'row' }, h('h1', { text: 'Today' }), h('button', { class: 'btn sm', title: 'A call that is not on the calendar', onclick: startNow }, '+ Start a call now'), h('span', { class: 'spacer' }), searchBox(), h('input', { type: 'date', style: 'width:170px', value: S.day, onchange: function (e) { S.day = e.target.value || CD.today(); loadAppts(); } }), h('button', { class: 'btn', onclick: loadAppts }, 'Refresh')),
      h('div', { class: 'tiles' }, h('div', { class: 'tile' }, h('span', { class: 'label', text: isToday ? 'Calls today' : 'Calls ' + CD.fmtDay(S.day + 'T12:00') }), h('b', { text: S.appts ? String(appts.length) : '…' })),
        h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Follow-ups open' }), h('b', { text: String(q.length) })),
        h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Action needed' }), h('b', { text: String(unfinished.length + overdue.length) }))), searchResults()];
    if (S.apptErr) k.push(h('div', { class: 'banner red', text: 'Could not load the calendar: ' + S.apptErr }));
    // v6.7.0: say ahead of time when the desk sign-in ends before a call on the day's list is over
    var ends = CD.signIn && CD.signIn.ends, cut = ends && isToday ? upcoming.filter(function (a) { var t = new Date(a.startTime).getTime(); return t + 60 * 60000 > ends && t > now - 60 * 60000; })[0] : null;
    if (cut && ends > now) k.push(h('div', { class: 'banner amber', style: 'margin-bottom:10px', text: 'Heads up: your desk sign-in runs out at ' + CD.fmtTime(new Date(ends).toISOString()) + ', before your ' + CD.fmtTime(cut.startTime) + ' call with ' + apptName(cut) + ' is over. The desk will ask you to sign in again then. It takes about a minute.' }));
    if (empty.length) k.push(h('div', { class: 'row small muted', style: 'margin:0 0 10px' }, h('span', { text: empty.length + ' empty call' + (empty.length === 1 ? '' : 's') + ' opened by mistake (no name, nothing typed).' }), armed('Clear', 'Click again to clear', '', function () { empty.forEach(function (c) { delete S.calls[c.id]; if (CD.fin) delete CD.fin[c.id]; CD.forget(c.id); }); R(); })));
    if (unfinished.length) k.push(h('div', { class: 'card' }, h('h2', { text: 'Finish these' }), h('div', { class: 'list', style: 'margin-top:6px' }, unfinished.map(function (c) {
      return h('div', { class: 'item' }, h('div', { class: 'n' }, h('b', { text: c.prospect.name || 'Unnamed' }), h('div', { class: 'small muted', text: c.status === 'live' ? 'Call in progress' : 'Wrap-up not completed' })), h('button', { class: 'btn primary sm', onclick: function () { go(c.status, c.id); } }, c.status === 'live' ? 'Resume call' : 'Finish wrap-up'), armed('Reset', 'Click again', '', function () { CD.resetCall(c); }), armed('Cancel', 'Click again', 'danger', function () { CD.deleteCall(c); }));
    }))));
    if (next) {
      var nc = callForAppt(next);
      k.push(h('div', { class: 'card' }, h('div', { class: 'row' }, h('span', { class: 'label', text: 'Next appointment' }), h('span', { class: 'badge ' + (next.status === 'confirmed' ? 'green' : ''), text: next.status || 'booked' }), kindBadge(next.kind)),
        h('h2', { style: 'margin-top:6px', text: CD.fmtTime(next.startTime) + ' — ' + apptName(next) }), h('div', { class: 'muted', text: nc ? TYPES[nc.type] : 'Opens with the application and setter notes' }),
        next.kind && next.kind.key !== 'first' && next.kind.line ? h('div', { class: 'small', style: 'margin-top:4px', text: next.kind.label + '. ' + next.kind.line }) : null,
        h('button', { class: 'btn primary big', style: 'margin-top:12px', onclick: function () { openCall(next); } }, nc && nc.status === 'live' ? 'Resume call' : 'Prepare for this call')));
    } else if (S.appts) k.push(h('div', { class: 'card muted', text: appts.length ? 'No more calls on this day.' : 'No calls booked on this day.' }));
    var later = appts.filter(function (a) { return a !== next; });
    if (later.length) k.push(h('div', { class: 'card' }, h('h2', { text: isToday ? 'Also today' : 'Also this day' }), h('div', { class: 'list', style: 'margin-top:6px' }, later.map(function (a) {
      var c = callForAppt(a);
      return h('div', { class: 'item' }, h('div', { class: 't', text: CD.fmtTime(a.startTime) }), h('div', { class: 'n' }, h('div', { class: 'row' }, h('b', { text: apptName(a) }), kindBadge(a.kind)), h('div', { class: 'small muted', text: c && c.status === 'done' ? (c.outcomeLabel || c.outcome) : c ? TYPES[c.type] : (a.status || '') })), h('button', { class: 'btn sm', onclick: function () { openCall(a); } }, c && c.status === 'done' ? 'View' : 'Open'));
    }))));
    var shown = S.fuAll ? q : q.slice(0, 6);
    k.push(h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { text: 'Follow-ups' }), h('span', { class: 'small muted', text: q.length ? q.length + ' people, soonest first' : '' })), q.length ? h('div', { class: 'list', style: 'margin-top:6px' }, shown.map(function (c) {
      var d = dueState(c), reason = h('input', { placeholder: 'Why no further action?', style: 'display:none;margin-top:6px' });
      var line = (c.objection ? c.objection + ' · ' : '') + (c.followUp.what || 'No next action written') + (c.followUp.owner ? ' · ' + c.followUp.owner : '');
      return h('div', { class: 'item', style: 'flex-wrap:wrap' }, h('div', { class: 'n' }, h('div', { class: 'row' }, h('b', { text: c.prospect.name || 'Unnamed' }), h('span', { class: 'badge ' + d[1], text: d[0] }), h('span', { class: 'badge', text: c.outcome })),
        h('div', { class: 'small muted fu-line', title: line, text: line.length > 130 ? line.slice(0, 127) + '…' : line }), c._older ? h('div', { class: 'small faint', text: c._older + ' earlier call' + (c._older === 1 ? '' : 's') + ' with them (in search)' }) : null, reason),
        h('button', { class: 'btn primary sm', onclick: function () { startFollowUp(c); } }, c.outcome === 'Follow-up required' ? 'Start follow-up' : 'Start payment call'),
        h('button', { class: 'btn sm', onclick: function () { if (reason.style.display === 'none') { reason.style.display = 'block'; reason.focus(); return; } if (reason.value.trim().length < 4) { CD.toast('Write the reason first'); return; } c.closed = reason.value.trim(); CD.save(c); R(); } }, 'No further action'));
    })) : h('p', { class: 'muted', text: 'Nobody is waiting on you.' }),
      q.length > 6 ? h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: function () { S.fuAll = !S.fuAll; R(); } }, S.fuAll ? 'Show fewer' : 'Show all ' + q.length) : null));
    k.push(h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', onclick: startNow }, 'Start a call that is not on the calendar')));
    return h('div', { class: 'wrap' }, k);
  }

  // ---------- prepare ----------
  CD.briefBody = function (c) {
    var p = c.prospect, hd = CD.parseHandoff(c.handoff), com = BM.Go.find(function (g) { return g.id === p.commitment; });
    // v6.7.0 (Errol, Dec 18: "No matter where it comes from, we have to find a way to pre-populate the details"):
    // four parts, each one either filled or saying plainly what is not on file: where they came from, the application,
    // the setter, and what they wrote to us. A load that failed says so; it never reads as an empty record.
    var info = c.info || {}, conv = c.conv, none = function (t) { return h('p', { class: 'muted small', style: 'margin:6px 0 0', text: t }); };
    var phone = p.phone && !c.practice ? h('a', { href: 'tel:' + String(p.phone).replace(/[^\d+]/g, ''), 'data-cid': c.contactId || '', 'data-name': p.name || '', title: 'Dials from your own phone or computer, and logs the call on their contact' }, p.phone) : p.phone;
    var setter = ['Why now', 'Goals', 'Desired business', 'Primary obstacle', 'Decision-makers', 'Main objection', 'Time available', 'Restrictions', 'Setter notes', 'Human confirmation'].map(function (kk) { return [kk, hd[kk]]; }).filter(function (r) { return !CD.blankish(r[1]); });
    var priceLine = String(c.handoff || '').split(/\r?\n/).filter(function (l) { return /price/i.test(l) && l.indexOf(':') < 0; })[0];
    var dl = function (rs) { return h('dl', { class: 'kv', style: 'margin:8px 0 0' }, rs.filter(function (r) { return r[1]; }).map(function (r) { return [h('dt', { text: r[0] }), typeof r[1] === 'string' ? h('dd', { text: r[1] }) : h('dd', null, r[1])]; })); };
    var when = function (iso) { if (!iso) return ''; var d = new Date(iso); if (isNaN(d)) return ''; return (d.toDateString() === new Date().toDateString() ? 'today' : CD.fmtDay(iso)) + ' ' + CD.fmtTime(iso); };
    var out = [];
    if (c.contactId && !c.loaded && !c.practice) {
      out.push(h('div', { class: 'banner ' + (c.loadErr ? 'red' : 'amber'), text: c.loading ? 'Loading their details from HighLevel.' : c.loadErr ? 'Their details did not load. That is a loading problem, not an empty record: the application and setter notes may well be there.' : 'Their details have not been loaded yet.' }));
      if (!c.loading) out.push(h('button', { class: 'btn primary sm', style: 'margin:8px 0 14px', onclick: function () { CD.refreshContact(c); } }, 'Load their details'));
    }
    // 1. Where they came from
    var fromRows = [['Booking', c.bookedHow ? c.bookedHow + (c.bookedAt && when(c.bookedAt) ? ', ' + when(c.bookedAt) : '') : ''], ['Ad / hook', info.ad || p.adSource], ['First ad they clicked', info.firstAd], ['Campaign', info.campaign], ['Lead source', p.leadSource], ['Qualification', info.qualification], ['No-shows before', info.noShows ? String(info.noShows) : ''], ['Applications sent', info.applications > 1 ? String(info.applications) : ''], ['Webinar watched', p.webinarWatch], ['Time zone', p.timezone], ['Phone', phone], ['Email', p.email]];
    out.push(h('div', { class: 'label', text: 'Where they came from' }));
    out.push(h('p', { style: 'margin:6px 0 0;font-weight:600', text: info.cameFrom || p.origin || (c.contactId ? 'Not known yet.' : 'This call is not linked to a HighLevel contact, so nothing can be pulled in. Fill in what you know under Prospect details.') }));
    if (fromRows.some(function (r) { return r[1]; })) out.push(dl(fromRows));
    // 2. The application
    var rows = [['Background', p.background], ['Career stage', p.role], ['Kind of help', p.helpType], ['Wants to start', p.thinkingFor], ['Commitment answer', com ? com.label + '. ' + com.read : p.commitment]].concat(info.app || []);
    out.push(h('div', { class: 'label', style: 'margin-top:16px', text: 'From the application' }));
    out.push(rows.some(function (r) { return r[1]; }) ? dl(rows) : none(info.appMissing || (c.loaded || !c.contactId ? 'No application answers on file.' : 'Not loaded yet.')));
    // 3. The setter
    var tries = (c.touches || []).map(function (t) { return (t.who || 'Someone') + ', ' + when(t.at) + ': ' + ({ noanswer: 'no answer', spoke: 'spoke with them', voicemail: 'left a voicemail' }[t.outcome] || t.outcome); });
    out.push(h('div', { class: 'label', style: 'margin-top:16px', text: 'From the setter' }));
    out.push(setter.length ? dl(setter) : none(c.loaded || !c.contactId ? 'No setter notes on file. Nobody has written a hand-off for this person.' : 'Not loaded yet.'));
    if (tries.length) out.push(dl([['Call tries', h('div', null, tries.slice(0, 5).map(function (t) { return h('div', { text: t }); }))]]));
    if (priceLine) out.push(h('div', { class: 'small muted', style: 'margin-top:6px', text: priceLine }));
    // 4. What they wrote to us (DM chat with Sean, texts, email replies) and their phone calls
    if (c.contactId && !c.practice) {
      out.push(h('div', { class: 'label', style: 'margin-top:16px', text: conv && conv.dm ? 'From the ' + conv.dm + ' chat and texts' : 'From their messages' }));
      if (!conv) out.push(none(c.convErr ? 'Their messages did not load: ' + c.convErr : c.loaded ? 'Reading their messages.' : 'Not loaded yet.'));
      else {
        if (!conv.inbound) out.push(none(conv.found ? 'They have not written back on any channel yet.' : 'No messages on file for this contact.'));
        else {
          var chans = Object.keys(conv.channels || {}).join(', ');
          out.push(h('p', { class: 'small muted', style: 'margin:6px 0 0', text: 'They wrote ' + conv.inbound + ' message' + (conv.inbound === 1 ? '' : 's') + (chans ? ' (' + chans + ')' : '') + (conv.lastInbound && when(conv.lastInbound.at) ? ', last one ' + when(conv.lastInbound.at) : '') + '.' }));
          if (conv.summary && conv.summary.length) out.push(h('ul', { style: 'margin:6px 0 0;padding-left:18px' }, conv.summary.map(function (l) { return h('li', { style: 'margin:3px 0', text: l }); })));
          else out.push(h('div', { style: 'margin-top:6px' }, [h('div', { class: 'small muted', text: 'Their last messages, word for word:' })].concat((conv.quotes || []).map(function (q) { return h('div', { style: 'margin:4px 0 0', text: '"' + q.text + '"' }); }))));
        }
        if (conv.callCount) {
          var lc = conv.calls[0] || {};
          out.push(dl([['Phone calls', conv.callCount + ' on file. Last one ' + when(lc.at) + ': ' + (lc.inbound ? 'they called' : 'we called') + (lc.status ? ', ' + String(lc.status).replace(/-/g, ' ') : '') + (lc.seconds ? ' (' + (lc.seconds >= 60 ? Math.round(lc.seconds / 60) + ' min' : lc.seconds + ' sec') + ')' : '') + '.']]));
        }
      }
    }
    return out;
  };
  // v5.9.0 (Errol, Dec 15): the booking's Google Meet room and a ready text to the prospect, on the pre-call screen.
  // The desk never sends a text itself: "Open in Messages" opens his own messaging app with the text filled in.
  function meetFor(c) {
    if (c.meetLink) return c.meetLink;
    var a = (S.appts || []).find(function (x) { return x.id === c.apptId; });
    return (a && a.meetLink) || '';
  }
  // v5.10.1 (Errol, Dec 16): the text names whoever is signed in to the desk (the closer's saved name, else the
  // name from their sign-in). With no name known it speaks for the team instead of saying Errol.
  function closerFirst() {
    var n = String(S.closer || (S.me && S.me.name) || '').trim().split(/\s+/)[0] || '';
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : '';
  }
  function meetText(c, link) {
    var first = String(c.prospect.name || '').trim().split(/\s+/)[0] || 'there';
    var me = closerFirst();
    if (!me) return 'Hi ' + first + ', this is The Boss Maker team (not a bot). We\'re joining our scheduled meeting now. ' + link;
    return 'Hi ' + first + ', this is ' + me + ' from The Boss Maker (not a bot). I\'m joining our scheduled meeting now. ' + link;
  }
  // v6.5.0: the late-prospect reminder (latejoin.js) reuses this same joining text and the Text Meet link box
  CD.meetText = function (c) { var l = meetFor(c); return l ? meetText(c, l) : ''; };
  CD.openAppt = function (a) { openCall(a); return callForAppt(a); };
  function smsHref(phone, text) {
    var num = String(phone || '').replace(/[^\d+]/g, '');
    return 'sms:' + num + '?&body=' + encodeURIComponent(text);
  }
  function meetCard(c) {
    var link = meetFor(c), p = c.prospect;
    if (!link) return h('div', { class: 'card', id: 'cd-meet' }, h('div', { class: 'label', text: 'Google Meet' }), h('p', { class: 'muted small', style: 'margin:6px 0 0', text: 'No Meet link on this booking.' }));
    var who = closerFirst(); // a text nobody edited follows whoever is signed in now (a call can be opened on another closer's desk)
    if (c._smsText == null || (c._smsAuto !== false && c._smsWho !== who)) { c._smsText = meetText(c, link); c._smsAuto = true; c._smsWho = who; }
    var box = c._smsOpen ? h('div', { style: 'margin-top:10px' },
      h('label', { class: 'label', text: p.phone ? 'Text to ' + p.phone : 'Text (no phone on file, copy it instead)' }),
      h('textarea', { id: 'cd-meet-text', style: 'margin-top:6px;min-height:80px', value: c._smsText, oninput: function (e) { c._smsText = e.target.value; c._smsAuto = false; var a = document.getElementById('cd-meet-sms'); if (a) a.href = smsHref(p.phone, c._smsText); } }),
      h('div', { class: 'row', style: 'margin-top:6px' },
        c.contactId ? CD.textBtn(function () { return { contactId: c.contactId, name: p.name, phone: p.phone, text: c._smsText }; }, 'Send text', 'sm primary') : null,
        p.phone ? h('a', { id: 'cd-meet-sms', class: 'btn sm', href: smsHref(p.phone, c._smsText) }, 'Open in Messages') : null,
        h('button', { class: 'btn sm', onclick: function () { var t = c._smsText; (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { CD.toast('Copied'); }, function () { var ta = document.getElementById('cd-meet-text'); if (ta) { ta.select(); try { document.execCommand('copy'); CD.toast('Copied'); } catch (e) { CD.toast('Select the text and copy it'); } } }); } }, 'Copy'),
        h('button', { class: 'btn sm', onclick: function () { c._smsText = meetText(c, link); c._smsAuto = true; c._smsWho = closerFirst(); R(); } }, 'Reset text')),
      h('div', { class: 'small faint', style: 'margin-top:6px', text: c.contactId ? 'Send text sends it through HighLevel: iMessage first, else a text message from (347) 801-0920, and logs it on their contact. Open in Messages uses your own phone instead.' : 'This call is not linked to HighLevel, so Open in Messages fills the text in your own messaging app and you press Send.' })) : null;
    return h('div', { class: 'card', id: 'cd-meet' }, h('div', { class: 'label', text: 'Google Meet' }),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('a', { id: 'cd-meet-join', class: 'btn primary', href: link, target: '_blank', rel: 'noopener' }, 'Open Meet room'),
        h('button', { id: 'cd-meet-textbtn', class: 'btn' + (c._smsOpen ? ' on' : ''), onclick: function () { c._smsOpen = !c._smsOpen; R(); } }, 'Text Meet link'),
        h('span', { class: 'small muted', text: link.replace('https://', '') })),
      box);
  }
  function prep(c) {
    var p = c.prospect, prev = c.prevId ? S.calls[c.prevId] : null;
    var k = [h('div', { class: 'row' }, h('h1', { text: p.name || 'New call' }), c.apptTime ? h('span', { class: 'badge', text: CD.fmtWhen(c.apptTime) }) : null,
      c.contactId ? h('span', { class: 'spacer' }) : null, c.contactId ? CD.textBtn(function () { return { contactId: c.contactId, name: p.name, phone: p.phone, text: '' }; }, 'Text ' + (String(p.name || '').trim().split(/\s+/)[0] || 'them')) : null)];
    if (c.loading) k.push(h('p', { class: 'muted', text: 'Loading the application, setter notes and messages…' }));
    if (c.loadErr) k.push(h('div', { class: 'banner red' }, h('b', { text: 'Their details did not load from HighLevel. ' }), h('span', { text: c.loadErr + ' ' }), h('button', { class: 'btn sm', style: 'margin-left:6px', onclick: function () { CD.refreshContact(c); } }, 'Try again')));
    if (c.apptId) k.push(meetCard(c));
    k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: 'What kind of call is this?' }), h('div', { class: 'chips', style: 'margin-top:8px' }, Object.keys(TYPES).map(function (t) {
      return h('button', { class: 'chip' + (c.type === t ? ' on' : ''), onclick: function () { c.type = t; c.typeSet = true; if (t === 'payment') c.decide = 'enroll'; CD.save(c); R(); } }, TYPES[t]);
    })), h('div', { class: 'small faint', style: 'margin-top:6px', text: c.type === 'first' ? 'Full call: discover, recommend, close. About 45 minutes.' : c.type === 'followup' ? 'Recap, resolve what is open, decide. About 20 minutes.' : 'Confirm the terms, take the payment, log it. About 10 minutes.' })));
    // v6.9.0: their earlier bookings and how each ended, from HighLevel. Shown for anything but a plain first call.
    var kd = c.kind || ((S.appts || []).filter(function (x) { return x.id === c.apptId; })[0] || {}).kind;
    if (kd && !c.practice && (kd.key !== 'first' || (kd.earlier && kd.earlier.length) || kd.line)) k.push(h('div', { class: 'card' },
      h('div', { class: 'row' }, h('span', { class: 'label', text: 'Call history' }), kindBadge(kd, true)),
      kd.line ? h('p', { style: 'margin:8px 0 0;font-weight:600', text: kd.line }) : null,
      kd.earlier && kd.earlier.length ? h('dl', { class: 'kv', style: 'margin:8px 0 0' }, kd.earlier.map(function (e) {
        var what = String(e.statusLabel || '').replace(/^./, function (ch) { return ch.toUpperCase(); }) + (/follow[\s-]*up/i.test(e.title || '') ? ' (follow-up call)' : /strategy/i.test(e.title || '') ? ' (strategy session)' : '');
        return [h('dt', { text: e.when }), h('dd', { text: what })];
      })) : null,
      c.lastOutcome ? h('div', { class: 'small muted', style: 'margin-top:8px', text: 'Last outcome written to HighLevel: ' + c.lastOutcome }) : null,
      h('div', { class: 'small faint', style: 'margin-top:8px', text: 'From their bookings in HighLevel. The contact there carries the same label as a tag that starts with "call type:".' })));
    if (prev) k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: 'Last call · ' + CD.fmtDay(prev.updatedAt) }), h('dl', { class: 'kv', style: 'margin:8px 0 0' },
      [['Outcome', prev.outcomeLabel || prev.outcome], ['Open objection', prev.objection], ['Agreed next step', prev.followUp.what], ['Their outcome', prev.w.outcome], ['Why now', prev.w.whyNow]].filter(function (r) { return r[1]; }).map(function (r) { return [h('dt', { text: r[0] }), h('dd', { text: r[1] })]; }))));
    k.push(h('div', { class: 'card' }, CD.briefBody(c),
      c.contactId && c.loaded ? h('div', { class: 'row small faint', style: 'margin-top:14px' }, h('span', { text: 'Pulled from HighLevel ' + (c.loadedAt ? CD.fmtTime(new Date(c.loadedAt).toISOString()) : 'earlier') + '.' }), h('button', { class: 'btn sm', onclick: function () { CD.refreshContact(c); } }, 'Refresh details')) : null));
    if (c.type === 'first') k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: 'First read' }), h('div', { class: 'chips', style: 'margin-top:8px' }, BM.nv.map(function (o) { return h('button', { class: 'chip' + (p.fitRead === o ? ' on' : ''), onclick: function () { p.fitRead = p.fitRead === o ? '' : o; CD.save(c); R(); } }, o); })),
      h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Where they are now and whether to lead with goals or problems are picked on Why Now, once you have heard them talk.' })));
    var f = function (label, key, ph) { return h('div', null, h('label', { class: 'label', text: label }), h('input', { value: p[key] || '', placeholder: ph || '', oninput: function (e) { p[key] = e.target.value; CD.save(c); } })); };
    var manual = !c.contactId;
    k.push(h('details', { open: manual }, h('summary', { text: manual ? 'Prospect details' : 'Edit details' }), h('div', { class: 'in' }, h('div', { class: 'grid g2' }, f('Name', 'name'), f('Ad / hook', 'adSource', 'e.g. Ad2 Hook2'), f('Background (application)', 'background'), f('Current role', 'role'),
      h('div', null, h('label', { class: 'label', text: 'When they want to start' }), h('select', { onchange: function (e) { p.thinkingFor = e.target.value; CD.save(c); } }, [''].concat(BM.av).map(function (o) { return h('option', { value: o, selected: p.thinkingFor === o, text: o || '—' }); }))),
      h('div', null, h('label', { class: 'label', text: 'Commitment answer' }), h('select', { onchange: function (e) { p.commitment = e.target.value; CD.save(c); } }, [{ id: '', label: '—' }].concat(BM.Go).map(function (o) { return h('option', { value: o.id, selected: p.commitment === o.id, text: o.label }); }))),
      f('Came from', 'origin', 'e.g. Cold email, Meta ad'), f('Lead source', 'leadSource'), f('Webinar watched', 'webinarWatch', 'e.g. 78%')),
      h('label', { class: 'label', style: 'display:block;margin-top:10px', text: 'Setter hand-off (paste)' }), h('textarea', { value: c.handoff || '', placeholder: 'BOSS MAKER HAND-OFF — …', onchange: function (e) { c.handoff = e.target.value; CD.save(c); R(); } }))));
    k.push(h('div', { class: 'row', style: 'margin-top:16px' },
      h('button', { class: 'btn primary big', disabled: !S.closer && !c.closer, title: !S.closer && !c.closer ? 'Put your name in the top bar first' : '', onclick: function () { c.status = 'live'; c.timer.running = true; c.timer.since = Date.now(); c.closer = c.closer || S.closer; if (!c.closerEmail && S.me && S.me.email) c.closerEmail = S.me.email; CD.save(c); go('live', c.id); } }, 'Start the call'),
      c.apptId ? h('button', { class: 'btn danger', onclick: function () { c.outcome = 'No-show'; c.status = 'wrap'; CD.save(c); setStatus(c, 'noshow'); hlSync(c); go('wrap', c.id); } }, 'They did not show') : null,
      armed('Cancel this call', 'Click again to cancel', 'danger', function () { CD.deleteCall(c); }),
      c.apptId ? h('button', { class: 'btn', title: 'Marks the appointment cancelled in HighLevel', onclick: function () { setStatus(c, 'cancelled'); c.status = 'done'; c.outcome = 'Cancelled'; c.closed = 'Cancelled'; CD.save(c); hlSync(c); go('home', null); loadAppts(); } }, 'They cancelled the appointment') : null,
      h('button', { id: 'cd-resched-btn', class: 'btn' + (c._resched ? ' on' : ''), title: 'Pick a new date and time. Not counted as a cancellation or a no-show.', onclick: function () { c._resched = !c._resched; if (c._resched && c.apptId && !c._rsSlots) rsLoad(c); R(); } }, 'Reschedule')));
    if (c._resched) k.push(reschedPanel(c));
    return h('div', { class: 'wrap' }, k);
  }
  // v5.9.1 (Errol, Dec 15): Reschedule on the pre-call screen. Pick a day, see the open times on this booking's
  // calendar (or type another time), confirm, and the booking moves in HighLevel. HighLevel's calendar sync moves the
  // Google Calendar event, and this call record keeps its notes and follows the booking to the new day.
  // "Mark only" is kept for a call that was already rebooked somewhere else.
  function rsYmd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function rsLoad(c) {
    if (!c._rsDay) { var t = new Date(); t.setDate(t.getDate() + 1); c._rsDay = rsYmd(t); }
    c._rsSlots = 'loading'; c._rsErr = ''; c._rsPick = ''; c._rsConfirm = false; R();
    var day = c._rsDay;
    return CD.api('/api/appointments/' + encodeURIComponent(c.apptId) + '/slots?date=' + encodeURIComponent(day)).then(function (j) {
      if (c._rsDay !== day) return;
      c._rsSlots = j.slots || []; c._rsErr = j.error || ''; R();
    }, function (e) { if (c._rsDay !== day) return; c._rsSlots = []; c._rsErr = 'Could not load open times: ' + e.message; R(); });
  }
  function reschedPanel(c) {
    var first = String(c.prospect.name || 'the lead').split(' ')[0];
    var finish = function (iso, note) {
      c.status = 'done'; c.outcome = 'Rescheduled'; c.closed = 'Rescheduled'; c.rescheduledTo = iso || ''; delete c._resched;
      CD.log(c, note); CD.save(c); hlSync(c); go('home', null); loadAppts(); CD.toast('Marked rescheduled');
    };
    var markOnly = h('button', { class: 'btn sm', title: 'Nothing changes in HighLevel', onclick: function () {
      finish(c._rsPick || '', c._rsPick ? 'Rescheduled to ' + CD.fmtWhen(c._rsPick) + ' (already rebooked; HighLevel not changed here)' : 'Rescheduled (new time not set here; HighLevel not changed)');
    } }, 'Mark only, already rebooked');
    if (!c.apptId) return h('div', { class: 'card', id: 'cd-resched', style: 'margin-top:12px' }, h('div', { class: 'label', text: 'Reschedule' }),
      h('p', { class: 'small muted', style: 'margin:6px 0 10px', text: 'This call has no booking in HighLevel, so there is nothing to move. You can still mark it rescheduled.' }), markOnly);
    var today = rsYmd(new Date());
    var dayBox = h('input', { id: 'cd-resched-day', type: 'date', min: today, value: c._rsDay || '', style: 'width:180px', onchange: function (e) { c._rsDay = e.target.value; if (c._rsDay) rsLoad(c); } });
    var slots = c._rsSlots;
    var slotArea = slots === 'loading' ? h('p', { class: 'small muted', text: 'Loading open times…' })
      : c._rsErr ? h('div', { class: 'banner red', text: c._rsErr })
      : Array.isArray(slots) && !slots.length ? h('p', { class: 'small muted', text: 'No open times on this day. Pick another day, or type a time below.' })
      : Array.isArray(slots) ? h('div', { id: 'cd-resched-slots', class: 'chips', style: 'margin-top:4px' }, slots.map(function (iso) {
          return h('button', { class: 'chip' + (c._rsPick === iso ? ' on' : ''), onclick: function () { c._rsPick = iso; c._rsOwn = false; c._rsConfirm = false; R(); } }, CD.fmtTime(iso));
        })) : null;
    var timeBox = h('input', { id: 'cd-resched-time', type: 'time', style: 'width:140px', value: c._rsOwn && c._rsPick ? ('0' + new Date(c._rsPick).getHours()).slice(-2) + ':' + ('0' + new Date(c._rsPick).getMinutes()).slice(-2) : '', onchange: function (e) {
      if (!e.target.value || !c._rsDay) return;
      var d = new Date(c._rsDay + 'T' + e.target.value);
      if (isNaN(d.getTime())) return;
      c._rsPick = d.toISOString(); c._rsOwn = true; c._rsConfirm = false; R();
    } });
    var pick = c._rsPick, past = pick && new Date(pick).getTime() < Date.now();
    var move = function () {
      c._rsBusy = true; R();
      var from = c.apptTime;
      CD.api('/api/appointments/' + encodeURIComponent(c.apptId) + '/reschedule', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ startTime: pick }) })
        .then(function (j) {
          var to = j.startTime || pick;
          c.rescheduledFrom = from || j.from || ''; c.rescheduledTo = to; c.apptTime = to; c.apptStatus = 'confirmed';
          c.reschedules = (c.reschedules || []).concat([{ from: c.rescheduledFrom, to: to, at: new Date().toISOString(), by: S.closer || '' }]);
          ['_resched', '_rsSlots', '_rsPick', '_rsOwn', '_rsConfirm', '_rsBusy', '_rsErr', '_rsDay'].forEach(function (k) { delete c[k]; });
          CD.log(c, 'Rescheduled' + (from ? ' from ' + CD.fmtWhen(from) : '') + ' to ' + CD.fmtWhen(to) + ' (moved in HighLevel; HighLevel sends ' + first + ' its rescheduled text and email)');
          CD.save(c); hlSync(c, 'Rescheduled'); go('home', null); loadAppts(); CD.toast('Moved to ' + CD.fmtWhen(to));
        }, function (e) { c._rsBusy = false; c._rsConfirm = false; R(); CD.toast('Not moved: ' + e.message); });
    };
    var action = !pick ? h('p', { class: 'small faint', style: 'margin:8px 0 0', text: 'Pick an open time, or type one.' })
      : past ? h('div', { class: 'banner red', text: 'That time is in the past. Pick another.' })
      : !c._rsConfirm ? h('button', { id: 'cd-resched-move', class: 'btn primary', onclick: function () { c._rsConfirm = true; R(); } }, 'Move to ' + CD.fmtWhen(pick))
      : h('div', { id: 'cd-resched-confirm', class: 'banner', style: 'margin-top:4px' },
          h('div', { text: 'Move ' + (c.prospect.name || 'this call') + ' to ' + CD.fmtWhen(pick) + '? HighLevel texts and emails ' + first + ' the new time, and your reminders move with it.' }),
          h('div', { class: 'row', style: 'margin-top:8px' },
            h('button', { id: 'cd-resched-yes', class: 'btn primary', disabled: !!c._rsBusy, onclick: move }, c._rsBusy ? 'Moving…' : 'Yes, move it'),
            h('button', { class: 'btn', disabled: !!c._rsBusy, onclick: function () { c._rsConfirm = false; R(); } }, 'Back')));
    return h('div', { class: 'card', id: 'cd-resched', style: 'margin-top:12px' }, h('div', { class: 'label', text: 'Reschedule' + (c.apptTime ? ' · now ' + CD.fmtWhen(c.apptTime) : '') }),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'small muted', text: 'Day' }), dayBox),
      h('div', { class: 'label', style: 'margin-top:10px', text: 'Open times' }), slotArea,
      h('div', { class: 'row', style: 'margin-top:10px' }, h('span', { class: 'small muted', text: 'Or another time' }), timeBox,
        c._rsOwn ? h('span', { class: 'small faint', text: 'Not one of the open times. It is still checked so it never lands on another call.' }) : null),
      h('div', { style: 'margin-top:10px' }, action),
      h('div', { class: 'row', style: 'margin-top:12px' }, markOnly, h('span', { class: 'small faint', text: 'Already rebooked somewhere else? Mark it without moving anything.' })));
  }
  function setStatus(c, status) {
    if (!c.apptId) return;
    CD.api('/api/appointments/' + encodeURIComponent(c.apptId) + '/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: status }) })
      .then(function () { c.apptStatus = status; CD.save(c); }, function (e) { CD.toast('HighLevel was not updated: ' + e.message); });
  }
  // ---------- v6.8.0: outcome write-back to HighLevel ----------
  // When a call's outcome is final (Complete and move on, They did not show, They cancelled, Reschedule) the desk
  // posts it to /api/outcome, which writes Last Call Outcome and its date on the contact and, for a sale, the Sale
  // Amount, the won opportunity and the sale-logged tag. Sent in the background: nothing on the screen waits for it,
  // and a failure only leaves a note on the call record (c.hlSync) so it can be seen and tried again with Save changes.
  // Never for practice or private calls, or calls with no HighLevel contact. Reopening a call undoes nothing in HighLevel.
  function hlSale(c) { // the real amount of the plan the closer logged, or null when it cannot be trusted
    try {
      if (c.outcome !== 'Enrolled' || !c.enrolled) return null;
      var p0 = CD.plans.get(c.enrolled.planId), t = c.enrolled.total;
      if (!p0 || p0.type === 'deposit' || typeof t !== 'number' || !isFinite(t) || t <= 0 || t > p0.total) return null;
      return { amount: Math.round(t * 100) / 100, planId: p0.id, planType: p0.type };
    } catch (e) { return null; }
  }
  function hlSync(c, as) {
    try {
      var outcome = as || (c && c.outcome);
      if (!c || c.practice || c.private || !c.contactId || !outcome) return;
      var sale = as ? null : hlSale(c), label = as || c.outcomeLabel || c.outcome;
      var key = [outcome, label, sale ? sale.planId + ':' + sale.amount : ''].join('|'), prev = c.hlSync, id = c.id, at = new Date().toISOString();
      if (prev && prev.key === key && (prev.ok || (prev.pending && Date.now() - Date.parse(prev.at || 0) < 60000))) return; // already written, or on its way
      c.hlSync = { at: at, key: key, pending: true }; CD.save(c);
      var done = function (r) { var cc = S.calls[id]; if (!cc || !cc.hlSync || cc.hlSync.key !== key) return; r.at = at; r.key = key; cc.hlSync = r; CD.save(cc); };
      CD.api('/api/outcome', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contactId: c.contactId, callId: c.id, outcome: outcome, label: label, amount: sale ? sale.amount : null, planId: sale ? sale.planId : '' }) })
        .then(function (j) { done({ ok: !!(j && j.ok), error: String((j && j.error) || '').slice(0, 300), steps: (j && j.steps) || null }); },
          function (e) { done({ ok: false, error: String((e && e.message) || e).slice(0, 300) }); });
    } catch (e) { }
  }
  CD.hlSync = hlSync;
  function hlLine(c) { // one quiet line on the wrap-up screen, so a write that failed can be seen
    try {
      var x = c.hlSync; if (!x || c.practice) return null;
      if (x.pending) return h('div', { class: 'small faint', style: 'margin-top:6px', text: 'HighLevel: writing the outcome…' });
      if (x.ok) return h('div', { class: 'small faint', style: 'margin-top:6px', text: 'HighLevel: outcome written ' + CD.fmtWhen(x.at) + '.' });
      return h('div', { class: 'small', style: 'margin-top:6px;color:var(--red)', text: 'HighLevel was not fully updated (' + (x.error || 'no answer') + '). Save changes tries again.' });
    } catch (e) { return null; }
  }

  // ---------- wrap-up ----------
  function draftKey(c) { return c.outcome === 'Enrolled' ? 'enrolled' : c.outcome === 'Reserved with deposit' ? 'deposit' : (c.outcome === 'Follow-up required' || c.outcome === 'Payment pending') ? 'followup' : (c.outcome === 'Not a fit' || c.outcome === 'Not moving forward') ? 'notfit' : 'open'; }
  function crmNote(c) {
    var w = c.w, ln = ['CLOSING DESK — ' + (c.prospect.name || 'Unnamed') + ' · ' + TYPES[c.type] + ' · ' + CD.fmtDay(c.updatedAt || c.createdAt), 'Closer: ' + (c.closer || '—'), 'Outcome: ' + (c.outcomeLabel || c.outcome || '—')];
    var add = function (l, v) { if (v) ln.push(l + ': ' + v); };
    add('Open objection', c.objection); add('Next action', c.followUp.what); add('When', c.followUp.date ? CD.fmtWhen(c.followUp.date) : ''); add('Owner', c.followUp.owner);
    add('Why now', w.whyNow); add('Desired outcome', w.outcome); add('Main problem', w.problem); add('What they tried', w.tried); add('Cost of waiting', w.cost); add('Money / funding', w.money); add('Ad spend readiness', (w.adSpend || '') + (w.adSpend !== 'Yes' && c.vars.adSpendPlan ? ' (override \u2014 alternate acquisition plan: ' + c.vars.adSpendPlan + ')' : '')); add('Decision-maker', w.decision);
    var st = BM.Yo.find(function (y) { return y.id === c.prospect.startingPoint; }); add('Starting point', st && st.label);
    add('Beliefs heard', BM.Qt.filter(function (b) { return c.beliefs[b.id]; }).map(function (b) { return b.label; }).join(', '));
    if (c.enrolled) { var p = P.withPromo(P.get(c.enrolled.planId), c.enrolled.promo); ln.push('Plan: ' + p.name + ' · total ' + CD.money(p.total) + ' · ' + P.schedule(p).join(' · '), 'Payment: operator-attested (ref: ' + c.enrolled.ref + ') — not provider-verified', 'Protection: ' + BM.Wt.labels[c.enrolled.protection]); }
    (c.audit || []).forEach(function (a) { ln.push('CORRECTION ' + CD.fmtWhen(a.t) + ': reopened by ' + a.by + ' \u2014 ' + a.reason + (a.previous && a.previous.outcomeLabel ? ' (was: ' + a.previous.outcomeLabel + ')' : '')); });
    add('Recording', c.recording.url); add('Notes', c.notes);
    return ln.join('\n');
  }
  var REC_FIELDS = [['whyNow'], ['outcome'], ['problem'], ['tried'], ['cost'], ['trustNeeds'], ['money'], ['decision'], ['leverage']];
  function runRecording(c, transcript, found) {
    var fields = REC_FIELDS.map(function (r) { var d = BM.ml.find(function (m) { return m.id === r[0]; }); return { key: 'w.' + r[0], label: d.label, kind: 'text' }; }).filter(function (f) { return !c.w[f.key.slice(2)]; });
    if (!c.objection) fields.push({ key: 'objection', label: 'The real outstanding objection, if any', kind: 'text' });
    if (!c.followUp.what) fields.push({ key: 'followUp.what', label: 'Agreed next step', kind: 'text' });
    if (!c.followUp.date) fields.push({ key: 'followUp.date', label: 'Follow-up call date and time', kind: 'datetime' });
    var body = { fields: fields, known: { Name: c.prospect.name, Background: c.prospect.background }, closer: c.closer, callType: c.type };
    if (transcript) { body.transcript = transcript; if (c.recording.url && !found) body.url = c.recording.url; /* v6.8.3: a pasted transcript wins over the link; the link is kept on the score */ } else body.url = c.recording.url;
    if (found) { body.url = found.url; body.title = found.title; body.date = found.date; }
    c.recBusy = true; c.recErr = ''; c.recNote = ''; R();
    return CD.api('/api/recording', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(function (j) {
      c.sug = j.fields || {}; c.recording.score = j.score || null; c.recording.filledAt = new Date().toISOString();
      var n = Object.keys(c.sug).length, sc = j.score;
      c.recNote = (n ? n + ' line' + (n === 1 ? '' : 's') + ' to check below.' : fields.length ? 'The recording had nothing new for the blank fields.' : 'Every field was already filled, so there was nothing to add.') + (sc ? ' Scored ' + sc.total + ' / 100.' : '');
    }, function (e) { c.recErr = e.message; c.recNote = ''; }).then(function () { c.recBusy = false; CD.save(c); R(); });
  }
  function setPath(c, key, val) { if (key.slice(0, 2) === 'w.') c.w[key.slice(2)] = val; else if (key === 'objection') c.objection = val; else if (key === 'followUp.what') c.followUp.what = val; else if (key === 'followUp.date') c.followUp.date = val; }
  function sugLabel(key) { if (key.slice(0, 2) === 'w.') { var d = BM.ml.find(function (m) { return m.id === key.slice(2); }); return d ? d.label : key; } return { objection: 'Outstanding objection', 'followUp.what': 'Next action', 'followUp.date': 'Follow-up date' }[key] || key; }
  // v6.0.0: after the call the desk looks for the call's Fathom recording itself (Fathom API) and fills from it.
  // Fathom needs a few minutes after the call ends, so it looks again every minute for 20 minutes while this screen is open.
  function fathomFind(c, manual) {
    if (c.recBusy || c.fathom && c.fathom.busy) return;
    c.fathom = c.fathom || { tries: 0 }; c.fathom.busy = true; c.fathom.tries++; if (manual) c.fathom.note = 'Looking for the recording…'; R();
    var q = '?meet=' + encodeURIComponent(c.meetLink || '') + '&email=' + encodeURIComponent(c.prospect.email || '') + '&name=' + encodeURIComponent(c.prospect.name || '') + '&since=' + encodeURIComponent(c.apptTime || c.createdAt || '');
    CD.api('/api/fathom/find' + q).then(function (j) {
      c.fathom.busy = false;
      if (j.configured === false) { c.fathom.off = true; c.fathom.note = ''; return; }
      if (!j.found || !j.ready) { c.fathom.note = j.found ? 'Fathom found the call but the transcript is not ready yet. Looking again in a minute.' : 'No Fathom recording for this call yet. Looking again in a minute.'; return; }
      c.fathom.done = true; c.fathom.note = 'Found the Fathom recording (' + (j.title || 'this call') + ').';
      c.recording.url = j.url || c.recording.url; CD.save(c);
      runRecording(c, j.transcript, j);
    }, function (e) { c.fathom.busy = false; c.fathom.note = 'Could not ask Fathom: ' + e.message; }).then(function () { CD.save(c); R(); });
  }
  setInterval(function () {
    var c = CD.cur(); if (!c || S.screen !== 'wrap' || c.status === 'done') return;
    var f = c.fathom || {}; if (f.off || f.done || f.busy || c.recBusy || (c.recording.score && c.recording.url) || (f.tries || 0) >= 20) return;
    fathomFind(c);
  }, 60000);
  CD.fathomFind = fathomFind;
  CD.recBox = function (c) {
      var ta = h('textarea', { placeholder: 'No Fathom link? Paste the transcript here.' });
      var f = c.fathom || {};
      var rec = h('div', { class: 'card' }, h('div', { class: 'label', text: 'Recording' }), h('div', { class: 'small faint', text: f.off ? 'Paste the Fathom share link. The recording fills what is still blank and scores the call. You check each line before it is kept.' : 'The desk finds this call\'s Fathom recording by itself a few minutes after the call and fills what is still blank. You check each line before it is kept. You can also paste the share link.' }),
        !f.off && !f.done && !(c.recording.score) ? h('div', { class: 'row small', style: 'margin-top:6px' }, h('span', { class: 'muted', text: f.note || 'Not looked yet.' }), h('button', { class: 'btn sm', disabled: f.busy || c.recBusy, onclick: function () { fathomFind(c, true); } }, f.busy ? 'Looking…' : 'Find it now')) : f.done && f.note ? h('div', { class: 'small', style: 'margin-top:6px;color:var(--green)', text: f.note }) : null,
        h('div', { class: 'row', style: 'margin-top:8px' }, h('input', { style: 'flex:1;min-width:220px', value: c.recording.url || '', placeholder: 'https://fathom.video/share/…', oninput: function (e) { c.recording.url = e.target.value.trim(); CD.save(c); } }),
          h('button', { class: 'btn primary', disabled: c.recBusy, onclick: function () { var pasted = ta.value.trim().length >= 200; if (!c.recording.url && !pasted) { CD.toast('Add the link or paste the transcript'); return; } runRecording(c, pasted ? ta.value : ''); } }, c.recBusy ? 'Reading…' : 'Fill from recording')),
        h('details', { open: !!c.recErr }, h('summary', { text: 'Paste a transcript instead' }), h('div', { class: 'in' }, ta)), // v6.8.3: opens by itself when the link could not be read
        c.recErr ? h('div', { class: 'banner red', style: 'margin-top:8px', text: c.recErr }) : null,
        !c.recErr && !c.recBusy && c.recNote ? h('div', { class: 'banner green', style: 'margin-top:8px', text: c.recNote }) : null);
      var keys = Object.keys(c.sug || {});
      if (keys.length) rec.appendChild(h('div', { style: 'margin-top:12px' }, h('div', { class: 'row' }, h('div', { class: 'label', text: 'From the recording · check before keeping' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm good', onclick: function () { keys.forEach(function (kk) { setPath(c, kk, c.sug[kk]); }); c.sug = {}; CD.save(c); R(); } }, 'Keep all')),
        keys.map(function (kk) { return h('div', { class: 'item sug', style: 'padding-left:10px' }, h('div', { class: 'n' }, h('div', { class: 'label', text: sugLabel(kk) }), h('div', { text: kk === 'followUp.date' ? CD.fmtWhen(c.sug[kk]) : c.sug[kk] })), h('button', { class: 'btn sm good', onclick: function () { setPath(c, kk, c.sug[kk]); delete c.sug[kk]; CD.save(c); R(); } }, 'Keep'), h('button', { class: 'btn sm', onclick: function () { delete c.sug[kk]; CD.save(c); R(); } }, 'Drop')); })));
      return rec;
  };
  function wrap(c) {
    var done = c.status === 'done', needsNext = CD.OPEN_OUTCOMES.indexOf(c.outcome) >= 0, locked = !!c.enrolled;
    var k = [h('div', { class: 'row' }, h('h1', { text: 'Complete appointment' }), h('span', { class: 'badge', text: c.prospect.name || 'Unnamed' }), h('span', { class: 'badge blue', text: TYPES[c.type] }), done ? h('span', { class: 'badge green', text: 'Completed' }) : null)];
    k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: '1 · What happened?' }), h('div', { class: 'chips', style: 'margin-top:8px' }, OUTCOMES.map(function (o) {
      var isEnroll = o === 'Enrolled' || o === 'Reserved with deposit';
      return h('button', { class: 'chip' + (c.outcome === o ? ' on' : ''), disabled: locked || (isEnroll && !c.enrolled), title: isEnroll && !c.enrolled ? 'Logged from the Decide step, after the acknowledgments and the payment reference.' : '', onclick: function () { c.outcome = o; CD.save(c); R(); } }, o);
    })), c.enrolled ? h('div', null, h('div', { class: 'banner green', style: 'margin-top:10px', text: c.outcomeLabel + '. ' + BM.q.enroll.highLevel }), h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: function () { c.stage = 'decision'; c.decide = 'enroll'; go('live', c.id); } }, 'Wrong plan or closer? Reopen it (logged)')) : h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Enrolled and Reserved are logged from the Decide step, so the terms are acknowledged first.' }),
      !c.enrolled && c.status !== 'done' && c.outcome !== 'No-show' ? h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: function () { c.status = 'live'; CD.save(c); go('live', c.id); } }, '← Back to the call') : null));
    if (c.outcome !== 'No-show') {
      k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: '2 · The real outstanding objection, if any' }), h('input', { style: 'margin-top:6px', value: c.objection || '', placeholder: 'One sentence. Leave blank if there is none.', oninput: function (e) { c.objection = e.target.value; CD.save(c); } })));
      k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: '3 · What happens next' }), h('input', { style: 'margin-top:6px', value: c.followUp.what || '', placeholder: needsNext ? 'Required: the specific next step' : 'e.g. onboarding email goes out today', oninput: function (e) { c.followUp.what = e.target.value; CD.save(c); } }),
        h('div', { class: 'grid g2', style: 'margin-top:10px' }, h('div', null, h('label', { class: 'label', text: '4 · By when' }), h('input', { type: 'datetime-local', value: c.followUp.date || '', oninput: function (e) { c.followUp.date = e.target.value; CD.save(c); } })),
          h('div', null, h('div', { class: 'label', text: 'Who owns it' }), h('div', { class: 'chips', style: 'margin-top:6px' }, ['Closer', 'Prospect', 'Both'].map(function (o) { return h('button', { class: 'chip' + (c.followUp.owner === o ? ' on' : ''), onclick: function () { c.followUp.owner = o; CD.save(c); R(); } }, o); }))))));
      k.push(CD.recBox(c));
      var sc = c.recording.score;
      if (sc) k.push(h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'label', text: 'One thing for your next call' }), h('span', { class: 'spacer' }), h('b', { text: sc.total + ' / 100' })), h('p', { style: 'margin:8px 0 0', text: sc.note || '' }), sc.redLine ? h('div', { class: 'banner red', style: 'margin-top:8px', text: sc.redLine }) : null,
        h('div', { class: 'small faint', style: 'margin-top:6px', text: CD.scoreBasis(sc) })));
      if (c.outcome && CD.fuDraftBox) k.push(CD.fuDraftBox(c)); // v5.12.0: follow-up written from this call
      var dk = draftKey(c), txt = CD.fillText(BM.Zb[dk], c), em = BM.Jb[dk];
      if (c.outcome) k.push(h('details', null, h('summary', { text: 'Standard follow-up templates and HighLevel note' }), h('div', { class: 'in' },
        h('div', { class: 'row' }, h('div', { class: 'label', text: 'Text' }), h('button', { class: 'btn sm', onclick: function () { CD.copy(txt); } }, 'Copy')), h('pre', { class: 'copy', text: txt }),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('div', { class: 'label', text: 'Email · ' + em.subject }), h('button', { class: 'btn sm', onclick: function () { CD.copy(CD.fillText(em.body, c)); } }, 'Copy')), h('pre', { class: 'copy', text: CD.fillText(em.body, c) }),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('div', { class: 'label', text: 'HighLevel note' }), h('button', { class: 'btn sm', onclick: function () { CD.copy(crmNote(c)); } }, 'Copy')), h('pre', { class: 'copy', text: crmNote(c) }),
        h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Nothing is sent from here. Copy, check and send it yourself.' }))));
    }
    k.push(h('details', null, h('summary', { text: 'Full record' }), h('div', { class: 'in' }, BM.ml.filter(function (m) { return !m.choices; }).map(function (m) { return h('div', { style: 'margin-top:8px' }, h('label', { class: 'label', text: m.label }), h('input', { value: c.w[m.id] || '', oninput: function (e) { c.w[m.id] = e.target.value; CD.save(c); } })); }),
      h('label', { class: 'label', style: 'display:block;margin-top:8px', text: 'Call notes' }), h('textarea', { value: c.notes || '', oninput: function (e) { c.notes = e.target.value; CD.save(c); } }))));
    if (!c.enrolled) k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: 'Testing, or opened the wrong call?' }), h('div', { class: 'small faint', style: 'margin:4px 0 8px', text: 'Reset wipes what was captured on this call and takes it back to Prepare. Cancel removes the call from the desk. Neither cancels the appointment in HighLevel: it goes back to confirmed if this desk had marked it.' }),
      h('div', { class: 'row' }, armed('Reset this call', 'Click again to reset', '', function () { CD.resetCall(c); }), armed('Cancel this call', 'Click again to cancel', 'danger', function () { CD.deleteCall(c); }))));
    var rev = h('input', { type: 'checkbox', checked: !!c.reviewed, onchange: function (e) { c.reviewed = e.target.checked; CD.save(c); } });
    k.push(h('div', { class: 'card' }, h('label', { class: 'check' }, rev, h('div', { text: 'I have reviewed the outcome and the next action.' })),
      h('button', { class: 'btn primary big', style: 'margin-top:8px', onclick: function () {
        if (!c.outcome) return CD.toast('Pick what happened');
        if (needsNext && !(c.followUp.what && c.followUp.date)) return CD.toast('This outcome needs a next action and a date');
        if (needsNext && !c.followUp.owner) return CD.toast('Pick who owns the next action');
        if (!c.reviewed) return CD.toast('Tick the review box');
        if (c.apptId && c.outcome !== 'No-show' && c.outcome !== 'Cancelled' && c.apptStatus !== 'showed') setStatus(c, 'showed');
        var wasDone = c.status === 'done';
        c.status = 'done'; CD.save(c);
        // v6.8.0: the outcome goes to HighLevel now. A call finished before 6.8.0 is left alone when it is only re-saved.
        if (!wasDone || c.hlSync) hlSync(c);
        go('home', null); loadAppts(); CD.toast('Saved');
      } }, done ? 'Save changes' : 'Complete and move on'),
      !c.recording.url && !done && c.outcome !== 'No-show' ? h('div', { class: 'small faint', style: 'margin-top:6px', text: 'No recording yet? Complete now and add the link later from the call list.' }) : null,
      hlLine(c)));
    return h('div', { class: 'wrap' }, k);
  }

  // ---------- results ----------
  function loadScores() { CD.api('/api/store/closerscores').then(function (j) { S.scores = (j.docs || []).map(function (d) { var x = d.data; if (!x.id) x.id = d.id; return x; }); R(); recheckScores(); }, function () { }); }
  // V5.11.1: scores made before the call-type rubric are read again once. Follow-ups and payment check-ins get the
  // follow-up rubric; first consultations keep their score. The old score is kept on the record ("original").
  S.recheck = S.recheck || { running: false, done: 0, todo: 0, changed: 0, failed: 0, tried: {} };
  function recheckScores(force) {
    var rc = S.recheck; if (rc.running) return;
    var list = S.scores.filter(function (x) { return x.id && (force || Number(x.rubricV || 0) < 2) && !rc.tried[x.id]; });
    if (!list.length) return;
    rc.running = true; rc.done = 0; rc.todo = list.length; rc.changed = 0; rc.failed = 0; R();
    var next = function () {
      var x = list.shift();
      if (!x) { rc.running = false; R(); CD.load().then(R); return; }
      rc.tried[x.id] = true;
      CD.api('/api/rescore/' + encodeURIComponent(x.id) + (force ? '?force=1' : ''), { method: 'POST' }).then(function (j) {
        if (j.status === 'error') rc.failed++;
        if (j.score) { var i = S.scores.indexOf(x); if (i >= 0) S.scores[i] = Object.assign({ id: x.id }, j.score); }
        if (j.status === 'rescored') rc.changed++;
      }, function () { rc.failed++; }).then(function () { rc.done++; R(); next(); });
    };
    next();
  }
  // V5.1: results per closer. Every call is in the shared store, so "Everyone" covers all closers on any computer.
  function closerOf(c) { return String(c.closer || '').trim() || 'No name'; }
  function stats(list) {
    var held = list.filter(function (c) { return c.outcome !== 'No-show'; }), en = list.filter(function (c) { return c.outcome === 'Enrolled'; }).length, rs = list.filter(function (c) { return c.outcome === 'Reserved with deposit'; }).length;
    return { booked: list.length, held: held.length, noShow: list.length - held.length, enrolled: en, reserved: rs, rate: held.length ? Math.round(100 * (en + rs) / held.length) : null };
  }
  function results() {
    var isOwner = !!(S.me && S.me.owner); if (!isOwner) S.who = 'me'; // v5.12.0: a closer sees only their own results
    var allDone = calls().filter(function (c) { return c.status === 'done' && c.outcome !== 'Cancelled' && c.outcome !== 'Rescheduled'; });
    var names = []; allDone.forEach(function (c) { var n = closerOf(c); if (names.indexOf(n) < 0) names.push(n); });
    var mine = function (c) { return CD.isMine(c); };
    var done = S.who === 'all' ? allDone : S.who === 'me' ? allDone.filter(mine) : allDone.filter(function (c) { return closerOf(c) === S.who; }), held = done.filter(function (c) { return c.outcome !== 'No-show'; });
    var who = !isOwner ? null : h('div', { class: 'chips', style: 'margin:10px 0 0' }, [['me', 'Me' + (S.closer ? ' (' + S.closer + ')' : '')], ['all', 'Everyone']].concat(names.filter(function (n) { return n.toLowerCase() !== String(S.closer).toLowerCase(); }).map(function (n) { return [n, n]; })).map(function (o) {
      return h('button', { class: 'chip' + (S.who === o[0] ? ' on' : ''), onclick: function () { S.who = o[0]; R(); } }, o[1]);
    }));
    var team = S.who === 'all' && names.length ? h('div', { class: 'card' }, h('h2', { text: 'By closer' }), h('table', { class: 'tbl' }, h('tr', null, ['Closer', 'Calls', 'Held', 'No-shows', 'Enrolled', 'Reserved', 'Close rate'].map(function (t) { return h('th', { text: t }); })),
      names.map(function (n) { var st = stats(allDone.filter(function (c) { return closerOf(c) === n; })); return h('tr', null, [n, st.booked, st.held, st.noShow, st.enrolled, st.reserved, st.rate === null ? '—' : st.rate + '%'].map(function (v) { return h('td', { text: String(v) }); })); }))) : null;
    var enrolled = done.filter(function (c) { return c.outcome === 'Enrolled'; }), reserved = done.filter(function (c) { return c.outcome === 'Reserved with deposit'; });
    var local = done.filter(function (c) { return c.recording.score; }).map(function (c) { var s = c.recording.score; return { id: s.id, date: (c.updatedAt || '').slice(0, 10), prospect: c.prospect.name, total: s.total, note: s.note, callTypeLabel: s.callTypeLabel, original: s.original }; });
    var srv = S.who === 'all' ? S.scores : S.scores.filter(function (x) { return S.who === 'me' ? (S.me && x.by === S.me.email) || (x.closer && String(x.closer).toLowerCase() === String(S.closer).toLowerCase()) : x.closer === S.who; });
    var blank = function (x) { return !x.total && !String(x.note || '').trim() && !(x.weak && x.weak.length); };
    var scores = srv.filter(function (x) { return !blank(x); }).concat(local.filter(function (l) { return !blank(l); }).filter(function (l) { return !srv.some(function (s) { return (l.id && s.id === l.id) || (s.prospect === l.prospect && s.date === l.date); }); })).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    var avg = scores.length ? Math.round(scores.reduce(function (a, s) { return a + (s.total || 0); }, 0) / scores.length) : null;
    var old = CD.oldSessions().filter(function (e) { return !S.calls['v4_' + String(e.id).replace(/[^A-Za-z0-9._-]/g, '')]; });
    return h('div', { class: 'wrap' }, h('h1', { text: S.who === 'me' ? 'My results' : S.who === 'all' ? 'Everyone\'s results' : S.who + '\'s results' }), who, team,
      old.length ? h('div', { class: 'card' }, h('b', { text: old.length + ' saved call' + (old.length === 1 ? '' : 's') + ' from the old desk on this device.' }), h('div', { class: 'small muted', text: 'Importing copies them here as history. Follow-ups from the last 30 days go into your queue. The old desk keeps its own copy.' }), h('button', { class: 'btn primary', style: 'margin-top:8px', onclick: function () { var n = CD.importOld(); CD.toast('Imported ' + n + ' call' + (n === 1 ? '' : 's')); R(); } }, 'Import them')) : null,
      h('div', { class: 'tiles' }, h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Calls held' }), h('b', { text: String(held.length) })), h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Enrolled / reserved' }), h('b', { text: enrolled.length + ' / ' + reserved.length })), h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Average call score' }), h('b', { text: avg === null ? '—' : String(avg) }))),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { text: 'Scored calls' }), h('span', { class: 'spacer' }), S.recheck.running ? null : h('button', { class: 'btn sm', title: 'Reads every scored recording again and scores it on the rubric for its call type', onclick: function () { S.recheck.tried = {}; recheckScores(true); } }, 'Re-check all scores')),
        S.recheck.running ? h('div', { class: 'banner amber', style: 'margin-top:8px', text: 'Re-checking past scores by call type: ' + S.recheck.done + ' of ' + S.recheck.todo + ' done. Follow-ups and payment calls get the follow-up rubric.' })
          : S.recheck.todo ? h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Re-checked ' + S.recheck.todo + ' past score' + (S.recheck.todo === 1 ? '' : 's') + ': ' + S.recheck.changed + ' re-scored with the follow-up rubric' + (S.recheck.failed ? ', ' + S.recheck.failed + ' could not be read again' : '') + '.' }) : null,
        scores.length ? h('div', { class: 'list', style: 'margin-top:6px' }, scores.slice(0, 30).map(function (s) { return h('div', { class: 'item' }, h('div', { class: 't', text: s.date || '' }), h('div', { class: 'n' }, h('b', { text: s.prospect || 'Unnamed' }), s.callTypeLabel ? h('span', { class: 'badge', style: 'margin-left:6px', text: s.callTypeLabel }) : null, h('div', { class: 'small muted', text: s.note || '' })), h('div', { style: 'text-align:right' }, h('b', { text: String(s.total) }), s.original && s.original.total !== s.total ? h('div', { class: 'small faint', text: 'was ' + s.original.total }) : null)); })) : h('p', { class: 'muted', text: 'No scored calls yet. A call is scored when you fill it from its recording.' })),
      h('div', { class: 'card' }, h('h2', { text: 'All calls' }), done.length ? h('div', { class: 'list', style: 'margin-top:6px' }, done.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); }).slice(0, 60).map(function (c) { return h('div', { class: 'item' }, h('div', { class: 't', text: CD.fmtDay(c.updatedAt) }), h('div', { class: 'n' }, h('b', { text: c.prospect.name || 'Unnamed' }), h('div', { class: 'small muted', text: TYPES[c.type] + ' · ' + (c.outcomeLabel || c.outcome) })), h('button', { class: 'btn sm', onclick: function () { go('wrap', c.id); } }, 'Open')); })) : h('p', { class: 'muted', text: 'No completed calls yet.' })));
  }

  // ---------- render + boot ----------
  CD.render = function () {
    var c = CD.cur(), body;
    if (S.screen === 'live' && c) body = L.render(c);
    else if (S.screen === 'prep' && c) body = prep(c);
    else if (S.screen === 'wrap' && c) body = c.practice && CD.practiceWrap ? CD.practiceWrap(c) : wrap(c);
    else if (S.screen === 'practice' && CD.practiceView) body = CD.practiceView();
    else if (S.screen === 'results') body = results();
    else if (S.screen === 'coach' && CD.coachView) body = CD.coachView();
    else { S.screen = 'home'; body = home(); }
    root.innerHTML = ''; root.appendChild(header());
    (Array.isArray(body) ? body : [body]).forEach(function (b) { if (b) (Array.isArray(b) ? b : [b]).forEach(function (x) { if (x) root.appendChild(x); }); });
  };
  window.addEventListener('error', function (e) { try { CD.toast('Something went wrong: ' + e.message); } catch (x) { } });
  CD.render();
  CD.load().then(function () { R(); return loadAppts(); });
})();
