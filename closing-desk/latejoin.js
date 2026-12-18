/* Closing Desk 6.5.0: late prospect reminder.
   Errol, Dec 17 (call): his routine when someone is late is to call them, then text "this is Errol, not a bot.
   I just left my other call. I'm joining our call now." He said "Let's do it" to: "A reminder in her Closing Desk.
   Say it's three minutes past and the prospect isn't in. The desk flashes and tells her to call, then text..."
   Three minutes after a booked call's start, a flashing bar asks the closer whether the prospect is in.
   It shows Call (dials from the closer's own phone or computer) and Text (opens the joining text that already
   sits on the pre-call screen under Text Meet link, unchanged; the closer presses Send). The desk sends nothing by itself. They're in, or finishing the
   call, clears it. It stops on its own 30 minutes after the start. Practice calls never show it. */
(function () {
  'use strict';
  var CD = window.CD; if (!CD) return;
  var h = CD.h, S = CD.S;
  var AFTER = 3 * 60000, UNTIL = 30 * 60000, LS = 'bmcd.late.';
  var own = { day: '', at: 0, list: [] }, phones = {}, asked = {};

  function lsGet(k) { try { return localStorage.getItem(LS + k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { localStorage.setItem(LS + k, v); } catch (e) { } }
  function apptName(a) { return String(a.title || '').replace(/^.*?:\s*/, '') || 'them'; }
  function firstOf(s) { return String(s || '').trim().split(/\s+/)[0] || ''; }
  function callFor(a) { var cs = S.calls || {}; for (var k in cs) { var c = cs[k]; if (c && !c.practice && c.apptId === a.id) return c; } return null; }

  // today's appointments: the desk's own list when it shows today, else a light read every 3 minutes
  function appts() {
    var today = CD.today();
    if (S.day === today && S.appts) return S.appts;
    if (own.day !== today || Date.now() - own.at > 180000) {
      own.day = today; own.at = Date.now();
      CD.api('/api/appointments?date=' + encodeURIComponent(today)).then(function (j) { own.list = j.appointments || []; tick(); }, function () { });
    }
    return own.list;
  }

  function lateOne() {
    var now = Date.now(), list = appts() || [], best = null;
    for (var i = 0; i < list.length; i++) {
      var a = list[i], t = new Date(a.startTime).getTime();
      if (isNaN(t) || now < t + AFTER || now > t + UNTIL) continue;
      var st = String(a.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'noshow' || st === 'showed' || st === 'invalid') continue;
      if (lsGet(a.id)) continue;
      var c = callFor(a);
      if (c && (c.status === 'wrap' || c.status === 'done' || c.lateIn)) continue;
      if (!best || t > new Date(best.startTime).getTime()) best = a;
    }
    return best;
  }

  function phoneFor(a, c) {
    var p = c && c.prospect && c.prospect.phone;
    if (p) return p;
    if (phones[a.contactId] !== undefined) return phones[a.contactId];
    if (a.contactId && !asked[a.contactId]) {
      asked[a.contactId] = 1;
      CD.api('/api/contact/' + encodeURIComponent(a.contactId)).then(function (j) {
        var ct = (j && (j.contact || j)) || {}; phones[a.contactId] = ct.phone || ''; tick(true);
      }, function () { phones[a.contactId] = ''; });
    }
    return '';
  }

  var bar = null, shownId = '', shownPhone = '';
  function clear(a, why) {
    lsSet(a.id, why + ' ' + new Date().toISOString());
    var c = callFor(a); if (c) { c.lateIn = why; c.lateAt = new Date().toISOString(); try { CD.save(c); } catch (e) { } }
    remove();
  }
  function remove() { if (bar) { bar.remove(); bar = null; } shownId = ''; shownPhone = ''; }

  // the words are the desk's own joining text from the pre-call screen ("not a bot... joining our scheduled meeting now")
  function openTextBox(a) {
    var c = callFor(a);
    if (c && c.status === 'live' && a.contactId && CD.openText) {
      CD.openText({ contactId: a.contactId, name: c.prospect.name, phone: c.prospect.phone, text: (CD.meetText && CD.meetText(c)) || '' });
      return;
    }
    if (CD.openAppt) c = CD.openAppt(a);
    if (c) { c._smsOpen = true; CD.render(); }
    setTimeout(function () { var el = document.getElementById('cd-meet'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 150);
  }

  function draw(a) {
    var c = callFor(a), nm = apptName(a), fn = firstOf(nm), ph = phoneFor(a, c), dial = String(ph || '').replace(/[^\d+]/g, '');
    if (bar && shownId === a.id && shownPhone === dial) return;
    remove();
    var mins = Math.max(3, Math.floor((Date.now() - new Date(a.startTime).getTime()) / 60000));
    var callBtn = dial ? h('a', { class: 'btn sm primary', href: 'tel:' + dial, 'data-cid': (c && c.contactId) || a.contactId || '', 'data-name': nm, title: 'Dials from your own phone or computer, and logs the call on their contact' }, '1. Call ' + fn)
      : h('span', { class: 'small', text: '1. Call ' + fn + ' (number on their profile)' });
    bar = h('div', { id: 'cd-late', class: 'cd-late', role: 'alert' },
      h('div', { class: 'cd-late-t' }, h('b', { text: mins + ' min past: ' + nm + ' isn\'t in yet?' }),
        h('span', { text: ' Call them now, then send the "not a bot, joining now" text.' })),
      h('div', { class: 'cd-late-b' }, callBtn,
        h('button', { class: 'btn sm primary', title: 'Opens the joining text on this call, ready to send', onclick: function () { openTextBox(a); } }, '2. Text ' + fn),
        h('button', { class: 'btn sm good', onclick: function () { clear(a, 'in'); if (CD.toast) CD.toast('Good. Reminder cleared.'); } }, 'They\'re in'),
        h('button', { class: 'btn sm', title: 'Hide this reminder for this call', onclick: function () { clear(a, 'hidden'); } }, 'Hide')));
    document.body.appendChild(bar);
    shownId = a.id; shownPhone = dial;
  }

  function tick(force) {
    try {
      var a = lateOne();
      if (!a) { remove(); return; }
      if (force) { shownId = ''; }
      draw(a);
    } catch (e) { if (window.console) console.warn('late reminder:', e && e.message); }
  }
  CD.lateTick = tick;
  setInterval(tick, 15000); setTimeout(tick, 4000);
})();
