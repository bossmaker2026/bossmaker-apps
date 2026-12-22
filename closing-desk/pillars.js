/* Closing Desk V5.1 — live pillars (Dec 12, 2026).
   The 7 beliefs (BM.Qt) as a checklist that ticks itself while the call is heard, with the next question to ask.
   Wording of every pillar and question comes from data.js and is never changed here.

   Two ways to listen:
   - "Listen to the call": the closer shares the Google Meet tab with its audio. Both voices are cut into
     ~12-second WAV pieces, transcribed on the desk server (Workers AI, Whisper) and never stored as audio.
   - "Listen to my mic": the browser's own speech recognition, the closer's microphone only.
   Every ~15 seconds the new words go to /api/live/assist, which says which pillars were clearly covered.
   The closer can tick or untick any pillar by hand; an unticked auto pillar is never re-ticked. */
(function () {
  'use strict';
  var CD = window.CD, BM = CD.BM, h = CD.h;
  var P = CD.P = { on: false, mode: '', callId: null, err: '', note: '', busy: false, lastLen: 0, lastAt: 0, caps: null, parts: [] };
  var CHUNK_MS = 8000 /* v6.0.0: 8 s pieces (was 12 s), so the desk catches up sooner */;
  // v5.7.0 (Errol, Dec 15): the desk fields fill themselves as the answers are heard, so everything is in by the pitch.
  // A field is only filled while it is blank, or while it still holds what the desk filled earlier (a better answer
  // can replace it). Anything the closer typed or edited is never overwritten.
  var LIVE_FIELDS = ['whyNow', 'outcome', 'problem', 'tried', 'cost', 'trustNeeds', 'money', 'adSpend', 'decision', 'leverage'];
  function liveFields() { return LIVE_FIELDS.map(function (id) { return BM.ml.find(function (m) { return m.id === id; }); }).filter(Boolean); }
  function isAuto(c, id) { return !!(c.wAuto && c.wAuto[id] && c.w[id] === c.wAuto[id]); }
  function openFields(c) {
    return liveFields().filter(function (m) { return !c.w[m.id] || isAuto(c, m.id); })
      .map(function (m) { return { key: m.id, label: m.label, choices: m.choices || null, now: c.w[m.id] || '' }; });
  }

  CD.api('/api/live/caps').then(function (j) { P.caps = j; }, function () { P.caps = { call: false, assist: false }; });

  function heardIds(c) { return BM.Qt.filter(function (b) { return c.beliefs[b.id]; }).map(function (b) { return b.id; }); }
  function nextPillar(c) {
    var open = BM.Qt.filter(function (b) { return !c.beliefs[b.id]; });
    if (!open.length) return null;
    var pick = c.nextPillar && open.find(function (b) { return b.id === c.nextPillar; });
    return pick || open.find(function (b) { return b.section === c.stage; }) || open[0];
  }
  function addText(c, who, text) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text || /^(\[.*\]|\(.*\)|you\.?|thank you\.?)$/i.test(text)) return; // Whisper fills silence with these
    var stamp = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    c.transcript = ((c.transcript || '') + '\n[' + stamp + (who ? ' · ' + who : '') + '] ' + text).slice(-40000);
    CD.save(c); refresh(c); maybeAssist(c);
  }

  CD.liveAddText = addText; // v6.2.0: practice calls feed both sides in here, so pillars and fields fill the same way

  // ---------- pillar detection ----------
  function maybeAssist(c, force) {
    if (!P.caps || !P.caps.assist || P.busy) return;
    var t = c.transcript || '';
    if (!force && (t.length - P.lastLen < 160 || Date.now() - P.lastAt < 15000)) return;
    P.busy = true; P.lastLen = t.length; P.lastAt = Date.now();
    var body = { micOnly: P.mode === 'mic', stage: c.stage || '', heard: heardIds(c), skip: Object.keys(c.beliefNo || {}), transcript: t.slice(-9000),
      used: Object.keys(c.beliefAuto || {}).map(function (k) { return c.beliefAuto[k]; }).filter(Boolean), // v6.8.4: one sentence proves at most one pillar
      beliefs: BM.Qt.map(function (b) { return { id: b.id, label: b.label, test: b.test }; }), fields: openFields(c) };
    CD.api('/api/live/assist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(function (j) {
      c.beliefAuto = c.beliefAuto || {}; c.beliefNo = c.beliefNo || {};
      (j.found || []).forEach(function (f) {
        if (!f || !BM.Qt.some(function (b) { return b.id === f.id; }) || c.beliefNo[f.id] || c.beliefs[f.id]) return;
        c.beliefs[f.id] = true; c.beliefAuto[f.id] = String(f.quote || '').slice(0, 200);
        var b = BM.Qt.find(function (x) { return x.id === f.id; }); CD.toast('Heard: ' + b.label);
      });
      if (j.next) c.nextPillar = j.next;
      c.wAuto = c.wAuto || {};
      Object.keys(j.fill || {}).forEach(function (id) {
        var m = BM.ml.find(function (x) { return x.id === id; }), v = String(j.fill[id] || '').trim();
        if (!m || LIVE_FIELDS.indexOf(id) < 0 || !v) return;
        if (c.w[id] && !isAuto(c, id)) return; // the closer's own words stay
        var first = !c.w[id];
        c.w[id] = v; c.wAuto[id] = v;
        if (first) CD.toast('Filled: ' + m.label);
      });
      P.err = ''; CD.save(c); refresh(c);
    }, function (e) { P.err = 'Pillar check failed: ' + e.message; refresh(c); }).then(function () { P.busy = false; });
  }

  // ---------- listening ----------
  function stop(msg) {
    var was = P.on && P.mode === 'addon';
    P.on = false;
    if (was) try { window.postMessage({ bmcd: 'page', event: 'stopped' }, location.origin); } catch (e) { }
    try { if (P.recog) { P.recog.onend = null; P.recog.stop(); } } catch (e) { }
    (P.streams || []).forEach(function (s) { s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } }); });
    try { if (P.ctx) P.ctx.close(); } catch (e) { }
    clearInterval(P.guard);
    P.recog = P.ctx = null; P.streams = []; P.note = msg || '';
    var c = CD.cur(); if (c) refresh(c);
  }
  CD.stopListening = stop;
  function guard() { // stop when the call is left
    clearInterval(P.guard);
    P.guard = setInterval(function () { var c = CD.cur(); if (!P.on) return; if (!c || c.id !== P.callId || CD.S.screen !== 'live') stop('Stopped: you left the call screen.'); }, 2000);
  }

  function startMic(c) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { P.err = 'This browser cannot listen. Use Chrome, or tick the pillars by hand.'; refresh(c); return; }
    var r = new SR(); r.lang = 'en-US'; r.continuous = true; r.interimResults = false;
    r.onresult = function (e) { for (var i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) { var cc = CD.cur(); if (cc && cc.id === P.callId) addText(cc, '', e.results[i][0].transcript); } };
    r.onerror = function (e) { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') stop('Microphone blocked. Allow the mic for this site, then try again.'); };
    r.onend = function () { if (P.on && P.mode === 'mic') { try { r.start(); } catch (e) { } } };
    try { r.start(); } catch (e) { P.err = e.message; refresh(c); return; }
    P.recog = r; P.on = true; P.mode = 'mic'; P.callId = c.id; P.err = ''; P.note = ''; guard(); refresh(c);
  }

  function startCall(c) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || !(window.AudioContext || window.webkitAudioContext)) { P.err = 'This browser cannot share a tab. Use Chrome on a computer, or use "Listen to my mic".'; refresh(c); return; }
    P.err = ''; P.note = 'Pick the Google Meet tab and turn on "Also share tab audio".'; refresh(c);
    navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false }, preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include' })
      .then(function (tab) { return wire(c, tab, false); })
      .catch(function (e) { if (e && e.handled) return; if (e && e.name === 'NotAllowedError') stop('Sharing was cancelled.'); else stop('Could not start: ' + (e && e.message || e)); });
  }
  // v5.8.0 (Errol, Dec 15): the Closing Desk Listener add-on hands over the Meet tab's audio with one click on the Meet tab,
  // so nothing is shared and presenting slides in Meet is untouched. Chrome mutes a captured tab, so the desk plays it back.
  function startFromAddon(c, streamId) {
    if (!navigator.mediaDevices || !(window.AudioContext || window.webkitAudioContext)) return Promise.reject(new Error('This browser cannot listen.'));
    if (P.on) stop('');
    return navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } }, video: false })
      .then(function (tab) { return wire(c, tab, true); });
  }
  function wire(c, tab, viaAddon) {
    P.streams = [tab];
    var ctx = P.ctx = new (window.AudioContext || window.webkitAudioContext)(), dest = ctx.createMediaStreamDestination(), any = false;
    if (tab.getAudioTracks().length) {
      var tsrc = ctx.createMediaStreamSource(new MediaStream(tab.getAudioTracks()));
      tsrc.connect(dest); any = true;
      if (viaAddon) tsrc.connect(ctx.destination); // you keep hearing the call
    }
    tab.getTracks().forEach(function (t) { t.onended = function () { if (P.on) stop(viaAddon ? 'The add-on stopped listening.' : 'Tab sharing ended.'); }; });
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (mic) {
      P.streams.push(mic); ctx.createMediaStreamSource(mic).connect(dest); return { dest: dest, tabAudio: any };
    }, function () { return { dest: dest, tabAudio: any, noMic: true }; }).then(function (o) {
      if (!o.tabAudio && o.noMic) { stop(viaAddon ? 'No audio came from the Meet tab.' : 'No audio came through. Share the Meet tab with "Also share tab audio" turned on.'); var er = new Error('No audio came from the Meet tab.'); er.handled = true; throw er; }
      // Both voices are mixed and cut into ~8-second WAV pieces (16 kHz mono), which every speech model reads.
      var src = o.dest.stream, node = ctx.createScriptProcessor(4096, 1, 1), mute = ctx.createGain(), buf = [], n = 0, rate = ctx.sampleRate;
      mute.gain.value = 0; ctx.createMediaStreamSource(src).connect(node); node.connect(mute); mute.connect(ctx.destination);
      node.onaudioprocess = function (e) { if (!P.on) return; var d = e.inputBuffer.getChannelData(0); buf.push(new Float32Array(d)); n += d.length; if (n >= rate * CHUNK_MS / 1000) { var all = buf; buf = []; n = 0; flush(all, rate); } };
      P.on = true; P.mode = viaAddon ? 'addon' : 'call'; P.callId = c.id; P.err = '';
      P.note = o.tabAudio ? (o.noMic ? 'Hearing the Meet tab (your mic was blocked, so only their side).' : 'Hearing both sides.') : 'Tab audio was not shared, so only your mic is heard. Stop and share again with "Also share tab audio" on to hear them.';
      guard(); refresh(c);
      return o;
    });
  }
  function flush(parts, rate) {
    var len = parts.reduce(function (a, p) { return a + p.length; }, 0), step = rate / 16000, outLen = Math.floor(len / step), pcm = new Int16Array(outLen), flat = new Float32Array(len), o = 0, loud = 0;
    parts.forEach(function (p) { flat.set(p, o); o += p.length; });
    for (var i = 0; i < outLen; i++) { var v = flat[Math.floor(i * step)]; v = v < -1 ? -1 : v > 1 ? 1 : v; if (Math.abs(v) > 0.02) loud++; pcm[i] = v * 0x7fff; }
    if (loud < 1600) return; // about 0.1 s of sound in 8 s: silence, nothing to send
    var b = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(b), w = function (off, str) { for (var k = 0; k < str.length; k++) dv.setUint8(off + k, str.charCodeAt(k)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
    new Int16Array(b, 44).set(pcm);
    send(new Blob([b], { type: 'audio/wav' }));
  }
  function send(blob) {
    var id = P.callId;
    fetch('/api/live/transcribe', { method: 'POST', headers: { 'content-type': blob.type || 'audio/webm' }, body: blob }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; }); })
      .then(function (j) { var c = CD.S.calls[id]; if (c) addText(c, '', j.text); }, function (e) { var c = CD.S.calls[id]; P.err = 'Transcription failed: ' + e.message; if (c) refresh(c); });
  }

  // ---------- the card ----------
  function toggle(c, b) {
    c.beliefAuto = c.beliefAuto || {}; c.beliefNo = c.beliefNo || {};
    if (c.beliefs[b.id]) { c.beliefs[b.id] = false; if (c.beliefAuto[b.id]) c.beliefNo[b.id] = true; delete c.beliefAuto[b.id]; }
    else { c.beliefs[b.id] = true; delete c.beliefNo[b.id]; }
    if (c.nextPillar === b.id) c.nextPillar = '';
    CD.save(c); refresh(c);
  }
  function build(c) {
    var auto = c.beliefAuto || {}, heard = heardIds(c).length, nx = nextPillar(c), caps = P.caps || {};
    var lines = String(c.transcript || '').split('\n').filter(Boolean).slice(-4);
    var listenRow = c.practice ? h('div', { class: 'small muted', style: 'margin-top:8px', text: 'Practice call: the Practice panel above hears you both and fills this in.' }) : P.on
      ? h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'pulse' }), h('b', { class: 'small', text: P.mode === 'addon' ? 'Listening to the call (add-on)' : P.mode === 'call' ? 'Listening to the call' : 'Listening to your mic' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { stop('Stopped.'); } }, 'Stop'))
      : h('div', { class: 'row', style: 'margin-top:8px' },
        caps.call ? h('button', { class: 'btn sm primary', title: 'Share the Google Meet tab with its audio. Both voices are heard.', onclick: function () { startCall(c); } }, 'Listen to the call') : null,
        h('button', { class: 'btn sm', title: 'Your microphone only. Works best on speakers, not headphones.', onclick: function () { startMic(c); } }, 'Listen to my mic'),
        addonVersion() ? h('span', { class: 'small muted', style: 'margin-left:6px', text: 'or click the Closing Desk Listener add-on on the Meet tab (no sharing)' }) : null);
    return h('div', { class: 'card', id: 'cd-pillars' },
      h('div', { class: 'row' }, h('div', { class: 'label', text: 'Pillars heard' }), h('span', { class: 'spacer' }), h('b', { text: heard + ' / ' + BM.Qt.length })),
      nx ? h('div', { class: 'asknext' }, h('div', { class: 'label', text: 'Ask next · ' + nx.label }), h('div', { class: 'q', text: nx.ask }),
        h('button', { class: 'btn sm good', style: 'margin-top:6px', onclick: function () { toggle(c, nx); } }, 'They covered it')) : h('div', { class: 'banner green', style: 'margin-top:8px', text: 'All 7 pillars heard. You can recommend.' }),
      h('div', { class: 'pillars' }, BM.Qt.map(function (b) {
        var on = !!c.beliefs[b.id];
        return h('button', { class: 'pillar' + (on ? ' on' : ''), title: b.test + (auto[b.id] ? '\n\nHeard: "' + auto[b.id] + '"' : '\n\nAsk: ' + b.ask), onclick: function () { toggle(c, b); } },
          h('span', { class: 'box', text: on ? '✓' : '' }), h('span', { text: b.label }), on && auto[b.id] ? h('span', { class: 'auto', text: 'auto' }) : null);
      })),
      fieldsBox(c),
      listenRow,
      P.note ? h('div', { class: 'small muted', style: 'margin-top:6px', text: P.note }) : null,
      P.err ? h('div', { class: 'small', style: 'margin-top:6px;color:var(--red)', text: P.err }) : null,
      lines.length ? h('div', { class: 'heard-lines' }, lines.map(function (l) { return h('div', { text: l }); })) : null,
      !caps.assist && (P.on || lines.length) ? h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Auto-ticking is off on this desk (no AI key). Tick by hand.' }) : null,
      !P.on && !lines.length ? h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Only listen on calls that already give the recording notice. Audio is not kept; the words are saved with the call.' }) : null);
  }
  function fieldsBox(c) {
    var ms = liveFields(), filled = ms.filter(function (m) { return c.w[m.id]; }).length;
    return h('details', { class: 'cd-livefields', style: 'margin-top:10px', open: P.fieldsOpen !== false, ontoggle: function (e) { P.fieldsOpen = e.target.open; } },
      h('summary', null, h('span', { class: 'label', text: 'Filled from the call · ' + filled + ' / ' + ms.length })),
      ms.map(function (m) {
        var auto = isAuto(c, m.id), set = function (v) { c.w[m.id] = v; if (c.wAuto) delete c.wAuto[m.id]; CD.save(c); };
        var input = m.choices
          ? h('select', { onchange: function (e) { set(e.target.value); refresh(c); } }, [h('option', { value: '', text: '—' })].concat(m.choices.map(function (o) { var op = h('option', { value: o, text: o }); if (c.w[m.id] === o) op.selected = true; return op; })))
          : h('input', { value: c.w[m.id] || '', placeholder: 'not heard yet', oninput: function (e) { set(e.target.value); }, onblur: function () { if (P.pending) refresh(c); } });
        return h('div', { style: 'margin-top:6px' }, h('div', { class: 'small muted' }, h('span', { text: m.label }), auto ? h('span', { class: 'auto', style: 'margin-left:6px', text: 'heard' }) : null), input);
      }));
  }
  function refresh(c) {
    var old = document.getElementById('cd-pillars');
    var a = document.activeElement; // don't pull a field out from under the closer mid-typing; redraw when they leave it
    if (old && a && old.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'SELECT')) { P.pending = true; return; }
    P.pending = false;
    if (old && CD.S.screen === 'live' && CD.cur() && CD.cur().id === c.id) old.replaceWith(c.type === 'first' ? build(c) : CD.listenCard(c));
  }
  CD.pillarsCard = build;
  // v6.0.0: follow-up and payment calls show the same listening row (they had none), without the pillars.
  CD.listenCard = function (c) {
    var caps = P.caps || {}, lines = String(c.transcript || '').split('\n').filter(Boolean).slice(-3);
    return h('div', { class: 'card', id: 'cd-pillars' }, h('div', { class: 'label', text: 'Hearing the call' }),
      P.on ? h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'pulse' }), h('b', { class: 'small', text: P.mode === 'addon' ? 'Listening (add-on)' : P.mode === 'call' ? 'Listening to the call' : 'Listening to your mic' }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { stop('Stopped.'); } }, 'Stop'))
        : h('div', { class: 'row', style: 'margin-top:8px' }, caps.call ? h('button', { class: 'btn sm primary', onclick: function () { startCall(c); } }, 'Listen to the call') : null, h('button', { class: 'btn sm', onclick: function () { startMic(c); } }, 'Listen to my mic'),
          addonVersion() ? h('span', { class: 'small muted', style: 'margin-left:6px', text: 'or click the Listener add-on on the Meet tab' }) : null),
      P.note ? h('div', { class: 'small muted', style: 'margin-top:6px', text: P.note }) : null,
      P.err ? h('div', { class: 'small', style: 'margin-top:6px;color:var(--red)', text: P.err }) : null,
      lines.length ? h('div', { class: 'heard-lines' }, lines.map(function (l) { return h('div', { text: l }); })) : null);
  };
  function addonVersion() { return document.documentElement.getAttribute('data-bmcd-listener') || ''; }
  // Messages from the Closing Desk Listener add-on (its content script on this page).
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window || !d || d.bmcd !== 'listener' || !d.id) return;
    var answer = function (o) { o.bmcd = 'page'; o.id = d.id; o.on = P.on && P.mode === 'addon'; window.postMessage(o, location.origin); };
    if (d.type === 'status') return answer({ ok: true });
    if (d.type === 'stop') { if (P.on) stop('Stopped from the add-on.'); return answer({ ok: true, msg: 'Stopped listening.' }); }
    if (d.type !== 'start' || !d.streamId) return answer({ ok: false, msg: 'Unknown request.' });
    if (P.caps && !P.caps.call) return answer({ ok: false, msg: 'Call listening is not switched on for this desk.' });
    // v6.0.0: no "open the call first" error any more. With no call on screen the desk opens the call that matches
    // the Meet room (or the booked call nearest now, or a new one) and starts listening to it.
    var c = CD.cur(), pick = c && CD.S.screen === 'live' ? Promise.resolve(c) : CD.callForListen ? CD.callForListen(d.meet || '') : Promise.reject(new Error('Open the call in Closing Desk first (the live call screen), then click again.'));
    pick.then(function (cc) { c = cc; return startFromAddon(c, d.streamId); }).then(function (o) {
      answer({ ok: true, msg: o.noMic ? 'Listening to their side (your mic was blocked).' : 'Listening to both sides.' });
    }, function (err) { P.err = 'Add-on: ' + (err && err.message || err); if (c) refresh(c); answer({ ok: false, msg: P.err }); });
  });
  window.addEventListener('beforeunload', function () { if (P.on) stop(); });
})();
