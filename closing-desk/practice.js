/* Closing Desk 6.2.0: Practice mode (Errol, Dec 17).
   A practice call runs on the real live-call screen. The closer talks out loud, the made-up prospect answers out loud,
   and both sides go into the call's transcript, so the desk's own listening and auto-fill (pillars, fields, notes)
   work the same as on a real call. Practice calls never touch HighLevel, never text anyone and are never saved as calls;
   only the scorecard is saved (practicescores), so the rep and Errol can see progress.
   Voice: ElevenLabs through the desk server when its ELEVENLABS_API_KEY secret is set, else the browser's own voice.
   A woman's voice for a woman, a man's voice for a man, either way.
   Also here: the Feedback button ("What would you change?"). */
(function () {
  var CD = window.CD, h = CD.h, S = CD.S, V = '6.2.0';
  var PR = CD.PR = { list: null, err: '', voice: null, hist: null, histErr: '', mic: false, speaking: false, thinking: false, buf: '', recog: null, audio: null, hint: '', hintBusy: false, scoring: false, scoreErr: '', typed: '', note: '' };
  function R() { CD.render(); }
  function go(screen, id) { S.screen = screen; if (id !== undefined) S.cur = id; S.drawer = null; R(); window.scrollTo(0, 0); }
  function person(pid) { return (PR.list || []).find(function (p) { return p.id === pid; }) || null; }
  function first(name) { return String(name || '').split(/\s+/)[0] || 'Prospect'; }
  var LEVELS = ['Easy', 'Medium', 'Hard'];
  try { if (window.speechSynthesis) { window.speechSynthesis.getVoices(); window.speechSynthesis.onvoiceschanged = function () { }; } } catch (e) { } // Chrome loads its voices late

  // ---------- loading ----------
  CD.practiceLoad = function () {
    CD.api('/api/practice').then(function (j) { PR.list = j.prospects || []; PR.voice = !!j.voice; PR.err = ''; R(); }, function (e) { PR.err = e.message; R(); });
    CD.api('/api/store/practicescores').then(function (j) {
      PR.hist = (j.docs || []).map(function (d) { var x = d.data || {}; x.id = d.id; return x; }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
      PR.histErr = ''; R();
    }, function (e) { PR.histErr = e.message; PR.hist = PR.hist || []; R(); });
  };
  function purge() { Object.keys(S.calls).forEach(function (k) { if (S.calls[k] && S.calls[k].practice) delete S.calls[k]; }); }
  CD.openPractice = function () { CD.practiceStop(); purge(); go('practice', null); CD.practiceLoad(); };

  // ---------- the Practice screen ----------
  function mine() { var me = (S.me && S.me.email || '').toLowerCase(); return (PR.hist || []).filter(function (x) { return !me || String(x.by || '').toLowerCase() === me; }); }
  function lastFor(pid) { return mine().find(function (x) { return x.pid === pid; }); }
  function scoreTone(n) { return n >= 80 ? 'green' : n >= 60 ? 'amber' : 'red'; }
  function trend(list) { // oldest to newest
    if (list.length < 2) return '';
    var a = list.slice(-3), b = list.slice(0, Math.min(3, list.length - 1)), avg = function (l) { return l.reduce(function (s, x) { return s + (x.score || 0); }, 0) / l.length; };
    var d = Math.round(avg(a) - avg(b)); return d > 0 ? 'Up ' + d + ' points' : d < 0 ? 'Down ' + (-d) + ' points' : 'Level';
  }
  function histTable(list, showWho) {
    if (!list.length) return h('div', { class: 'small faint', style: 'margin-top:6px', text: 'No scored practice calls yet.' });
    return h('div', { class: 'list', style: 'margin-top:6px' }, list.slice(0, 40).map(function (x) {
      return h('div', { class: 'item' }, h('div', { class: 't', text: CD.fmtWhen(x.at) }),
        h('div', { class: 'n' }, showWho ? h('b', { text: (x.byName || x.by || '') + ' · ' }) : null, h('b', { text: x.name || '' }), h('span', { class: 'badge', style: 'margin-left:6px', text: x.lvl || '' }),
          x.next_focus ? h('div', { class: 'small muted', text: 'Next: ' + x.next_focus }) : null),
        h('span', { class: 'badge ' + scoreTone(x.score), text: x.score + ' / 100' }));
    }));
  }
  function progress() {
    var me = (S.me && S.me.email || '').toLowerCase(), all = PR.hist || [], own = mine(), others = all.filter(function (x) { return String(x.by || '').toLowerCase() !== me; });
    var k = [h('h2', { text: 'My practice scores' })];
    if (own.length) {
      var steps = {}; own.slice(0, 10).forEach(function (x) { (x.steps || []).forEach(function (s) { (steps[s.step] = steps[s.step] || []).push(s.score); }); });
      var weak = Object.keys(steps).map(function (n) { var l = steps[n]; return { n: n, avg: l.reduce(function (a, b) { return a + b; }, 0) / l.length }; }).sort(function (a, b) { return a.avg - b.avg; }).slice(0, 3);
      var avg = Math.round(own.slice(0, 5).reduce(function (s, x) { return s + (x.score || 0); }, 0) / Math.min(5, own.length));
      k.push(h('div', { class: 'row', style: 'margin-top:6px;gap:18px' }, h('div', null, h('div', { class: 'small muted', text: 'Calls scored' }), h('b', { style: 'font-size:22px', text: String(own.length) })),
        h('div', null, h('div', { class: 'small muted', text: 'Average, last 5' }), h('b', { style: 'font-size:22px', text: avg + ' / 100' })),
        own.length > 1 ? h('div', null, h('div', { class: 'small muted', text: 'Trend' }), h('b', { style: 'font-size:22px', text: trend(own.slice().reverse()) })) : null),
        weak.length ? h('div', { class: 'small', style: 'margin-top:8px', text: 'Weakest steps lately: ' + weak.map(function (w) { return w.n + ' (' + (Math.round(w.avg * 10) / 10) + '/10)'; }).join(', ') }) : null);
    }
    k.push(histTable(own, false));
    if (others.length) { // owners see everyone's (the server only sends other reps' scores to an owner)
      var by = {}; others.forEach(function (x) { (by[x.by] = by[x.by] || []).push(x); });
      k.push(h('h2', { style: 'margin-top:16px', text: 'Team practice' }), Object.keys(by).map(function (e) {
        var l = by[e], avg = Math.round(l.slice(0, 5).reduce(function (s, x) { return s + (x.score || 0); }, 0) / Math.min(5, l.length));
        return h('details', { style: 'margin-top:6px' }, h('summary', { text: e + ': ' + l.length + ' scored, last-5 average ' + avg + (l.length > 1 ? ', ' + trend(l.slice().reverse()).toLowerCase() : '') }), histTable(l, false));
      }));
    }
    if (PR.histErr) k.push(h('div', { class: 'small', style: 'color:var(--red);margin-top:6px', text: 'Could not load scores: ' + PR.histErr }));
    return h('div', { class: 'card' }, k);
  }
  CD.practiceView = function () {
    var k = [h('div', { class: 'row' }, h('h1', { text: 'Practice' }), h('span', { class: 'badge amber', text: 'Practice only' })),
      h('div', { class: 'banner amber', style: 'margin:8px 0 12px' }, 'Made-up prospects. Nothing here texts anyone, touches HighLevel or shows in your real calls. Only your practice score is saved.'),
      h('div', { class: 'card' }, h('div', { class: 'label', text: 'How it works' }),
        h('ol', { style: 'margin:8px 0 0 18px;padding:0;line-height:1.6' },
          h('li', { text: 'Pick a prospect and press Start. Allow the microphone when Chrome asks.' }),
          h('li', { text: 'Run the call like a real one. Talk out loud; pause about two seconds when you finish and the prospect answers out loud.' }),
          h('li', { text: 'The desk listens to both of you and fills the pillars, the fields and the notes, the same as on a live call.' }),
          h('li', { text: 'Press End call. You get a score for the call and for each of the ten steps, with your own words and a better line to say.' })),
        h('div', { class: 'small faint', style: 'margin-top:6px', text: 'Use Chrome with headphones if you can, so the mic does not hear the prospect. No mic? Type your lines in the practice panel instead.' }),
        PR.voice === false ? h('div', { class: 'small muted', style: 'margin-top:6px', text: 'Prospects speak with the browser voice for now. Lifelike ElevenLabs voices switch on once the ElevenLabs key is added to the desk.' }) : null)];
    if (PR.err) k.push(h('div', { class: 'banner red', style: 'margin-top:12px', text: 'Could not load practice prospects: ' + PR.err }));
    else if (!PR.list) k.push(h('div', { class: 'card', text: 'Loading prospects…' }));
    else LEVELS.forEach(function (lv) {
      var l = PR.list.filter(function (p) { return p.lvl === lv; }); if (!l.length) return;
      k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: lv + ' · ' + l.length }), h('div', { class: 'list', style: 'margin-top:6px' }, l.map(function (p) {
        var last = lastFor(p.id);
        return h('div', { class: 'item' }, h('div', { class: 'n' }, h('b', { text: p.name }), h('span', { class: 'small muted', style: 'margin-left:8px', text: p.tag }),
          h('div', { class: 'small faint', text: p.brief }), h('div', { class: 'small faint', text: (p.g === 'f' ? "Woman's voice" : "Man's voice") + (last ? ' · last score ' + last.score + ' / 100' : '') })),
          h('button', { class: 'btn sm primary', onclick: function () { start(p.id); } }, 'Start'));
      }))));
    });
    k.push(progress());
    return h('div', { class: 'wrap' }, k);
  };

  // ---------- starting and running a practice call ----------
  function start(pid) {
    var p = person(pid); if (!p) return;
    CD.practiceStop(); purge();
    var c = CD.newCall({ practice: true, practicePid: pid, private: true, typeSet: true, loaded: true, status: 'live', type: 'first', pmsgs: [], transcript: '', timer: { running: true, base: 0, since: Date.now() } });
    c.prospect.name = p.name; c.prospect.background = 'Practice prospect (made up). ' + p.brief;
    c.notes = '';
    S.calls[c.id] = c; CD.save(c);
    PR.hint = ''; PR.note = ''; PR.scoreErr = ''; PR.buf = ''; PR.typed = '';
    go('live', c.id);
    micOn(c);
  }
  function live() { var c = CD.cur(); return c && c.practice && S.screen === 'live' ? c : null; }
  function paint() { var el = document.getElementById('cd-practice'), c = live(); if (el && c) el.replaceWith(CD.practicePanel(c)); }
  function add(c, r, t) {
    t = String(t || '').replace(/\s+/g, ' ').trim(); if (!t) return;
    c.pmsgs = (c.pmsgs || []).concat([{ r: r, t: t }]).slice(-120);
    var p = person(c.practicePid);
    if (CD.liveAddText) CD.liveAddText(c, r === 'me' ? 'You' : first(p && p.name), t); else CD.save(c);
  }
  function say(c, text) { // the closer finished a turn
    add(c, 'me', text); PR.thinking = true; PR.hint = ''; micPause(); paint();
    CD.api('/api/practice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'reply', pid: c.practicePid, msgs: c.pmsgs }) })
      .then(function (j) { PR.thinking = false; if (!live() || live().id !== c.id) return; add(c, 'them', j.text); speak(c, j.text); },
        function (e) { PR.thinking = false; PR.note = 'The prospect could not answer: ' + e.message; micResume(c); paint(); });
  }

  // ---------- the closer's mic (browser speech recognition, turn ends after a short pause) ----------
  var silence = null, guardT = null;
  function micOn(c) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { PR.note = 'This browser cannot listen. Use Chrome, or type your lines below.'; paint(); return; }
    if (CD.stopListening) try { CD.stopListening(''); } catch (e) { }
    PR.mic = true; PR.note = ''; micResume(c);
    clearInterval(guardT); guardT = setInterval(function () { var cc = CD.cur(); if (!cc || cc.id !== c.id || S.screen !== 'live') CD.practiceStop(); }, 1500);
    paint();
  }
  function micResume(c) {
    if (!PR.mic || PR.speaking || PR.thinking || PR.recog) return;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return;
    var r = new SR(); r.lang = 'en-US'; r.continuous = true; r.interimResults = true;
    r.onresult = function (e) {
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) PR.buf += ' ' + e.results[i][0].transcript; else interim += e.results[i][0].transcript; }
      PR.heard = (PR.buf + ' ' + interim).trim(); paintHeard();
      clearTimeout(silence);
      silence = setTimeout(function () { var t = PR.buf.trim(); if (!t || interim) return; PR.buf = ''; PR.heard = ''; var cc = live(); if (cc) say(cc, t); }, 1800);
    };
    r.onerror = function (e) { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { PR.mic = false; PR.note = 'Microphone blocked. Allow the mic for this site, or type your lines below.'; paint(); } };
    r.onend = function () { PR.recog = null; var cc = live(); if (cc && PR.mic && !PR.speaking && !PR.thinking) setTimeout(function () { micResume(cc); }, 150); };
    try { r.start(); PR.recog = r; } catch (e) { PR.recog = null; }
  }
  function micPause() { clearTimeout(silence); var r = PR.recog; PR.recog = null; if (r) { r.onend = null; try { r.abort(); } catch (e) { } } }
  function paintHeard() { var el = document.getElementById('cd-pr-heard'); if (el) el.textContent = PR.heard ? 'Hearing you: ' + PR.heard : ''; }
  CD.practiceStop = function () {
    PR.mic = false; micPause(); clearInterval(guardT);
    try { if (PR.audio) { PR.audio.pause(); PR.audio = null; } } catch (e) { }
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) { }
    PR.speaking = false; PR.thinking = false; PR.buf = ''; PR.heard = '';
  };

  // ---------- the prospect's voice ----------
  var FEMALE = /female|woman|samantha|victoria|karen|moira|tessa|fiona|zira|susan|allison|ava|serena|jenny|aria|joanna|salli|kendra|kimberly|ivy|emma|amy|libby|sonia|natasha|michelle|google us english$/i;
  var MALE = /\bmale\b|daniel|alex\b|fred|\btom\b|david|mark|guy|george|ryan|christopher|eric|matthew|justin|joey|brian|aaron|arthur|rishi|oliver|gordon|roger|steffan|davis|andrew/i;
  function browserVoice(p) {
    var vs = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [], en = vs.filter(function (v) { return /^en/i.test(v.lang); });
    var pool = en.filter(function (v) { return p.g === 'f' ? FEMALE.test(v.name) && !/\bmale\b/i.test(v.name.replace(/female/i, '')) : MALE.test(v.name) && !/female/i.test(v.name); });
    var same = (PR.list || []).filter(function (x) { return x.g === p.g; }), i = Math.max(0, same.indexOf(p));
    return { voice: pool.length ? pool[i % pool.length] : (en[0] || null), matched: !!pool.length };
  }
  function done(c) { PR.speaking = false; PR.audio = null; var cc = live(); if (cc && cc.id === c.id) { micResume(cc); paint(); } }
  function speakBrowser(c, p, text) {
    if (!window.speechSynthesis) { done(c); return; }
    var u = new SpeechSynthesisUtterance(text), bv = browserVoice(p);
    if (bv.voice) u.voice = bv.voice;
    if (!bv.matched) u.pitch = p.g === 'f' ? 1.25 : 0.75; // no named voice of the right kind on this computer: shift the pitch
    u.rate = 1.02; u.onend = u.onerror = function () { done(c); };
    window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
  }
  function speak(c, text) {
    var p = person(c.practicePid) || { g: 'm' };
    PR.speaking = true; PR.last = text; micPause(); paint();
    if (PR.voice === false) return speakBrowser(c, p, text);
    fetch('/api/practice/voice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pid: c.practicePid, text: text }) }).then(function (r) {
      if (!r.ok) { if (r.status === 501) PR.voice = false; throw new Error('voice ' + r.status); }
      return r.blob();
    }).then(function (b) {
      var a = PR.audio = new Audio(URL.createObjectURL(b));
      a.onended = a.onerror = function () { done(c); };
      return a.play();
    }).catch(function () { speakBrowser(c, p, text); });
  }

  // ---------- the panel on the live screen ----------
  CD.practicePanel = function (c) {
    var p = person(c.practicePid) || { name: c.prospect.name, lvl: '', g: 'm' }, n = first(p.name);
    var state = PR.thinking ? n + ' is thinking…' : PR.speaking ? n + ' is talking' : PR.mic ? 'Your turn. Talk, then pause.' : 'Mic is off';
    var typed = h('input', { placeholder: 'Or type what you say, then press Enter', value: PR.typed || '', oninput: function (e) { PR.typed = e.target.value; },
      onkeydown: function (e) { if (e.key === 'Enter' && PR.typed.trim() && !PR.thinking) { var t = PR.typed; PR.typed = ''; say(c, t); } } });
    return h('div', { class: 'card', id: 'cd-practice', style: 'border-color:#6b5524' },
      h('div', { class: 'row' }, h('span', { class: 'badge amber', text: 'Practice' }), h('b', { style: 'margin-left:6px', text: p.name }), p.lvl ? h('span', { class: 'badge', style: 'margin-left:6px', text: p.lvl }) : null),
      h('div', { class: 'row', style: 'margin-top:8px' }, PR.mic || PR.speaking || PR.thinking ? h('span', { class: 'pulse' }) : null, h('b', { class: 'small', text: state })),
      h('div', { id: 'cd-pr-heard', class: 'small muted', style: 'margin-top:4px;min-height:16px', text: PR.heard ? 'Hearing you: ' + PR.heard : '' }),
      PR.last ? h('div', { class: 'small', style: 'margin-top:6px;padding:8px;border-radius:8px;background:var(--panel2)' }, h('b', { text: n + ': ' }), h('span', { text: PR.last })) : null,
      h('div', { class: 'row', style: 'margin-top:8px;flex-wrap:wrap;gap:6px' },
        PR.mic ? h('button', { class: 'btn sm', onclick: function () { PR.mic = false; micPause(); paint(); } }, 'Pause mic') : h('button', { class: 'btn sm primary', onclick: function () { micOn(c); } }, 'Talk'),
        PR.buf.trim() && !PR.thinking ? h('button', { class: 'btn sm', onclick: function () { var t = PR.buf.trim(); PR.buf = ''; PR.heard = ''; say(c, t); } }, 'Done talking') : null,
        PR.last && !PR.speaking ? h('button', { class: 'btn sm', onclick: function () { speak(c, PR.last); } }, 'Repeat') : null,
        h('button', { class: 'btn sm', disabled: PR.hintBusy, onclick: function () { hint(c); } }, PR.hintBusy ? 'Thinking…' : 'Hint')),
      h('div', { style: 'margin-top:8px' }, typed),
      PR.hint ? h('div', { class: 'banner', style: 'margin-top:8px;white-space:pre-wrap', text: PR.hint }) : null,
      PR.note ? h('div', { class: 'small', style: 'margin-top:6px;color:var(--red)', text: PR.note }) : null,
      h('div', { class: 'small faint', style: 'margin-top:6px', text: (PR.voice ? 'ElevenLabs voice. ' : 'Browser voice. ') + 'Nothing here texts anyone or touches HighLevel. Press End call when you finish for your score.' }));
  };
  function hint(c) {
    PR.hintBusy = true; paint();
    CD.api('/api/practice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'hint', pid: c.practicePid, msgs: c.pmsgs || [] }) })
      .then(function (j) { PR.hint = j.text; }, function (e) { PR.hint = 'No hint: ' + e.message; }).then(function () { PR.hintBusy = false; paint(); });
  }

  // ---------- after the call: the scorecard ----------
  function score(c) {
    if (PR.scoring) return; PR.scoring = true; PR.scoreErr = ''; R();
    CD.api('/api/practice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'score', pid: c.practicePid, msgs: c.pmsgs || [] }) })
      .then(function (j) { c.pscore = j.score; c.psaved = j.saved; CD.save(c); PR.hist = null; CD.practiceLoad(); }, function (e) { PR.scoreErr = e.message; })
      .then(function () { PR.scoring = false; R(); });
  }
  function quote(t) { return '“' + String(t || '').replace(/^["“]|["”]$/g, '') + '”'; }
  CD.practiceWrap = function (c) {
    CD.practiceStop();
    var p = person(c.practicePid) || { name: c.prospect.name }, sc = c.pscore, turns = (c.pmsgs || []).filter(function (m) { return m.r === 'me'; }).length;
    var k = [h('div', { class: 'row' }, h('h1', { text: 'Practice scorecard' }), h('span', { class: 'badge amber', text: 'Practice' }), h('span', { class: 'badge', text: p.name + (p.lvl ? ' · ' + p.lvl : '') }))];
    if (!sc && !PR.scoring && !PR.scoreErr && turns >= 2) setTimeout(function () { score(c); }, 0);
    if (turns < 2) k.push(h('div', { class: 'card' }, h('p', { text: 'Too short to score. Say a few things to ' + first(p.name) + ' first.' }), h('button', { class: 'btn primary', onclick: function () { c.status = 'live'; CD.save(c); go('live', c.id); micOn(c); } }, '← Back to the call')));
    else if (!sc) k.push(h('div', { class: 'card' }, PR.scoreErr ? [h('div', { class: 'banner red', text: PR.scoreErr }), h('button', { class: 'btn primary', style: 'margin-top:8px', onclick: function () { score(c); } }, 'Score again')]
      : h('div', { class: 'row' }, h('span', { class: 'pulse' }), h('b', { text: 'Scoring your call against the ten steps…' }))));
    else {
      k.push(h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'label', text: 'Overall' }), h('span', { class: 'spacer' }), h('b', { style: 'font-size:28px', class: '', text: sc.score + ' / 100' })),
        h('p', { style: 'margin:8px 0 0', text: sc.outcome || '' }), sc.next_focus ? h('div', { class: 'banner amber', style: 'margin-top:8px', text: 'Next call, work on: ' + sc.next_focus }) : null));
      k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: 'The ten steps' }), h('div', { style: 'margin-top:6px' }, (sc.steps || []).map(function (s, i) {
        var v = Math.max(0, Math.min(10, Number(s.score) || 0)), col = v >= 8 ? 'var(--green)' : v >= 5 ? 'var(--amber)' : 'var(--red)';
        return h('div', { style: 'display:grid;grid-template-columns:150px 110px 1fr;gap:10px;align-items:center;padding:5px 0;border-bottom:1px solid var(--line)' },
          h('b', { class: 'small', text: (i + 1) + '. ' + s.step }),
          h('div', { style: 'display:flex;align-items:center;gap:6px' }, h('div', { style: 'flex:1;height:8px;border-radius:4px;background:var(--line2);overflow:hidden' }, h('div', { style: 'height:8px;width:' + (v * 10) + '%;background:' + col })), h('span', { class: 'small', text: v + '/10' })),
          h('span', { class: 'small muted', text: s.note || '' }));
      }))));
      if ((sc.coaching || []).length) k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: 'Say this instead' }), sc.coaching.map(function (x) {
        return h('div', { style: 'margin-top:10px;padding-top:8px;border-top:1px solid var(--line)' }, h('div', { class: 'small muted', text: x.step || '' }),
          h('div', { style: 'margin-top:2px' }, h('span', { class: 'small faint', text: 'You said: ' }), h('span', { text: /skipped/i.test(x.said || '') ? '(you skipped this step)' : quote(x.said) })),
          h('div', { style: 'margin-top:2px' }, h('span', { class: 'small faint', text: 'Better: ' }), h('b', { text: quote(x.better) })),
          x.why ? h('div', { class: 'small muted', text: x.why }) : null);
      })));
      if ((sc.did_well || []).length) k.push(h('div', { class: 'card' }, h('div', { class: 'label', text: 'What you did well' }), sc.did_well.map(function (x) {
        return h('div', { style: 'margin-top:8px' }, h('span', { text: quote(x.said || x) }), x.why ? h('div', { class: 'small muted', text: x.why }) : null);
      })));
      if ((sc.rule_flags || []).length) k.push(h('div', { class: 'card', style: 'border-color:#6b3530' }, h('div', { class: 'label', style: 'color:var(--red)', text: 'Rule breaks' }), sc.rule_flags.map(function (x) {
        return h('div', { style: 'margin-top:8px' }, h('span', { text: quote(x.said || x) }), x.rule ? h('div', { class: 'small', style: 'color:var(--red)', text: x.rule }) : null);
      })));
      k.push(h('div', { class: 'small faint', style: 'margin:6px 0', text: c.psaved ? 'Saved to your practice scores.' : 'Not saved: the shared store did not answer. The score above is still right.' }));
    }
    var filled = BM.ml.filter(function (m) { return c.w && c.w[m.id]; }), heard = BM.Qt.filter(function (b) { return c.beliefs && c.beliefs[b.id]; });
    k.push(h('details', null, h('summary', { text: 'What the desk filled in during this call (' + heard.length + ' pillars, ' + filled.length + ' fields)' }), h('div', { class: 'in' },
      heard.length ? h('div', { class: 'small', text: 'Pillars heard: ' + heard.map(function (b) { return b.label; }).join(', ') }) : h('div', { class: 'small faint', text: 'No pillars heard.' }),
      filled.map(function (m) { return h('div', { style: 'margin-top:6px' }, h('div', { class: 'small muted', text: m.label }), h('div', { text: c.w[m.id] })); }),
      h('div', { class: 'label', style: 'margin-top:10px', text: 'Transcript' }), h('pre', { class: 'copy', text: (c.transcript || '').trim() }))));
    k.push(h('div', { class: 'card' }, h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' },
      h('button', { class: 'btn primary', onclick: function () { start(c.practicePid); } }, 'Practice ' + first(p.name) + ' again'),
      h('button', { class: 'btn', onclick: function () { CD.openPractice(); } }, 'Pick another prospect'),
      !sc ? null : h('button', { class: 'btn', onclick: function () { c.status = 'live'; CD.save(c); go('live', c.id); micOn(c); } }, '← Back to the call')),
      h('div', { class: 'small', style: 'margin-top:10px' }, h('span', { class: 'muted', text: 'Anything you would change about practice? ' }), h('a', { href: '#', onclick: function (e) { e.preventDefault(); CD.feedbackOpen('practice'); }, text: 'Tell us' }))));
    return h('div', { class: 'wrap' }, k);
  };

  // ---------- Feedback: "What would you change?" ----------
  var FB = { el: null, text: '', busy: false, past: null };
  CD.feedbackOpen = function (screen) {
    if (FB.el) FB.el.remove();
    FB.screen = screen || S.screen || 'desk'; FB.past = null;
    var box = h('textarea', { style: 'margin-top:8px;min-height:120px;width:100%', placeholder: 'For example: "Put the price button higher" or "The hint was too long".', value: FB.text, oninput: function (e) { FB.text = e.target.value; } });
    var pastBox = h('div', { style: 'margin-top:10px' });
    var send = h('button', { class: 'btn primary', onclick: function () {
      if (!FB.text.trim() || FB.busy) return CD.toast('Write what you would change first');
      FB.busy = true; send.disabled = true;
      CD.api('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: FB.text, screen: FB.screen, version: V }) }).then(function (j) {
        FB.text = ''; close(); CD.toast(j.sent ? 'Thanks. Errol has it in his Team inbox.' : 'Thanks. Saved.');
      }, function (e) { CD.toast('Not sent: ' + e.message); }).then(function () { FB.busy = false; send.disabled = false; });
    } }, 'Send');
    var close = function () { if (FB.el) { FB.el.remove(); FB.el = null; } };
    var past = h('a', { href: '#', class: 'small', onclick: function (e) {
      e.preventDefault(); pastBox.textContent = 'Loading…';
      CD.api('/api/feedback').then(function (j) {
        pastBox.innerHTML = '';
        var l = j.docs || []; if (!l.length) { pastBox.textContent = 'No feedback yet.'; return; }
        l.slice(0, 30).forEach(function (d) { var x = d.data || {}; pastBox.appendChild(h('div', { class: 'small', style: 'margin-top:6px;padding-top:6px;border-top:1px solid var(--line)' }, h('b', { text: (x.name || x.by || '') + ' · ' + CD.fmtWhen(x.at) + ' · ' + (x.screen || '') + ' ' + (x.version || '') }), h('div', { text: x.text || '' }))); });
      }, function (er) { pastBox.textContent = er.message; });
    }, text: 'See feedback sent so far' });
    FB.el = h('div', { style: 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9998;display:flex;align-items:flex-start;justify-content:center;padding-top:10vh', onclick: function (e) { if (e.target === FB.el) close(); } },
      h('div', { class: 'card', style: 'width:min(520px,92vw);max-height:80vh;overflow:auto' },
        h('h2', { style: 'margin:0', text: 'What would you change?' }),
        h('div', { class: 'small muted', style: 'margin-top:4px', text: "Let us know what changes you'd like. It goes straight to Errol." }),
        box, h('div', { class: 'row', style: 'margin-top:8px;gap:8px' }, send, h('button', { class: 'btn', onclick: close }, 'Cancel'), h('span', { class: 'spacer' }), past), pastBox));
    document.body.appendChild(FB.el); setTimeout(function () { box.focus(); }, 30);
  };
})();
