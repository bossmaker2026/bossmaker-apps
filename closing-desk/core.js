/* Closing Desk V5.1 — core: helpers, storage, placeholders, payment-plan rules.
   Content (scripts, objections, plans, terms) lives in data.js and is never reworded here. */
(function () {
  'use strict';
  var BM = window.BM;
  var CD = window.CD = { BM: BM };

  // ---------- DOM helper ----------
  CD.h = function (tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'open' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  };
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }
  CD.esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  CD.money = function (n) { return isFinite(Number(n)) && String(n).trim() !== '' ? '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 }) : ''; };
  CD.toast = function (msg) {
    var t = CD.h('div', { class: 'toast', text: msg }); document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2200);
  };
  CD.copy = function (text) {
    try { navigator.clipboard.writeText(text).then(function () { CD.toast('Copied'); }, function () { CD.toast('Copy failed: select and copy by hand'); }); }
    catch (e) { CD.toast('Copy failed: select and copy by hand'); }
  };
  CD.fmtTime = function (iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };
  CD.fmtDay = function (iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); };
  CD.fmtWhen = function (iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? String(iso) : CD.fmtDay(iso) + ' ' + CD.fmtTime(iso); };
  CD.today = function () { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };

  // ---------- app state ----------
  var S = CD.S = { screen: 'home', day: CD.today(), appts: null, apptErr: '', calls: {}, cur: null, drawer: null, sync: 'local', closer: '', scores: [], me: null, who: 'me', viewMenu: false };
  var LS_CALLS = 'bmcd5.calls', LS_CLOSER = 'bmcd5.closer';
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  // ---------- v6.7.0: say so when the desk's sign-in has run out, instead of going quiet ----------
  // Dec 18, 2026: the Cloudflare Access sign-in ran out at 9:43 AM and the 10:30 call opened with nothing on it.
  // The desk now shows a bar across the top the moment the sign-in time passes or a server call cannot get through,
  // with one button to reload and sign in. When nobody is mid-call or typing it reloads by itself, once.
  CD.signIn = { ends: 0, lost: false };
  CD.signInBar = function () {
    var st = CD.signIn, el = document.getElementById('cd-signin'), expired = !!st.ends && Date.now() >= st.ends;
    if (!st.lost && !expired) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'cd-signin'; el.setAttribute('role', 'alert');
      el.style.cssText = 'position:sticky;top:0;z-index:9999;background:#5a1d17;color:#fff;padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:15px;border-bottom:2px solid #f3aaa1';
      document.body.insertBefore(el, document.body.firstChild);
    }
    el.innerHTML = '';
    el.appendChild(CD.h('b', { text: expired ? 'Your desk sign-in ran out at ' + CD.fmtTime(new Date(st.ends).toISOString()) + '. Nothing can load until you sign in again.' : 'The desk cannot reach its server. Your sign-in has most likely run out, so nothing can load until you sign in again.' }));
    el.appendChild(CD.h('span', { text: 'What you typed is saved in this browser.' }));
    el.appendChild(CD.h('button', { class: 'btn primary', onclick: function () { location.reload(); } }, 'Reload and sign in'));
    if (!expired) return;
    var ae = document.activeElement, typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName), quiet = ['home', 'prep', 'results', 'coach'].indexOf(S.screen) >= 0, last = 0;
    try { last = Number(sessionStorage.getItem('bmcd.signinReload')) || 0; } catch (e) { }
    if (quiet && !typing && Date.now() - last > 10 * 60000) { try { sessionStorage.setItem('bmcd.signinReload', String(Date.now())); } catch (e) { return; } location.reload(); }
  };
  setInterval(function () { CD.signInBar(); }, 30000);
  CD.api = function (path, opt) {
    return fetch(path, opt).then(function (r) { if (CD.signIn.lost) { CD.signIn.lost = false; CD.signInBar(); } return r; }, function () {
      // fetch itself failed: no answer from the desk server. The usual cause is an expired Cloudflare Access sign-in
      // (the API call is redirected to the sign-in page, which the browser blocks), otherwise a dropped connection.
      CD.signIn.lost = true; CD.signInBar(); // v6.7.0: say so across the top of the desk, not only next to the button that failed
      throw new Error('Could not reach the desk server. Your sign-in has probably expired: reload this page, sign in again, then retry. What you typed on this call is saved in this browser.');
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('Request failed (' + r.status + ')')); return j; }); });
  };
  CD.load = function () {
    S.calls = lsGet(LS_CALLS, {}) || {};
    S.closer = lsGet(LS_CLOSER, '') || '';
    // V5.1: who is signed in (Cloudflare Access email). The name follows the email to any computer.
    var me = CD.api('/api/whoami').then(function (j) {
      S.me = { email: String(j.email || ''), name: String(j.name || ''), owner: !!j.owner };
      CD.signIn.ends = Number(j.signInEnds) || 0; CD.signInBar(); // v6.7.0
      if (S.me.name && (!S.closer || j.saved)) { S.closer = S.me.name; lsSet(LS_CLOSER, S.closer); }
    }, function () { S.me = null; });
    return me.then(function () { return CD.api('/api/store/closercalls'); }).then(function (j) {
      (j.docs || []).forEach(function (d) {
        var mine = S.calls[d.id];
        if (!mine || String(d.data.updatedAt || '') > String(mine.updatedAt || '')) S.calls[d.id] = d.data;
        else { // V5.11.0: a score re-checked on the server wins over an older score kept in this browser
          var ss = d.data.recording && d.data.recording.score, ms = mine.recording && mine.recording.score;
          if (ss && ms && Number(ss.rubricV || 0) > Number(ms.rubricV || 0)) mine.recording.score = ss;
        }
      });
      S.sync = 'shared'; lsSet(LS_CALLS, S.calls);
    }).catch(function () { S.sync = 'local'; });
  };
  // V5.11.0: one line under a score saying which rubric it used.
  CD.scoreBasis = function (sc) {
    if (!sc) return '';
    var was = sc.original && sc.original.total !== sc.total ? ' It was ' + sc.original.total + ' on the first-call rubric before.' : '';
    if (sc.rubric === 'followup') return 'Scored as a ' + (sc.callTypeLabel || 'follow-up').toLowerCase() + ': clear answer, new objection handled, next step locked, kept short.' + was;
    if (sc.callType === 'first') return 'Scored as a first consultation.';
    return 'Scored on the first-call rubric (before call types were checked).';
  };
  CD.setCloser = function (n) {
    S.closer = String(n || '').trim(); lsSet(LS_CLOSER, S.closer);
    if (S.me && S.me.email && S.closer) CD.api('/api/store/closers/' + encodeURIComponent(S.me.email), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: S.me.email, name: S.closer, at: new Date().toISOString() }) }).catch(function () { });
  };
  CD.isMine = function (c) { // a call counts for the closer whose email or name is on it
    if (S.me && S.me.email && c.closerEmail) return c.closerEmail === S.me.email;
    return !!S.closer && String(c.closer || '').trim().toLowerCase() === S.closer.toLowerCase();
  };
  // Private mode (same idea as V4): nothing about calls touched while it is on is written anywhere.
  var LS_MODE = 'bmcd5.mode';
  S.private = lsGet(LS_MODE, 'standard') === 'private';
  CD.setPrivate = function (on) { S.private = !!on; lsSet(LS_MODE, on ? 'private' : 'standard'); };
  function persistable() { var out = {}; for (var k in S.calls) if (!S.calls[k].private) out[k] = S.calls[k]; return out; }

  // Calls saved by the V4 desk in this browser (bmcd2.sessions, older bmcd.sessions).
  CD.oldSessions = function () {
    var a = (lsGet('bmcd2.sessions', []) || []).concat(lsGet('bmcd.sessions', []) || []), seen = {};
    return a.filter(function (e) { if (!e || !e.id || !e.session || seen[e.id]) return false; seen[e.id] = 1; return true; });
  };
  CD.importOld = function () {
    var n = 0, cutoff = Date.now() - 30 * 864e5;
    CD.oldSessions().forEach(function (e) {
      var id = 'v4_' + String(e.id).replace(/[^A-Za-z0-9._-]/g, ''); if (S.calls[id]) return;
      var s = e.session, p = s.prospect || {}, nt = s.notes || {}, fu = s.followUp || {}, dec = String(e.decision || s.decision || 'No decision');
      var c = CD.newCall({ id: id, imported: true, status: 'done', createdAt: s.startedAt || e.savedAt, closer: (s.enrolled && s.enrolled.closer) || s.closer || '' });
      ['name', 'background', 'role', 'thinkingFor', 'adSource', 'origin', 'webinarWatch', 'timezone', 'commitment', 'startingPoint', 'fitRead'].forEach(function (k) { if (p[k]) c.prospect[k] = p[k]; });
      c.w = { whyNow: nt.whyNow, adAngle: nt.adAngle, outcome: p.goal, why: p.why, problem: p.problem, tried: nt.tried, cost: nt.costOfStaying, trustNeeds: nt.trustNeeds, adSpend: nt.adSpend, decision: nt.decisionMaker, leverage: nt.leverage, next: nt.nextStep };
      Object.keys(c.w).forEach(function (k) { if (!c.w[k]) delete c.w[k]; });
      c.notes = nt.scratch || ''; c.objection = nt.realObjection || p.primaryObjection || ''; c.beliefs = (s.live && s.live.beliefs) || {};
      var d = fu.date ? new Date(fu.date) : null; c.followUp = { what: fu.what || '', date: d && !isNaN(d) ? fu.date : '', owner: fu.who || '' };
      c.planId = s.plan || ''; c.outcomeLabel = dec;
      if (/^Enrolled — /.test(dec)) c.outcome = 'Enrolled'; else if (/^Reserved — /.test(dec)) c.outcome = 'Reserved with deposit'; else if (dec === 'Follow-up scheduled') c.outcome = 'Follow-up required'; else c.outcome = dec;
      // only recent or dated-ahead follow-ups go into the queue; older ones are kept as history
      var when = c.followUp.date ? new Date(c.followUp.date).getTime() : new Date(e.savedAt || 0).getTime();
      if (!(c.outcome === 'Follow-up required' && when >= cutoff)) c.closed = 'Imported from the V4 desk';
      c.updatedAt = e.savedAt || new Date().toISOString(); S.calls[id] = c; n++;
      CD.api('/api/store/closercalls/' + encodeURIComponent(id), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c) }).catch(function () { });
    });
    lsSet(LS_CALLS, persistable()); return n;
  };

  var pending = {};
  CD.save = function (call) {
    call.updatedAt = new Date().toISOString();
    if (S.private && !call.everSaved) call.private = true;
    if (call.practice) call.private = true; // v6.2.0: practice calls stay in this page only
    S.calls[call.id] = call;
    if (call.private) return;
    call.everSaved = true; lsSet(LS_CALLS, persistable());
    clearTimeout(pending[call.id]);
    pending[call.id] = setTimeout(function () {
      CD.api('/api/store/closercalls/' + encodeURIComponent(call.id), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(call) })
        .then(function () { S.sync = 'shared'; }, function () { S.sync = 'local'; });
    }, 1200);
  };
  CD.forget = function (id) {
    clearTimeout(pending[id]); delete S.calls[id]; lsSet(LS_CALLS, persistable());
    CD.api('/api/store/closercalls/' + encodeURIComponent(id), { method: 'DELETE' }).catch(function () { });
  };
  CD.cur = function () { return S.cur ? S.calls[S.cur] : null; };
  CD.newCall = function (seed) {
    var c = {
      v: 5, id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: new Date().toISOString(), status: 'prep',
      type: 'first', contactId: '', apptId: '', apptTime: '', prevId: '', closer: S.closer, closerEmail: (S.me && S.me.email) || '',
      prospect: { name: '', phone: '', email: '', timezone: '', background: '', role: '', thinkingFor: '', adSource: '', origin: '', leadSource: '', webinarWatch: '', commitment: '', startingPoint: '', fitRead: '' },
      handoff: '', w: {}, notes: '', beliefs: {}, order: 'goals', stage: '', visited: [], temp: null, priceShown: false, priceAskedEarly: false,
      certainty: 0, moneyOnly: false, state: 'yellow', gates: { sixKHard: null, higherNotWorkable: null, activationEvent: '' }, depositGate: [null, null],
      vars: { event: '', logistic: '' }, bucket: '', card: '', decide: '', planId: '', promo: false, ack: {}, paymentRef: '', amountMatches: false, enrolled: null,
      outcome: '', objection: '', followUp: { what: '', date: '', owner: '' }, notFitReason: '', recording: { url: '', score: null }, sug: {}, reviewed: false,
      closed: '', timer: { running: false, base: 0, since: null }, log: []
    };
    if (seed) for (var k in seed) c[k] = seed[k];
    return c;
  };
  CD.elapsed = function (c) { var t = c.timer || {}; return (t.base || 0) + (t.running && t.since ? Date.now() - t.since : 0); };
  CD.log = function (c, text) { c.log = (c.log || []).concat([{ t: new Date().toISOString(), text: text }]).slice(-80); };
  CD.first = function (c) { return String((c.prospect && c.prospect.name) || '').trim().split(/\s+/)[0] || ''; };

  // ---------- starting point / track ----------
  CD.track = function (c) { var y = BM.Yo.find(function (x) { return x.id === c.prospect.startingPoint; }); return y ? y.track : 'lane'; };
  CD.pick = function (v, c) { // same lookup as the V4 desk: exact starting point, then its track, then "lane"
    if (!v || typeof v !== 'object') return v;
    var sp = c.prospect.startingPoint; var r = v[sp]; if (r === undefined || r === null) r = v[CD.track(c)]; if (r === undefined || r === null) r = v.lane; return r;
  };

  // ---------- payment plans (rules ported from V4.9.2: Uo, Aa, Ho, Yr, Vb, fl) ----------
  var P = CD.plans = {};
  P.get = function (id) { return BM.sn.find(function (p) { return p.id === id; }) || null; };
  P.timing = function (inst, i) {
    if (inst.timing === 'today') return 'today';
    if (inst.timing === 'activation' || inst.timing === 'activation_date') return inst.within_days ? 'at activation (within ' + inst.within_days + ' days)' : 'on the agreed activation date';
    if (inst.timing === '45_days_after_activation') return '45 days after activation';
    return inst.days_after ? 'Day ' + inst.days_after : 'payment ' + (i + 1);
  };
  P.schedule = function (p) { return p.installments.map(function (x, i) { return CD.money(x.amount) + ' ' + P.timing(x, i); }); };
  P.promo = function () { var m = BM.Mo; if (!m || !m.line) return null; if (m.ends && new Date(m.ends + 'T23:59:59') < new Date()) return null; return m; };
  P.withPromo = function (p, on) {
    if (!p) return null; var m = on && P.promo() && BM.Mo.plans.indexOf(p.id) >= 0 ? BM.Mo : null;
    var out = {}; for (var k in p) out[k] = p[k];
    if (!m) { out.listTotal = p.total; out.discount = 0; out.promoCode = ''; return out; }
    out.installments = p.installments.map(function (x) { var y = {}; for (var k2 in x) y[k2] = x[k2]; y.amount = Math.round(x.amount * (100 - m.pct)) / 100; return y; });
    out.total = out.installments.reduce(function (a, x) { return a + x.amount; }, 0); out.listTotal = p.total; out.discount = p.total - out.total; out.promoCode = m.code; return out;
  };
  P.firstPay = function (p) { return p ? p.installments[0].amount : 0; };
  P.protection = function (p) { if (!p) return null; return p.protection === 'commitment' && P.firstPay(p) < BM.Wt.commitment_line ? 'flexible' : p.protection; };
  P.outcomeLabel = function (p) { return p ? (p.type === 'deposit' ? 'Reserved' : 'Enrolled') + ' — ' + p.name : ''; };
  P.sixK = function () { return CD.money(P.get('2pay-5.3k').installments[0].amount); };
  P.gates = function (c) {
    var twice = c.certainty >= 2, moneyOnly = !!c.moneyOnly, g = c.gates || {}, d = c.depositGate || [null, null], base = [];
    if (!twice) base.push('Certainty not confirmed twice');
    if (!moneyOnly) base.push('Money not confirmed as the only remaining issue');
    var out = {};
    BM.sn.forEach(function (p) {
      var r = [];
      if (p.id === '2pay-5.3k') r = base.slice();
      else if (p.id === '3pay-3.7k' || p.id === '4pay-2.85k') r = base.slice(); // v5.10.0 ladder: 2, 3 and 4 pay are one step
      else if (p.id === 'deposit-1k-open') { r = base.slice(); if (!String(g.balanceDate || '').trim()) r.push('No date set for the rest'); }
      else if (p.id === 'deposit-1-4.3-5.8') {
        if (!twice) r.push('Certainty not confirmed twice');
        if (d[0] !== true) r.push('Not unequivocally 100% committed');
        if (d[1] !== true) r.push('Remaining issue not confirmed as timing / movement of funds');
        if (!String(g.activationEvent || '').trim()) r.push('No defined activation event or date');
      }
      out[p.id] = { locked: r.length > 0, reasons: r };
    });
    return out;
  };
  P.vars = function (p) {
    var v = { TOTAL: CD.money(p.total), PLAN_NAME: p.name, SIX: P.sixK(), COUNT: String(p.installments.length) };
    p.installments.forEach(function (x, i) { v['I' + (i + 1)] = CD.money(x.amount); var d = x.days_after || x.within_days; if (d) v['D' + (i + 1)] = String(d); });
    if (p.fulfillment_threshold) v.THRESHOLD = CD.money(p.fulfillment_threshold);
    v.SCHEDULE = P.schedule(p).join(', '); v.DUE = CD.money(P.firstPay(p));
    return v;
  };

  // ---------- placeholders ----------
  var PH_LABEL = { FIRST: 'name', OUTCOME: 'their outcome', WHY_NOW: 'why now', PROBLEM: 'main obstacle', COST: 'cost of waiting', TRIED: 'what they tried', LEVERAGE: 'their words', DECISION_MAKER: 'decision-maker', WHY: 'their reason', TEMP: 'their number', THINKING_FOR: 'their timing', EVENT: 'the event', LOGISTIC: 'the logistic', FU_WHAT: 'what happens first', FU_CALL: 'day and time', REMAINING_ISSUE: 'remaining issue' };
  CD.vals = function (c, extra) {
    var w = c.w || {}, Me = { pif: P.get('pif-9.8k'), split: P.get('2pay-5.3k') };
    var v = {
      FIRST: CD.first(c), OUTCOME: w.outcome, WHY_NOW: w.whyNow, PROBLEM: w.problem, COST: w.cost, TRIED: w.tried, LEVERAGE: w.leverage, DECISION_MAKER: w.decision, WHY: w.why,
      TEMP: c.temp ? String(c.temp) : '', THINKING_FOR: c.prospect.thinkingFor, EVENT: c.vars.event, LOGISTIC: c.vars.logistic,
      FU_WHAT: c.followUp.what, FU_CALL: c.followUp.date ? CD.fmtWhen(c.followUp.date) : '',
      PIF: CD.money(Me.pif.total), SPLIT_INITIAL: CD.money(Me.split.installments[0].amount), SPLIT_BALANCE: CD.money(Me.split.installments[1].amount), SPLIT_TOTAL: CD.money(Me.split.total), SPLIT_DAYS: String(Me.split.installments[1].days_after),
      ENROLLMENT_FEE: CD.money(BM.Wt.enrollment_fee), ANCHOR: CD.money(BM.tN.total), CODE: BM.Mo.code, PROMO_TOTAL: CD.money(P.withPromo(Me.pif, true).total),
      LIST: BM.Yb.map(function (x) { return x.label; }).join('; '), CLOSED_BY: c.enrolled ? c.enrolled.by : '', ENROLLED_AT: c.enrolled ? CD.fmtWhen(c.enrolled.at) : ''
    };
    if (extra) for (var k in extra) v[k] = extra[k];
    return v;
  };
  CD.fill = function (text, c, extra) { // HTML, with unfilled placeholders shown as amber tags
    var v = CD.vals(c, extra);
    return CD.esc(text).replace(/\[([A-Z][A-Z0-9_ ]{1,24})\]/g, function (m, key) {
      var k = key.replace(/ /g, '_'), val = v[k];
      if (val !== undefined && val !== null && String(val).trim() !== '') return '<span class="ph filled">' + CD.esc(val) + '</span>';
      return '<span class="ph empty">' + CD.esc(PH_LABEL[k] || key.toLowerCase().replace(/_/g, ' ')) + '</span>';
    });
  };
  CD.fillText = function (text, c, extra) { // plain text for copy: unfilled placeholders stay as [KEY]
    var v = CD.vals(c, extra);
    return String(text).replace(/\[([A-Z][A-Z0-9_ ]{1,24})\]/g, function (m, key) { var val = v[key.replace(/ /g, '_')]; return val !== undefined && val !== null && String(val).trim() !== '' ? val : m; });
  };

  // ---------- hand-off parsing ----------
  CD.parseHandoff = function (text) {
    var out = {}; String(text || '').split(/\r?\n/).forEach(function (l) { var m = l.match(/^([^:]{2,40}):\s*(.+)$/); if (m) out[m[1].trim()] = m[2].trim(); });
    return out;
  };
  CD.blankish = function (v) { var t = String(v || '').trim().toLowerCase(); return !t || t === 'not captured' || t === 'none noted'; };
  CD.leadSource = function (raw) {
    var t = String(raw || '').toLowerCase();
    if (t.indexOf('webinar') >= 0 || t.indexOf('expendable') >= 0) return 'Expendable webinar — no price shown';
    if (t.indexOf('re-appl') >= 0 || t.indexOf('reappl') >= 0 || t.indexOf('free training') >= 0) return 'Re-applied after the free training';
    if (t.indexOf('appl') >= 0) return 'Applied directly';
    return '';
  };
  CD.commitment = function (raw) {
    var t = String(raw || '').toLowerCase();
    if (t.indexOf('not in a position') >= 0) return 'Not in a position to invest';
    if (t.indexOf('figure out the investment') >= 0 || t.indexOf('figure it out') >= 0) return 'Committed, will figure out the investment';
    if (t.indexOf('committed and resourced') >= 0) return 'Committed and resourced';
    return '';
  };
  CD.prevCalls = function (c) {
    return Object.keys(S.calls).map(function (k) { return S.calls[k]; }).filter(function (x) {
      return !x.practice && x.id !== c.id && x.status === 'done' && ((c.contactId && x.contactId === c.contactId) || (!c.contactId && x.prospect.name && x.prospect.name === c.prospect.name));
    }).sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  };
  CD.OPEN_OUTCOMES = ['Follow-up required', 'Payment pending', 'Reserved with deposit'];
})();
