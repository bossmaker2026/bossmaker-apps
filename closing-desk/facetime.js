/* FaceTime Call for the desks (shared/facetime.js; run tools/sync-shared.py after editing) v1.0.0
   Errol, Dec 18, 2026: "I just need them to hit call and it does facetime dial"; "This needs to be on Setter as well."

   What it does: when the cloud Mac is ready and free, a press on any Call link (a tel: link) places a FaceTime
   Audio call from the Mac and brings the call's sound into this browser tab. The person talks through the
   computer's microphone. If the Mac is off, busy, at its daily limit, or the microphone is refused, the link
   dials the normal way, exactly as before. Add data-noft to a link (or a parent) to leave it alone.

   Needs nothing from the page around it. Uses /api/facetime/* on the desk's own server. */
(function () {
  'use strict';
  if (window.BMFaceTime) return;
  var script = document.currentScript;
  var DESK = (script && script.getAttribute('data-desk')) || '';
  var S = { on: false, busy: false, ice: null, call: null };
  var POLL_MS = 1000, BEAT_EVERY = 5, STATUS_MS = 60000, ANSWER_WAIT_MS = 20000, DROP_WAIT_MS = 8000;

  function track(name, props) {
    try { if (window.BMA && window.BMA.track) window.BMA.track(name, Object.assign({ desk: DESK }, props || {})); } catch (e) { /* tracking never blocks a call */ }
  }
  function api(path, opt) {
    opt = opt || {};
    return fetch(path, { method: opt.method || 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: opt.body ? JSON.stringify(opt.body) : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function telNumber(href) {
    var raw = String(href || '').replace(/^tel:/i, ''), d = raw.replace(/\D/g, '');
    if (d.length === 10) return '+1' + d;
    if (d.length === 11 && d[0] === '1') return '+' + d;
    if (raw.trim()[0] === '+' && d.length >= 8 && d.length <= 15) return '+' + d;
    return '';
  }
  function clock(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }

  // ---------- is the Mac ready? ----------
  function setOn(on, busy) {
    S.on = !!on; S.busy = !!busy;
    document.documentElement.classList.toggle('bmft-on', S.on && !S.busy);
  }
  function checkStatus() {
    if (S.call || document.hidden) return Promise.resolve();
    return api('/api/facetime/status').then(function (r) { S.ice = r.ice || null; setOn(r.on, r.busy); }, function () { setOn(false, false); });
  }

  // ---------- the call bar ----------
  var bar = null, barMsg, barTime, barMute, barEnd, barPhone, audioEl = null, tick = null;
  function css() {
    if (document.getElementById('bmft-css')) return;
    var st = document.createElement('style'); st.id = 'bmft-css';
    st.textContent =
      '.bmft-bar{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9500;display:flex;align-items:center;gap:10px;' +
      'background:#14202c;color:#fff;border:1px solid #2f7d4f;border-radius:12px;padding:10px 14px;font:600 14px/1.3 system-ui,-apple-system,Segoe UI,sans-serif;' +
      'box-shadow:0 8px 28px rgba(0,0,0,.45);max-width:94vw}' +
      '.bmft-bar.bmft-warn{border-color:#c0842b}' +
      '.bmft-dot{width:10px;height:10px;border-radius:50%;background:#37c871;flex:none}' +
      '.bmft-warn .bmft-dot{background:#e0a03a}' +
      '.bmft-time{font-variant-numeric:tabular-nums;opacity:.85}' +
      '.bmft-bar button,.bmft-bar a.bmft-phone{font:600 13px/1 system-ui,-apple-system,Segoe UI,sans-serif;border-radius:8px;padding:8px 10px;cursor:pointer;border:1px solid #3b4d5f;background:#1f2f3f;color:#fff;text-decoration:none}' +
      '.bmft-bar button.bmft-end{background:#c23b3b;border-color:#c23b3b}' +
      '.bmft-bar button[aria-pressed="true"]{background:#e0a03a;border-color:#e0a03a;color:#14202c}' +
      'html.bmft-on a[href^="tel:"]:not([data-noft])::after{content:" FaceTime";font-size:.72em;font-weight:700;letter-spacing:.02em;color:#37c871;margin-left:4px;white-space:nowrap}';
    document.head.appendChild(st);
  }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
  function showBar() {
    css();
    if (bar) bar.remove();
    bar = el('div', 'bmft-bar'); bar.setAttribute('role', 'status'); bar.setAttribute('data-noft', '1'); bar.setAttribute('data-nolog', '1');
    bar.appendChild(el('span', 'bmft-dot'));
    barMsg = el('span', 'bmft-msg'); barTime = el('span', 'bmft-time');
    barMute = el('button', 'bmft-mute', 'Mute'); barMute.type = 'button'; barMute.setAttribute('aria-pressed', 'false');
    barEnd = el('button', 'bmft-end', 'Hang up'); barEnd.type = 'button';
    barPhone = el('a', 'bmft-phone', 'Call by phone instead'); barPhone.hidden = true;
    barMute.addEventListener('click', function () {
      var c = S.call; if (!c || !c.mic) return;
      c.muted = !c.muted; c.mic.getAudioTracks().forEach(function (t) { t.enabled = !c.muted; });
      barMute.setAttribute('aria-pressed', c.muted ? 'true' : 'false'); barMute.textContent = c.muted ? 'Unmute' : 'Mute';
    });
    barEnd.addEventListener('click', function () { finish('You hung up', { by: 'user' }); });
    barPhone.addEventListener('click', function () { if (S.call) finish('', { by: 'phone' }); else hideBar(); });
    [barMsg, barTime, barMute, barEnd, barPhone].forEach(function (n) { bar.appendChild(n); });
    document.body.appendChild(bar);
  }
  function say(msg, warn) { if (!bar) return; barMsg.textContent = msg; bar.classList.toggle('bmft-warn', !!warn); }
  function hideBar(afterMs) { var b = bar; if (!b) return; setTimeout(function () { b.remove(); if (bar === b) bar = null; }, afterMs || 0); }
  function offerPhone(href) { if (!bar) return; barPhone.href = href; barPhone.hidden = false; barMute.hidden = true; barTime.textContent = ''; barEnd.textContent = 'Close'; }

  // ---------- one call ----------
  function who(c) { return c.name || c.number; }
  function start(number, link) {
    var c = S.call = {
      number: number, href: link.getAttribute('href'), name: link.getAttribute('data-name') || '', cid: link.getAttribute('data-cid') || '',
      t0: Date.now(), state: 'starting', id: '', pc: null, mic: null, polls: 0, gotAnswer: false, connectedAt: 0, over: false,
    };
    setOn(S.on, true);
    showBar(); say('FaceTime: getting ready to call ' + who(c));
    track('facetime_call_started', {});
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false })
      .then(function (mic) {
        if (c.over) { mic.getTracks().forEach(function (t) { t.stop(); }); return null; }
        c.mic = mic;
        var pc = c.pc = new RTCPeerConnection({ iceServers: S.ice || [{ urls: 'stun:stun.cloudflare.com:3478' }] });
        mic.getAudioTracks().forEach(function (t) { pc.addTrack(t, mic); });
        pc.ontrack = function (ev) {
          if (!audioEl) { audioEl = document.createElement('audio'); audioEl.autoplay = true; audioEl.setAttribute('playsinline', ''); document.body.appendChild(audioEl); }
          audioEl.srcObject = ev.streams[0] || new MediaStream([ev.track]);
          var p = audioEl.play(); if (p && p.catch) p.catch(function () { /* the press on Call already counts as a gesture */ });
        };
        pc.onconnectionstatechange = function () {
          if (c.over) return;
          if (pc.connectionState === 'failed') return fail('The sound link to the Mac dropped.', 'link');
          if (pc.connectionState === 'disconnected') { clearTimeout(c.dropT); c.dropT = setTimeout(function () { if (!c.over && pc.connectionState !== 'connected') fail('The sound link to the Mac dropped.', 'link'); }, DROP_WAIT_MS); }
        };
        return pc.createOffer({ offerToReceiveAudio: true }).then(function (o) { return pc.setLocalDescription(o); }).then(function () { return gathered(pc); })
          .then(function () {
            if (c.over) return null;
            return api('/api/facetime/call', { method: 'POST', body: { number: c.number, name: c.name, contactId: c.cid, offer: { type: 'offer', sdp: pc.localDescription.sdp } } });
          });
      })
      .then(function (r) {
        if (!r || c.over) return;
        if (r.fallback) return fallback(c, r.reason);
        c.id = r.id; c.state = 'new'; say('FaceTime: calling ' + who(c));
        c.timer = setInterval(function () { poll(c); }, POLL_MS);
        c.answerT = setTimeout(function () { if (!c.over && !c.gotAnswer) fail('FaceTime did not start in time.', 'timeout'); }, ANSWER_WAIT_MS);
      })
      .catch(function (e) {
        if (c.over) return;
        var denied = e && (e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.name === 'SecurityError');
        fallback(c, denied ? 'mic' : 'error');
      });
  }
  // One offer, one answer: wait until the browser has listed its network routes (or 2.5 seconds).
  function gathered(pc) {
    return new Promise(function (res) {
      if (pc.iceGatheringState === 'complete') return res();
      var t = setTimeout(done, 2500);
      function done() { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', chk); res(); }
      function chk() { if (pc.iceGatheringState === 'complete') done(); }
      pc.addEventListener('icegatheringstatechange', chk);
    });
  }
  function poll(c) {
    if (c.over || c.busyPoll) return;
    c.busyPoll = true; c.polls++;
    api('/api/facetime/call/' + c.id + (c.polls % BEAT_EVERY === 1 ? '?beat=1' : '')).then(function (r) {
      c.busyPoll = false; c.misses = 0;
      if (c.over) return;
      if (r.answer && !c.gotAnswer) { c.gotAnswer = true; clearTimeout(c.answerT); c.pc.setRemoteDescription(r.answer).catch(function () { fail('The sound link to the Mac could not start.', 'link'); }); }
      if (r.state !== c.state) {
        c.state = r.state;
        if (r.state === 'dialing') say('FaceTime: dialing ' + who(c));
        if (r.state === 'ringing') { say('FaceTime: ringing ' + who(c)); c.ringAt = Date.now(); startClock(c); }
        if (r.state === 'connected') { c.connectedAt = Date.now(); say('On FaceTime with ' + who(c)); startClock(c); track('facetime_call_connected', { wait_s: Math.round((c.connectedAt - c.t0) / 1000) }); }
        if (r.state === 'ended') finish('Call ended', { by: 'far' });
        if (r.state === 'failed') {
          if (r.code === 'nofacetime' && !c.connectedAt) return fallback(c, 'nofacetime');
          fail(r.error || 'The FaceTime call did not go through.', r.code || 'failed');
        }
      }
    }, function () {
      c.busyPoll = false; c.misses = (c.misses || 0) + 1;
      if (c.misses >= 8 && !c.over) fail('Lost touch with the desk.', 'desk');
    });
  }
  function startClock(c) {
    clearInterval(tick);
    tick = setInterval(function () { if (bar && !c.over) barTime.textContent = clock(Date.now() - (c.connectedAt || c.ringAt || c.t0)); }, 500);
  }
  function cleanup(c, tellServer) {
    c.over = true;
    clearInterval(c.timer); clearTimeout(c.answerT); clearTimeout(c.dropT); clearInterval(tick);
    if (tellServer && c.id) { try { fetch('/api/facetime/call/' + c.id + '/hangup', { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(function () {}); } catch (e) { /* the Mac hangs up by itself when this tab goes quiet */ } }
    if (c.mic) c.mic.getTracks().forEach(function (t) { t.stop(); });
    if (c.pc) { try { c.pc.close(); } catch (e) { /* already closed */ } }
    if (audioEl) audioEl.srcObject = null;
    if (S.call === c) S.call = null;
    setTimeout(checkStatus, 4000);
  }
  // The call is over (either side). Show the result for a moment.
  function finish(msg, props) {
    var c = S.call; if (!c) return hideBar();
    var talked = c.connectedAt ? Date.now() - c.connectedAt : 0;
    cleanup(c, true);
    track('facetime_call_ended', Object.assign({ talk_s: Math.round(talked / 1000), connected: !!c.connectedAt }, props || {}));
    if (msg) { say(msg + (talked ? ' · ' + clock(talked) : '')); barMute.hidden = true; barEnd.hidden = true; hideBar(3500); } else hideBar();
  }
  // Something broke after the call was placed: say so and offer the normal dial. Nothing is dialed without a press.
  function fail(msg, code) {
    var c = S.call; if (!c) return;
    cleanup(c, true);
    track('facetime_call_failed', { code: code || '', stage: c.connectedAt ? 'connected' : c.state });
    say(msg, true); offerPhone(c.href);
  }
  // FaceTime can't take this call right now (Mac off or busy, daily limit, microphone refused, not an Apple user):
  // dial the normal way at once, so Call is still one press.
  var WHY = { off: '', offline: 'The FaceTime Mac is offline', busy: 'The FaceTime line is busy', cap: "Today's FaceTime limit is reached", mic: 'The microphone is blocked in this browser', nofacetime: 'This number is not on FaceTime', error: 'FaceTime could not start' };
  function fallback(c, reason) {
    cleanup(c, !!c.id);
    track('facetime_call_failed', { code: reason || 'fallback', stage: 'start' });
    var why = WHY[reason] === undefined ? WHY.error : WHY[reason];
    // The bar keeps a phone link for a few seconds in case the browser held back the automatic dial.
    if (why) { say(why + '. Dialing by phone.', true); offerPhone(c.href); barEnd.hidden = true; hideBar(9000); } else hideBar();
    if (reason === 'offline' || reason === 'off') setOn(false, false);
    window.location.href = c.href;
  }

  // ---------- catch the press on a Call link ----------
  document.addEventListener('click', function (ev) {
    if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var t = ev.target, a = t && t.closest ? t.closest('a[href^="tel:"]') : null;
    if (!a || a.closest('[data-noft]')) return;
    if (!S.on || S.busy || S.call) return;                       // not ready: the link dials the normal way
    if (!window.RTCPeerConnection || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    var number = telNumber(a.getAttribute('href'));
    if (!number) return;
    ev.preventDefault();
    start(number, a);
  }, true);

  window.addEventListener('pagehide', function () {
    var c = S.call; if (!c || !c.id) return;
    try { navigator.sendBeacon('/api/facetime/call/' + c.id + '/hangup'); } catch (e) { /* the Mac hangs up by itself when this tab goes quiet */ }
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkStatus(); });
  css();
  checkStatus();
  setInterval(checkStatus, STATUS_MS);

  window.BMFaceTime = { status: function () { return { on: S.on, busy: S.busy, inCall: !!S.call }; }, refresh: checkStatus, version: '1.0.0' };
})();
