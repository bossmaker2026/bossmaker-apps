/* Closing Desk V5 — "Qualified, didn't book": the list to call between calls (Dec 11, 2026).
   Errol: get the qualified applicants who did not book onto the closer's desk, alert the closer, and let closer
   and setter see each other's calls so nobody is contacted twice. Each row has "Mark called".
   Reads GET /api/followups (HighLevel, read-only) and the shared called-log /api/touches (same store as the
   Setter Desk). This file adds a card to the home screen and an alert bar; it sends nothing to a lead. */
(function () {
  'use strict';
  var CD = window.CD; if (!CD || !CD.render) return;
  var h = CD.h, S = CD.S;
  var F = CD.fu = { items: null, touch: {}, err: '', touchErr: false, all: false, showDone: false, seen: null, fresh: [], menu: '', busy: '', guess: '', ctx: null, node: null };
  var OUT = { noanswer: 'no answer', spoke: 'spoke', voicemail: 'left a voicemail' };
  var SHOW = 6, POLL_MS = 90000, FRESH_MIN = 30, CLASH_MS = 2 * 3600000;
  var LOC = 'WvkHlM6U3y7H35pOKYLg';

  var css = '.fu-card h2{margin:0}.fu-card .fu-sub{margin:4px 0 0}.fu-card .item{flex-wrap:wrap}' +
    '.fu-meta{margin-top:2px}.fu-meta a{color:inherit}.fu-card a.btn{color:inherit;text-decoration:none}' +
    '.fu-touch{display:inline-block;margin-top:5px;font-size:12.5px;font-weight:600;border:1px solid var(--line2);border-radius:99px;padding:2px 9px}' +
    '.fu-touch.today{border-color:#2f6b4a;color:var(--green)}' +
    '.fu-done .item{opacity:.7}.fu-more{margin-top:10px}' +
    '.fu-alert{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px auto 0;max-width:980px;padding:10px 14px;border:1px solid var(--accent);border-radius:10px;background:var(--panel2)}' +
    '.fu-alert b{font-weight:700}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  function ago(iso) {
    var m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (isNaN(m)) return '';
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.round(m / 60) + ' h ago';
    return Math.round(m / 1440) + ' d ago';
  }
  function last(id) { var t = F.touch[id]; return t && t.last ? t.last : null; }
  function isToday(x) { return !!x && new Date(x.at).toDateString() === new Date().toDateString(); }
  function chipText(x) { return (x.who || 'Someone') + (x.desk === 'setter' ? ' (setter)' : '') + ' called ' + ago(x.at) + ' · ' + (OUT[x.outcome] || x.outcome); }
  function theirTime(tz) { try { return tz ? new Date().toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }) : ''; } catch (e) { return ''; } }
  function byId(id) { return (F.items || []).filter(function (i) { return i.contactId === id; })[0]; }

  // ---------- sound (two soft notes; needs one click on the page first, like any browser sound) ----------
  document.addEventListener('pointerdown', function () {
    if (F.ctx) return;
    try { var A = window.AudioContext || window.webkitAudioContext; if (A) F.ctx = new A(); } catch (e) { }
  }, true);
  function chime() {
    if (!F.ctx) return;
    try {
      if (F.ctx.state === 'suspended') F.ctx.resume();
      var t = F.ctx.currentTime;
      [[0, 988], [0.2, 784]].forEach(function (n) {
        var o = F.ctx.createOscillator(), g = F.ctx.createGain(); o.type = 'triangle'; o.frequency.value = n[1];
        g.gain.setValueAtTime(0.0001, t + n[0]); g.gain.exponentialRampToValueAtTime(0.3, t + n[0] + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + n[0] + 0.6);
        o.connect(g); g.connect(F.ctx.destination); o.start(t + n[0]); o.stop(t + n[0] + 0.65);
      });
    } catch (e) { }
  }

  // ---------- data ----------
  function load() {
    return Promise.all([
      CD.api('/api/followups'),
      CD.api('/api/touches').then(function (j) { return j; }, function () { return { touches: null }; })
    ]).then(function (r) {
      var items = r[0].items || [], ids = {}, fresh = [];
      if (r[1].touches) { F.touch = r[1].touches; F.touchErr = false; } else F.touchErr = true;
      items.forEach(function (i) {
        ids[i.contactId] = 1;
        var isNew = F.seen ? !F.seen[i.contactId] : (Date.now() - Date.parse(i.appliedAt) < FRESH_MIN * 60000);
        if (isNew && !isToday(last(i.contactId)) && F.fresh.indexOf(i.contactId) < 0) fresh.push(i.contactId);
      });
      F.seen = ids; F.items = items; F.err = '';
      // someone who booked, or was called by either desk, drops out of the alert
      F.fresh = F.fresh.concat(fresh).filter(function (id) { return ids[id] && !isToday(last(id)); });
      if (fresh.length && S.screen !== 'live') chime();
    }, function (e) { F.err = e.message; }).then(paint);
  }
  function who() {
    var w = S.closer || F.guess || '';
    if (!w) {
      w = String(window.prompt('Your first name (the setter sees it next to the calls you mark):', '') || '').trim().slice(0, 30);
      if (w) CD.setCloser(w);
    }
    return w;
  }
  function mark(id, outcome) {
    var it = byId(id), w = who(), prev = last(id);
    if (!it || !w) return;
    if (prev && prev.who !== w && Date.now() - Date.parse(prev.at) < CLASH_MS &&
      !window.confirm(chipText(prev) + '.\n\nLog your call as well?')) { F.menu = ''; paint(); return; }
    F.busy = id; paint();
    CD.api('/api/touches/' + encodeURIComponent(id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ outcome: outcome, who: w, desk: 'closing', name: it.name }) })
      .then(function (j) { if (j.touch) F.touch[id] = j.touch; F.fresh = F.fresh.filter(function (x) { return x !== id; }); CD.toast('Marked: ' + (OUT[outcome] || outcome)); },
        function (e) { CD.toast('Not saved: ' + e.message); })
      .then(function () { F.busy = ''; F.menu = ''; paint(); alertBar(); });
  }

  // ---------- the card on the home screen ----------
  function row(it) {
    var l = last(it.contactId), tt = theirTime(it.timezone);
    var meta = [];
    if (it.phone) meta.push(h('a', { href: 'tel:' + it.phone, text: it.phone }));
    meta.push('applied ' + ago(it.appliedAt));
    if (tt) meta.push(tt + ' their time');
    if (it.commitment) meta.push(it.commitment);
    if (it.origin) meta.push(it.origin);
    var metaEl = h('div', { class: 'small muted fu-meta' });
    meta.forEach(function (m, i) { if (i) metaEl.appendChild(document.createTextNode(' · ')); metaEl.appendChild(m.nodeType ? m : document.createTextNode(m)); });
    var btns;
    if (F.busy === it.contactId) btns = [h('span', { class: 'small muted', text: 'Saving…' })];
    else if (F.menu === it.contactId) btns = [
      h('button', { class: 'btn sm', onclick: function () { mark(it.contactId, 'noanswer'); } }, 'No answer'),
      h('button', { class: 'btn sm good', onclick: function () { mark(it.contactId, 'spoke'); } }, 'Spoke'),
      h('button', { class: 'btn sm', onclick: function () { mark(it.contactId, 'voicemail'); } }, 'Left voicemail'),
      h('button', { class: 'btn sm ghost', onclick: function () { F.menu = ''; paint(); } }, 'Cancel')];
    else btns = [
      h('button', { class: 'btn sm' + (isToday(l) ? '' : ' primary'), onclick: function () { F.menu = it.contactId; paint(); } }, isToday(l) ? 'Called again' : 'Mark called'),
      it.noText || !CD.textBtn ? null : CD.textBtn({ contactId: it.contactId, name: it.name, phone: it.phone, text: '' }, 'Text'),
      h('a', { class: 'btn sm', target: '_blank', rel: 'noopener', href: 'https://app.gohighlevel.com/v2/location/' + LOC + '/contacts/detail/' + encodeURIComponent(it.contactId) }, 'HighLevel')];
    return h('div', { class: 'item', 'data-fu': it.contactId },
      h('div', { class: 'n' },
        h('div', { class: 'row' }, h('b', { text: it.name || 'Unnamed' }),
          it.priority ? h('span', { class: 'badge amber', title: 'The setter flagged this lead as a priority.', text: 'Priority' }) : null,
          it.noText ? h('span', { class: 'badge red', title: 'They opted out of texts. Call or email only.', text: 'Call only, no texts' }) : null),
        metaEl,
        l ? h('span', { class: 'fu-touch' + (isToday(l) ? ' today' : ''), title: (F.touch[it.contactId].log || []).map(function (x) { return chipText(x); }).join('\n'), text: chipText(l) }) : null),
      btns);
  }
  function fill(card) {
    card.innerHTML = '';
    var items = F.items || [];
    var open = items.filter(function (i) { return !isToday(last(i.contactId)); });
    var done = items.filter(function (i) { return isToday(last(i.contactId)); });
    open.sort(function (a, b) { return (b.priority ? 1 : 0) - (a.priority ? 1 : 0) || (a.appliedAt < b.appliedAt ? 1 : -1); });
    card.appendChild(h('div', { class: 'row' }, h('h2', { text: "Qualified, didn't book" }),
      F.items ? h('span', { class: 'badge ' + (open.length ? 'amber' : 'green'), text: open.length ? open.length + ' to call' : 'All called today' }) : null,
      h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { load(); } }, 'Refresh')));
    card.appendChild(h('p', { class: 'small muted fu-sub', text: 'Call these between your calls. Mark each call: the setter sees it on the Setter Desk, and you see the setter\'s calls here.' }));
    if (F.err) card.appendChild(h('div', { class: 'banner red', style: 'margin-top:8px', text: 'Could not load the list: ' + F.err }));
    if (F.touchErr) card.appendChild(h('div', { class: 'banner red', style: 'margin-top:8px', text: 'The shared call log is not reachable, so the setter\'s calls are not showing. Check HighLevel before you dial.' }));
    if (!F.items) { if (!F.err) card.appendChild(h('p', { class: 'muted', text: 'Loading…' })); return; }
    if (!items.length) { card.appendChild(h('p', { class: 'muted', text: 'Nobody qualified in the last 14 days is waiting without a booking.' })); return; }
    var shown = F.all ? open : open.slice(0, SHOW);
    if (shown.length) card.appendChild(h('div', { class: 'list', style: 'margin-top:8px' }, shown.map(row)));
    if (open.length > shown.length) card.appendChild(h('button', { class: 'btn sm fu-more', onclick: function () { F.all = true; paint(); } }, 'Show all ' + open.length));
    if (done.length) {
      card.appendChild(h('button', { class: 'btn sm ghost fu-more', onclick: function () { F.showDone = !F.showDone; paint(); } }, (F.showDone ? 'Hide' : 'Show') + ' called today (' + done.length + ')'));
      if (F.showDone) card.appendChild(h('div', { class: 'list fu-done', style: 'margin-top:8px' }, done.map(row)));
    }
  }
  function paint() { if (F.node && F.node.isConnected) fill(F.node); alertBar(); }

  // ---------- alert bar: a new qualified applicant has not booked ----------
  function alertBar() {
    var old = document.getElementById('fu-alert'); if (old) old.remove();
    if (!F.fresh.length || S.screen === 'live') return;   // never over a live call; it shows when the call ends
    var people = F.fresh.map(byId).filter(Boolean);
    if (!people.length) return;
    var names = people.slice(0, 3).map(function (p) { return (p.name || 'Unnamed') + (p.phone ? ' ' + p.phone : ''); }).join(', ') + (people.length > 3 ? ' and ' + (people.length - 3) + ' more' : '');
    var bar = h('div', { class: 'fu-alert', id: 'fu-alert', role: 'alert' },
      h('span', {}, h('b', { text: 'Qualified, not booked: ' }), names + '. Call between calls.'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm primary', onclick: function () { S.screen = 'home'; S.cur = null; S.drawer = null; F.all = true; CD.render(); var c = document.querySelector('.fu-card'); if (c) c.scrollIntoView({ block: 'start' }); } }, 'Show'),
      h('button', { class: 'btn sm', onclick: function () { F.fresh = []; alertBar(); } }, 'Dismiss'));
    var top = document.querySelector('#app header.top');
    if (top && top.parentNode) top.parentNode.insertBefore(bar, top.nextSibling);
  }

  // ---------- mount on every render ----------
  var render0 = CD.render;
  CD.render = function () {
    render0.apply(this, arguments);
    try {
      F.node = null;
      if (S.screen === 'home') {
        var wrap = document.querySelector('#app .wrap');
        if (wrap) {
          var card = h('div', { class: 'card fu-card' }), anchor = null, cards = wrap.querySelectorAll('.card');
          for (var i = 0; i < cards.length; i++) { var t = cards[i].querySelector('h2'); if (t && t.textContent === 'Follow-ups') anchor = cards[i]; }
          F.node = card; fill(card);
          wrap.insertBefore(card, anchor);
        }
      }
      alertBar();
    } catch (e) { if (window.console) console.warn('followups:', e && e.message); }
  };

  CD.api('/api/whoami').then(function (j) { F.guess = j.name || ''; }, function () { });
  setTimeout(load, 1200);
  setInterval(load, POLL_MS);
  CD.render();
})();
