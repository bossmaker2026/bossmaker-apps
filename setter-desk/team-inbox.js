/* Boss Maker Team Inbox (shared/team-inbox.js, copied into each desk by tools/sync-shared.py). Dec 12, 2026.
   Messages, voice notes, instant Google Meet calls and Errol's daily agenda between Errol, the setter and closers.
   Load with <script src="team-inbox.js" data-desk="setter|closer|command"></script>. Needs /api/inbox on the desk server.
   Also exposes BMTeam.track(type, ref, data): the activity log Command Center reads (batched, sent every 10 s). */
(function () {
  'use strict';
  if (window.BMTeam) return;
  var me0 = document.currentScript, DESK = (me0 && me0.getAttribute('data-desk')) || 'desk';
  var ERROL = 'hello@thebossmaker.com';
  var T = window.BMTeam = { open: false, data: null, sel: null, err: '', calling: null, rec: null };
  var LS_SEEN = 'bmteam.seenRing';

  // ---------- activity log ----------
  var queue = [];
  T.track = function (type, ref, data) { queue.push({ at: new Date().toISOString(), type: String(type), ref: ref ? String(ref) : '', data: data || {} }); if (queue.length >= 40) flushEvents(); };
  function flushEvents() {
    if (!queue.length) return; var batch = queue.splice(0, 50);
    var body = JSON.stringify({ desk: DESK, events: batch });
    try { if (document.visibilityState === 'hidden' && navigator.sendBeacon) { navigator.sendBeacon('/api/events', new Blob([body], { type: 'application/json' })); return; } } catch (e) { }
    fetch('/api/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, keepalive: true }).catch(function () { queue = batch.concat(queue).slice(0, 400); });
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
  function nameOf(email) { if (email === 'team') return 'Whole team'; var p = T.data && T.data.team.find(function (t) { return t.email === email; }); return p ? p.name : email; }
  function myEmail() { return T.data ? T.data.me.email : ''; }
  function other(m) { return m.to_addr === 'team' ? 'team' : m.from_addr === myEmail() ? m.to_addr : m.from_addr; }
  function unreadFrom(w) { return (T.data ? T.data.messages : []).filter(function (m) { return !m.read_at && m.from_addr !== myEmail() && other(m) === w && m.kind !== 'ring'; }).length; }
  function unreadAll() { return (T.data ? T.data.messages : []).filter(function (m) { return !m.read_at && m.from_addr !== myEmail() && m.kind !== 'ring'; }).length; }

  // ---------- styles ----------
  var css = '.bmt-tab{position:fixed;right:0;top:42%;z-index:9990;writing-mode:vertical-rl;transform:rotate(180deg);background:#18212c;color:#e8edf2;border:1px solid #31404f;border-right:0;border-radius:0 8px 8px 0;padding:12px 7px;font:700 12px/1 Inter,-apple-system,"Segoe UI",sans-serif;letter-spacing:.08em;cursor:pointer;box-shadow:-4px 4px 14px rgba(0,0,0,.35)}' +
    '.bmt-tab:hover{border-color:#8fbcea}.bmt-tab b{display:inline-block;transform:rotate(180deg);background:#ef7a6d;color:#0c1016;border-radius:99px;padding:3px 6px;margin-bottom:6px;font-size:11px}' +
    '.bmt{position:fixed;right:0;top:0;bottom:0;width:min(420px,100vw);z-index:9995;background:#131a23;color:#e8edf2;border-left:1px solid #31404f;display:flex;flex-direction:column;font:14px/1.45 Inter,-apple-system,"Segoe UI",sans-serif;box-shadow:-20px 0 40px rgba(0,0,0,.45)}' +
    '.bmt *{box-sizing:border-box}.bmt button{font:inherit;cursor:pointer}.bmt-hd{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #253140}.bmt-hd h3{margin:0;font-size:16px;flex:1}' +
    '.bmt-b{border:1px solid #31404f;background:#18212c;color:#e8edf2;border-radius:8px;padding:6px 11px;font-weight:600;font-size:13px}.bmt-b:hover{border-color:#8fbcea}.bmt-b.p{background:#8fbcea;color:#0c1016;border-color:#8fbcea}.bmt-b.g{border-color:#2f6b4a;color:#5fc48b}.bmt-b.r{border-color:#6b3530;color:#ef7a6d}' +
    '.bmt-list{overflow:auto;flex:1}.bmt-p{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #1f2a36;cursor:pointer}.bmt-p:hover{background:#18212c}.bmt-dot{width:9px;height:9px;border-radius:50%;background:#4a5868;flex:none}.bmt-dot.on{background:#5fc48b}' +
    '.bmt-p .n{flex:1;min-width:0}.bmt-p .s{font-size:12px;color:#93a1b0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bmt-badge{background:#ef7a6d;color:#0c1016;border-radius:99px;padding:1px 7px;font-size:11px;font-weight:700}' +
    '.bmt-thread{flex:1;overflow:auto;padding:12px 14px;display:flex;flex-direction:column;gap:8px}.bmt-m{max-width:85%;padding:8px 11px;border-radius:10px;background:#18212c;border:1px solid #253140;white-space:pre-wrap;word-wrap:break-word}' +
    '.bmt-m.mine{align-self:flex-end;background:#17283a;border-color:#3a5878}.bmt-m .t{font-size:11px;color:#6b7a8a;margin-top:3px}.bmt-m.agenda{max-width:100%;border-color:#6b5524;background:#1d1809}.bmt-m.call{background:transparent;border-style:dashed;color:#93a1b0;font-size:13px}' +
    '.bmt-m audio{width:240px;max-width:100%;margin-top:2px}.bmt-cmp{border-top:1px solid #253140;padding:10px 12px;display:flex;flex-direction:column;gap:8px}.bmt-cmp textarea{width:100%;min-height:62px;resize:vertical;background:#0e141b;color:#e8edf2;border:1px solid #31404f;border-radius:8px;padding:8px 10px;font:inherit}' +
    '.bmt-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.bmt-sp{flex:1}.bmt-note{font-size:12px;color:#93a1b0}.bmt-err{font-size:12px;color:#ef7a6d}.bmt-rec{display:inline-block;width:9px;height:9px;border-radius:50%;background:#ef7a6d;animation:bmtp 1s infinite}@keyframes bmtp{50%{opacity:.3}}' +
    '.bmt-ring{position:fixed;left:50%;top:74px;transform:translateX(-50%);z-index:9999;background:#17283a;border:1px solid #8fbcea;color:#e8edf2;border-radius:12px;padding:14px 18px;display:flex;gap:12px;align-items:center;box-shadow:0 14px 40px rgba(0,0,0,.55);font:15px/1.4 Inter,-apple-system,"Segoe UI",sans-serif}' +
    '.bmt-agenda{position:sticky;top:0;z-index:30;background:#1d1809;border-bottom:1px solid #6b5524;color:#f0d28a;padding:10px 16px;font:14px/1.45 Inter,-apple-system,"Segoe UI",sans-serif;display:flex;gap:12px;align-items:flex-start}.bmt-agenda .x{white-space:pre-wrap;flex:1;color:#f3e6c2}' +
    '.bmt-agenda button{background:transparent;border:1px solid #6b5524;color:#f0d28a;border-radius:8px;padding:4px 10px;cursor:pointer;font:600 12px Inter,sans-serif}';
  document.head.appendChild(el('style', { text: css }));

  // ---------- polling ----------
  var tab = el('div', { cls: 'bmt-tab', title: 'Team: messages, voice notes and calls', onclick: function () { T.open = !T.open; draw(); } });
  var panel = null, ringBox = null, agendaBar = null, timer = null, lastRingId = '';
  function load() {
    return api('/api/inbox?desk=' + encodeURIComponent(DESK)).then(function (j) {
      var before = T.data ? unreadAll() : 0; T.data = j; T.err = '';
      if (T.data && unreadAll() > before && before >= 0 && T.loadedOnce) chime(2);
      T.loadedOnce = true; ring(); agenda(); draw(true);
    }, function (e) { T.err = e.message; draw(true); });
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(function () { load().then(schedule, schedule); }, document.visibilityState === 'hidden' ? 30000 : (T.calling ? 4000 : 12000)); }
  function mount() { if (document.body && !tab.parentNode) document.body.appendChild(tab); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { mount(); load().then(schedule, schedule); }); else { mount(); load().then(schedule, schedule); }

  // ---------- sounds ----------
  var actx = null;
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
    var done = function (ans) { try { localStorage.setItem(LS_SEEN, r.id); } catch (e) { } clearInterval(ringSound); if (ringBox) ringBox.remove(); ringBox = null; post('/api/inbox/answer', { id: r.id, answer: ans }).catch(function () { }); T.track('team.ring.' + ans, r.from_addr); };
    ringBox = el('div', { cls: 'bmt-ring' }, el('div', null, el('b', { text: r.from_name + ' is calling you' }), el('div', { cls: 'bmt-note', text: 'Google Meet video call' + (r.body ? ' · ' + r.body : '') })),
      el('button', { cls: 'bmt-b p', onclick: function () { window.open(r.meet, '_blank', 'noopener'); done('joined'); } }, 'Join'),
      el('button', { cls: 'bmt-b', onclick: function () { done('declined'); T.open = true; T.sel = r.from_addr; draw(); } }, 'Message instead'),
      el('button', { cls: 'bmt-b r', onclick: function () { done('declined'); } }, 'Decline'));
    document.body.appendChild(ringBox); chime(3); clearInterval(ringSound); ringSound = setInterval(function () { chime(3); }, 3500);
    setTimeout(function () { clearInterval(ringSound); }, 60000);
    try { if (window.Notification && Notification.permission === 'granted') new Notification(r.from_name + ' is calling you', { body: 'Open the desk to join the Google Meet call.' }); } catch (e) { }
  }
  function call(to) {
    var room = T.data && T.data.room;
    if (!room) { T.err = 'No team video room yet. ' + (myEmail() === ERROL ? 'Paste your Google Meet link under "Team video room" below.' : 'Ask Errol to set the team video room.'); draw(); return; }
    window.open(room, '_blank', 'noopener');
    post('/api/inbox', { to: to, kind: 'ring', meet: room, desk: DESK }).then(function (j) {
      T.calling = { id: j.id, to: to, at: Date.now() }; load(); schedule();
      setTimeout(function () { // no answer in 90 s: leave word
        if (!T.calling || T.calling.id !== j.id) return;
        var m = T.data.messages.find(function (x) { return x.id === j.id; });
        if (!m || !m.answer) { post('/api/inbox', { to: to, kind: 'missed', body: 'Missed video call from ' + T.data.me.name + '.', desk: DESK }).catch(function () { }); T.note = nameOf(to) + " didn't pick up. Leave a voice note or a message."; T.open = true; T.sel = to; }
        T.calling = null; load();
      }, 90000);
    }, function (e) { T.err = e.message; draw(); });
  }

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

  // ---------- panel ----------
  function draw(soft) {
    var n = unreadAll(); tab.innerHTML = ''; if (n) tab.appendChild(el('b', { text: String(n) })); tab.appendChild(document.createTextNode('TEAM'));
    if (!T.open) { if (panel) { panel.remove(); panel = null; } return; }
    var oldTa = panel && panel.querySelector('textarea'), keepTxt = oldTa ? oldTa.value : '', hadFocus = !!(oldTa && document.activeElement === oldTa), caret = oldTa ? oldTa.selectionStart : 0;
    var oldTh = panel && panel.querySelector('.bmt-thread'), atBottom = !oldTh || oldTh.scrollTop + oldTh.clientHeight >= oldTh.scrollHeight - 30, keepScroll = oldTh ? oldTh.scrollTop : 0;
    T._restore = { focus: hadFocus, caret: caret, atBottom: atBottom, scroll: keepScroll };
    if (panel) panel.remove();
    panel = el('div', { cls: 'bmt' }); document.body.appendChild(panel);
    if (!T.data) { panel.appendChild(el('div', { cls: 'bmt-hd' }, el('h3', { text: 'Team' }), el('button', { cls: 'bmt-b', onclick: function () { T.open = false; draw(); } }, 'Close'))); panel.appendChild(el('div', { style: 'padding:14px', cls: T.err ? 'bmt-err' : 'bmt-note', text: T.err || 'Loading…' })); return; }
    if (T.sel) return thread(keepTxt);
    var people = T.data.team.filter(function (t) { return t.email !== myEmail(); });
    if (!people.some(function (p) { return p.email === ERROL; }) && myEmail() !== ERROL) people.unshift({ email: ERROL, name: 'Errol', online: false });
    panel.appendChild(el('div', { cls: 'bmt-hd' }, el('h3', { text: 'Team' }), el('button', { cls: 'bmt-b', onclick: function () { T.open = false; draw(); } }, 'Close')));
    var list = el('div', { cls: 'bmt-list' });
    [{ email: 'team', name: 'Whole team', online: false, desk: '' }].concat(people).forEach(function (p) {
      var last = T.data.messages.find(function (m) { return other(m) === p.email; }), u = unreadFrom(p.email);
      list.appendChild(el('div', { cls: 'bmt-p', onclick: function () { T.sel = p.email; draw(); } },
        el('span', { cls: 'bmt-dot' + (p.online ? ' on' : ''), title: p.online ? 'On a desk now' : (p.last_seen ? 'Last seen ' + when(p.last_seen) : '') }),
        el('div', { cls: 'n' }, el('b', { text: p.name }), el('div', { cls: 's', text: last ? (last.kind === 'voice' ? '🎙 Voice note' : last.kind === 'ring' ? 'Video call' : last.body) : (p.desk ? 'Uses the ' + p.desk + ' desk' : '') })),
        u ? el('span', { cls: 'bmt-badge', text: String(u) }) : null,
        p.email !== 'team' ? el('button', { cls: 'bmt-b g', title: 'Start a Google Meet video call', onclick: function (e) { e.stopPropagation(); call(p.email); } }, 'Video') : null));
    });
    panel.appendChild(list);
    if (myEmail() === ERROL) {
      var inp = el('input', { value: T.data.room || '', placeholder: 'https://meet.google.com/abc-defg-hij', style: 'flex:1;min-width:0;background:#0e141b;color:#e8edf2;border:1px solid #31404f;border-radius:8px;padding:6px 9px;font:inherit' });
      panel.appendChild(el('div', { cls: 'bmt-cmp' }, el('div', { cls: 'bmt-note', text: 'Team video room (one Google Meet link everyone joins)' }),
        T.saved && Date.now() - T.saved < 8000 ? el('div', { style: 'color:#5fc48b;font-size:13px;font-weight:600', text: '✓ Saved. Video calls now open this room.' }) : T.data.room ? el('div', { cls: 'bmt-note', text: 'Current room: ' + T.data.room }) : null,
        el('div', { cls: 'bmt-row' }, inp, el('button', { cls: 'bmt-b', onclick: function () { post('/api/inbox/room', { url: inp.value.trim().split('?')[0] }).then(function () { T.err = ''; T.saved = Date.now(); load(); }, function (e) { T.err = e.message; T.saved = 0; draw(); }); } }, 'Save'))));
    }
    if (window.Notification && Notification.permission === 'default') panel.appendChild(el('div', { cls: 'bmt-cmp' }, el('button', { cls: 'bmt-b', onclick: function () { Notification.requestPermission().then(function () { draw(); }); } }, 'Turn on call alerts for this computer')));
    if (T.err) panel.appendChild(el('div', { cls: 'bmt-err', style: 'padding:8px 14px', text: T.err }));
  }
  function thread(keepTxt) {
    var w = T.sel, msgs = T.data.messages.filter(function (m) { return other(m) === w; }).slice().reverse();
    if (unreadFrom(w)) { post('/api/inbox/read', { with: w }).then(function () { T.data.messages.forEach(function (m) { if (other(m) === w && m.from_addr !== myEmail()) m.read_at = m.read_at || new Date().toISOString(); }); draw(true); }, function () { }); }
    panel.appendChild(el('div', { cls: 'bmt-hd' }, el('button', { cls: 'bmt-b', onclick: function () { T.sel = null; T.note = ''; draw(); } }, '←'), el('h3', { text: nameOf(w) }),
      w !== 'team' ? el('button', { cls: 'bmt-b g', onclick: function () { call(w); } }, T.calling && T.calling.to === w ? 'Ringing…' : 'Video call') : null,
      el('button', { cls: 'bmt-b', onclick: function () { T.open = false; draw(); } }, 'Close')));
    var th = el('div', { cls: 'bmt-thread' });
    if (!msgs.length) th.appendChild(el('div', { cls: 'bmt-note', text: 'No messages yet.' }));
    msgs.forEach(function (m) {
      var mine = m.from_addr === myEmail(), cls = 'bmt-m' + (mine ? ' mine' : '') + (m.kind === 'agenda' ? ' agenda' : '') + (m.kind === 'ring' || m.kind === 'missed' ? ' call' : '');
      var body = m.kind === 'voice' ? el('audio', { controls: '', preload: 'none', src: '/api/inbox/audio/' + encodeURIComponent(m.id) })
        : m.kind === 'ring' ? (mine ? 'You called' : m.from_name + ' called') + (m.answer === 'joined' ? ' · joined' : m.answer === 'declined' ? ' · declined' : '')
        : m.kind === 'agenda' ? [el('b', { text: 'Agenda for ' + new Date(m.created_at).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) }), '\n' + m.body] : m.body;
      th.appendChild(el('div', { cls: cls }, w === 'team' && !mine ? el('b', { text: m.from_name + ': ' }) : null, body, el('div', { cls: 't', text: when(m.created_at) + (mine && m.read_at && w !== 'team' ? ' · seen' : '') })));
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
    if (rs.focus || document.activeElement === document.body) { ta.focus(); try { ta.setSelectionRange(rs.caret, rs.caret); } catch (e) { } }
  }
  window.addEventListener('beforeunload', flushEvents);
})();
