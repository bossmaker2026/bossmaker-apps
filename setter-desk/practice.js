/* Setter Desk Practice mode 1.0.0 (Dec 17, 2026).
   Talk out loud with a made-up prospect, watch the call steps and hand-off notes fill in, get a score with coaching.
   PRACTICE ONLY: this page talks to /api/practice/* and /api/feedback. It never calls HighLevel, texts or dials anyone. */
(function () {
  'use strict';
  var PRACTICE_VERSION = '1.0.0';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
    if (opts.body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    return fetch(path, init).then(function (r) {
      if (opts.raw) return r;
      return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('Error ' + r.status)); return d; });
    });
  }
  var S = { caps: {}, data: null, p: null, history: [], state: {}, live: { steps: {}, fields: {} }, on: false, speaking: false, paused: false, busy: false, startedAt: '', runs: [], ending: false };
  var deskVersion = window.BM_VERSION || ('Practice ' + PRACTICE_VERSION);

  // ---------- load ----------
  Promise.all([api('/api/practice/caps').catch(function (e) { return { err: e.message }; }), api('/api/practice/prospects')])
    .then(function (r) { S.caps = r[0] || {}; S.data = r[1]; drawCaps(); return loadRuns(); })
    .then(drawList)
    .catch(function (e) { $('list').innerHTML = '<p style="color:var(--crit)">' + esc(e.message) + '</p>'; });

  function drawCaps() {
    var c = S.caps, bits = [];
    if (c.name) $('who').textContent = 'Practicing as ' + c.name + '. Talk out loud with a practice prospect. The desk listens, fills in as you go, and scores the call.';
    bits.push(c.ai ? '<span class="chip ok">Prospects talk freely</span>' : '<span class="chip warn">Prospects follow a set script (AI not switched on yet)</span>');
    bits.push(c.voice ? '<span class="chip ok">Real voices</span>' : '<span class="chip">Browser voice for now</span>');
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    bits.push(SR ? '<span class="chip ok">Mic ready (Chrome)</span>' : (c.whisper ? '<span class="chip">Hold to talk</span>' : '<span class="chip warn">No mic listening in this browser, type instead or use Chrome</span>'));
    $('caps').innerHTML = bits.join(' ');
  }
  function bestFor(id) {
    var b = null; S.runs.forEach(function (r) { if (r.prospectId === id && (!b || r.total > b.total)) b = r; }); return b;
  }
  function drawList() {
    var ps = S.data.prospects || [], h = '';
    ['easy', 'medium', 'hard'].forEach(function (d) {
      var g = ps.filter(function (p) { return p.difficulty === d; });
      if (!g.length) return;
      h += '<h3>' + d.charAt(0).toUpperCase() + d.slice(1) + '</h3>';
      g.forEach(function (p) {
        var b = bestFor(p.id);
        h += '<button class="pros" data-id="' + esc(p.id) + '"' + (S.p && S.p.id === p.id ? ' aria-current="true"' : '') + '><span class="av ' + p.gender + '">' + esc(initials(p.name)) + '</span>' +
          '<span><span class="nm">' + p.level + '. ' + esc(p.name) + '</span><br><span class="sub">' + esc(p.card.role) + '</span></span>' +
          (b ? '<span class="best ' + (b.total >= 85 ? 'pass' : b.total < 60 ? 'low' : '') + '" title="Your best score">' + b.total + '</span>' : '') + '</button>';
      });
    });
    $('list').innerHTML = h || '<p class="muted">No practice prospects yet.</p>';
    Array.prototype.forEach.call($('list').querySelectorAll('.pros'), function (b) { b.onclick = function () { if (S.on) return; choose(b.getAttribute('data-id')); }; });
  }
  function initials(n) { return String(n).split(' ').map(function (x) { return x.charAt(0); }).join('').slice(0, 2); }

  function choose(id) {
    S.p = (S.data.prospects || []).filter(function (p) { return p.id === id; })[0];
    if (!S.p) return;
    drawList();
    var p = S.p, c = p.card;
    $('pick').classList.add('hidden'); $('score').classList.add('hidden'); $('stage').classList.remove('hidden');
    $('st-av').className = 'av ' + p.gender; $('st-av').textContent = initials(p.name);
    $('st-name').textContent = p.name;
    $('st-sub').textContent = p.age + ', ' + p.city + ' (' + p.tz + ' time)';
    $('st-tier').textContent = p.tier + ' · ' + p.level + ' of ' + S.data.prospects.length;
    var rows = [['Works as', c.role], ['Business they want', c.business], ['Goal', c.goal], ['Timeline', c.timeline], ['Time each week', c.time], ['Ready to invest', c.invest]];
    if (c.note) rows.push(['Note', c.note]);
    $('st-app').innerHTML = rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('');
    $('st-start').classList.remove('hidden'); $('st-call').classList.add('hidden');
    $('hints').checked = p.difficulty === 'easy';
    window.BM_SCREEN = 'Practice: ' + p.name;
  }

  // ---------- the call ----------
  $('start').onclick = startCall;
  function startCall() {
    if (!S.p) return;
    S.history = []; S.state = {}; S.queue = ''; S.live = { steps: {}, fields: {} }; S.on = true; S.paused = false; S.ending = false; S.startedAt = new Date().toISOString();
    $('st-start').classList.add('hidden'); $('st-call').classList.remove('hidden'); $('score').classList.add('hidden');
    $('feed').innerHTML = ''; drawLive(); drawList();
    unlockAudio();
    addLine('prospect', S.p.opener);
    speak(S.p.opener).then(listen);
  }
  function addLine(who, text) {
    S.history.push({ who: who, text: text });
    var d = document.createElement('div'); d.className = 'ln ' + who;
    d.innerHTML = '<span class="who">' + (who === 'rep' ? 'You' : esc(S.p.name.split(' ')[0])) + '</span>' + esc(text);
    var interim = $('feed').querySelector('.interim'); $('feed').insertBefore(d, interim);
    $('feed').scrollTop = $('feed').scrollHeight;
  }
  function showInterim(text) {
    var el = $('feed').querySelector('.interim');
    if (!text) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'ln rep interim'; $('feed').appendChild(el); }
    el.textContent = text; $('feed').scrollTop = $('feed').scrollHeight;
  }
  function repSays(text) {
    text = String(text || '').trim();
    if (!text || !S.on) return;
    showInterim('');
    if (S.busy || S.speaking) { S.queue = (S.queue ? S.queue + ' ' : '') + text; return; } // said while they were answering: send it next
    addLine('rep', text);
    S.busy = true; setMic('thinking');
    api('/api/practice/reply', { method: 'POST', body: { prospectId: S.p.id, history: S.history, state: S.state } })
      .then(function (r) {
        S.busy = false; S.state = r.state || S.state;
        if (!S.on) return;
        addLine('prospect', r.text);
        assist();
        return speak(r.text).then(function () { if (S.queue && !r.end) { var q = S.queue; S.queue = ''; return repSays(q); } if (r.end) { setMic('off'); toast(S.p.name.split(' ')[0] + ' hung up. Scoring the call...'); endCall(); } else listen(); });
      })
      .catch(function (e) { S.busy = false; toast(e.message); listen(); });
  }
  $('typeform').onsubmit = function (e) { e.preventDefault(); var v = $('typein').value; $('typein').value = ''; repSays(v); };

  // ---------- live fill ----------
  function drawLive() {
    var st = S.data.steps || [], fl = S.data.fields || [];
    $('steps').innerHTML = st.map(function (s) { return '<li class="' + (S.live.steps[s.id] ? 'done' : '') + '" title="' + esc(s.hint) + '">' + esc(s.label) + '</li>'; }).join('');
    $('fields').innerHTML = fl.map(function (f) { var v = S.live.fields[f.id] || ''; return '<dt>' + esc(f.label) + '</dt><dd data-f="' + f.id + '">' + (v ? esc(v) : '<span class="muted">...</span>') + '</dd>'; }).join('');
  }
  var assistSeq = 0;
  function assist() {
    var seq = ++assistSeq;
    api('/api/practice/assist', { method: 'POST', body: { prospectId: S.p.id, history: S.history } }).then(function (r) {
      if (seq !== assistSeq || !S.on) return;
      var before = JSON.stringify(S.live.fields);
      Object.keys(r.steps || {}).forEach(function (k) { if (r.steps[k]) S.live.steps[k] = true; });
      var changed = [];
      Object.keys(r.fields || {}).forEach(function (k) { if (r.fields[k] && r.fields[k] !== S.live.fields[k]) { S.live.fields[k] = r.fields[k]; changed.push(k); } });
      drawLive();
      changed.forEach(function (k) { var el = $('fields').querySelector('[data-f="' + k + '"]'); if (el) el.classList.add('new'); });
      var hint = '';
      if ($('hints').checked) {
        if (r.objection) hint += '<b>Open objection:</b> ' + esc(r.objection) + '<br>';
        if (r.next) hint += '<b>Try:</b> ' + esc(r.next);
        if (!hint) { var nextStep = (S.data.steps || []).filter(function (s) { return !S.live.steps[s.id]; })[0]; if (nextStep) hint = '<b>Next step:</b> ' + esc(nextStep.label) + '. ' + esc(nextStep.hint); }
      }
      $('hint').innerHTML = hint; $('hint').classList.toggle('hidden', !hint);
      void before;
    }).catch(function () { });
  }

  // ---------- speech out ----------
  var audioCtxUnlocked = false, currentAudio = null;
  function unlockAudio() { if (audioCtxUnlocked) return; audioCtxUnlocked = true; try { var a = new Audio(); a.muted = true; a.play().catch(function () { }); } catch (e) { } }
  function speak(text) {
    stopListening(); S.speaking = true; setMic('talk');
    var done = function () { S.speaking = false; currentAudio = null; };
    var browser = function () { return browserSpeak(text).then(done, done); };
    if (!S.caps.voice) return browser();
    return fetch('/api/practice/tts', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prospectId: S.p.id, text: text }) })
      .then(function (r) { if (!r.ok) throw new Error('tts'); return r.blob(); })
      .then(function (b) {
        return new Promise(function (res) {
          var a = new Audio(URL.createObjectURL(b)); currentAudio = a;
          a.onended = res; a.onerror = res; a.play().catch(function () { browserSpeak(text).then(res, res); });
        });
      })
      .then(done, browser);
  }
  var voices = [];
  function loadVoices() { try { voices = window.speechSynthesis ? speechSynthesis.getVoices() : []; } catch (e) { voices = []; } }
  loadVoices(); if (window.speechSynthesis) speechSynthesis.onvoiceschanged = loadVoices;
  var FEMALE = /female|woman|samantha|victoria|karen|moira|tessa|fiona|veena|zira|aria|jenny|michelle|susan|allison|ava|serena|kate|libby|sonia|emma|joanna|salli|kimberly|ivy|google us english$/i;
  var MALE = /\bmale\b|daniel|alex|fred|david|mark|guy|ryan|tom|aaron|arthur|oliver|james|matthew|justin|joey|brian|eric|roger|christopher|google uk english male/i;
  function pickVoice(g) {
    var en = voices.filter(function (v) { return /^en(-|_|$)/i.test(v.lang); });
    var want = en.filter(function (v) { return g === 'f' ? (FEMALE.test(v.name) && !/\bmale\b/i.test(v.name.replace(/female/i, ''))) : MALE.test(v.name) && !/female/i.test(v.name); });
    var us = want.filter(function (v) { return /en-US/i.test(v.lang); });
    return us[0] || want[0] || null;
  }
  function browserSpeak(text) {
    return new Promise(function (res) {
      if (!window.speechSynthesis) return res();
      try {
        speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(text);
        var v = pickVoice(S.p.gender); if (v) u.voice = v;
        u.pitch = S.p.gender === 'f' ? (v ? 1 : 1.25) : (v ? 1 : 0.8); u.rate = 1.02;
        u.onend = res; u.onerror = res; speechSynthesis.speak(u);
        setTimeout(res, Math.min(30000, 1500 + text.length * 90)); // some browsers never fire onend
      } catch (e) { res(); }
    });
  }

  // ---------- speech in ----------
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, rec = null, buf = '', flushT = null, recOn = false;
  function setMic(s) {
    var dot = $('dot'), lab = $('micstate');
    dot.className = 'dot' + (s === 'on' ? ' on' : s === 'talk' ? ' talk' : '');
    lab.textContent = s === 'on' ? 'Listening... talk any time' : s === 'talk' ? S.p.name.split(' ')[0] + ' is talking' : s === 'thinking' ? S.p.name.split(' ')[0] + ' is thinking...' : s === 'paused' ? 'Mic paused' : s === 'ptt' ? 'Recording... let go to send' : 'Mic off';
  }
  function listen() {
    if (!S.on || S.speaking || S.paused) return;
    if (!SR) { if (S.caps.whisper) { $('ptt').classList.remove('hidden'); setMic('off'); $('micstate').textContent = 'Hold the button to talk'; } else setMic('off'); return; }
    if (!rec) {
      rec = new SR(); rec.continuous = true; rec.interimResults = true; rec.lang = 'en-US';
      rec.onresult = function (ev) {
        var interim = '';
        for (var i = ev.resultIndex; i < ev.results.length; i++) {
          var t = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) buf += (buf ? ' ' : '') + t.trim(); else interim += t;
        }
        showInterim((buf + ' ' + interim).trim());
        clearTimeout(flushT);
        flushT = setTimeout(function () { if (buf.trim()) { var b = buf; buf = ''; repSays(b); } }, interim ? 2200 : 1300);
      };
      rec.onend = function () { recOn = false; if (S.on && !S.speaking && !S.paused) setTimeout(listen, 150); };
      rec.onerror = function (e) { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('The browser blocked the mic. Allow it in the address bar, or type your lines.'); S.paused = true; setMic('paused'); } };
    }
    if (!recOn) { try { rec.start(); recOn = true; } catch (e) { } }
    setMic('on');
  }
  function stopListening() { clearTimeout(flushT); if (buf.trim()) { var b = buf; buf = ''; setTimeout(function () { repSays(b); }, 0); } if (rec && recOn) { try { rec.abort(); } catch (e) { } recOn = false; } }
  $('pause').onclick = function () {
    S.paused = !S.paused; this.textContent = S.paused ? 'Turn mic on' : 'Pause mic';
    if (S.paused) { stopListening(); setMic('paused'); } else listen();
  };
  // Hold to talk (browsers without live listening, when the desk has speech-to-text)
  var mr = null, chunks = [];
  function pttDown(e) {
    e.preventDefault(); if (!S.on || S.speaking || mr) return;
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (st) {
      chunks = []; mr = new MediaRecorder(st); mr.ondataavailable = function (ev) { if (ev.data.size) chunks.push(ev.data); };
      mr.onstop = function () {
        st.getTracks().forEach(function (t) { t.stop(); }); var blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' }); mr = null; setMic('thinking');
        fetch('/api/practice/transcribe', { method: 'POST', credentials: 'same-origin', body: blob }).then(function (r) { return r.json(); }).then(function (d) { if (d.text) repSays(d.text); else { toast(d.error || "Didn't catch that. Try again or type it."); setMic('off'); } });
      };
      mr.start(); setMic('ptt');
    }).catch(function () { toast('The browser blocked the mic. Type your lines instead.'); });
  }
  function pttUp(e) { e.preventDefault(); if (mr && mr.state === 'recording') mr.stop(); }
  $('ptt').addEventListener('pointerdown', pttDown); $('ptt').addEventListener('pointerup', pttUp); $('ptt').addEventListener('pointerleave', pttUp);

  // ---------- end and score ----------
  $('end').onclick = function () { endCall(); };
  function endCall() {
    if (S.ending) return; S.ending = true;
    S.on = false; stopListening(); setMic('off');
    try { if (window.speechSynthesis) speechSynthesis.cancel(); if (currentAudio) currentAudio.pause(); } catch (e) { }
    var reps = S.history.filter(function (h) { return h.who === 'rep'; }).length;
    if (reps < 2) { toast('That call was too short to score. Start again when you are ready.'); $('st-start').classList.remove('hidden'); $('st-call').classList.add('hidden'); S.ending = false; return; }
    $('score').classList.remove('hidden'); $('score').innerHTML = '<p class="muted">Scoring the call...</p>';
    $('end').disabled = true;
    api('/api/practice/score', { method: 'POST', body: { prospectId: S.p.id, history: S.history, live: S.live, startedAt: S.startedAt, version: deskVersion } })
      .then(function (r) { drawScore(r.run, r.saved); S.runs.unshift(r.run); drawList(); })
      .catch(function (e) { $('score').innerHTML = '<p style="color:var(--crit)">' + esc(e.message) + '</p>'; })
      .then(function () { $('end').disabled = false; S.ending = false; $('st-start').classList.remove('hidden'); $('st-call').classList.add('hidden'); $('start').textContent = 'Call ' + S.p.name.split(' ')[0] + ' again'; });
  }
  function drawScore(run, saved) {
    var pass = run.passed, h = '';
    h += '<div style="display:flex;align-items:baseline;gap:14px;flex-wrap:wrap"><span class="big" style="color:' + (pass ? 'var(--ok)' : run.total < 60 ? 'var(--crit)' : 'var(--ink)') + '">' + run.total + '</span><span class="muted">out of 100 · target 85</span>' +
      '<span class="chip ' + (run.booked ? 'ok' : '') + '">' + (run.booked ? 'Booked' : 'Not booked') + '</span>' + (pass ? '<span class="chip ok">Passed</span>' : '') +
      (run.scoredBy === 'basic' ? '<span class="chip warn" title="AI scoring is not switched on yet">Basic score</span>' : '') + '</div>';
    if (run.summary) h += '<p style="margin:8px 0">' + esc(run.summary) + '</p>';
    var hits = (run.redlines || []).filter(function (r) { return r.hit; });
    hits.forEach(function (r) { h += '<div class="red"><b>Red line: ' + esc(r.label) + '</b>' + (r.quote ? '<br>You said: "' + esc(r.quote) + '"' : '') + '</div>'; });
    if (run.top && run.top.length) h += '<h3 style="margin-top:10px">Work on next</h3><ol style="margin:6px 0 10px">' + run.top.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>';
    (run.parts || []).forEach(function (x) {
      var pct = Math.round(100 * x.score / x.max);
      h += '<div class="row"><div class="h"><span>' + esc(x.label) + '</span><span>' + x.score + ' / ' + x.max + '</span></div><div class="bar"><i style="width:' + pct + '%;background:' + (pct >= 85 ? 'var(--ok)' : pct >= 60 ? 'var(--accent)' : 'var(--crit)') + '"></i></div>' +
        (x.said ? '<p class="said">You said: "' + esc(x.said) + '"</p>' : '<p class="said muted">You didn\'t get to this one.</p>') +
        (x.score < x.max && x.better ? '<p class="better">Better: "' + esc(x.better) + '"</p>' : '') + (x.why ? '<p class="tip">' + esc(x.why) + '</p>' : '') + '</div>';
    });
    h += '<div class="row"><b>Anything you\'d change about practice? Tell us.</b><div class="type" style="margin-top:6px"><input id="fb-line" placeholder="What would you change? Let us know what changes you\'d like."><button class="btn plain" id="fb-send">Send</button></div><p class="tip" id="fb-ok"></p></div>';
    h += '<p class="tip">' + (saved ? 'Saved to your scores.' : 'Not saved: this desk has no shared store.') + '</p>';
    h += '<div style="display:flex;gap:8px;margin-top:8px"><button class="btn go" id="again">Try ' + esc(S.p.name.split(' ')[0]) + ' again</button><button class="btn plain" id="nextp">Next prospect</button></div>';
    $('score').innerHTML = h;
    $('again').onclick = function () { $('score').classList.add('hidden'); startCall(); };
    $('nextp').onclick = function () { var ps = S.data.prospects, i = ps.indexOf(S.p); if (ps[i + 1]) choose(ps[i + 1].id); window.scrollTo(0, 0); };
    $('fb-send').onclick = function () {
      var v = $('fb-line').value.trim(); if (!v) return;
      api('/api/feedback', { method: 'POST', body: { text: v, screen: 'Practice scorecard, ' + S.p.name, version: deskVersion, runId: run.id } })
        .then(function () { $('fb-ok').textContent = 'Thanks. Errol gets it right away.'; $('fb-line').value = ''; })
        .catch(function (e) { $('fb-ok').textContent = e.message; });
    };
    $('score').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- history ----------
  function loadRuns(rep) {
    return api('/api/practice/history' + (rep ? '?rep=' + encodeURIComponent(rep) : '')).then(function (d) { S.runs = d.runs || []; S.admin = !!d.admin; }).catch(function () { S.runs = []; });
  }
  function drawHistory() {
    var runs = S.runs.slice();
    if (S.admin) {
      var reps = {}; runs.forEach(function (r) { reps[r.rep] = r.repName || r.rep; });
      var sel = $('repsel'); sel.classList.remove('hidden');
      var cur = sel.value;
      sel.innerHTML = '<option value="">Everyone</option>' + Object.keys(reps).map(function (k) { return '<option value="' + esc(k) + '">' + esc(reps[k]) + '</option>'; }).join('');
      sel.value = cur; sel.onchange = drawHistory;
      if (sel.value) runs = runs.filter(function (r) { return r.rep === sel.value; });
    }
    if (!runs.length) { $('trend').innerHTML = ''; $('runs').innerHTML = '<p class="muted">No practice calls yet. Your scores show up here after each call.</p>'; return; }
    var pts = runs.slice().reverse().slice(-30), W = 640, H = 140, n = pts.length;
    var xy = pts.map(function (r, i) { return [n === 1 ? W / 2 : 20 + i * (W - 40) / (n - 1), H - 15 - (r.total / 100) * (H - 30)]; });
    var t85 = H - 15 - 0.85 * (H - 30);
    $('trend').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;max-width:720px;height:auto" role="img" aria-label="Scores over time">' +
      '<line x1="20" x2="' + (W - 20) + '" y1="' + t85 + '" y2="' + t85 + '" stroke="var(--ok)" stroke-dasharray="4 4"/><text x="' + (W - 22) + '" y="' + (t85 - 4) + '" text-anchor="end" font-size="11" fill="var(--ok)">85 target</text>' +
      '<polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="' + xy.map(function (p) { return p.join(','); }).join(' ') + '"/>' +
      xy.map(function (p, i) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4" fill="' + (pts[i].total >= 85 ? 'var(--ok)' : 'var(--accent)') + '"><title>' + esc(pts[i].prospectName + ': ' + pts[i].total) + '</title></circle>'; }).join('') + '</svg>';
    var avg = function (a) { return a.length ? Math.round(a.reduce(function (s, r) { return s + r.total; }, 0) / a.length) : 0; };
    var last5 = runs.slice(0, 5), prev5 = runs.slice(5, 10);
    var h = '<p>' + runs.length + ' practice call' + (runs.length === 1 ? '' : 's') + '. Last 5 average <b>' + avg(last5) + '</b>' + (prev5.length ? ' (the 5 before: ' + avg(prev5) + ')' : '') + '. Passed ' + runs.filter(function (r) { return r.passed; }).length + '.</p>';
    h += '<table><thead><tr><th>When</th>' + (S.admin ? '<th>Rep</th>' : '') + '<th>Prospect</th><th>Level</th><th>Score</th><th>Booked</th><th>Weakest part</th></tr></thead><tbody>';
    runs.slice(0, 100).forEach(function (r) {
      var weak = (r.parts || []).slice().sort(function (a, b) { return a.score / a.max - b.score / b.max; })[0];
      h += '<tr><td>' + esc(new Date(r.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + '</td>' + (S.admin ? '<td>' + esc(r.repName || r.rep) + '</td>' : '') +
        '<td>' + esc(r.prospectName) + '</td><td>' + esc(r.tier || '') + '</td><td><b style="color:' + (r.total >= 85 ? 'var(--ok)' : r.total < 60 ? 'var(--crit)' : 'inherit') + '">' + r.total + '</b>' + ((r.redlines || []).some(function (x) { return x.hit; }) ? ' <span title="Red line">!</span>' : '') + '</td><td>' + (r.booked ? 'Yes' : 'No') + '</td><td>' + esc(weak ? weak.label : '') + '</td></tr>';
    });
    $('runs').innerHTML = h + '</tbody></table>';
  }

  // ---------- tabs, toast ----------
  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
    t.onclick = function () {
      Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (x) { x.setAttribute('aria-selected', x === t ? 'true' : 'false'); });
      var tab = t.getAttribute('data-tab');
      $('tab-practice').classList.toggle('hidden', tab !== 'practice'); $('tab-history').classList.toggle('hidden', tab !== 'history');
      window.BM_SCREEN = tab === 'history' ? 'Practice scores' : 'Practice';
      if (tab === 'history') loadRuns().then(drawHistory);
    };
  });
  function toast(msg) {
    var d = document.createElement('div'); d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:10px;z-index:60;max-width:90vw;font-size:14px';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 4200);
  }
  window.addEventListener('beforeunload', function (e) { if (S.on) { e.preventDefault(); e.returnValue = ''; } });
})();
