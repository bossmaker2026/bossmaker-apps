/* Closing Desk 5.12.0 — Coaching board (Dec 16, 2026). Layout reordered in 6.4.0 (Dec 17): goals, numbers, counts, What to improve; Today's list in a side column.
   Errol: each closer sees their own numbers (not everyone's) next to the team average, sets their own goal, and sees
   "Your goal", "Top closer pace" and "You" together. Top closer pace is a target line set a little above the closer's
   own numbers; it is labeled as a target and is never a person. The board says what to improve and gives a daily
   action list (follow-ups, no-show rebooks, Qualified didn't book calls, a practice drill, recordings to add) that
   the closer checks off. Errol (owner) sees every closer's board, goals and checklist completion.
   Stored in the shared store: coachgoals/<email> and coachdone/<email>:<YYYY-MM-DD>. The server lets a closer read
   and write only their own; owners read all. Nothing here contacts a lead or changes HighLevel. */
(function () {
  'use strict';
  var CD = window.CD; if (!CD || !CD.render) return;
  var h = CD.h, S = CD.S;
  var K = CD.coach = { period: 30, view: '', goals: {}, days: {}, loaded: false, loading: false, err: '', edit: false, saveT: null };
  var OPEN = CD.OPEN_OUTCOMES || ['Follow-up required', 'Payment pending', 'Reserved with deposit'];
  var DAY = 86400000;

  var css = '.cb-meter{position:relative;height:12px;border-radius:99px;background:#0e141b;border:1px solid var(--line);margin:10px 0 6px}' +
    '.cb-meter .fill{position:absolute;left:0;top:0;bottom:0;border-radius:99px;background:var(--accent)}' +
    '.cb-meter .mk{position:absolute;top:-6px;bottom:-6px;width:3px;border-radius:2px;transform:translateX(-1px)}' +
    '.cb-meter .mk.goal{background:var(--green)}.cb-meter .mk.pace{background:var(--gold)}.cb-meter .mk.team{background:var(--faint)}' +
    '.cb-key{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;color:var(--muted)}.cb-key b{color:var(--text);font-weight:700}' +
    '.cb-key i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}' +
    '.cb-m{padding:12px 0;border-top:1px solid var(--line)}.cb-m:first-of-type{border-top:0}' +
    '.cb-m .hd{display:flex;align-items:baseline;gap:10px}.cb-m .hd b{font-size:15px}.cb-m .hd .v{margin-left:auto;font-size:20px;font-weight:800}' +
    '.cb-act{display:flex;gap:10px;align-items:flex-start;padding:10px 4px;border-top:1px solid var(--line)}.cb-act:first-child{border-top:0}' +
    '.cb-act input{width:20px;height:20px;margin-top:2px;flex:none;accent-color:var(--green)}.cb-act .n{flex:1;min-width:0}' +
    '.cb-act.done .n b{text-decoration:line-through;color:var(--muted)}.cb-act a{color:var(--accent)}' +
    '.cb-goals{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-top:10px}' +
    '.cb-goals label{font-size:13px;color:var(--muted)}' +
    '.cb-prog{height:8px;border-radius:99px;background:#0e141b;border:1px solid var(--line);overflow:hidden;margin-top:8px}.cb-prog div{height:100%;background:var(--green)}' +
    '@keyframes cbpulse{0%,100%{box-shadow:0 0 0 0 rgba(242,184,75,.75)}50%{box-shadow:0 0 0 7px rgba(242,184,75,0)}}' +
    'header.top .who.need,.cb-name input{animation:cbpulse 1.3s ease-in-out infinite;border-color:var(--gold)}' +
    '.wrap.cb-wrap{max-width:1400px}.cb-cols{display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:16px;align-items:start;margin-top:12px}' +
    '.cb-main{min-width:0}.cb-main .need-card{margin-bottom:12px}.cb-main .tiles{margin:12px 0}' +
    '.cb-side{position:sticky;top:70px;max-height:calc(100vh - 90px);overflow-y:auto;overscroll-behavior:contain;border-radius:var(--r)}' +
    '.cb-cols+.card{margin-top:12px}' +
    '@media (max-width:1100px){.wrap.cb-wrap{max-width:1080px}.cb-cols{grid-template-columns:minmax(0,1fr)}.cb-side{position:static;max-height:none;overflow:visible}}' +
    '.cb-name{border:2px solid var(--gold)}.cb-fu textarea{width:100%;min-height:90px;font:inherit;line-height:1.45}.cb-fu .em{min-height:220px}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // ---------- who ----------
  function owner() { return !!(S.me && S.me.owner); }
  function myEmail() { return String((S.me && S.me.email) || '').toLowerCase(); }
  function keyOf(c) { return String(c.closer || '').trim().toLowerCase() || String(c.closerEmail || '').toLowerCase() || 'no name'; }
  function allCalls() { return Object.keys(S.calls).map(function (k) { return S.calls[k]; }).filter(function (c) { return !c.practice; }); }
  // The closer this board is about: me, or (owner only) another closer picked from the list.
  function subject() {
    if (K.view && owner()) {
      var calls = allCalls().filter(function (c) { return keyOf(c) === K.view; });
      var email = '', name = '';
      calls.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); }).forEach(function (c) { if (!email && c.closerEmail) email = c.closerEmail; if (!name && c.closer) name = c.closer; });
      Object.keys(K.goals).forEach(function (e) { var g = K.goals[e]; if (g && String(g.name || '').toLowerCase() === K.view) { email = email || e; name = name || g.name; } });
      if (!name) { var g0 = K.goals[K.view]; if (g0) { email = K.view; name = g0.name || K.view; } }
      return { me: false, key: K.view, email: String(email).toLowerCase(), name: name || K.view, mine: function (c) { return keyOf(c) === K.view || (email && String(c.closerEmail || '').toLowerCase() === String(email).toLowerCase()); } };
    }
    return { me: true, key: String(S.closer || '').toLowerCase(), email: myEmail(), name: S.closer || 'Me', mine: CD.isMine };
  }

  // ---------- data ----------
  function load() {
    if (K.loading) return; K.loading = true; K.err = '';
    var since = new Date(Date.now() - 14 * DAY).toISOString().slice(0, 10);
    var jobs = [
      CD.api('/api/store/coachgoals').then(function (j) { K.goals = {}; (j.docs || []).forEach(function (d) { K.goals[d.id] = d.data; }); }),
      CD.api('/api/store/coachdone?limit=300').then(function (j) { K.days = {}; (j.docs || []).forEach(function (d) { if (String(d.id).slice(-10) >= since) K.days[d.id] = d.data; }); })
    ];
    if (!S.scores || !S.scores.length) jobs.push(CD.api('/api/store/closerscores').then(function (j) { S.scores = (j.docs || []).map(function (d) { var x = d.data; if (!x.id) x.id = d.id; return x; }); }, function () { }));
    Promise.all(jobs).then(function () { K.loaded = true; }, function (e) { K.err = e.message; K.loaded = true; }).then(function () { K.loading = false; if (['coach', 'home', 'results'].indexOf(S.screen) >= 0) CD.render(); else paintBadge(); });
  }
  CD.coachLoad = load;

  function when(c) { return Date.parse(c.apptTime || c.createdAt || c.updatedAt || '') || 0; }
  function inPeriod(c) { return !K.period || when(c) >= Date.now() - K.period * DAY; }
  function doneCalls(fn) { return allCalls().filter(function (c) { return c.status === 'done' && c.outcome && c.outcome !== 'Cancelled' && c.outcome !== 'Rescheduled' && fn(c); }); }
  function weeks(list) {
    if (K.period) return K.period / 7;
    var first = list.reduce(function (m, c) { var t = when(c); return t && t < m ? t : m; }, Date.now());
    return Math.max(1, (Date.now() - first) / (7 * DAY));
  }
  function scoresFor(sub) {
    var srv = (S.scores || []).filter(function (x) {
      if (sub.me) return (sub.email && String(x.by || '').toLowerCase() === sub.email) || (x.closer && String(x.closer).toLowerCase() === sub.key);
      return String(x.closer || '').toLowerCase() === sub.key || (sub.email && String(x.by || '').toLowerCase() === sub.email);
    });
    var local = doneCalls(sub.mine).filter(function (c) { return c.recording && c.recording.score; }).map(function (c) { var s = c.recording.score; return Object.assign({ date: (c.updatedAt || '').slice(0, 10), prospect: c.prospect.name }, s); });
    local.forEach(function (l) { if (!srv.some(function (s) { return (l.id && s.id === l.id) || (s.prospect === l.prospect && s.date === l.date); })) srv.push(l); });
    return srv.filter(function (x) { return !K.period || Date.parse(x.date || x.at || '') >= Date.now() - K.period * DAY; });
  }
  function avg(a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; }
  function metrics(list, scores) {
    var held = list.filter(function (c) { return c.outcome !== 'No-show'; });
    var closes = list.filter(function (c) { return c.outcome === 'Enrolled' || c.outcome === 'Reserved with deposit'; });
    var cash = list.reduce(function (s, c) { return s + (c.enrolled ? Number(c.enrolled.due) || 0 : 0); }, 0);
    var first = scores.filter(function (x) { return x.rubric !== 'followup'; }), fol = scores.filter(function (x) { return x.rubric === 'followup'; });
    var w = weeks(list);
    return {
      booked: list.length, held: held.length, noShow: list.length - held.length, closes: closes.length, cash: cash,
      heldPerWeek: list.length ? held.length / w : null,
      showRate: list.length ? 100 * held.length / list.length : null,
      closeRate: held.length ? 100 * closes.length / held.length : null,
      cashPerMonth: list.length ? cash * 30 / (w * 7) : null,
      scoreFirst: avg(first.map(function (x) { return Number(x.total) || 0; })),
      scoreFollow: avg(fol.map(function (x) { return Number(x.total) || 0; })),
      nFirst: first.length, nFollow: fol.length
    };
  }
  function openFollowUps(fn) {
    return allCalls().filter(function (c) { return c.status === 'done' && !c.closed && OPEN.indexOf(c.outcome) >= 0 && fn(c); });
  }
  function dealSize() {
    var d = allCalls().filter(function (c) { return c.enrolled && Number(c.enrolled.due) > 0; }).map(function (c) { return Number(c.enrolled.due); });
    return avg(d) || 5000;
  }
  // Team average: each closer with calls in the period counts once. Shown only when 2 or more closers have calls.
  function team() {
    var by = {}; doneCalls(inPeriod).forEach(function (c) { (by[keyOf(c)] = by[keyOf(c)] || []).push(c); });
    var keys = Object.keys(by); if (keys.length < 2) return null;
    var ms = keys.map(function (k) {
      var sc = (S.scores || []).filter(function (x) { return String(x.closer || '').toLowerCase() === k && (!K.period || Date.parse(x.date || '') >= Date.now() - K.period * DAY); });
      return metrics(by[k], sc);
    });
    var out = { n: keys.length };
    ['heldPerWeek', 'showRate', 'closeRate', 'cashPerMonth', 'scoreFirst', 'scoreFollow'].forEach(function (f) { out[f] = avg(ms.map(function (m) { return m[f]; }).filter(function (v) { return v !== null; })); });
    return out;
  }

  // ---------- metric definitions ----------
  var MET = [
    { id: 'closeRate', label: 'Close rate', goal: 'closeRate', fmt: pct, start: 20, step: 3, cap: 70, help: 'Enrolled or reserved, out of calls held' },
    { id: 'heldPerWeek', label: 'Calls held per week', goal: 'heldPerWeek', fmt: one, start: 15, step: 1, cap: 60, help: 'Calls that happened (no-shows left out)' },
    { id: 'showRate', label: 'Show rate', goal: 'showRate', fmt: pct, start: 75, step: 3, cap: 95, help: 'Calls held, out of calls booked' },
    { id: 'cashPerMonth', label: 'Cash collected per month', goal: 'cashPerMonth', fmt: CD.money, start: null, step: 0, cap: 0, help: 'First payments and deposits logged on the desk' },
    { id: 'scoreFirst', label: 'Call score: first consultations', goal: 'score', fmt: one, start: 70, step: 4, cap: 100, help: 'Average score out of 100' },
    { id: 'scoreFollow', label: 'Call score: follow-ups and payment calls', goal: 'score', fmt: one, start: 75, step: 4, cap: 100, help: 'Average score out of 100' }
  ];
  function pct(v) { return v === null || v === undefined ? '—' : Math.round(v) + '%'; }
  function one(v) { return v === null || v === undefined ? '—' : String(Math.round(v * 10) / 10); }
  // Top closer pace: a target a little above the closer's own number. With no number yet, a starting target.
  function pace(m, you) {
    if (m.id === 'cashPerMonth') return you ? Math.round(you * 1.15 / 100) * 100 : Math.round(dealSize());
    if (you === null || you === undefined) return m.start;
    return Math.min(m.cap, Math.max(you + m.step, you * 1.1));
  }

  // ---------- what to improve ----------
  var PART_TIPS = {
    frame: 'Set the agenda in the first two minutes and get a "fair" before you ask anything.',
    whynow: 'Find the trigger: ask "What made you book this call now?" and do not move on until you hear what changed.',
    outcome: 'Get a number and a work life: "What would you want your income and work life to look like six months from now?"',
    gap: 'Stay in the gap longer: what they tried, why it failed, and what waiting costs them, in their words.',
    money: 'Do Money + Decision by minute 15: "How do you typically fund an investment like this?" then "Is anyone else part of it?"',
    close: 'Recommend using their own words, give the price by minute 30, ask for the decision once, then stay quiet.',
    obj: 'When they object, bucket it, isolate it ("Other than that, is there anything else?"), answer it, then ask again.',
    decision: 'On follow-ups, leave with a clear yes, a clear no, or a firm date.',
    objection: 'If a new objection comes up on a follow-up, find the real one before you answer it.',
    nextstep: 'End every follow-up with the next step locked: payment taken, link sent with a time, or a dated call.',
    tight: 'Keep follow-ups short: no re-running discovery or the full pitch unless they ask.'
  };
  var PART_NAMES = { frame: 'Frame', whynow: 'Why now', outcome: 'Outcome', gap: 'Current gap', money: 'Money and decision', close: 'Recommend and close', obj: 'Objections', decision: 'Clear answer', objection: 'New objection handled', nextstep: 'Next step locked', tight: 'Short and on point' };
  var PART_MAX = { frame: 10, whynow: 15, outcome: 15, gap: 15, money: 15, close: 20, obj: 10, decision: 35, objection: 20, nextstep: 25, tight: 20 };
  function weakestPart(scores) {
    var sum = {}, n = {};
    scores.forEach(function (x) { var p = x.scores || {}; Object.keys(p).forEach(function (k) { if (!PART_MAX[k]) return; sum[k] = (sum[k] || 0) + Number(p[k]) / PART_MAX[k]; n[k] = (n[k] || 0) + 1; }); });
    var best = null; Object.keys(sum).forEach(function (k) { var a = sum[k] / n[k]; if (!best || a < best.avg) best = { id: k, avg: a, n: n[k] }; });
    return best && best.avg < 0.85 ? best : null;
  }
  var MET_TIPS = {
    closeRate: 'Close rate is your biggest gap. Get Money + Decision done by minute 15, give the price by minute 30, ask for the decision once and let the silence sit.',
    heldPerWeek: 'You need more calls held. Between calls, work the Qualified, didn\'t book list and rebook every no-show the same day.',
    showRate: 'Too many no-shows. Use Text Meet link before each call, and rebook a no-show the same day while they still remember you.',
    cashPerMonth: 'Cash is behind your goal. Offer pay in full first, then the payment plan, and the $1,000 deposit with a set date only when a plan does not work.',
    scoreFirst: 'Your first-call score is behind. Add the recording to every call so it gets scored, and read the notes on your lowest call.',
    scoreFollow: 'Your follow-up score is behind. Leave each follow-up with a clear answer and the next step locked.'
  };
  function improvements(sub, m, goals, scores, fus) {
    var out = [], gaps = [];
    MET.forEach(function (d) {
      var you = m[d.id]; if (you === null || you === undefined) return;
      var target = goals && Number(goals[d.goal]) > 0 ? Number(goals[d.goal]) : pace(d, you);
      if (target > you) gaps.push({ d: d, gap: (target - you) / target, target: target, you: you });
    });
    gaps.sort(function (a, b) { return b.gap - a.gap; });
    var overdue = fus.filter(function (c) { return !c.followUp.date || new Date(c.followUp.date).getTime() < new Date(CD.today() + 'T00:00').getTime(); });
    if (overdue.length) out.push({ t: overdue.length + ' follow-up' + (overdue.length === 1 ? ' is' : 's are') + ' overdue or have no date', s: 'Clear them first today. Each one is a decision you are owed.' });
    gaps.slice(0, 2).forEach(function (g) { out.push({ t: g.d.label + ': ' + g.d.fmt(g.you) + ', aiming for ' + g.d.fmt(g.target), s: MET_TIPS[g.d.id] }); });
    var wp = weakestPart(scores);
    if (wp) out.push({ t: 'Weakest part of your calls: ' + PART_NAMES[wp.id] + ' (' + Math.round(wp.avg * 100) + '% of the points, ' + wp.n + ' call' + (wp.n === 1 ? '' : 's') + ')', s: PART_TIPS[wp.id] });
    if (!out.length && m.booked) out.push({ t: 'You are at or above your targets', s: 'Raise your goal a step, and keep the daily list clear.' });
    return { list: out.slice(0, 4), weak: wp };
  }

  // ---------- daily actions ----------
  function todayId(email) { return email + ':' + CD.today(); }
  function fresh(item) { return item; }
  function buildActions(sub, m, weak, fus) {
    var items = [], now = Date.now(), todayStart = new Date(CD.today() + 'T00:00').getTime(), endToday = todayStart + DAY;
    var goalsDoc = K.goals[sub.email];
    if (!goalsDoc) items.push({ id: 'goal', kind: 'goal', label: 'Set your goals on this board', sub: 'Close rate, calls held, show rate, cash and call score. They show next to your numbers.' });
    fus.filter(function (c) { return !c.followUp.date || new Date(c.followUp.date).getTime() < endToday; }).forEach(function (c) {
      var d = c.followUp.date ? new Date(c.followUp.date).getTime() : 0;
      items.push({ id: 'fu:' + c.id, kind: 'followup', ref: c.id, label: (c.outcome === 'Follow-up required' ? 'Follow up with ' : 'Payment call with ') + (c.prospect.name || 'Unnamed'), sub: [c.followUp.what || 'No next action written', !d ? 'no date set' : d < todayStart ? 'overdue since ' + CD.fmtDay(c.followUp.date) : 'due today'].join(' · '), phone: c.prospect.phone || '' });
    });
    var all = allCalls();
    doneCalls(sub.mine).filter(function (c) { return c.outcome === 'No-show' && when(c) >= now - 14 * DAY && !c.closed; }).forEach(function (c) {
      var later = c.contactId && all.some(function (o) { return o !== c && o.contactId === c.contactId && when(o) > when(c); });
      if (later) return;
      items.push({ id: 'ns:' + c.id, kind: 'noshow', ref: c.id, label: 'Rebook ' + (c.prospect.name || 'Unnamed'), sub: 'No-show ' + CD.fmtDay(c.apptTime || c.createdAt) + '. Call or text to set a new time.', phone: c.prospect.phone || '' });
    });
    var F = CD.fu || {}, touch = F.touch || {};
    var q = (F.items || []).filter(function (i) { var t = touch[i.contactId] && touch[i.contactId].last; return !(t && new Date(t.at).toDateString() === new Date().toDateString()); });
    q.sort(function (a, b) { return (b.priority ? 1 : 0) - (a.priority ? 1 : 0); });
    q.slice(0, 5).forEach(function (i) {
      var days = Math.max(0, Math.round((now - Date.parse(i.appliedAt)) / DAY));
      items.push({ id: 'q:' + i.contactId, kind: 'qualified', ref: i.contactId, label: 'Call ' + (i.name || 'an applicant') + ' (qualified, didn\'t book)', sub: 'Applied ' + (days ? days + ' day' + (days === 1 ? '' : 's') + ' ago' : 'today') + (i.commitment ? ' · ' + i.commitment : '') + '. Use Mark called on the home list after.', phone: i.noText ? '' : (i.phone || '') });
    });
    doneCalls(sub.mine).filter(function (c) { return c.outcome !== 'No-show' && when(c) >= now - 7 * DAY && !(c.recording && (c.recording.score || c.recording.url)); }).slice(0, 3).forEach(function (c) {
      items.push({ id: 'rec:' + c.id, kind: 'recording', ref: c.id, label: 'Add the recording for ' + (c.prospect.name || 'your call on ' + CD.fmtDay(c.updatedAt)), sub: 'So the call gets scored and the board can coach you on it.' });
    });
    if (weak) items.push({ id: 'drill:' + weak.id, kind: 'drill', label: 'Practice: ' + PART_NAMES[weak.id], sub: PART_TIPS[weak.id] + ' Say it out loud three times before your first call.' });
    else items.push({ id: 'drill:review', kind: 'drill', label: 'Review your last scored call', sub: 'Open My results, read the notes on your lowest score, and pick one line to change on your next call.' });
    return items;
  }
  // Auto-done: the thing got done somewhere else on the desk.
  function autoDone(it) {
    var c = it.ref && S.calls[it.ref];
    if (it.kind === 'followup') return !!(c && c.closed);
    if (it.kind === 'noshow') return !!(c && (c.closed || allCalls().some(function (o) { return o !== c && o.contactId && o.contactId === c.contactId && when(o) > when(c); })));
    if (it.kind === 'recording') return !!(c && c.recording && (c.recording.score || c.recording.url));
    if (it.kind === 'goal') return !!K.goals[myEmail()];
    if (it.kind === 'qualified') { var t = CD.fu && CD.fu.touch && CD.fu.touch[it.ref] && CD.fu.touch[it.ref].last; return !!(t && new Date(t.at).toDateString() === new Date().toDateString()); }
    return false;
  }
  // The day's list is kept: items found later in the day are added, none are removed, so completion stays honest.
  function myDay(sub, built) {
    var id = todayId(sub.email), doc = K.days[id] || { email: sub.email, name: sub.name, date: CD.today(), items: [], done: {} };
    var changed = !K.days[id];
    built.forEach(function (it) { if (!doc.items.some(function (x) { return x.id === it.id; }) && doc.items.length < 20) { doc.items.push(it); changed = true; } });
    doc.items.forEach(function (it) { if (!doc.done[it.id] && autoDone(it)) { doc.done[it.id] = { at: new Date().toISOString(), how: 'auto' }; changed = true; } });
    K.days[id] = doc;
    if (changed) saveDay(doc);
    return doc;
  }
  function saveDay(doc) {
    if (!doc.email || doc.email !== myEmail()) return;
    clearTimeout(K.saveT);
    K.saveT = setTimeout(function () {
      doc.updatedAt = new Date().toISOString(); doc.name = S.closer || doc.name;
      CD.api('/api/store/coachdone/' + encodeURIComponent(todayId(doc.email)), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc) }).catch(function (e) { CD.toast('Checklist not saved: ' + e.message); });
    }, 700);
  }
  function saveGoals(g) {
    var e = myEmail(); if (!e) { CD.toast('Sign in first'); return; }
    g.email = e; g.name = S.closer || ''; g.updatedAt = new Date().toISOString();
    K.goals[e] = g;
    CD.api('/api/store/coachgoals/' + encodeURIComponent(e), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(g) })
      .then(function () { CD.toast('Goals saved'); }, function (err) { CD.toast('Goals not saved: ' + err.message); });
  }
  function openCall(id) { var c = S.calls[id]; if (!c) return; S.cur = id; S.screen = c.status === 'done' ? 'wrap' : c.status; S.drawer = null; CD.render(); window.scrollTo(0, 0); }

  // ---------- view ----------
  function meter(d, you, goal, pc, tm) {
    var vals = [you, goal, pc, tm].filter(function (v) { return v !== null && v !== undefined && isFinite(v); });
    var max = Math.max.apply(null, vals.concat([1])) * 1.15;
    var at = function (v) { return Math.max(0, Math.min(100, 100 * v / max)) + '%'; };
    return h('div', { class: 'cb-meter' },
      you !== null && you !== undefined ? h('div', { class: 'fill', style: 'width:' + at(you) }) : null,
      tm !== null && tm !== undefined ? h('div', { class: 'mk team', style: 'left:' + at(tm), title: 'Team average' }) : null,
      pc !== null && pc !== undefined ? h('div', { class: 'mk pace', style: 'left:' + at(pc), title: 'Top closer pace (a target)' }) : null,
      goal ? h('div', { class: 'mk goal', style: 'left:' + at(goal), title: 'Your goal' }) : null);
  }
  function metricRow(d, m, goals, tm, sub) {
    var you = m[d.id], goal = goals && Number(goals[d.goal]) > 0 ? Number(goals[d.goal]) : null, pc = pace(d, you), t = tm ? tm[d.id] : null;
    var mine = sub.me ? 'Your goal' : 'Goal';
    return h('div', { class: 'cb-m' },
      h('div', { class: 'hd' }, h('b', { text: d.label }), h('span', { class: 'small faint', text: d.help }), h('span', { class: 'v', text: d.fmt(you) })),
      meter(d, you, goal, pc, t),
      h('div', { class: 'cb-key' },
        h('span', null, h('i', { style: 'background:var(--accent)' }), sub.me ? 'You ' : sub.name + ' ', h('b', { text: d.fmt(you) })),
        h('span', null, h('i', { style: 'background:var(--green)' }), mine + ' ', h('b', { text: goal ? d.fmt(goal) : 'not set' })),
        h('span', null, h('i', { style: 'background:var(--gold)' }), 'Top closer pace ', h('b', { text: d.fmt(pc) })),
        h('span', null, h('i', { style: 'background:var(--faint)' }), 'Team average ', h('b', { text: t === null || t === undefined ? (tm ? '—' : 'with 2+ closers') : d.fmt(t) }))));
  }
  function goalsCard(sub) {
    var g = K.goals[sub.email] || {};
    if (!sub.me) return h('div', { class: 'card' }, h('h2', { text: sub.name + '\'s goals' }), h('div', { class: 'small muted', style: 'margin-top:6px', text: K.goals[sub.email] ? ['Close rate ' + pct(g.closeRate), 'Calls held/week ' + one(g.heldPerWeek), 'Show rate ' + pct(g.showRate), 'Cash/month ' + (CD.money(g.cashPerMonth) || '—'), 'Call score ' + one(g.score)].join(' · ') + (g.why ? ' · Why: ' + g.why : '') : 'Not set yet.' }));
    if (!K.edit && K.goals[sub.email]) return h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { text: 'Your goals' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { K.edit = true; CD.render(); } }, 'Edit goals')),
      h('div', { class: 'small muted', style: 'margin-top:6px', text: ['Close rate ' + pct(g.closeRate), 'Calls held/week ' + one(g.heldPerWeek), 'Show rate ' + pct(g.showRate), 'Cash/month ' + (CD.money(g.cashPerMonth) || '—'), 'Call score ' + one(g.score)].join(' · ') }),
      g.why ? h('div', { class: 'small', style: 'margin-top:4px', text: 'Why it matters to you: ' + g.why }) : null);
    var f = {};
    var field = function (k, label, ph) { f[k] = h('input', { type: 'number', min: '0', step: 'any', placeholder: ph, value: g[k] === undefined ? '' : String(g[k]) }); return h('div', null, h('label', { text: label }), f[k]); };
    var why = h('input', { placeholder: 'e.g. pay off my car by March', value: g.why || '' });
    return h('div', { class: 'card need-card' }, h('h2', { text: K.goals[sub.email] ? 'Edit your goals' : 'What are your goals?' }),
      h('div', { class: 'small muted', style: 'margin-top:4px', text: 'Set your own targets. They show as "Your goal" next to your numbers and the Top closer pace. Leave any box blank to skip it.' }),
      h('div', { class: 'cb-goals' }, field('closeRate', 'Close rate %', 'e.g. 25'), field('heldPerWeek', 'Calls held per week', 'e.g. 15'), field('showRate', 'Show rate %', 'e.g. 80'), field('cashPerMonth', 'Cash collected per month $', 'e.g. 30000'), field('score', 'Call score (out of 100)', 'e.g. 80')),
      h('div', { style: 'margin-top:10px' }, h('label', { class: 'small muted', text: 'Why it matters to you (optional)' }), why),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onclick: function () {
        var out = {}; Object.keys(f).forEach(function (k) { var v = parseFloat(f[k].value); if (isFinite(v) && v > 0) out[k] = v; }); out.why = why.value.trim().slice(0, 200);
        saveGoals(out); K.edit = false; CD.render();
      } }, 'Save goals'), K.goals[sub.email] ? h('button', { class: 'btn', onclick: function () { K.edit = false; CD.render(); } }, 'Cancel') : null));
  }
  function actionsCard(sub, doc) {
    var n = doc.items.length, d = doc.items.filter(function (it) { return doc.done[it.id]; }).length;
    var canCheck = sub.me;
    return h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { text: sub.me ? 'Today\'s list' : sub.name + '\'s list today' }), h('span', { class: 'spacer' }), h('b', { text: d + ' of ' + n + ' done' })),
      h('div', { class: 'cb-prog' }, h('div', { style: 'width:' + (n ? Math.round(100 * d / n) : 0) + '%' })),
      n ? h('div', { class: 'list', style: 'margin-top:6px' }, doc.items.map(function (it) {
        var dn = doc.done[it.id];
        var box = h('input', { type: 'checkbox', checked: !!dn, disabled: !canCheck, onchange: function (e) {
          if (e.target.checked) doc.done[it.id] = { at: new Date().toISOString(), how: 'checked' }; else delete doc.done[it.id];
          saveDay(doc); CD.render();
        } });
        var links = [];
        if (it.phone) links.push(h('a', { href: 'tel:' + it.phone, text: it.phone }));
        if (it.ref && S.calls[it.ref] && canCheck) links.push(h('a', { href: '#', onclick: function (e) { e.preventDefault(); openCall(it.ref); }, text: 'Open the call' }));
        if (it.kind === 'goal' && canCheck) links.push(h('a', { href: '#', onclick: function (e) { e.preventDefault(); K.edit = true; CD.render(); }, text: 'Set goals' }));
        return h('div', { class: 'cb-act' + (dn ? ' done' : '') }, box, h('div', { class: 'n' }, h('b', { text: it.label }), h('div', { class: 'small muted', text: it.sub || '' }),
          links.length ? h('div', { class: 'small row', style: 'gap:12px;margin-top:2px' }, links) : null,
          dn ? h('div', { class: 'small faint', text: (dn.how === 'auto' ? 'Done on the desk ' : 'Checked off ') + CD.fmtTime(dn.at) }) : null));
      })) : h('p', { class: 'muted', text: sub.me ? 'Nothing on the list right now.' : 'No list yet today. It is made when they open the desk.' }));
  }
  function ownerCard() {
    var keys = {}, rows = [];
    doneCalls(function () { return true; }).forEach(function (c) { var k = keyOf(c); keys[k] = keys[k] || { name: c.closer || k, email: '' }; if (c.closerEmail) keys[k].email = keys[k].email || String(c.closerEmail).toLowerCase(); });
    Object.keys(K.goals).forEach(function (e) { var g = K.goals[e], k = String(g.name || e).toLowerCase(); keys[k] = keys[k] || { name: g.name || e, email: e }; keys[k].email = keys[k].email || e; });
    Object.keys(keys).forEach(function (k) {
      var info = keys[k], list = doneCalls(function (c) { return keyOf(c) === k && inPeriod(c); });
      var m = metrics(list, (S.scores || []).filter(function (x) { return String(x.closer || '').toLowerCase() === k; }));
      var g = info.email ? K.goals[info.email] : null, td = info.email ? K.days[todayId(info.email)] : null;
      var week = Object.keys(K.days).filter(function (id) { return info.email && id.indexOf(info.email + ':') === 0 && id.slice(-10) >= new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10); }).map(function (id) { var d = K.days[id]; return d.items.length ? Object.keys(d.done).length / d.items.length : null; }).filter(function (v) { return v !== null; });
      rows.push(h('tr', null,
        h('td', null, h('a', { href: '#', onclick: function (e) { e.preventDefault(); K.view = k; CD.render(); window.scrollTo(0, 0); }, text: info.name })),
        h('td', { text: pct(m.closeRate) + (g && g.closeRate ? ' / ' + pct(g.closeRate) : '') }),
        h('td', { text: one(m.heldPerWeek) + (g && g.heldPerWeek ? ' / ' + one(g.heldPerWeek) : '') }),
        h('td', { text: (CD.money(Math.round(m.cash)) || '$0') }),
        h('td', { text: td ? Object.keys(td.done).length + ' of ' + td.items.length : 'not opened' }),
        h('td', { text: week.length ? Math.round(100 * avg(week)) + '%' : '—' })));
    });
    return h('div', { class: 'card' }, h('h2', { text: 'Every closer (you see this; closers do not)' }),
      h('table', { class: 'tbl', style: 'margin-top:8px' }, h('tr', null, ['Closer', 'Close rate / goal', 'Held per week / goal', 'Cash', 'Today\'s list', 'Last 7 days done'].map(function (t) { return h('th', { text: t }); })), rows));
  }
  CD.coachView = function () {
    if (!K.loaded) { load(); return h('div', { class: 'wrap' }, h('h1', { text: 'My numbers' }), h('p', { class: 'muted', text: 'Loading your board…' })); }
    if (!owner()) K.view = '';
    var sub = subject();
    if (!sub.email && sub.me) return h('div', { class: 'wrap' }, h('h1', { text: 'My numbers' }), h('div', { class: 'banner amber', text: 'The desk could not tell who is signed in. Reload the page and sign in again.' }));
    var list = doneCalls(function (c) { return sub.mine(c) && inPeriod(c); });
    var scores = scoresFor(sub), m = metrics(list, scores), tm = team(), goals = K.goals[sub.email] || null;
    var fus = openFollowUps(sub.mine), imp = improvements(sub, m, goals, scores, fus);
    var doc = sub.me ? myDay(sub, buildActions(sub, m, imp.weak, fus)) : (K.days[todayId(sub.email)] || { items: [], done: {} });
    var per = h('div', { class: 'chips', style: 'margin:10px 0 0' }, [[7, 'Last 7 days'], [30, 'Last 30 days'], [0, 'All time']].map(function (o) { return h('button', { class: 'chip' + (K.period === o[0] ? ' on' : ''), onclick: function () { K.period = o[0]; CD.render(); } }, o[1]); }));
    var who = owner() ? h('div', { class: 'chips', style: 'margin:8px 0 0' }, [['', 'Me']].concat(Object.keys(K.goals).map(function (e) { return [String(K.goals[e].name || e).toLowerCase(), K.goals[e].name || e]; }))
      .concat(Object.keys(doneCalls(function () { return true; }).reduce(function (o, c) { o[keyOf(c)] = c.closer || keyOf(c); return o; }, {})).map(function (k) { return [k, null]; }))
      .reduce(function (acc, o) { if (o[0] !== String(S.closer || '').toLowerCase() && !acc.some(function (a) { return a[0] === o[0]; })) acc.push([o[0], o[1] || (allCalls().filter(function (c) { return keyOf(c) === o[0]; })[0] || {}).closer || o[0]]); return acc; }, [])
      .map(function (o) { return h('button', { class: 'chip' + (K.view === o[0] ? ' on' : ''), onclick: function () { K.view = o[0]; K.edit = false; CD.render(); } }, o[1]); })) : null;
    var tiles = h('div', { class: 'tiles' },
      h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Calls held' }), h('b', { text: String(m.held) }), h('span', { class: 'small faint', text: m.noShow + ' no-show' + (m.noShow === 1 ? '' : 's') })),
      h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Enrolled or reserved' }), h('b', { text: String(m.closes) }), h('span', { class: 'small faint', text: (CD.money(Math.round(m.cash)) || '$0') + ' collected' })),
      h('div', { class: 'tile' }, h('span', { class: 'label', text: 'Follow-ups pending' }), h('b', { text: String(fus.length) }), h('span', { class: 'small faint', text: fus.filter(function (c) { return !c.followUp.date || new Date(c.followUp.date) < new Date(CD.today() + 'T00:00'); }).length + ' overdue or undated' })));
    // v6.4.0 (Errol, Dec 17): goals on top, the numbers graph right under them, then the counts and What to improve.
    // Today's list sits in its own column on the side on wide screens (it scrolls by itself), and under What to improve on narrow ones.
    var improve = h('div', { class: 'card' }, h('h2', { text: 'What to improve' }), imp.list.length ? h('div', { class: 'list', style: 'margin-top:6px' }, imp.list.map(function (x, i) { return h('div', { class: 'item' }, h('div', { class: 't', text: String(i + 1) }), h('div', { class: 'n' }, h('b', { text: x.t }), h('div', { class: 'small muted', text: x.s }))); }))
      : h('p', { class: 'muted', text: 'No completed calls in this period yet. Work today\'s list and the board fills in as calls are held.' }));
    var numbers = h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { text: sub.me ? 'Your numbers' : sub.name + '\'s numbers' }), h('span', { class: 'spacer' }), h('span', { class: 'small faint', text: 'Top closer pace is a target set a little above your own numbers. It moves up as you do.' })),
      MET.map(function (d) { return metricRow(d, m, goals, tm, sub); }));
    return h('div', { class: 'wrap cb-wrap' },
      h('div', { class: 'row' }, h('h1', { text: sub.me ? 'My numbers' : sub.name + '\'s numbers' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { K.loaded = false; load(); } }, 'Refresh')),
      who, per, K.err ? h('div', { class: 'banner red', style: 'margin-top:10px', text: 'Could not load goals or checklists: ' + K.err }) : null,
      h('div', { class: 'cb-cols' },
        h('div', { class: 'cb-main' }, goalsCard(sub), numbers, tiles, improve),
        h('div', { class: 'cb-side' }, actionsCard(sub, doc))),
      owner() && !K.view ? ownerCard() : null);
  };

  // header badge: open items on today's list
  function paintBadge() {
    var b = document.getElementById('cb-btn'); if (!b) return;
    var e = myEmail(), d = e && K.days[todayId(e)];
    var left = d ? d.items.filter(function (it) { return !d.done[it.id]; }).length : 0;
    b.textContent = 'My numbers' + (left ? ' (' + left + ')' : '');
  }
  CD.coachBadge = paintBadge;

  // Thin strip under the header on the home, prepare and results screens (never on a live call): today's close rate
  // over 30 days against the goal, and the next thing on today's list.
  function strip() {
    if (!K.loaded || ['home', 'prep', 'results'].indexOf(S.screen) < 0) return null;
    var sub = subject(); if (!sub.me || !sub.email) return null;
    var list = doneCalls(function (c) { return sub.mine(c) && when(c) >= Date.now() - 30 * DAY; });
    var m = metrics(list, []), g = K.goals[sub.email], d = K.days[todayId(sub.email)];
    if (!d) { var fus = openFollowUps(sub.mine); d = myDay(sub, buildActions(sub, m, weakestPart(scoresFor(sub)), fus)); }
    var next = d.items.filter(function (it) { return !d.done[it.id]; })[0], left = d.items.filter(function (it) { return !d.done[it.id]; }).length;
    var pc = pace(MET[0], m.closeRate);
    return h('div', { class: 'fu-alert', style: 'border-color:var(--line2)' },
      h('span', null, 'Close rate (30 days) ', h('b', { text: pct(m.closeRate) }), g && g.closeRate ? ' · your goal ' + pct(g.closeRate) : '', ' · top closer pace ' + pct(pc)),
      h('span', { class: 'spacer' }),
      next ? h('span', null, 'Next: ', h('b', { text: next.label }), left > 1 ? ' (+' + (left - 1) + ' more)' : '') : h('span', { class: 'muted', text: 'Today\'s list is done.' }),
      h('button', { class: 'btn sm', onclick: function () { S.screen = 'coach'; S.cur = null; CD.render(); window.scrollTo(0, 0); } }, 'My numbers'));
  }
  // Inbox: Gmail can't load inside another page, so this opens the closer's Boss Maker Gmail in a new tab.
  // The address is the sign-in when it is a company address; otherwise the closer types it once (saved on this computer).
  var INBOX_GUESS = { 'osugradtx@gmail.com': 'savannah@thebossmaker.com', 'thesavannahrossi@gmail.com': 'savannah@thebossmaker.com', 'errol.henry@gmail.com': 'hello@thebossmaker.com' };
  CD.openInbox = function () {
    var e = myEmail(), saved = '';
    try { saved = localStorage.getItem('bmcd5.inbox') || ''; } catch (x) { }
    var addr = saved || (/@thebossmaker\.com$/.test(e) ? e : '');
    if (!addr) {
      addr = String(window.prompt('Your Boss Maker email (opens in Gmail):', INBOX_GUESS[e] || '') || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(addr)) { if (addr) CD.toast('That is not an email address'); return; }
      try { localStorage.setItem('bmcd5.inbox', addr); } catch (x) { }
    }
    window.open('https://mail.google.com/mail/u/?authuser=' + encodeURIComponent(addr), 'bm-inbox');
  };
  // v5.12.0 (Errol, Dec 16): the closer's name is the first thing. Until it is in, a pulsing card asks for it on every
  // screen but a live call. It stays in this browser (and follows the sign-in), and tags calls, scores, drafts and lists.
  function nameGate() {
    if (S.closer || S.screen === 'live') return null;
    var inp = h('input', { placeholder: 'Your first and last name', style: 'flex:1;min-width:200px;font-size:17px;padding:10px 12px', onkeydown: function (e) { if (e.key === 'Enter') save(); } });
    function save() { var v = String(inp.value || '').trim(); if (v.length < 2) { CD.toast('Type your name'); inp.focus(); return; } CD.setCloser(v); CD.render(); CD.toast('Thanks, ' + v.split(/\s+/)[0]); }
    setTimeout(function () { try { inp.focus(); } catch (x) { } }, 50);
    return h('div', { class: 'card cb-name', style: 'margin:12px auto 0;max-width:1100px' },
      h('h2', { text: 'First, your name' }),
      h('div', { class: 'small muted', style: 'margin:4px 0 10px', text: 'Everything you do here is tagged with it: your calls, your scores, your numbers, your follow-ups and today\'s list. You only do this once on this computer, and you can change it later in the top bar.' }),
      h('div', { class: 'row' }, inp, h('button', { class: 'btn primary', onclick: save }, 'Save my name')));
  }

  // v5.12.0 (Errol, Dec 16): a follow-up text and email written from this one call, in the closer's voice, for the
  // closer to read, change and send. Nothing is sent from the desk.
  function deskNotes(c) {
    var o = {}; (BM.ml || []).forEach(function (m) { var v = c.w && c.w[m.id]; if (v) o[m.label] = v; });
    var bl = (BM.Qt || []).filter(function (b) { return c.beliefs && c.beliefs[b.id]; }).map(function (b) { return b.label; });
    if (bl.length) o['Beliefs they showed'] = bl.join(', ');
    if (c.notes) o['Closer notes'] = c.notes;
    return o;
  }
  function gmailCompose(to, su, body) {
    var a = ''; try { a = localStorage.getItem('bmcd5.inbox') || ''; } catch (x) { }
    if (!a && /@thebossmaker\.com$/.test(myEmail())) a = myEmail();
    return 'https://mail.google.com/mail/?' + (a ? 'authuser=' + encodeURIComponent(a) + '&' : '') + 'view=cm&fs=1&to=' + encodeURIComponent(to || '') + '&su=' + encodeURIComponent(su || '') + '&body=' + encodeURIComponent(body || '');
  }
  function payLinkFor(c) { // v5.13.0: only the plan picked on the call, at its normal price
    if (c.enrolled || c.promo || !c.planId || !CD.plans) return null;
    var p0 = CD.plans.get(c.planId); if (!p0 || !p0.checkout || !p0.checkout.url) return null;
    return { url: p0.checkout.url, label: p0.name || p0.checkout.label || '', total: p0.total ? CD.money(p0.total) : '' };
  }
  function myPhone() { try { return localStorage.getItem('bmcd5.phone') || ''; } catch (x) { return ''; } }
  function writeDraft(c) {
    var tr = String(c.transcript || ''), url = c.recording && c.recording.url;
    if (!url && tr.length < 300) { CD.toast('Add the Fathom link in the Recording box first'); return; }
    c.fuBusy = true; c.fuErr = ''; CD.render();
    var body = { url: url || '', transcript: tr /* v6.8.3: always sent, so the follow-up can be written from what the desk heard when Fathom will not give the recording */, prospect: { name: c.prospect.name, background: c.prospect.background, role: c.prospect.role }, closer: c.closer || S.closer, closerPhone: myPhone(),
      outcome: c.outcomeLabel || c.outcome, objection: c.objection, nextStep: c.followUp && c.followUp.what, nextDate: c.followUp && c.followUp.date ? CD.fmtWhen(c.followUp.date) : '', desk: deskNotes(c), payLink: payLinkFor(c) };
    CD.api('/api/followup-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(function (j) {
      c.fuDraft = { v: j.v || '', text: j.text || '', subject: j.subject || '', email: j.email || '', read: j.read || '', references: j.references || [], payLink: j.payLink || '', warnings: j.warnings || [], source: j.source || '', at: new Date().toISOString() };
    }, function (e) { c.fuErr = e.message; }).then(function () { c.fuBusy = false; CD.save(c); CD.render(); });
  }
  function bullets(title, list) {
    if (!list || !list.length) return null;
    return h('div', { style: 'margin-top:8px' }, h('div', { class: 'label', text: title }), h('ul', { style: 'margin:4px 0 0 18px;padding:0' }, list.map(function (x) { return h('li', { style: 'margin:3px 0', text: x }); })));
  }
  function readCard(r) {
    if (!r || typeof r === 'string') return r ? h('div', { class: 'small muted', style: 'margin-top:8px', text: 'Who you are writing to: ' + r }) : null;
    var rd = r.readiness || {}, st = r.strategy || {};
    return h('details', { class: 'cb-read', open: true }, h('summary', { text: 'For you only: your read on this prospect' }), h('div', { class: 'in' },
      bullets('How they communicate and decide', r.personality),
      bullets('What drives them', r.motivations),
      bullets('Objections', r.objections),
      bullets('What they need to trust you', r.trust),
      rd.score ? h('div', { style: 'margin-top:8px' }, h('div', { class: 'label', text: 'Buying readiness' }), h('div', null, h('b', { text: rd.score + ' / 10. ' }), rd.why || '')) : null,
      bullets('Still in the way', rd.barriers),
      st.timing || (st.steps && st.steps.length) ? h('div', { style: 'margin-top:8px' }, h('div', { class: 'label', text: 'Follow-up strategy' }),
        st.timing ? h('div', { class: 'small', text: 'Timing: ' + st.timing }) : null, st.tone ? h('div', { class: 'small', text: 'Tone: ' + st.tone }) : null,
        st.steps && st.steps.length ? h('ol', { style: 'margin:4px 0 0 18px;padding:0' }, st.steps.map(function (x) { return h('li', { style: 'margin:3px 0', text: x }); })) : null) : null,
      r.promises && r.promises.length ? h('div', { style: 'margin-top:8px' }, h('div', { class: 'label', text: 'What you promised on the call (the email must match)' }),
        r.promises.map(function (x) { return h('div', { class: 'small', style: 'margin-top:3px' }, h('b', { text: x.what + ': ' }), '"' + x.quote + '"' + (x.at ? ' (' + x.at + ')' : '')); })) : null,
      r.checks && r.checks.length ? h('div', { style: 'margin-top:8px' }, h('div', { class: 'label', text: 'Check these facts before sending' }),
        r.checks.map(function (x) { return h('div', { class: 'small', style: 'margin-top:3px' }, x.fact, h('span', { class: 'faint', text: '  From the call: ' + x.source })); })) : null));
  }
  // v6.1.1: before writing a follow-up, look for one already sent to this prospect since the call ended
  var sentChecked = {};
  function callEnd(c) {
    var t = Date.parse(c.endedAt || '') || 0; if (t) return new Date(t).toISOString();
    var a = Date.parse(c.apptTime || c.createdAt || '') || 0; return a ? new Date(a + 30 * 60000).toISOString() : '';
  }
  function checkSent(c) {
    if (!c.contactId || (c.fuSent && c.fuSent.marked)) return;
    var since = callEnd(c); if (!since) return;
    var last = sentChecked[c.id] || 0; if (Date.now() - last < 120000) return;
    sentChecked[c.id] = Date.now();
    CD.api('/api/followup-sent?contactId=' + encodeURIComponent(c.contactId) + '&since=' + encodeURIComponent(since)).then(function (j) {
      var was = !!c.fuSent;
      c.fuSent = j && j.sent ? { at: j.at, via: j.via || '', preview: (j.items && j.items[0] && j.items[0].preview) || '' } : null;
      if (was !== !!c.fuSent) { CD.save(c); CD.render(); }
    }, function () { });
  }
  function fmtSent(at) { try { return new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return at; } }
  CD.fuDraftBox = function (c) {
    checkSent(c);
    if (c.fuSent && !c.fuAnyway) {
      var fs = c.fuSent;
      return h('div', { class: 'card cb-fu' }, h('div', { class: 'row' }, h('div', { class: 'label', text: 'Follow-up already sent' }), h('span', { class: 'spacer' }),
        h('button', { class: 'btn sm', onclick: function () { c.fuAnyway = true; CD.save(c); CD.render(); } }, 'Write one anyway'),
        fs.marked ? h('button', { class: 'btn sm', onclick: function () { c.fuSent = null; delete sentChecked[c.id]; CD.save(c); CD.render(); } }, 'Undo') : null),
        h('div', { class: 'banner green', style: 'margin-top:8px', text: (fs.marked ? 'You marked the follow-up as sent' : 'A ' + (fs.via || 'message') + ' went to ' + (c.prospect.name || 'them') + ' after the call') + ', ' + fmtSent(fs.at) + '. No new draft, so they are not contacted twice.' }),
        fs.preview ? h('div', { class: 'small muted', style: 'margin-top:6px', text: 'It started: "' + fs.preview + '"' }) : null);
    }
    var d = c.fuDraft, k = [h('div', { class: 'row' }, h('div', { class: 'label', text: 'Your post-call follow-up, written from this call' }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', title: 'Sent it from Gmail or your phone? Mark it so the desk does not offer a new one.', onclick: function () { c.fuSent = { at: new Date().toISOString(), marked: true }; c.fuAnyway = false; CD.save(c); CD.render(); } }, 'I already sent it'),
      h('button', { class: 'btn sm' + (d ? '' : ' primary'), disabled: c.fuBusy, onclick: function () { writeDraft(c); } }, c.fuBusy ? 'Reading the call…' : d ? 'Write it again' : 'Write my follow-up'))];
    var ph0 = myPhone();
    if (!d) {
      k.push(h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Reads the whole call (the Fathom link, or what the desk heard live). For you: how they communicate and decide, what drives them, their objections and trust needs, how ready they are and a follow-up plan. For them: an email in your voice from this conversation, two or three client stories picked for them, and a short text. You read it, change anything, then send it yourself.' }));
      k.push(h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'small muted', text: 'Your phone for the email signature (optional)' }),
        h('input', { style: 'width:170px', value: ph0, placeholder: '(555) 555-5555', onchange: function (e) { try { localStorage.setItem('bmcd5.phone', e.target.value.trim()); } catch (x) { } } })));
    }
    if (c.fuErr) k.push(h('div', { class: 'banner red', style: 'margin-top:8px', text: c.fuErr }));
    if (d) {
      if (!String(d.email || '').trim()) k.push(h('div', { class: 'banner amber', style: 'margin-top:8px', text: 'The email part did not come back for this draft. Press Write it again and it will be filled in.' }));
      k.push(readCard(d.read));
      if (d.references && d.references.length) k.push(h('div', { style: 'margin-top:10px' }, h('div', { class: 'label', text: 'Client stories picked for them (already in the email)' }),
        d.references.map(function (r) { return h('div', { class: 'small', style: 'margin-top:3px' }, h('b', { text: r.name }), ': ' + r.why); })));
      var set = function (f) { return function (e) { d[f] = e.target.value; CD.save(c); }; };
      var ta = h('textarea', { value: d.text, oninput: set('text') }), su = h('input', { value: d.subject, oninput: set('subject') }), em = h('textarea', { class: 'em', value: d.email, oninput: set('email') });
      ta.value = d.text; em.value = d.email;
      var fe = c.prospect.email, ph = String(c.prospect.phone || '').replace(/[^\d+]/g, '');
      k.push(h('div', { style: 'margin-top:12px' }, h('div', { class: 'row' }, h('div', { class: 'label', text: 'Email to ' + (c.prospect.name || 'them') }), h('span', { class: 'spacer' }),
        h('a', { class: 'btn sm', href: '#', onclick: function (e) { e.preventDefault(); window.open(gmailCompose(fe, su.value, em.value), 'bm-inbox'); } }, 'Open in Gmail'),
        h('button', { class: 'btn sm', onclick: function () { CD.copy(su.value + '\n\n' + em.value); } }, 'Copy')),
        h('div', { class: 'small muted', style: 'margin:6px 0 4px', text: 'Subject' }), su, h('div', { style: 'margin-top:6px' }, em)));
      k.push(h('div', { style: 'margin-top:10px' }, h('div', { class: 'row' }, h('div', { class: 'label', text: 'Text' }), h('span', { class: 'spacer' }),
        c.contactId ? CD.textBtn(function () { return { contactId: c.contactId, name: c.prospect.name, phone: c.prospect.phone, text: ta.value }; }, 'Send text', 'sm primary') : null,
        ph ? h('a', { class: 'btn sm', href: 'sms:' + ph + '?&body=' + encodeURIComponent(d.text) }, 'Open in Messages') : null,
        h('button', { class: 'btn sm', onclick: function () { CD.copy(ta.value); } }, 'Copy')), ta));
      if (d.payLink) k.push(h('div', { class: 'small muted', style: 'margin-top:6px', text: 'The payment link in the email is the plan you picked on the call. Check it before sending.' }));
      if (d.warnings && d.warnings.length) k.push(h('div', { class: 'banner amber', style: 'margin-top:8px', text: 'Fix before sending: ' + d.warnings.join(' · ') }));
      k.push(h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Written from the ' + (d.source || 'call') + '. Open in Gmail and Open in Messages only open a draft for you to check and send. Send text sends the text through HighLevel (iMessage first, else from (347) 801-0920) after you press it.' }));
    }
    return h('div', { class: 'card cb-fu' }, k);
  };

  var render0 = CD.render;
  CD.render = function () {
    render0(); paintBadge();
    var sEl = null; try { sEl = strip(); } catch (e) { sEl = null; }
    var hd = document.querySelector('#app > header.top');
    if (sEl && hd) { sEl.id = 'cb-strip'; sEl.style.margin = '10px auto 0'; hd.insertAdjacentElement('afterend', sEl); }
    var nEl = null; try { nEl = nameGate(); } catch (e) { nEl = null; }
    if (nEl && hd) hd.insertAdjacentElement('afterend', nEl);
  };
  setTimeout(function () { if (S.me || S.closer) load(); }, 2500);
  setInterval(function () { if (S.screen === 'coach' && !K.loading && !document.querySelector('.cb-goals input:focus')) { K.loaded = false; load(); } }, 5 * 60000);
})();
