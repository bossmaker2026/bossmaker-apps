/* Boss Maker Team Inbox 2.6.0 (shared/team-inbox.js, copied into each desk by tools/sync-shared.py). Dec 12, 2026.
   2.6.0 (Dec 15, 2026): group huddles. Pick team members, start a Google Meet room, each gets the link in the Team inbox and a ring.
   Messages, voice notes, instant Google Meet calls and Errol's daily agenda between Errol, the setter and closers.
   Load with <script src="team-inbox.js" data-desk="setter|closer|command"></script>. Needs /api/inbox on the desk server.
   Also exposes BMTeam.track(type, ref, data): the activity log Command Center reads (batched, sent every 10 s). */
(function () {
  'use strict';
  if (window.BMTeam) return;
  var me0 = document.currentScript, DESK = (me0 && me0.getAttribute('data-desk')) || 'desk', FULL = !!(me0 && me0.getAttribute('data-full'));
  var ERROL = 'hello@thebossmaker.com';
  var T = window.BMTeam = { open: FULL, data: null, sel: null, err: '', calling: null, rec: null };
  var LS_SEEN = 'bmteam.seenRing';

  // ---------- activity log ----------
  var queue = [];
  T.track = function (type, ref, data) { queue.push({ at: new Date().toISOString(), type: String(type), ref: ref ? String(ref) : '', data: data || {} }); if (queue.length >= 40) flushEvents(); };
  function flushEvents() {
    if (!queue.length) return; var batch = queue.splice(0, 50);
    var body = JSON.stringify({ desk: DESK, events: batch });
    fetch('/api/inbox/log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, keepalive: true }).catch(function () { queue = batch.concat(queue).slice(0, 400); });
  }
  setInterval(flushEvents, 10000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushEvents(); T.track(document.visibilityState === 'hidden' ? 'desk.hidden' : 'desk.visible'); });
  T.track('desk.open', location.pathname);

  // ---------- helpers ----------
  function el(tag, attrs) {
    var e = document.createElement(tag), k, i;
    if (attrs) for (k in attrs) { var v = attrs[k]; if (v == null || v === false) continue; if (k === 'text') e.textContent = v; else if (k === 'cls') e.className = v; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v); else if (k === 'value') e.value = v; else e.setAttribute(k, v); }
    for (i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) { if (c == null || c === false) return; if (Array.isArray(c)) return c.forEach(function (x) { add(e, x); }); e.appendChild(c.nodeType ? c : document.createTextNode(String(c))); }
  function api(path, opt) {
    return fetch(path, opt).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('Request failed (' + r.status + ')')); return j; }); },
      function () { throw new Error('Could not reach the desk server. Reload the page and sign in again.'); });
  }
  function post(path, body) { return api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  function when(iso) { var d = new Date(iso), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }
  function nameOf(email) { if (email === 'team') return 'Whole team'; if (email === myEmail()) return 'Notes to self'; var p = T.data && T.data.team.find(function (t) { return t.email === email; }); return p ? p.name : email === ERROL ? 'Errol' : email.split('@')[0]; }
  function myEmail() { return T.data ? T.data.me.email : ''; }
  function person(email) { return T.data && T.data.team.find(function (t) { return t.email === email; }); }
  function busyText(p) { if (!p || !p.busy) return ''; return p.busy === 'oncall' ? 'On a sales call' : 'Busy' + (p.busy_until ? ' until ' + new Date(p.busy_until).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''); }
  function setBusy(mins) { // mins: 0 = available, -1 = busy until changed
    post('/api/inbox/status', mins === 0 ? { status: 'available' } : { status: 'busy', minutes: mins > 0 ? mins : 0 }).then(function () { T.statusMenu = false; load(); }, function (e) { T.err = e.message; draw(); });
  }
  function statusControl() {
    var me = T.data.me, b = me.busy;
    var btn = el('button', { cls: 'bmt-b' + (b ? ' busy' : ' g'), title: 'Busy: calls do not ring you; people are told to leave a voice note or message', onclick: function () { T.statusMenu = !T.statusMenu; draw(); } }, b ? '● ' + busyText(me) : '● Available');
    if (!T.statusMenu) return btn;
    var opt = function (label, m) { return el('button', { cls: 'bmt-opt', onclick: function () { setBusy(m); } }, label); };
    return el('span', { style: 'position:relative' }, btn, el('div', { cls: 'bmt-menu' }, opt('Available', 0), opt('Busy for 15 min', 15), opt('Busy for 30 min', 30), opt('Busy for 1 hour', 60), opt('Busy until I change it', -1),
      el('div', { cls: 'bmt-note', style: 'padding:6px 8px', text: 'During a live call on the Closing Desk you show as "On a sales call" automatically.' })));
  }
  function other(m) { return m.to_addr === 'team' ? 'team' : m.from_addr === myEmail() ? m.to_addr : m.from_addr; }
  function unreadFrom(w) { return (T.data ? T.data.messages : []).filter(function (m) { return !m.read_at && m.from_addr !== myEmail() && other(m) === w && m.kind !== 'ring'; }).length; }
  function unreadAll() { return (T.data ? T.data.messages : []).filter(function (m) { return !m.read_at && m.from_addr !== myEmail() && m.kind !== 'ring'; }).length; }

  // ---------- styles ----------
  var css = '.bmt-tab{position:fixed;right:0;top:42%;z-index:9990;writing-mode:vertical-rl;transform:rotate(180deg);background:#18212c;color:#e8edf2;border:1px solid #31404f;border-right:0;border-radius:0 8px 8px 0;padding:12px 7px;font:700 12px/1 Inter,-apple-system,"Segoe UI",sans-serif;letter-spacing:.08em;cursor:pointer;box-shadow:-4px 4px 14px rgba(0,0,0,.35)}' +
    '.bmt-tab:hover{border-color:#8fbcea}.bmt-tab b{display:inline-block;transform:rotate(180deg);background:#ef7a6d;color:#0c1016;border-radius:99px;padding:3px 6px;margin-bottom:6px;font-size:11px}' +
    '.bmt{position:fixed;right:0;top:0;bottom:0;width:min(420px,100vw);z-index:9995;background:#131a23;color:#e8edf2;border-left:1px solid #31404f;display:flex;flex-direction:column;font:14px/1.45 Inter,-apple-system,"Segoe UI",sans-serif;box-shadow:-20px 0 40px rgba(0,0,0,.45)}' +
    '.bmt.full{left:50%;transform:translateX(-50%);width:min(760px,100vw);border-right:1px solid #31404f;box-shadow:none}.bmt.full .bmt-close{display:none}' +
    '.bmt *{box-sizing:border-box}.bmt button{font:inherit;cursor:pointer}.bmt-hd{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #253140}.bmt-hd h3{margin:0;font-size:16px;flex:1}' +
    '.bmt-b{border:1px solid #31404f;background:#18212c;color:#e8edf2;border-radius:8px;padding:6px 11px;font-weight:600;font-size:13px}.bmt-b:hover{border-color:#8fbcea}.bmt-b.p{background:#8fbcea;color:#0c1016;border-color:#8fbcea}.bmt-b.g{border-color:#2f6b4a;color:#5fc48b}.bmt-b.r{border-color:#6b3530;color:#ef7a6d}' +
    '.bmt-list{overflow:auto;flex:1}.bmt-p{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #1f2a36;cursor:pointer}.bmt-p:hover{background:#18212c}.bmt-dot{width:9px;height:9px;border-radius:50%;background:#4a5868;flex:none}.bmt-dot.on{background:#5fc48b}' +
    '.bmt-dot.busy{background:#e6b450}.bmt-b.busy{border-color:#6b5524;color:#e6b450}.bmt-b[disabled]{opacity:.5;cursor:not-allowed}' +
    '.bmt-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:2;width:230px;background:#131a23;border:1px solid #31404f;border-radius:10px;padding:5px;box-shadow:0 12px 30px rgba(0,0,0,.5)}' +
    '.bmt-opt{display:block;width:100%;text-align:left;background:transparent;border:0;border-radius:7px;padding:7px 9px;color:#e8edf2;font:inherit}.bmt-opt:hover{background:#18212c}' +
    '@keyframes bmtpulse{0%,100%{box-shadow:0 0 0 0 rgba(239,122,109,.75)}50%{box-shadow:0 0 0 9px rgba(239,122,109,0)}}' +
    '.bmt-tab.pulse{border-color:#ef7a6d;animation:bmtpulse 1.2s ease-in-out infinite}.bmt-p.unread{background:#1d1418;animation:bmtpulse 1.2s ease-in-out infinite}' +
    '.bmt-pop{animation:bmtin .25s ease-out,bmtpulse 1.2s ease-in-out .3s 4}.bmt-pop.quiet{border-left-color:#e6b450}' +
    '.bmt-pops{position:fixed;right:18px;bottom:18px;z-index:9997;display:flex;flex-direction:column;gap:8px;width:320px;max-width:calc(100vw - 36px);font:14px/1.4 Inter,-apple-system,"Segoe UI",sans-serif}' +
    '.bmt-pop{background:#131a23;color:#e8edf2;border:1px solid #3a5878;border-left:4px solid #8fbcea;border-radius:10px;padding:10px 12px;box-shadow:0 14px 34px rgba(0,0,0,.5)}' +
    '.bmt-pop .bmt-row{display:flex;gap:8px;align-items:center}.bmt-pop .bmt-sp{flex:1}.bmt-pop-t{margin-top:4px;white-space:pre-wrap;word-wrap:break-word}.bmt-pop .bmt-note{font-size:12px;color:#93a1b0}' +
    '.bmt-pop .bmt-b{border:1px solid #8fbcea;background:#8fbcea;color:#0c1016;border-radius:8px;padding:5px 11px;font-weight:700;font-size:12.5px;cursor:pointer}.bmt-x{border:0;background:transparent;color:#93a1b0;font-size:16px;cursor:pointer;padding:0 2px}' +
    '@keyframes bmtin{from{transform:translateY(12px);opacity:0}to{transform:none;opacity:1}}' +
    '.bmt-p{flex-wrap:wrap}.bmt-acts{flex:1 1 100%;display:flex;gap:6px;padding-left:19px}.bmt-p .bmt-b{padding:5px 8px;font-size:12px}' +
    '.bmt-p .n{flex:1;min-width:0}.bmt-p .s{font-size:12px;color:#93a1b0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bmt-badge{background:#ef7a6d;color:#0c1016;border-radius:99px;padding:1px 7px;font-size:11px;font-weight:700}' +
    '.bmt-thread{flex:1;overflow:auto;padding:12px 14px;display:flex;flex-direction:column;gap:8px}.bmt-m{max-width:85%;padding:8px 11px;border-radius:10px;background:#18212c;border:1px solid #253140;white-space:pre-wrap;word-wrap:break-word}' +
    '.bmt-m.mine{align-self:flex-end;background:#17283a;border-color:#3a5878}.bmt-m .t{font-size:11px;color:#6b7a8a;margin-top:3px}.bmt-m.agenda{max-width:100%;border-color:#6b5524;background:#1d1809}.bmt-m.call{background:transparent;border-style:dashed;color:#93a1b0;font-size:13px}' +
    '.bmt-m{position:relative}.bmt-del{position:absolute;top:2px;right:4px;display:none;border:0;background:transparent;color:#93a1b0;font-size:13px;font-weight:700;padding:0 4px;cursor:pointer}.bmt-m:hover .bmt-del,.bmt-del[data-sure]{display:block}.bmt-del[data-sure]{color:#ef7a6d}' +
    '.bmt-m audio{width:240px;max-width:100%;margin-top:2px}.bmt-cmp{border-top:1px solid #253140;padding:10px 12px;display:flex;flex-direction:column;gap:8px}.bmt-cmp textarea{width:100%;min-height:62px;resize:vertical;background:#0e141b;color:#e8edf2;border:1px solid #31404f;border-radius:8px;padding:8px 10px;font:inherit}' +
    '.bmt-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.bmt-sp{flex:1}.bmt-note{font-size:12px;color:#93a1b0}.bmt-err{font-size:12px;color:#ef7a6d}.bmt-rec{display:inline-block;width:9px;height:9px;border-radius:50%;background:#ef7a6d;animation:bmtp 1s infinite}@keyframes bmtp{50%{opacity:.3}}' +
    '.bmt-ring{position:fixed;left:50%;top:74px;transform:translateX(-50%);z-index:9999;background:#17283a;border:1px solid #8fbcea;color:#e8edf2;border-radius:12px;padding:14px 18px;display:flex;gap:12px;align-items:center;box-shadow:0 14px 40px rgba(0,0,0,.55);font:15px/1.4 Inter,-apple-system,"Segoe UI",sans-serif}' +
    '.bmv{position:fixed;right:18px;bottom:18px;z-index:9998;width:380px;max-width:calc(100vw - 36px);background:#0b1016;border:1px solid #31404f;border-radius:12px;overflow:hidden;box-shadow:0 18px 50px rgba(0,0,0,.6);font:14px/1.4 Inter,-apple-system,"Segoe UI",sans-serif;color:#e8edf2}' +
    '.bmv.audio .bmv-vid{aspect-ratio:auto;height:150px;background:#111a24}.bmv.audio video{display:none!important}.bmv-av{position:absolute;left:50%;top:26px;transform:translateX(-50%);width:64px;height:64px;border-radius:50%;background:#17283a;border:1px solid #3a5878;display:grid;place-items:center;font-size:26px;font-weight:700;color:#8fbcea}.bmv.audio .bmv-st{top:104px}' +
    '.bmv.big{width:min(960px,calc(100vw - 36px))}.bmv-vid{position:relative;background:#000;aspect-ratio:16/9}.bmv-vid video:first-child{width:100%;height:100%;object-fit:cover;display:block}' +
    '.bmv-vid video+video{position:absolute;right:8px;bottom:8px;width:28%;border-radius:8px;border:1px solid #31404f;object-fit:cover;background:#111}' +
    '.bmv-st{position:absolute;left:0;right:0;top:40%;text-align:center;color:#c5d2df;padding:0 16px}.bmv-st:empty{display:none}.bmv-bar{display:flex;gap:6px;align-items:center;padding:8px 10px;flex-wrap:wrap}' +
    '.bmv .bmt-b{border:1px solid #31404f;background:#18212c;color:#e8edf2;border-radius:8px;padding:5px 10px;font-weight:600;font-size:12.5px;cursor:pointer}.bmv .bmt-b.r{border-color:#6b3530;color:#ef7a6d}.bmv .bmt-sp{flex:1}' +
    '.bmt-agenda{position:sticky;top:0;z-index:30;background:#1d1809;border-bottom:1px solid #6b5524;color:#f0d28a;padding:10px 16px;font:14px/1.45 Inter,-apple-system,"Segoe UI",sans-serif;display:flex;gap:12px;align-items:flex-start}.bmt-agenda .x{white-space:pre-wrap;flex:1;color:#f3e6c2}' +
    '.bmt-hud{flex:1;overflow:auto;padding:12px 14px;display:flex;flex-direction:column;gap:12px}.bmt-hud h4{margin:0 0 6px;font-size:13px;color:#93a1b0;font-weight:600}' +
    '.bmt-hud label.pk{display:flex;align-items:center;gap:9px;padding:7px 9px;border:1px solid #253140;border-radius:8px;margin-bottom:5px;cursor:pointer}.bmt-hud label.pk:hover{border-color:#3a5878}' +
    '.bmt-hud input[type=text]{width:100%;background:#0e141b;color:#e8edf2;border:1px solid #31404f;border-radius:8px;padding:8px 10px;font:inherit}' +
    '.bmt-m.huddle{max-width:100%;border-color:#2f6b4a;background:#0f1d16}.bmt-m.huddle .bmt-b{margin-top:6px}' +
    '.bmt-agenda button{background:transparent;border:1px solid #6b5524;color:#f0d28a;border-radius:8px;padding:4px 10px;cursor:pointer;font:600 12px Inter,sans-serif}';
  document.head.appendChild(el('style', { text: css }));

  // ---------- polling ----------
  var tab = el('div', { cls: 'bmt-tab', title: 'Team: messages, voice notes and calls', onclick: function () { T.open = !T.open; draw(); } });
  var panel = null, ringBox = null, agendaBar = null, timer = null, lastRingId = '';
  function load() {
    var live = 0; try { live = window.CD && window.CD.S && window.CD.S.screen === 'live' && !(window.CD.cur && window.CD.cur() && window.CD.cur().practice) ? 1 : 0; } catch (e) { }
    return api('/api/inbox?desk=' + encodeURIComponent(DESK) + '&oncall=' + live).then(function (j) {
      var before = T.data ? unreadAll() : 0; T.data = j; T.err = '';
      popNew(j);
      if (T.data && unreadAll() > before && before >= 0 && T.loadedOnce && !quiet()) chime(2);
      T.loadedOnce = true; ring(); agenda(); draw(true);
    }, function (e) { T.err = e.message; draw(true); });
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(function () { load().then(schedule, schedule); }, document.visibilityState === 'hidden' ? 30000 : (T.calling || T.video ? 4000 : 12000)); }
  function mount() { if (document.body && !tab.parentNode && !FULL) document.body.appendChild(tab); if (FULL) draw(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { mount(); load().then(schedule, schedule); }); else { mount(); load().then(schedule, schedule); }

  function quiet() { // no sounds while busy, on a live sales call, or on a team call; pop-ups still show
    var live = false; try { live = !!(window.CD && window.CD.S && window.CD.S.screen === 'live'); } catch (e) { }
    return !!(T.data && T.data.me.busy) || live || !!T.video;
  }
  // ---------- pop-ups: a new message shows on screen right away ----------
  var seenIds = null, pops = null;
  function popNew(j) {
    var mine = j.me.email, fresh = [];
    if (seenIds === null) { seenIds = {}; j.messages.forEach(function (m) { seenIds[m.id] = 1; }); return; }
    j.messages.forEach(function (m) { if (!seenIds[m.id]) { seenIds[m.id] = 1; if (m.from_addr !== mine && !m.read_at && m.kind !== 'ring') fresh.push(m); } });
    fresh.reverse().forEach(function (m) {
      var w = m.to_addr === 'team' ? 'team' : m.from_addr;
      if (T.open && T.sel === w && document.visibilityState === 'visible') return; // already looking at it
      try { if (document.visibilityState === 'hidden' && window.Notification && Notification.permission === 'granted') new Notification(m.from_name + (m.kind === 'voice' ? ' sent a voice note' : m.kind === 'huddle' ? ' started a huddle' : ''), { body: m.kind === 'voice' ? 'Open the desk to play it.' : m.kind === 'huddle' ? 'Open the desk to join the Google Meet.' + (m.body ? ' ' + String(m.body).slice(0, 120) : '') : String(m.body || '').slice(0, 140) }); } catch (e) { }
    });
  }
  function showPop(m, w) {
    if (!pops) { pops = el('div', { cls: 'bmt-pops' }); document.body.appendChild(pops); }
    var label = m.kind === 'voice' ? '🎙 Voice note' : m.kind === 'agenda' ? "Today's agenda" : m.kind === 'missed' ? '📞 Missed call' : '';
    var card = el('div', { cls: 'bmt-pop' + (quiet() ? ' quiet' : '') },
      el('div', { cls: 'bmt-row' }, el('b', { text: m.from_name + (w === 'team' ? ' · Whole team' : '') }), el('span', { cls: 'bmt-sp' }), el('button', { cls: 'bmt-x', title: 'Dismiss', onclick: function () { card.remove(); } }, '×')),
      label ? el('div', { cls: 'bmt-note', text: label }) : null,
      m.kind !== 'voice' && m.body ? el('div', { cls: 'bmt-pop-t', text: String(m.body).slice(0, 220) }) : null,
      el('div', { cls: 'bmt-row', style: 'margin-top:6px' }, el('button', { cls: 'bmt-b p', onclick: function () { card.remove(); T.open = true; T.sel = w; T.focusMsg = true; draw(); } }, m.kind === 'voice' ? 'Listen' : 'Reply')));
    pops.appendChild(card);
    while (pops.children.length > 3) pops.removeChild(pops.firstChild);
    setTimeout(function () { if (card.parentNode) card.remove(); }, 15000);
  }

  // ---------- sounds ----------
  var actx = null;
  // Browsers only allow sound after the person has clicked or typed on the page once: unlock it on the first touch.
  function unlockSound() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { } }
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, unlockSound, { capture: true, passive: true }); });
  function chime(n) {
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); for (var i = 0; i < n; i++) { var o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + i * 0.35; o.frequency.value = i % 2 ? 660 : 880; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3); o.connect(g); g.connect(actx.destination); o.start(t0); o.stop(t0 + 0.32); } } catch (e) { }
  }

  // ---------- incoming call ----------
  var ringSound = null;
  function ring() {
    var r = T.data && T.data.ring;
    var seen = ''; try { seen = localStorage.getItem(LS_SEEN) || ''; } catch (e) { }
    if (!r || r.id === seen) { if (ringBox) { ringBox.remove(); ringBox = null; clearInterval(ringSound); } return; }
    if (ringBox && lastRingId === r.id) return;
    lastRingId = r.id; if (ringBox) ringBox.remove();
    var rtc = /^rtc:/.test(r.meet || '');
    var done = function (ans) { try { localStorage.setItem(LS_SEEN, r.id); } catch (e) { } clearInterval(ringSound); if (ringBox) ringBox.remove(); ringBox = null; if (rtc) { if (ans !== 'joined') post('/api/inbox/rtc/' + r.meet.slice(4), { state: 'declined' }).catch(function () { }); } else post('/api/inbox/answer', { id: r.id, answer: ans }).catch(function () { }); T.track('team.ring.' + ans, r.from_addr); };
    var hud = r.kind === 'huddle';
    ringBox = el('div', { cls: 'bmt-ring' }, el('div', null, el('b', { text: r.from_name + (hud ? ' started a huddle' : ' is calling you') }),
        el('div', { cls: 'bmt-note', text: hud ? 'Google Meet' + (r.body ? ' · ' + r.body : '') : r.body === 'Voice call' || r.body === 'Video call' ? r.body : 'Video call' + (r.body ? ' · ' + r.body : '') }),
        hud && r.extra ? el('div', { cls: 'bmt-note', text: 'By phone: ' + r.extra }) : null),
      el('button', { cls: 'bmt-b p', onclick: function () { done('joined'); if (rtc) answer(r); else window.open(r.meet, '_blank', 'noopener'); } }, hud ? 'Join' : 'Answer'),
      el('button', { cls: 'bmt-b', onclick: function () { done('declined'); T.open = true; T.sel = r.from_addr; draw(); } }, 'Message instead'),
      el('button', { cls: 'bmt-b r', onclick: function () { done('declined'); } }, 'Decline'));
    document.body.appendChild(ringBox); chime(3); clearInterval(ringSound); ringSound = setInterval(function () { chime(3); }, 3500);
    setTimeout(function () { clearInterval(ringSound); }, 60000);
    try { if (window.Notification && Notification.permission === 'granted') new Notification(r.from_name + (r.kind === 'huddle' ? ' started a huddle' : ' is calling you'), { body: 'Open the desk to join the Google Meet call.' }); } catch (e) { }
  }
  // ---------- in-app video calls (WebRTC, browser to browser; set up through the desk server) ----------
  var ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  var V = T.video = null;
  function gathered(pc) { // wait for every network route, so one offer/answer exchange is enough
    return new Promise(function (res) { if (pc.iceGatheringState === 'complete') return res(); var t = setTimeout(res, 3000); pc.addEventListener('icegatheringstatechange', function () { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); });
  }
  function media(audioOnly) {
    var a = { echoCancellation: true, noiseSuppression: true };
    if (audioOnly) return navigator.mediaDevices.getUserMedia({ audio: a });
    return navigator.mediaDevices.getUserMedia({ audio: a, video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
      .catch(function () { return navigator.mediaDevices.getUserMedia({ audio: a }); });
  }
  function callWindow(name, audioOnly) {
    var remote = el('video', { autoplay: '', playsinline: '' }), local = el('video', { autoplay: '', playsinline: '', muted: '' });
    local.muted = true;
    var status = el('div', { cls: 'bmv-st', text: 'Calling ' + name + '…' });
    var mic = el('button', { cls: 'bmt-b', onclick: function () { var t = V && V.stream && V.stream.getAudioTracks()[0]; if (!t) return; t.enabled = !t.enabled; mic.textContent = t.enabled ? 'Mute' : 'Unmute'; } }, 'Mute');
    var cam = el('button', { cls: 'bmt-b', onclick: function () { var t = V && V.stream && V.stream.getVideoTracks()[0]; if (!t) return; t.enabled = !t.enabled; cam.textContent = t.enabled ? 'Camera off' : 'Camera on'; } }, 'Camera off');
    var big = el('button', { cls: 'bmt-b', onclick: function () { box.classList.toggle('big'); big.textContent = box.classList.contains('big') ? 'Smaller' : 'Bigger'; } }, 'Bigger');
    if (audioOnly) { cam = null; big = null; }
    var box = el('div', { cls: 'bmv' + (audioOnly ? ' audio' : '') }, el('div', { cls: 'bmv-vid' }, remote, local, audioOnly ? el('div', { cls: 'bmv-av', text: String(name || '?').charAt(0).toUpperCase() }) : null, status), el('div', { cls: 'bmv-bar' }, el('b', { text: name }), el('span', { cls: 'bmt-sp' }), mic, cam, big, el('button', { cls: 'bmt-b r', onclick: function () { hangup(true); } }, 'Hang up')));
    document.body.appendChild(box);
    return { box: box, remote: remote, local: local, status: status };
  }
  function startPc(win) {
    var pc = new RTCPeerConnection({ iceServers: ICE });
    pc.ontrack = function (e) { if (win.remote.srcObject !== e.streams[0]) win.remote.srcObject = e.streams[0]; };
    pc.onconnectionstatechange = function () {
      if (!V) return;
      if (pc.connectionState === 'connected') { win.status.textContent = ''; V.since = V.since || Date.now(); T.track('team.videocall.connected', V.with); }
      if (pc.connectionState === 'failed') { win.status.textContent = "Couldn't connect. One side's network blocks direct calls. Try again, or send a voice note."; T.track('team.videocall.failed', V.with); }
      if (pc.connectionState === 'disconnected') win.status.textContent = 'Connection dropped. Reconnecting…';
    };
    return pc;
  }
  function watch(id) { // both sides: notice when the other one hangs up or declines
    clearInterval(V && V.poll);
    V.poll = setInterval(function () {
      if (!V || V.id !== id) return;
      api('/api/inbox/rtc/' + id).then(function (j) {
        if (!V || V.id !== id) return;
        if (V.role === 'caller' && j.answer && !V.answered) { V.answered = true; V.win.status.textContent = 'Connecting…'; V.pc.setRemoteDescription({ type: 'answer', sdp: j.answer }).catch(function (e) { V.win.status.textContent = 'Could not connect: ' + e.message; }); }
        if (j.state === 'declined') hangup(false, nameOf(V.with) + ' declined. Leave a voice note or a message.');
        else if (j.state === 'missed') hangup(false, nameOf(V.with) + " didn't pick up. Leave a voice note or a message.");
        else if (j.state === 'ended') hangup(false, 'Call ended.');
      }, function () { });
    }, 1500);
  }
  function hangup(mine, msg) {
    if (!V) return; var v = V; V = T.video = null;
    clearInterval(v.poll); clearTimeout(v.ringTimer);
    if (mine) post('/api/inbox/rtc/' + v.id, { state: v.role === 'caller' && !v.answered ? 'missed' : 'ended' }).catch(function () { });
    try { v.pc.close(); } catch (e) { } if (v.stream) v.stream.getTracks().forEach(function (t) { t.stop(); });
    if (v.win) v.win.box.remove();
    if (v.since) T.track('team.videocall.ended', v.with, { seconds: Math.round((Date.now() - v.since) / 1000) });
    if (msg) { T.note = msg; T.open = true; T.sel = v.with; } T.calling = null; load(); draw();
  }
  function call(to, audioOnly) {
    if (V) { T.err = 'You are already on a call.'; draw(); return; }
    var pp = person(to); if (pp && pp.busy) { T.note = pp.name + (pp.busy === 'oncall' ? ' is on a sales call right now.' : ' is busy right now.') + ' Leave a voice note or a message.'; T.open = true; T.sel = to; draw(); return; }
    if (!window.RTCPeerConnection || !navigator.mediaDevices) { T.err = 'This browser cannot make video calls. Use Chrome.'; draw(); return; }
    var win = callWindow(nameOf(to), audioOnly);
    V = T.video = { role: 'caller', with: to, win: win, audio: !!audioOnly };
    media(audioOnly).then(function (stream) {
      if (!V) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      V.stream = stream; win.local.srcObject = stream;
      var pc = V.pc = startPc(win); stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
      return pc.createOffer().then(function (o) { return pc.setLocalDescription(o); }).then(function () { return gathered(pc); }).then(function () {
        return post('/api/inbox/rtc', { to: to, offer: pc.localDescription.sdp, desk: DESK, body: audioOnly ? 'Voice call' : 'Video call' });
      }).then(function (j) {
        if (!V) return; V.id = j.id; T.calling = { id: j.ringId, to: to }; win.status.textContent = 'Ringing ' + nameOf(to) + '…'; watch(j.id);
        V.ringTimer = setTimeout(function () { if (V && V.id === j.id && !V.answered) { post('/api/inbox', { to: to, kind: 'missed', body: 'Missed video call from ' + (T.data ? T.data.me.name : '') + '.', desk: DESK }).catch(function () { }); hangup(true, nameOf(to) + " didn't pick up. Leave a voice note or a message."); } }, 60000);
      });
    }).catch(function (e) { if (e && /voice note or a message/.test(e.message)) { hangup(false, e.message); return; } hangup(false); T.err = 'Could not start the call: ' + (e && e.name === 'NotAllowedError' ? 'camera and microphone are blocked for this site.' : (e && e.message || e)); draw(); });
  }
  function answer(r) {
    var id = String(r.meet || '').slice(4);
    if (V) { T.err = 'You are already on a call.'; draw(); return; }
    var ao = r.body === 'Voice call';
    var win = callWindow(r.from_name, ao); win.status.textContent = 'Connecting…';
    V = T.video = { role: 'callee', with: r.from_addr, win: win, id: id, answered: true, audio: ao };
    Promise.all([media(ao), api('/api/inbox/rtc/' + id)]).then(function (x) {
      var stream = x[0], j = x[1]; if (!V) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      if (j.state !== 'ringing') { hangup(false, 'That call already ended.'); return; }
      V.stream = stream; win.local.srcObject = stream;
      var pc = V.pc = startPc(win); stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
      return pc.setRemoteDescription({ type: 'offer', sdp: j.offer }).then(function () { return pc.createAnswer(); }).then(function (a) { return pc.setLocalDescription(a); })
        .then(function () { return gathered(pc); }).then(function () { return post('/api/inbox/rtc/' + id, { answer: pc.localDescription.sdp }); }).then(function () { watch(id); });
    }).catch(function (e) { hangup(true); T.err = 'Could not join: ' + (e && e.name === 'NotAllowedError' ? 'camera and microphone are blocked for this site.' : (e && e.message || e)); draw(); });
  }
  window.addEventListener('beforeunload', function () { if (V && V.id) { try { fetch('/api/inbox/rtc/' + V.id, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: 'ended' }), keepalive: true }); } catch (e) { } } });

  // ---------- agenda (setter desk) ----------
  function agenda() {
    if (DESK !== 'setter' || !T.data) return;
    var today = new Date().toDateString();
    var a = T.data.messages.find(function (m) { return m.kind === 'agenda' && (m.to_addr === myEmail() || m.to_addr === 'team') && new Date(m.created_at).toDateString() === today; });
    if (!a) { if (agendaBar) { agendaBar.remove(); agendaBar = null; } return; }
    var hid = ''; try { hid = localStorage.getItem('bmteam.agendaHidden') || ''; } catch (e) { }
    if (hid === a.id) { if (agendaBar) { agendaBar.remove(); agendaBar = null; } return; }
    if (agendaBar && agendaBar.getAttribute('data-id') === a.id) return;
    if (agendaBar) agendaBar.remove();
    agendaBar = el('div', { cls: 'bmt-agenda', 'data-id': a.id }, el('div', { cls: 'x' }, el('b', { text: 'Today from ' + a.from_name + ': ' }), a.body),
      el('button', { onclick: function () { T.open = true; T.sel = a.from_addr; draw(); } }, 'Reply'),
      el('button', { onclick: function () { try { localStorage.setItem('bmteam.agendaHidden', a.id); } catch (e) { } if (!a.read_at) post('/api/inbox/read', { with: a.from_addr }).catch(function () { }); T.track('team.agenda.done', a.id); agenda(); } }, 'Got it'));
    document.body.insertBefore(agendaBar, document.body.firstChild);
    T.track('team.agenda.seen', a.id);
  }

  // ---------- voice notes ----------
  function startRec(to) {
    if (!navigator.mediaDevices || !window.MediaRecorder) { T.err = 'This browser cannot record. Use Chrome.'; draw(); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
      var type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(function (t) { return MediaRecorder.isTypeSupported(t); }) || '';
      var r = new MediaRecorder(s, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined), chunks = [];
      r.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
      r.onstop = function () {
        s.getTracks().forEach(function (t) { t.stop(); });
        if (T.rec && T.rec.cancel) { T.rec = null; draw(); return; }
        var blob = new Blob(chunks, { type: r.mimeType || 'audio/webm' }); T.rec = null; T.note = 'Sending voice note…'; draw();
        var fr = new FileReader(); fr.onload = function () { post('/api/inbox', { to: to, kind: 'voice', audio: fr.result, body: '', desk: DESK }).then(function () { T.note = ''; load(); }, function (e) { T.note = ''; T.err = e.message; draw(); }); }; fr.readAsDataURL(blob);
      };
      r.start(); T.rec = { r: r, to: to, at: Date.now() }; draw();
      setTimeout(function () { if (T.rec && T.rec.r === r) r.stop(); }, 120000);
    }, function () { T.err = 'Microphone blocked. Allow the mic for this site.'; draw(); });
  }

  // ---------- huddles (2.6.0): a group call on Google Meet ----------
  function huddleBody(m, mine) {
    var fresh = Date.now() - new Date(m.created_at).getTime() < 3 * 3600 * 1000;
    return [el('b', { text: '👥 ' + (mine ? 'You started a huddle' : m.from_name + ' started a huddle') }), m.body ? el('div', { text: m.body }) : null,
      el('div', { cls: 'bmt-note', text: m.meet + (m.answer === 'joined' ? ' · joined' : m.answer === 'busy' ? ' · they were busy, no ring' : m.answer === 'declined' ? ' · declined' : '') }),
      m.extra ? el('div', { cls: 'bmt-note', text: 'Join by phone: ' + m.extra }) : null,
      fresh ? el('button', { cls: 'bmt-b g', onclick: function () { window.open(m.meet, '_blank', 'noopener'); if (!mine && m.answer !== 'joined') post('/api/inbox/answer', { id: m.id, answer: 'joined' }).catch(function () { }); T.track('team.huddle.join', m.id); } }, 'Join the Meet') : null];
  }
  function openHuddle(all) {
    var pick = {};
    T.data.team.forEach(function (p) { if (p.email !== myEmail() && (all || (p.online && !p.busy))) pick[p.email] = true; });
    var hasRoom = !!T.data.room;
    T.huddle = { pick: pick, topic: '', mode: T.data.can_make_meet ? 'new' : hasRoom ? 'room' : 'link', link: '', phone: hasRoom ? (T.data.room_phone || '') : '', save: false, busy: false };
    T.notice = ''; T.err = ''; T.open = true; T.sel = null; draw();
  }
  function huddleView() {
    var H = T.huddle, people = T.data.team.filter(function (p) { return p.email !== myEmail(); });
    panel.appendChild(el('div', { cls: 'bmt-hd' }, el('button', { cls: 'bmt-b', onclick: function () { T.huddle = null; draw(); } }, '←'), el('h3', { text: 'Start a huddle' }),
      el('button', { cls: 'bmt-b bmt-close', onclick: function () { T.huddle = null; T.open = false; draw(); } }, 'Close')));
    var box = el('div', { cls: 'bmt-hud' });
    var n = Object.keys(H.pick).filter(function (k) { return H.pick[k]; }).length;
    box.appendChild(el('div', null, el('div', { cls: 'bmt-row' }, el('h4', { text: "Who's in (" + n + ')' }), el('span', { cls: 'bmt-sp' }),
      el('button', { cls: 'bmt-b', onclick: function () { var on = n < people.length; people.forEach(function (p) { H.pick[p.email] = on; }); draw(); } }, n < people.length ? 'Everyone' : 'Nobody')),
      people.map(function (p) {
        var cb = el('input', { type: 'checkbox' }); cb.checked = !!H.pick[p.email];
        cb.addEventListener('change', function () { H.pick[p.email] = cb.checked; draw(); });
        return el('label', { cls: 'pk' }, cb, el('span', { cls: 'bmt-dot' + (p.busy ? ' busy' : p.online ? ' on' : '') }), el('b', { text: p.name }), el('span', { cls: 'bmt-sp' }),
          el('span', { cls: 'bmt-note', text: p.busy ? busyText(p) + ': gets the link, no ring' : p.online ? 'On a desk now' : 'Not on a desk: the link waits in their inbox' }));
      })));
    var topic = el('input', { type: 'text', placeholder: 'What is it about? (optional)', value: H.topic, maxlength: '200' });
    topic.addEventListener('input', function () { H.topic = topic.value; });
    box.appendChild(el('div', null, el('h4', { text: 'Topic' }), topic));
    var room = el('div', null, el('h4', { text: 'Google Meet room' }));
    var opt = function (mode, label) { var r = el('input', { type: 'radio', name: 'bmt-hm' }); r.checked = H.mode === mode; r.addEventListener('change', function () { H.mode = mode; if (mode === 'room') H.phone = T.data.room_phone || ''; else if (mode !== 'room' && H.phone === (T.data.room_phone || '')) H.phone = ''; draw(); }); return el('label', { cls: 'pk' }, r, el('span', { text: label })); };
    if (T.data.can_make_meet) room.appendChild(opt('new', 'A new Meet room, made for you'));
    if (T.data.room) room.appendChild(opt('room', 'The team room: ' + T.data.room));
    room.appendChild(opt('link', 'Another Meet link'));
    if (H.mode === 'link') {
      var link = el('input', { type: 'text', placeholder: 'https://meet.google.com/abc-defg-hij', value: H.link });
      link.addEventListener('input', function () { H.link = link.value; });
      room.appendChild(link);
      room.appendChild(el('div', { cls: 'bmt-row', style: 'margin-top:6px' },
        el('button', { cls: 'bmt-b', title: 'Opens a fresh Meet in a new tab. Copy its link and come back.', onclick: function () { window.open('https://meet.google.com/new', '_blank', 'noopener'); } }, 'Open a new Meet'),
        navigator.clipboard && navigator.clipboard.readText ? el('button', { cls: 'bmt-b', onclick: function () { navigator.clipboard.readText().then(function (t) { H.link = String(t || '').trim(); draw(); }, function () { T.err = 'Could not read the clipboard. Paste the link with Ctrl+V.'; draw(); }); } }, 'Paste the link') : null,
        el('span', { cls: 'bmt-note', text: 'In the new Meet, copy its link, then paste it here.' })));
    }
    box.appendChild(room);
    var phone = el('input', { type: 'text', placeholder: 'e.g. +1 260-555-0142 PIN 123 456 789# (optional)', value: H.phone, maxlength: '120' });
    phone.addEventListener('input', function () { H.phone = phone.value; });
    box.appendChild(el('div', null, el('h4', { text: 'Join by phone' }), phone,
      el('div', { cls: 'bmt-note', style: 'margin-top:4px', text: "From the Meet's \"Join by phone\" details. Anyone can call that number from a regular phone, no app needed." })));
    if (myEmail() === ERROL && H.mode !== 'room') {
      var sv = el('input', { type: 'checkbox' }); sv.checked = H.save; sv.addEventListener('change', function () { H.save = sv.checked; });
      box.appendChild(el('label', { cls: 'bmt-note', style: 'display:flex;gap:6px;align-items:center' }, sv, 'Save this room and phone line as the team room'));
    }
    panel.appendChild(box);
    var go = el('button', { cls: 'bmt-b p', disabled: H.busy || !n ? 'disabled' : null, onclick: startHuddle }, H.busy ? 'Starting…' : 'Start the huddle (' + n + ')');
    panel.appendChild(el('div', { cls: 'bmt-cmp' }, T.err ? el('div', { cls: 'bmt-err', text: T.err }) : null,
      el('div', { cls: 'bmt-row' }, el('span', { cls: 'bmt-note', text: 'Each person gets the link in their Team inbox. Those on a desk get a ring.' }), el('span', { cls: 'bmt-sp' }), go)));
  }
  function startHuddle() {
    var H = T.huddle; if (!H || H.busy) return;
    var to = Object.keys(H.pick).filter(function (k) { return H.pick[k]; });
    if (!to.length) { T.err = 'Pick at least one person.'; draw(); return; }
    if (H.mode === 'link' && !/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/i.test(H.link.trim())) { T.err = 'Paste a Google Meet link like https://meet.google.com/abc-defg-hij'; draw(); return; }
    var tab = window.open('', '_blank'); // opened now, on the click, so the browser doesn't block it; filled once the room is known
    H.busy = true; T.err = ''; draw();
    var body = { to: to, topic: H.topic, phone: H.phone, desk: DESK, saveRoom: !!H.save };
    if (H.mode === 'new') body.create = true; else if (H.mode === 'room') body.meet = T.data.room; else body.meet = H.link.trim();
    post('/api/inbox/huddle', body).then(function (j) {
      if (tab) { try { tab.opener = null; tab.location.href = j.meet; } catch (e) { window.open(j.meet, '_blank', 'noopener'); } } else window.open(j.meet, '_blank', 'noopener');
      T.huddle = null;
      var are = function (l) { return l.join(', ') + (l.length > 1 ? ' are' : ' is'); }, away = j.away || [];
      T.notice = 'Huddle started. ' + (j.rang.length ? 'Ringing ' + j.rang.join(', ') + '. ' : '') + (j.busy.length ? are(j.busy) + ' busy, so the link waits in their inbox. ' : '') + (away.length ? are(away) + ' not on a desk, so the link waits in their inbox. ' : '') + 'Your Meet opened in a new tab.';
      T.track('team.huddle.start', j.id, { n: to.length });
      load(); draw();
    }, function (e) { if (tab) try { tab.close(); } catch (x) { } H.busy = false; T.err = e.message; draw(); });
  }

  // ---------- panel ----------
  function draw(soft) {
    if (T.open) { T.ackAt = new Date().toISOString(); try { localStorage.setItem('bmteam.ackAt', T.ackAt); } catch (e) { } }
    var ack = T.ackAt || (function () { try { return localStorage.getItem('bmteam.ackAt') || ''; } catch (e) { return ''; } })();
    var fresh = (T.data ? T.data.messages : []).some(function (m) { return !m.read_at && m.from_addr !== myEmail() && m.kind !== 'ring' && m.created_at > ack; });
    var n = unreadAll(); tab.classList.toggle('pulse', fresh); tab.innerHTML = ''; if (n) tab.appendChild(el('b', { text: String(n) })); tab.appendChild(document.createTextNode(T.data && T.data.me.busy ? 'TEAM · BUSY' : 'TEAM'));
    if (!T.open) { if (panel) { panel.remove(); panel = null; } return; }
    if (soft && T.huddle && panel && T.data) return; // 2.6.0: don't rebuild the huddle form under someone who is typing in it
    var oldTa = panel && panel.querySelector('textarea'), keepTxt = oldTa ? oldTa.value : '', hadFocus = !!(oldTa && document.activeElement === oldTa), caret = oldTa ? oldTa.selectionStart : 0;
    var oldTh = panel && panel.querySelector('.bmt-thread'), atBottom = !oldTh || oldTh.scrollTop + oldTh.clientHeight >= oldTh.scrollHeight - 30, keepScroll = oldTh ? oldTh.scrollTop : 0;
    T._restore = { focus: hadFocus, caret: caret, atBottom: atBottom, scroll: keepScroll };
    if (panel) panel.remove();
    panel = el('div', { cls: 'bmt' + (FULL ? ' full' : '') }); document.body.appendChild(panel);
    if (!T.data) { panel.appendChild(el('div', { cls: 'bmt-hd' }, el('h3', { text: 'Team' }), el('button', { cls: 'bmt-b bmt-close', onclick: function () { T.open = false; draw(); } }, 'Close'))); panel.appendChild(el('div', { style: 'padding:14px', cls: T.err ? 'bmt-err' : 'bmt-note', text: T.err || 'Loading…' })); return; }
    if (T.huddle) return huddleView();
    if (T.sel) return thread(keepTxt);
    var people = T.data.team.filter(function (t) { return t.email !== myEmail(); });
    if (T.data.messages.some(function (m) { return m.from_addr === myEmail() && m.to_addr === myEmail(); })) people.push({ email: myEmail(), name: 'Notes to self', online: false });
    if (!people.some(function (p) { return p.email === ERROL; }) && myEmail() !== ERROL) people.unshift({ email: ERROL, name: 'Errol', online: false });
    panel.appendChild(el('div', { cls: 'bmt-hd' }, el('h3', { text: 'Team' }), el('button', { cls: 'bmt-b g', title: 'Group call on Google Meet: pick who joins', onclick: function () { openHuddle(); } }, '👥 Huddle'), statusControl(), el('button', { cls: 'bmt-b bmt-close', onclick: function () { T.open = false; draw(); } }, 'Close')));
    if (T.notice) panel.appendChild(el('div', { cls: 'bmt-note', style: 'padding:8px 14px;border-bottom:1px solid #253140;color:#5fc48b', text: T.notice }));
    var list = el('div', { cls: 'bmt-list' });
    [{ email: 'team', name: 'Whole team', online: false, desk: '' }].concat(people).forEach(function (p) {
      var last = T.data.messages.find(function (m) { return other(m) === p.email; }), u = unreadFrom(p.email);
      list.appendChild(el('div', { cls: 'bmt-p' + (u ? ' unread' : ''), onclick: function () { T.sel = p.email; T.notice = ''; draw(); } },
        el('span', { cls: 'bmt-dot' + (p.busy ? ' busy' : p.online ? ' on' : ''), title: p.busy ? busyText(p) : p.online ? 'On a desk now' : (p.last_seen ? 'Last seen ' + when(p.last_seen) : '') }),
        el('div', { cls: 'n' }, el('b', { text: p.name }), p.busy ? el('div', { cls: 's', style: 'color:#e6b450', text: busyText(p) }) : null, el('div', { cls: 's', text: last ? (last.kind === 'voice' ? '🎙 Voice note' : last.kind === 'ring' ? 'Video call' : last.kind === 'huddle' ? '👥 Huddle' + (last.body ? ': ' + last.body : '') : last.body) : (p.desk ? 'Uses the ' + p.desk + ' desk' : (p.email !== 'team' ? "Hasn't opened the new desk yet" : '')) })),
        u ? el('span', { cls: 'bmt-badge', text: String(u) }) : null,
        el('div', { cls: 'bmt-acts' }, el('button', { cls: 'bmt-b', title: 'Message ' + p.name, onclick: function (e) { e.stopPropagation(); T.sel = p.email; T.focusMsg = true; draw(); } }, '💬 Message'),
        el('button', { cls: 'bmt-b', title: 'Record a voice note to ' + p.name, onclick: function (e) { e.stopPropagation(); T.sel = p.email; draw(); startRec(p.email); } }, '🎙 Note'),
        p.email === 'team' ? el('button', { cls: 'bmt-b g', title: 'Group call on Google Meet', onclick: function (e) { e.stopPropagation(); openHuddle(true); } }, '👥 Huddle') : null,
        p.email !== 'team' && p.email !== myEmail() ? el('button', { cls: 'bmt-b g', disabled: p.busy ? 'disabled' : null, title: p.busy ? busyText(p) + ': leave a voice note or a message' : 'Voice call (audio only)', onclick: function (e) { e.stopPropagation(); call(p.email, true); } }, '📞 Call') : null,
        p.email !== 'team' && p.email !== myEmail() ? el('button', { cls: 'bmt-b g', disabled: p.busy ? 'disabled' : null, title: p.busy ? busyText(p) + ': leave a voice note or a message' : 'Video call, right here in the desk', onclick: function (e) { e.stopPropagation(); call(p.email); } }, '🎥 Video') : null)));
    });
    panel.appendChild(list);
    if (window.Notification && Notification.permission === 'default') panel.appendChild(el('div', { cls: 'bmt-cmp' }, el('button', { cls: 'bmt-b', onclick: function () { Notification.requestPermission().then(function () { draw(); }); } }, 'Turn on call alerts for this computer')));
    if (T.err) panel.appendChild(el('div', { cls: 'bmt-err', style: 'padding:8px 14px', text: T.err }));
  }
  function thread(keepTxt) {
    var w = T.sel, msgs = T.data.messages.filter(function (m) { return other(m) === w; }).slice().reverse();
    if (unreadFrom(w)) { post('/api/inbox/read', { with: w }).then(function () { T.data.messages.forEach(function (m) { if (other(m) === w && m.from_addr !== myEmail()) m.read_at = m.read_at || new Date().toISOString(); }); draw(true); }, function () { }); }
    panel.appendChild(el('div', { cls: 'bmt-hd' }, el('button', { cls: 'bmt-b', onclick: function () { T.sel = null; T.note = ''; draw(); } }, '←'), el('h3', { text: nameOf(w) }),
      T.rec && T.rec.to === w ? null : el('button', { cls: 'bmt-b', title: 'Record a voice note', onclick: function () { startRec(w); } }, '🎙 Note'),
      w !== 'team' && w !== myEmail() && !(V && V.with === w) ? el('button', { cls: 'bmt-b g', disabled: person(w) && person(w).busy ? 'disabled' : null, title: 'Voice call (audio only)', onclick: function () { call(w, true); } }, '📞 Call') : null,
      w !== 'team' && w !== myEmail() ? el('button', { cls: 'bmt-b g', disabled: person(w) && person(w).busy ? 'disabled' : null, title: person(w) && person(w).busy ? busyText(person(w)) : '', onclick: function () { call(w); } }, V && V.with === w ? 'On call' : person(w) && person(w).busy ? busyText(person(w)) : '🎥 Video') : null,
      el('button', { cls: 'bmt-b bmt-close', onclick: function () { T.open = false; draw(); } }, 'Close')));
    var th = el('div', { cls: 'bmt-thread' });
    if (!msgs.length) th.appendChild(el('div', { cls: 'bmt-note', text: 'No messages yet.' }));
    msgs.forEach(function (m) {
      var mine = m.from_addr === myEmail(), cls = 'bmt-m' + (mine ? ' mine' : '') + (m.kind === 'agenda' ? ' agenda' : '') + (m.kind === 'ring' || m.kind === 'missed' ? ' call' : '') + (m.kind === 'huddle' ? ' huddle' : '');
      var body = m.kind === 'huddle' ? huddleBody(m, mine)
        : m.kind === 'voice' ? el('audio', { controls: '', preload: 'none', src: '/api/inbox/audio/' + encodeURIComponent(m.id) })
        : m.kind === 'ring' ? (mine ? 'You called' : m.from_name + ' called') + (m.answer === 'joined' ? ' · joined' : m.answer === 'declined' ? ' · declined' : '')
        : m.kind === 'agenda' ? [el('b', { text: 'Agenda for ' + new Date(m.created_at).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) }), '\n' + m.body] : m.body;
      var canDel = mine || myEmail() === ERROL;
      var del = canDel ? el('button', { cls: 'bmt-del', title: 'Delete this message for everyone', onclick: function () {
        if (del.getAttribute('data-sure') !== '1') { del.setAttribute('data-sure', '1'); del.textContent = 'Delete?'; setTimeout(function () { del.removeAttribute('data-sure'); del.textContent = '×'; }, 3000); return; }
        api('/api/inbox/' + encodeURIComponent(m.id), { method: 'DELETE' }).then(function () { T.data.messages = T.data.messages.filter(function (x) { return x.id !== m.id; }); draw(); }, function (e) { T.err = e.message; draw(); });
      } }, '×') : null;
      th.appendChild(el('div', { cls: cls }, del, w === 'team' && !mine ? el('b', { text: m.from_name + ': ' }) : null, body, el('div', { cls: 't', text: when(m.created_at) + (mine && m.read_at && w !== 'team' ? ' · seen' : '') })));
    });
    panel.appendChild(th); var rs = T._restore || { atBottom: true }; setTimeout(function () { th.scrollTop = rs.atBottom ? th.scrollHeight : rs.scroll; }, 0);
    var ta = el('textarea', { placeholder: 'Message ' + nameOf(w) + '…', value: keepTxt || '' });
    var isAgenda = el('input', { type: 'checkbox', id: 'bmt-ag' });
    var send = function () {
      var v = ta.value.trim(); if (!v) return;
      var kind = isAgenda.checked ? 'agenda' : 'text';
      post('/api/inbox', { to: w, kind: kind, body: v, desk: DESK }).then(function () { ta.value = ''; T.err = ''; load(); }, function (e) { T.err = e.message; draw(); });
    };
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    var recRow = T.rec && T.rec.to === w
      ? el('div', { cls: 'bmt-row' }, el('span', { cls: 'bmt-rec' }), el('span', { text: 'Recording… (2 min max)' }), el('span', { cls: 'bmt-sp' }), el('button', { cls: 'bmt-b', onclick: function () { T.rec.cancel = true; T.rec.r.stop(); } }, 'Cancel'), el('button', { cls: 'bmt-b p', onclick: function () { T.rec.r.stop(); } }, 'Send voice note'))
      : el('div', { cls: 'bmt-row' }, el('button', { cls: 'bmt-b', onclick: function () { startRec(w); } }, '🎙 Voice note'),
        myEmail() === ERROL && w !== ERROL ? el('label', { cls: 'bmt-note', style: 'display:flex;gap:5px;align-items:center' }, isAgenda, "Today's agenda") : null,
        el('span', { cls: 'bmt-sp' }), el('button', { cls: 'bmt-b p', onclick: send }, 'Send'));
    panel.appendChild(el('div', { cls: 'bmt-cmp' }, T.note ? el('div', { cls: 'bmt-note', text: T.note }) : null, T.err ? el('div', { cls: 'bmt-err', text: T.err }) : null, ta, recRow));
    if (T.focusMsg) { T.focusMsg = false; rs.focus = true; }
    if (rs.focus || document.activeElement === document.body) { ta.focus(); try { ta.setSelectionRange(rs.caret, rs.caret); } catch (e) { } }
  }
  window.addEventListener('beforeunload', flushEvents);
})();
