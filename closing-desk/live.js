/* Closing Desk V5 — the live call: one objective per screen, tools on demand. */
(function () {
  'use strict';
  var CD = window.CD, BM = CD.BM, h = CD.h, S = CD.S, P = CD.plans;
  var L = CD.live = {};
  var SLIDES = ['Cover', 'What We Actually Build', 'There Is an Order to This', 'You vs. The Boss Maker', 'Stranger → Sales Conversation', 'The First 60 Days', 'Your Build at a Glance', 'Ownership (before → after)'];
  function R() { CD.render(); }
  function mlDef(id) { return BM.ml.find(function (m) { return m.id === id; }) || { id: id, label: id }; }

  // ---------- stages ----------
  L.stages = function (c) {
    if (c.type === 'payment') return [{ id: 'decision', title: 'Payment', kind: 'close' }];
    if (c.type === 'followup') return [{ id: 'recap', title: 'Recap', kind: 'recap' }, { id: 'resolve', title: 'Resolve', kind: 'close' }, { id: 'decision', title: 'Decide', kind: 'close' }];
    var d = BM._a[c.order || 'goals'].order.filter(function (x) { return x !== 'close'; }).map(function (id) { return { id: id, title: BM.it[id].title, kind: 'disc' }; });
    return d.concat(BM.La.map(function (s) { return { id: s.id, title: s.id === 'decision' ? 'Decide' : s.title, kind: 'close' }; }));
  };
  L.go = function (c, id) {
    c.stage = id; if (c.visited.indexOf(id) < 0) c.visited.push(id);
    if (id === 'investment') c.priceShown = true;
    CD.save(c); R(); window.scrollTo(0, 0);
  };
  L.missingBeliefs = function (c) { return BM.Qt.filter(function (b) { return !c.beliefs[b.id]; }); };

  // ---------- small render helpers ----------
  function say(c, text, label, cls, extra) {
    var el = h('div', { class: 'say' + (cls ? ' ' + cls : ''), 'data-tpl': '1' });
    el._tpl = text; el._label = label; el._extra = extra; paint(el, c); return el;
  }
  function paint(el, c) { el.innerHTML = (el._label ? '<span class="lbl">' + CD.esc(el._label) + '</span>' : '') + CD.fill(el._tpl, c, el._extra); }
  L.refresh = function () { var c = CD.cur(); if (!c) return; Array.prototype.forEach.call(document.querySelectorAll('[data-tpl]'), function (el) { if (el._tpl !== undefined) { if (el._inline) el.innerHTML = CD.fill(el._tpl, c, el._extra); else paint(el, c); } }); };
  function line(c, text, extra) { var el = h('span', { 'data-tpl': '1' }); el._tpl = text; el._inline = true; el._extra = extra; el.innerHTML = CD.fill(text, c, extra); return el; }
  function drop(title, kids, open) { return h('details', { open: !!open }, h('summary', { text: title }), h('div', { class: 'in' }, kids)); }
  function ul(items, c) { return h('div', null, (items || []).map(function (t) { return h('div', { class: 'fu' }, h('div', { class: 'q' }, line(c, t))); })); }
  function heardBtn(c, bid) {
    var on = !!c.beliefs[bid], b = BM.Qt.find(function (x) { return x.id === bid; });
    return h('button', { class: 'chip' + (on ? ' heard' : ''), title: b ? b.label + ': ' + b.test : '', onclick: function () { c.beliefs[bid] = !on; CD.save(c); R(); } }, (on ? '✓ ' : '') + 'Heard: ' + (b ? b.label : bid));
  }
  function follow(c, f) {
    return h('div', { class: 'fu' }, h('div', { class: 'q' }, line(c, f.text), f.cue ? h('span', { class: 'cue', text: f.cue }) : null), f.belief ? heardBtn(c, f.belief) : null);
  }
  function aside(c, a) { return drop(a.label, [say(c, a.text, null, 'sm'), a.dont ? h('div', { class: 'dont' }, line(c, a.dont)) : null]); }
  function coaching(c, more) {
    if (!more) return null; var k = [];
    if (more.tip) k.push(h('p', { class: 'muted' }, line(c, more.tip)));
    if (more.listen) k.push(h('div', { class: 'label', text: 'Listen for' }), h('div', { class: 'chips', style: 'margin:6px 0 10px' }, more.listen.map(function (t) { return h('span', { class: 'badge', text: t }); })));
    if (more.questions) k.push(h('div', { class: 'label', text: 'More questions' }), ul(more.questions, c));
    if (more.probe) k.push(h('div', { class: 'label', style: 'margin-top:8px', text: 'Probe' }), ul(more.probe, c));
    if (more.dont) k.push(more.dont.map(function (t) { return h('div', { class: 'dont' }, line(c, t)); }));
    return drop('Show coaching', k);
  }
  function wField(c, id, hint) {
    var d = mlDef(id), val = c.w[id] || '';
    if (d.choices) return h('div', { style: 'margin-top:10px' }, h('div', { class: 'label', text: d.label }), h('div', { class: 'chips', style: 'margin-top:6px' }, d.choices.map(function (o) {
      return h('button', { class: 'chip' + (val === o ? ' on' : ''), onclick: function () { c.w[id] = val === o ? '' : o; CD.save(c); R(); } }, o);
    })));
    return h('div', { style: 'margin-top:10px' }, h('label', { class: 'label', text: d.label }),
      h('input', { value: val, placeholder: d.placeholder || '', style: 'margin-top:4px', oninput: function (e) { c.w[id] = e.target.value; CD.save(c); L.refresh(); } }),
      hint ? h('div', { class: 'small faint', style: 'margin-top:3px', text: hint }) : null);
  }
  // ---------- v5.10.0: one exact next line, the steer, the pace, the payment ladder ----------
  function ladderVars() { var a = P.get('2pay-5.3k'), b = P.get('3pay-3.7k'), d = P.get('4pay-2.85k'); return { P2: CD.money(a.installments[0].amount), P3: CD.money(b.installments[0].amount), P4: CD.money(d.installments[0].amount) }; }
  function ladderCard(c) {
    var L2 = BM.ladder; if (!L2) return null;
    return h('div', { class: 'card', id: 'cd-ladder', style: 'margin-top:14px;background:#101720' }, h('div', { class: 'label', text: L2.title }), h('div', { class: 'small faint', style: 'margin:4px 0 8px', text: L2.note }),
      L2.rungs.map(function (r) { return h('div', { style: 'margin-top:8px' }, say(c, r.say, r.label, 'sm', ladderVars())); }));
  }
  // v6.0.2 (Errol, Dec 17): the Say next line names the pillar it covers, with an "I heard it" button,
  // and finishing every line of a step ticks that step's pillars and marks the step done on the rail.
  function pillarFor(t) { var q = (BM.Qt || []).find(function (b) { return b.ask === t; }); return q ? q.id : null; }
  function stepPillars(id) { return ((BM.it[id] && BM.it[id].beliefs) || []).filter(function (b) { return (BM.Qt || []).some(function (q) { return q.id === b; }); }); }
  function tickPillar(c, bid) {
    c.beliefs = c.beliefs || {}; c.beliefNo = c.beliefNo || {};
    if (c.beliefs[bid]) return false; c.beliefs[bid] = true; delete c.beliefNo[bid]; if (c.nextPillar === bid) c.nextPillar = ''; return true;
  }
  function finishSet(c, id) {
    c.setDone = c.setDone || {}; c.setDone[id] = true;
    var got = stepPillars(id).filter(function (bid) { return tickPillar(c, bid); });
    if (got.length) CD.toast('Ticked ' + got.map(function (bid) { return BM.Qt.find(function (q) { return q.id === bid; }).label; }).join(', '));
  }
  function nextLines(c, id) {
    var out = [], add = function (t, l, x, b) { if (t) out.push({ text: t, label: l, extra: x, belief: b || pillarFor(t) }); };
    if (BM.it[id]) {
      var st = BM.it[id];
      if (id === 'frame') { (st.follow || []).forEach(function (f) { add(f.text, null, null, f.belief); }); add(CD.pick(st.primary, c), 'Frame'); }
      else { add(CD.pick(st.primary, c)); (st.follow || []).forEach(function (f) { add(f.text, null, null, f.belief); }); }
    } else if (id === 'recap') { add(BM.La[0].summary); add(BM.hf); }
    else if (id === 'recommend') { var s = BM.La[0]; add(s.summary); s.beats.forEach(function (b) { add(CD.pick(b.say, c), b.label); }); add(s.mustSay, 'Must say'); add(s.recommendation, 'Recommend'); add(s.tieDown, 'Tie-down'); }
    else if (id === 'fit') { add(BM.La[1].primary); add(BM.La[1].scale); }
    else if (id === 'investment') { add(BM.La[2].primary); (BM.La[2].follow || []).forEach(function (f) { add(f.text, f.label); }); }
    else if (id === 'resolve') { add(BM.mf[0]); add(BM.La[3].primary); }
    if (id === 'investment' || id === 'decision') (BM.ladder ? BM.ladder.rungs : []).forEach(function (r) { add(r.say, 'Ladder ' + r.label, ladderVars()); });
    return out;
  }
  function paceNote(c) {
    if (c.type !== 'first' || c.status !== 'live') return null;
    var min = CD.elapsed(c) / 60000, moneyDone = c.visited.indexOf('money') >= 0 && c.stage !== 'money';
    if (min >= 12 && !moneyDone && c.stage !== 'money') return { key: 'm15', cls: min >= 15 ? 'red' : 'amber', text: 'Minute ' + Math.floor(min) + '. Ask now: "' + BM.it.money.primary + '" Then: "' + BM.it.money.follow[0].text + '"', go: 'money', btn: 'Go to Money' };
    if (min >= 25 && !c.priceShown && c.stage !== 'investment' && c.stage !== 'decision') return { key: 'm30', cls: min >= 30 ? 'red' : 'amber', text: 'Minute ' + Math.floor(min) + '. The price is due by minute 30. Check fit, then say the number.', go: c.visited.indexOf('fit') >= 0 ? 'investment' : 'fit', btn: c.visited.indexOf('fit') >= 0 ? 'Go to Investment' : 'Go to Check Fit' };
    return null;
  }
  function paintPace(el, c) {
    var n = paceNote(c), key = n ? n.key + n.cls : ''; if (el._key === key) return; el._key = key; el.innerHTML = '';
    if (!n) { el.style.display = 'none'; return; } el.style.display = '';
    el.className = 'banner ' + n.cls; el.appendChild(h('div', { text: n.text })); el.appendChild(h('button', { class: 'btn sm', style: 'margin-top:6px', onclick: function () { L.go(c, n.go); } }, n.btn));
  }
  if (!L._paceTimer) L._paceTimer = setInterval(function () { var el = document.getElementById('cd-pace'), c = CD.cur && CD.cur(); if (el && c) paintPace(el, c); }, 15000);
  function sayNext(c, id, next) {
    var lines = nextLines(c, id); c.sayIdx = c.sayIdx || {}; var i = Math.min(c.sayIdx[id] || 0, lines.length);
    var steer = (BM.steer || {})[id], ln = lines[i];
    var kids = [h('div', { class: 'label', text: 'Say next' + (lines.length ? ' · ' + Math.min(i + 1, lines.length) + ' of ' + lines.length : '') })];
    if (ln) kids.push(h('div', { id: 'cd-saynext', style: 'margin-top:6px;font-size:1.15em' }, say(c, String(ln.text).replace(/\s*\u2014\s*/g, ', '), ln.label || null, null, ln.extra)));
    else kids.push(h('div', { id: 'cd-saynext', class: 'muted', style: 'margin-top:6px', text: next ? 'Done with this step.' : 'Last step: log the result below.' }));
    var pil = (ln && ln.belief && c.type === 'first') ? BM.Qt.find(function (q) { return q.id === ln.belief; }) : null, pilOn = pil && c.beliefs && c.beliefs[pil.id];
    if (pil) kids.push(h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'pill-chip' + (pilOn ? ' on' : ''), text: (pilOn ? '✓ ' : '') + 'Pillar: ' + pil.label }), h('span', { class: 'small muted', text: pilOn ? 'heard' : pil.test })));
    if (steer) kids.push(h('div', { id: 'cd-steer', class: 'small', style: 'margin-top:8px' }, h('b', { text: 'Steering: ' }), steer));
    var btns = [];
    if (i > 0) btns.push(h('button', { class: 'btn sm', onclick: function () { c.sayIdx[id] = i - 1; CD.save(c); R(); } }, 'Back a line'));
    var adv = function () { c.sayIdx[id] = i + 1; if (i + 1 >= lines.length && c.type === 'first') finishSet(c, id); CD.save(c); R(); };
    if (ln && pil && !pilOn) btns.push(h('button', { class: 'btn sm good', id: 'cd-heard', title: 'Ticks ' + pil.label + ' and moves to the next line', onclick: function () { tickPillar(c, pil.id); CD.toast('Ticked ' + pil.label); adv(); } }, 'I heard it' + (i + 1 < lines.length ? '. Next line' : '')));
    if (ln) btns.push(h('button', { class: 'btn sm ' + (pil && !pilOn ? '' : 'primary'), id: 'cd-said', onclick: adv }, i + 1 < lines.length ? 'Said it. Next line' : 'Said it'));
    else if (next) btns.push(h('button', { class: 'btn sm primary', onclick: function () { L.go(c, next.id); } }, 'Next: ' + next.title + ' →'));
    kids.push(h('div', { class: 'row', style: 'margin-top:10px' }, btns));
    return h('div', { class: 'card', id: 'cd-next', style: 'margin-bottom:14px;border-color:var(--gold)' }, kids);
  }
  function slideBtn(label, fn) { return h('button', { class: 'btn sm', style: 'border-color:#6b5524;color:var(--gold)', onclick: fn }, label); }

  // ---------- discovery steps ----------
  function discovery(c, id) {
    var st = BM.it[id], k = [];
    if (st.fromApplication) {
      var p = c.prospect, bits = [p.background, p.role, p.thinkingFor ? 'Start: ' + p.thinkingFor : '', p.adSource ? 'Ad: ' + p.adSource : ''].filter(Boolean);
      k.push(h('div', { class: 'small muted', style: 'margin-bottom:10px' }, h('span', { class: 'label', text: 'From the application  ' }), bits.length ? bits.join(' · ') : 'Nothing on file'));
    }
    k.push(say(c, CD.pick(st.primary, c), id === 'frame' ? 'Frame' : 'Ask'));
    if (st.then) k.push(h('div', { style: 'margin-top:10px' }, say(c, st.then, 'Then', 'sm')));
    if (st.follow && st.follow.length) k.push(h('div', { class: 'label', style: 'margin-top:16px', text: st.followLabel || 'Follow up' }), h('div', null, st.follow.map(function (f) { return follow(c, f); })));
    if (st.startingPoint) {
      var y = BM.Yo.find(function (x) { return x.id === c.prospect.startingPoint; });
      if (y) k.push(h('div', { class: 'label', style: 'margin-top:16px', text: 'Then — their assets (' + y.label + ')' }), h('div', { style: 'margin-top:6px' }, say(c, y.ask, null, 'sm')), h('div', { style: 'margin-top:8px' }, say(c, y.then, 'Then', 'sm')));
      else k.push(h('div', { class: 'banner amber', style: 'margin-top:14px' }, 'Pick where they are (on Why Now) to get the assets question for this prospect. ', h('button', { class: 'btn sm', onclick: function () { L.go(c, 'whyNow'); } }, 'Go to Why Now')));
    }
    if (st.readRoom) k.push(readRoom(c));
    if (st.ifVague) k.push(aside(c, st.ifVague));
    (st.asides || []).forEach(function (a) { k.push(aside(c, a)); });
    if (st.deeper) k.push(drop(st.deeperLabel, st.deeper.map(function (f) { return follow(c, f); })));
    if ((c.type === 'first' && !c.priceShown) || id === 'money') k.push(drop(BM.q.earlyPrice.title, earlyPrice(c)));
    k.push(coaching(c, st.more));
    return { goal: st.goal, body: k, fields: (st.notes || []).map(function (n) { return n.id; }) };
  }
  function earlyPrice(c) {
    var q = BM.q;
    return [h('p', { class: 'muted', text: q.earlyPrice.rule }), say(c, q.implementation.earlyAsk, null, 'sm'), h('div', { style: 'margin-top:8px' }, say(c, q.earlyPrice.then, 'Then', 'sm')),
      c.priceAskedEarly ? h('div', { class: 'banner green', style: 'margin-top:10px', text: q.earlyPrice.logged }) :
        h('button', { class: 'btn sm', style: 'margin-top:10px', onclick: function () { c.priceAskedEarly = true; c.priceShown = true; CD.log(c, 'Price asked early — answered once'); CD.save(c); R(); } }, q.earlyPrice.button)];
  }
  function readRoom(c) {
    return h('div', { class: 'card', style: 'margin-top:16px;background:#101720' },
      h('div', { class: 'label', text: "You've heard them talk · where are they now?" }),
      h('div', { class: 'chips', style: 'margin-top:8px' }, BM.Yo.map(function (y) {
        return h('button', { class: 'chip' + (c.prospect.startingPoint === y.id ? ' on' : ''), onclick: function () { c.prospect.startingPoint = y.id; CD.save(c); R(); } }, y.label);
      })),
      h('div', { class: 'label', style: 'margin-top:14px', text: 'Lead with' }),
      h('div', { class: 'chips', style: 'margin-top:8px' }, Object.keys(BM._a).map(function (o) {
        return h('button', { class: 'chip' + (c.order === o ? ' on' : ''), title: BM._a[o].hint, onclick: function () { c.order = o; CD.save(c); R(); } }, BM._a[o].label);
      })),
      h('div', { class: 'small faint', style: 'margin-top:6px', text: BM._a[c.order].hint }));
  }

  // ---------- recap (follow-up calls) ----------
  function recap(c) {
    var prev = c.prevId ? S.calls[c.prevId] : null, k = [];
    if (prev) k.push(h('div', { class: 'card', style: 'background:#101720;margin-bottom:14px' }, h('div', { class: 'label', text: 'Last call · ' + CD.fmtDay(prev.updatedAt) }),
      h('dl', { class: 'kv', style: 'margin:8px 0 0' }, [['Outcome', prev.outcomeLabel || prev.outcome], ['Open objection', prev.objection], ['Agreed next step', prev.followUp.what], ['Owner', prev.followUp.owner]].filter(function (r) { return r[1]; }).map(function (r) { return [h('dt', { text: r[0] }), h('dd', { text: r[1] })]; }))));
    k.push(say(c, BM.La[0].summary, 'Reflect it back'));
    k.push(h('div', { style: 'margin-top:10px' }, say(c, BM.hf, 'Then', 'sm')));
    k.push(drop('Check where they are', ul(BM.Ti.lines, c)));
    return { goal: 'Confirm what they told you last time still stands, then go straight to what is still open.', body: k, fields: ['outcome', 'whyNow', 'problem', 'cost'] };
  }

  // ---------- recommend / fit / investment ----------
  function recommend(c) {
    var s = BM.La[0], k = [], miss = L.missingBeliefs(c);
    if (miss.length) k.push(h('div', { class: 'banner amber', style: 'margin-bottom:14px' },
      h('b', { text: miss.length + ' of 7 beliefs not heard yet: ' + miss.map(function (b) { return b.label; }).join(', ') + '.' }), ' Ask before you recommend.',
      h('div', { style: 'margin-top:8px' }, miss.slice(0, 3).map(function (b) {
        return h('div', { class: 'fu' }, h('div', { class: 'q' }, h('b', { text: b.label + ': ' }), b.ask), h('button', { class: 'btn sm', onclick: function () { L.go(c, b.section); } }, 'Go to step'), heardBtn(c, b.id));
      }))));
    k.push(say(c, s.summary, 'Reflect it back first · not a pitch'));
    k.push(h('div', null, s.summaryFollow.filter(function (f) { return !f.onlyIf || !CD.blankish(CD.vals(c)[f.onlyIf]); }).map(function (f) { return follow(c, f); })));
    s.beats.forEach(function (b) {
      var cue = b.id === 'promise' ? slideBtn('Show slides 2 → 3 → 6', function () { window.bmPitch(); }) : b.id === 'how' ? slideBtn('Slide 3', function () { window.bmShow(3); }) : null;
      k.push(h('div', { class: 'row', style: 'margin-top:16px' }, h('div', { class: 'label', text: b.label }), cue, b.parts ? b.parts.map(function (p) { return h('span', { class: 'badge blue', text: p }); }) : null));
      k.push(h('div', { style: 'margin-top:6px' }, say(c, CD.pick(b.say, c), null, 'sm')));
      if (b.check) k.push(h('div', { class: 'fu' }, h('div', { class: 'q' }, line(c, b.check))));
      if (b.then) k.push(h('div', { class: 'fu' }, h('div', { class: 'q' }, line(c, b.then))));
    });
    k.push(h('div', { class: 'row', style: 'margin-top:16px' }, h('div', { class: 'label', text: 'Must say · who pays for ads' }), slideBtn('Slide 6', function () { window.bmShow(6); })));
    k.push(h('div', { style: 'margin-top:6px' }, say(c, s.mustSay, null, 'sm')));
    k.push(h('div', { style: 'margin-top:14px' }, say(c, s.recommendation, 'Recommend')));
    k.push(h('div', { style: 'margin-top:10px' }, say(c, s.tieDown, 'Tie-down', 'sm')));
    k.push(drop('More tie-downs', ul(s.tieDownMore, c)));
    k.push(drop('If they hesitate', [say(c, s.hesitate, null, 'sm')]));
    if (!c.priceShown) k.push(drop(BM.q.earlyPrice.title, earlyPrice(c)));
    k.push(coaching(c, s.more));
    return { goal: s.goal, body: k, fields: ['outcome', 'whyNow', 'problem', 'cost', 'tried'] };
  }
  function fit(c) {
    var s = BM.La[1], k = [say(c, s.primary, 'Ask'), drop('If they hesitate', [say(c, s.hesitate, null, 'sm')]), h('div', { style: 'margin-top:12px' }, say(c, s.scale, 'Then', 'sm')),
      h('div', { class: 'label', style: 'margin-top:14px', text: 'Their number' }),
      h('div', { class: 'chips', style: 'margin-top:6px' }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return h('button', { class: 'chip' + (c.temp === n ? ' on' : ''), onclick: function () { c.temp = n; CD.save(c); R(); } }, String(n)); })),
      h('p', { class: 'muted small', text: s.scaleRule })];
    if (c.temp && c.temp <= 7) k.push(say(c, s.scaleLow, 'They said ' + c.temp, 'sm'), h('div', { style: 'margin-top:8px' }, say(c, s.scaleHigh, 'Or', 'sm')));
    if (c.temp && c.temp >= 8) k.push(h('div', { class: 'banner green', text: 'An ' + c.temp + ': go to the number.' }));
    k.push(h('div', { class: 'small faint', style: 'margin-top:10px', text: 'Slides 4, 5 and 7 only if they ask.' }));
    if (!c.priceShown) k.push(drop(BM.q.earlyPrice.title, earlyPrice(c)));
    k.push(coaching(c, s.more));
    return { goal: s.goal, body: k, fields: [] };
  }
  function investment(c) {
    var s = BM.La[2], k = [h('div', { class: 'banner amber', style: 'margin-bottom:14px' }, 'Stop sharing your screen before you say the number. ', slideBtn('End share', function () { window.bmEnd(); CD.toast('Slides closed'); })),
      say(c, s.primary, 'Say it once'), h('div', null, s.follow.map(function (f) { return follow(c, f); })),
      h('div', { class: 'banner', style: 'margin-top:12px', text: s.afterPrice }), ladderCard(c),
      drop('Anchor, if you need it', [say(c, s.anchor, null, 'sm')]),
      drop('If they ask about a discount', [h('p', { class: 'muted' }, line(c, P.promo() ? BM.Mo.line : BM.qb)), P.promo() ? h('div', { class: 'dont', text: BM.Mo.splitsLine }) : null]),
      coaching(c, s.more)];
    return { goal: s.goal, body: k, fields: ['money', 'decision'] };
  }

  // ---------- resolve (objections) ----------
  function optBtn(c, o) {
    return h('button', { class: 'chip' + (o.tone ? ' tone-' + o.tone : ''), onclick: function () {
      if (o.set) { if (o.set.certainty !== undefined) c.certainty = Math.max(c.certainty, o.set.certainty); if (o.set.state) c.state = o.set.state; if (o.set.vars) for (var k in o.set.vars) c.vars[k] = o.set.vars[k]; }
      if (o.go) { c.card = o.go; }
      else if (o.action === 'close') { c.decide = o.route === 'deposit' ? 'enroll' : o.route; if (o.route === 'deposit') c.planHint = 'deposit'; S.drawer = null; CD.save(c); L.go(c, 'decision'); return; }
      else if (o.action === 'trial') c.card = '__trial';
      else if (o.action === 'financial') c.card = '__fin';
      CD.save(c); R();
    } }, o.label);
  }
  function branch(c, b) { return b ? h('div', { style: 'margin-top:12px' }, h('div', { class: 'label', text: b.label }), h('div', { class: 'muted small', style: 'margin:4px 0 6px' }, line(c, b.text)), h('div', { class: 'chips' }, (b.options || []).map(function (o) { return optBtn(c, o); }))) : null; }
  function cardView(c, id) {
    var back = h('button', { class: 'btn sm ghost', onclick: function () { c.card = ''; CD.save(c); R(); } }, '← All concerns');
    if (id === '__trial') { var T = BM.Ti; return [back, h('h3', { style: 'margin:10px 0', text: 'Check in' }), ul(T.lines, c), h('div', { class: 'banner green', style: 'margin-top:10px' }, h('b', { text: T.yesBanner + ' ' }), T.yesLine), h('div', { style: 'margin-top:8px' }, say(c, T.notYetLine, 'If not yet', 'sm')), h('p', { class: 'muted small', text: T.noLine })]; }
    if (id === '__fin') return [back].concat(finUI(c));
    var k = BM.cards[id]; if (!k) return [back, h('p', { text: 'Not found.' })];
    var out = [back, h('h3', { style: 'margin:10px 0 2px', text: k.label }), k.quote ? h('div', { class: 'muted', text: '“' + k.quote + '”' }) : null, k.means ? h('p', { class: 'small muted', text: k.means }) : null];
    if (k.clarifyFirst) out.push(say(c, typeof k.clarifyFirst === 'string' ? k.clarifyFirst : (k.clarifyFirst.text || ''), 'Clarify first', 'sm'));
    if (k.say) out.push(say(c, k.say, 'Say'));
    if (k.sayAlt) out.push(h('div', { style: 'margin-top:8px' }, say(c, k.sayAlt.text, k.sayAlt.label, 'sm')));
    if (k.sayMore) out.push(drop('More lines', (Array.isArray(k.sayMore) ? k.sayMore : [k.sayMore]).map(function (x) { return say(c, typeof x === 'string' ? x : x.text, typeof x === 'string' ? null : x.label, 'sm'); })));
    if (k.widget === 'event') out.push(h('div', { style: 'margin-top:10px' }, h('label', { class: 'label', text: 'The event' }), h('input', { value: c.vars.event || '', placeholder: 'e.g. the move, the trip', oninput: function (e) { c.vars.event = e.target.value; CD.save(c); L.refresh(); } })));
    (k.plays || []).forEach(function (p) { out.push(h('div', { style: 'margin-top:10px' }, say(c, p.text, p.label, 'sm'), p.dont ? h('div', { class: 'dont' }, line(c, p.dont)) : null)); });
    if (k.listen) out.push(h('div', { class: 'label', style: 'margin-top:12px', text: 'Listen for' }), h('div', { class: 'chips', style: 'margin-top:6px' }, k.listen.map(function (t) { return h('span', { class: 'badge', text: t }); })));
    out.push(branch(c, k.ifYes), branch(c, k.ifHesitate));
    if (k.route) out.push(h('div', { class: 'banner ' + (k.route.state === 'green' ? 'green' : k.route.state === 'red' ? 'red' : 'amber'), style: 'margin-top:12px', text: k.route.text }));
    if (k.warn) out.push(h('p', { class: 'small muted', text: k.warn }));
    if (k.dont) out.push(h('div', { class: 'dont', text: k.dont }));
    return out;
  }
  // Financial logistics worksheet. Same arithmetic as V4 (Vf / Mv). The figures live in memory only:
  // they are never written to this device or to the shared store.
  CD.fin = CD.fin || {};
  function num(v) { var s = String(v === undefined || v === null ? '' : v).replace(/[^0-9.\-]/g, ''); if (s === '') return NaN; var n = Number(s); return isFinite(n) ? n : NaN; }
  function finVerdict(f) {
    var safe = num(f.availableSafe);
    if (!isFinite(safe)) {
      var have = [num(f.cash), num(f.businessCash)].filter(isFinite); if (!have.length) return null;
      var owe = [num(f.essentialMonthly), num(f.payrollDue), num(f.taxesDue)].filter(isFinite);
      safe = have.reduce(function (a, b) { return a + b; }, 0) - owe.reduce(function (a, b) { return a + b; }, 0);
    }
    var pif = P.get('pif-9.8k').total, split = P.get('2pay-5.3k').installments[0].amount;
    return { verdict: safe >= pif ? 'pif' : safe >= split ? 'split' : 'red', safe: safe };
  }
  function finUI(c) {
    var u = BM.un, f = CD.fin[c.id] = CD.fin[c.id] || { complete: null }, box = h('div', { style: 'margin-top:12px' });
    function paintVerdict() {
      box.innerHTML = ''; var v = finVerdict(f); if (!v) return;
      if (v.verdict !== 'red') box.appendChild(h('div', { class: 'row', style: 'margin-bottom:8px' }, h('div', { style: 'flex:1;min-width:200px', text: u.completeness }),
        h('button', { class: 'chip' + (f.complete === true ? ' on' : ''), onclick: function () { f.complete = true; paintVerdict(); } }, 'Yes'), h('button', { class: 'chip' + (f.complete === false ? ' on' : ''), onclick: function () { f.complete = false; paintVerdict(); } }, 'Not sure')));
      var key = v.verdict === 'red' ? 'red' : f.complete === true ? v.verdict : f.complete === false ? 'incomplete' : null; if (!key) return;
      var vd = u.verdicts[key];
      box.appendChild(h('div', { class: 'banner ' + (key === 'red' ? 'red' : key === 'pif' ? 'green' : 'amber') }, h('b', { text: vd.title }), h('div', { text: vd.sub }), h('div', { class: 'small', style: 'margin-top:4px', text: 'Available without harming essentials: ' + CD.money(v.safe) })));
    }
    paintVerdict();
    return [h('h3', { style: 'margin:10px 0 2px', text: 'Financial logistics' }), c.certainty < 2 ? h('div', { class: 'banner amber', style: 'margin-bottom:8px', text: 'Certainty has not been confirmed twice yet. Confirm it before any figures.' }) : null,
      say(c, u.opener, 'Say this next', 'sm'), h('div', { class: 'banner red', style: 'margin-top:10px', text: u.warning }),
      h('div', { class: 'grid g2', style: 'margin-top:12px' }, u.fields.map(function (d) {
        return h('div', { style: d.wide ? 'grid-column:1/-1' : '' }, h('label', { class: 'label', style: d.strong ? 'color:var(--text)' : '', text: d.label }), h('input', { value: f[d.id] || '', inputmode: d.wide ? 'text' : 'decimal', placeholder: d.wide ? '' : '$', oninput: function (e) { f[d.id] = e.target.value; paintVerdict(); } }));
      })),
      box, h('p', { class: 'small muted', text: u.creditNote }), h('p', { class: 'small faint', text: 'These figures are never saved. They clear when you leave or reload the desk.' }),
      Object.keys(u.routes).map(function (r) { var x = u.routes[r]; return h('div', { style: 'margin-top:10px' }, h('div', { class: 'label', text: x.label }), x.check ? h('div', { class: 'fu' }, h('div', { class: 'q' }, line(c, x.check))) : null, h('div', { style: 'margin-top:4px' }, say(c, x.say, null, 'sm'))); })];
  }
  function reopenUI(c) {
    var q = BM.q.reopen, by = h('input', { placeholder: q.byLabel }), why = h('input', { placeholder: q.reasonPlaceholder });
    return drop(q.title, [h('p', { class: 'small muted', text: q.note }), h('label', { class: 'label', text: q.byLabel }), by, h('label', { class: 'label', style: 'display:block;margin-top:8px', text: q.reasonLabel }), why,
      h('button', { class: 'btn danger', style: 'margin-top:10px', onclick: function () {
        var b = by.value.trim(), r = why.value.trim(); if (b.length < 2 || r.length < 4) return CD.toast('Enter your name and the reason');
        c.audit = (c.audit || []).concat([{ t: new Date().toISOString(), type: 'reopen', by: b, reason: r, previous: { enrolled: c.enrolled, outcome: c.outcome, outcomeLabel: c.outcomeLabel } }]);
        c.enrolled = null; c.outcome = ''; c.outcomeLabel = ''; c.ack = {}; c.amountMatches = false; c.paymentRef = ''; c.reviewed = false; c.status = 'live'; c.decide = 'enroll';
        CD.log(c, 'Enrollment reopened by ' + b + ': ' + r); CD.save(c); R();
      } }, q.button)]);
  }
  function searchCards(text) {
    var t = String(text || '').toLowerCase(); if (t.length < 3) return [];
    return Object.keys(BM.cards).map(function (id) { var k = BM.cards[id], sc = 0; (k.patterns || []).forEach(function (p) { if (t.indexOf(p[0]) >= 0) sc += p[1]; }); return { id: id, sc: sc }; })
      .filter(function (x) { return x.sc > 0; }).sort(function (a, b) { return b.sc - a.sc; }).slice(0, 3);
  }
  L.resolveUI = function (c) {
    var s = BM.La[3];
    if (c.card) return cardView(c, c.card);
    var res = h('div', { class: 'chips', style: 'margin-top:8px' });
    var k = [say(c, BM.mf[0], 'First, acknowledge', 'sm'), h('div', { style: 'margin-top:8px' }, say(c, s.primary, 'Then ask')),
      h('input', { placeholder: 'Type what they said to find the right response', style: 'margin-top:12px', oninput: function (e) {
        var v = e.target.value, m = searchCards(v); res.innerHTML = '';
        m.forEach(function (x) { res.appendChild(h('button', { class: 'chip', onclick: function () { c.card = x.id; c.objection = c.objection || BM.cards[x.id].label; CD.save(c); R(); } }, BM.cards[x.id].label)); });
        if (!m.length && v.length > 5) { var vg = BM.Ib.find(function (g) { return g.patterns.some(function (p) { return v.toLowerCase().indexOf(p) >= 0; }); }); res.appendChild(h('span', { class: 'muted small', text: 'Ask: “' + (vg ? vg.question : BM.ff) + '”' })); }
      } }), res,
      h('div', { class: 'chips', style: 'margin-top:14px' }, BM.wf.map(function (b) { return h('button', { class: 'chip' + (c.bucket === b.id ? ' on' : ''), title: b.hint, onclick: function () { c.bucket = c.bucket === b.id ? '' : b.id; CD.save(c); R(); } }, b.label); }))];
    var b = BM.wf.find(function (x) { return x.id === c.bucket; });
    if (b) k.push(h('div', { class: 'card', style: 'margin-top:10px;background:#101720' }, h('div', { class: 'small faint', text: b.hint }), h('div', { style: 'margin-top:8px' }, say(c, b.say, 'Say', 'sm')),
      h('div', { style: 'margin-top:8px' }, b.listen.map(function (t) { return h('div', { class: 'small muted', text: '• ' + t }); })),
      h('div', { class: 'chips', style: 'margin-top:10px' }, b.cards.map(function (x) { return h('button', { class: 'chip', onclick: function () { if (x.set && x.set.vars) for (var v in x.set.vars) c.vars[v] = x.set.vars[v]; c.card = x.card; c.objection = c.objection || x.label; CD.save(c); R(); } }, x.label); })),
      b.then ? h('div', { style: 'margin-top:10px' }, say(c, b.then, 'Then', 'sm')) : null, b.dont ? h('div', { class: 'dont', text: b.dont }) : null));
    k.push(drop('Isolate it', [say(c, s.isolate, null, 'sm'), ul(s.isolateMore, c)]));
    k.push(drop("That's exactly why", [say(c, s.exactlyWhy, null, 'sm')]));
    k.push(h('div', { style: 'margin-top:12px' }, say(c, s.resolved, 'When it is handled', 'sm')));
    return k;
  };

  // ---------- decide ----------
  function tick(label, on, fn, extra) { return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!on, onchange: function (e) { fn(e.target.checked); } }), h('div', null, label, extra || null)); }
  function enrollUI(c) {
    var q = BM.q, k = [], gates = P.gates(c), c1 = BM.cards.certain1, c2 = BM.cards.certain2;
    if (c.enrolled) {
      var ep = P.withPromo(P.get(c.enrolled.planId), c.enrolled.promo);
      return [h('div', { class: 'banner green' }, h('b', { text: P.outcomeLabel(ep) }), ' · logged by ' + c.enrolled.by + ' · ' + CD.fmtWhen(c.enrolled.at)), h('p', { class: 'small muted' }, line(c, q.reopen.locked)), reopenUI(c), h('p', { class: 'small muted', text: q.enroll.highLevel }), drop('After payment checklist', q.enroll.checklist.map(function (t) { return h('div', { class: 'small', text: '• ' + t }); }))];
    }
    k.push(ladderCard(c));
    k.push(h('div', { style: 'margin-top:12px' }, say(c, q.enroll.say, null, 'sm')));
    k.push(drop('Before any payment plan: certainty and money', [
      tick(line(c, c1.say), c.certainty >= 1, function (v) { c.certainty = v ? Math.max(c.certainty, 1) : 0; CD.save(c); R(); }, h('div', { class: 'small faint', text: c1.warn || '' })),
      tick(line(c, (c2 && c2.say) || q.certaintyGate.split[0]), c.certainty >= 2, function (v) { c.certainty = v ? 2 : Math.min(c.certainty, 1); CD.save(c); R(); }),
      tick(q.certaintyGate.split[1], c.moneyOnly, function (v) { c.moneyOnly = v; CD.save(c); R(); })
    ], c.certainty > 0 || c.moneyOnly));
    BM.sn.slice().sort(function (a, b) { return a.priority - b.priority; }).forEach(function (p0) {
      var g = gates[p0.id], sel = c.planId === p0.id, p = P.withPromo(p0, sel && c.promo), meta = BM.pl[p0.id] || {}, pv = P.vars(p);
      var kids = [h('div', { class: 'row' }, h('b', { text: p0.name }), h('span', { class: 'badge', text: p0.classification }), h('span', { class: 'spacer' }), h('b', { text: CD.money(p.total) })),
        h('div', { class: 'small muted', text: P.schedule(p).join(' · ') }), h('div', { class: 'small faint', text: BM.Wb[p0.group] || '' })];
      if (g.locked) kids.push(h('div', { class: 'small', style: 'color:var(--amber);margin-top:6px' }, 'Not yet: ' + g.reasons.join('; ') + '.'));
      if (p0.id === 'deposit-1k-open') kids.push(h('div', { style: 'margin-top:8px' }, h('label', { class: 'label', text: 'Date for the rest (set it on the call)' }), h('input', { id: 'cd-balance-date', type: 'date', value: c.gates.balanceDate || '', style: 'width:180px;margin-top:4px', onchange: function (e) { c.gates.balanceDate = e.target.value; CD.log(c, 'Date for the rest set: ' + e.target.value); CD.save(c); R(); } })));
      if (p0.id === 'deposit-1-4.3-5.8') kids.push(drop('Deposit checks (Errol only)', [h('p', { class: 'small muted', text: meta.exception }),
        tick(q.deposit.gate[0], c.depositGate[0] === true, function (v) { c.depositGate[0] = v; CD.save(c); R(); }), tick(q.deposit.gate[1], c.depositGate[1] === true, function (v) { c.depositGate[1] = v; CD.save(c); R(); }),
        h('label', { class: 'label', text: 'Activation event or date' }), h('input', { value: c.gates.activationEvent || '', placeholder: 'e.g. bonus lands Dec 15', onchange: function (e) { c.gates.activationEvent = e.target.value; CD.save(c); R(); } }),
        h('div', { class: 'dont', text: q.deposit.lockedLine }), h('div', { class: 'dont', text: q.deposit.refundWarn })], c.depositGate[0] === true || c.depositGate[1] === true || !!c.gates.activationEvent));
      if (sel) {
        kids.push(h('div', { style: 'margin-top:10px' }, say(c, meta.say || '', 'Say', 'sm', pv)));
        if (meta.confirm) kids.push(h('div', { style: 'margin-top:8px' }, say(c, meta.confirm, 'Confirm', 'sm', pv)));
        if (meta.notReduced) kids.push(h('p', { class: 'small muted' }, line(c, meta.notReduced, pv)));
        if (meta.exception && p0.id !== 'deposit-1-4.3-5.8') kids.push(h('p', { class: 'small muted', text: meta.exception }));
        if (p0.collection) kids.push(h('p', { class: 'small muted', text: p0.collection }));
        if (meta.gate) kids.push(h('div', { class: 'label', style: 'margin-top:8px', text: meta.gateLabel || 'Before going lower' }), tick(line(c, meta.gate.text, pv), c.gates[meta.gate.key] === true, function (v) { c.gates[meta.gate.key] = v; CD.save(c); R(); }));
        if (meta.next) kids.push(h('div', { class: 'small faint' }, line(c, meta.next, pv)));
      }
      kids.push(h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn sm' + (sel ? ' on' : ''), disabled: g.locked, onclick: function () { c.planId = sel ? '' : p0.id; c.ack = {}; c.promo = false; c.amountMatches = false; CD.save(c); R(); } }, sel ? 'Selected' : 'Select this plan')));
      k.push(h('div', { class: 'plan' + (sel ? ' sel' : '') + (g.locked ? ' locked' : '') }, kids));
    });
    var p0 = P.get(c.planId); if (!p0) return k;
    var promoOk = P.promo() && BM.Mo.plans.indexOf(p0.id) >= 0, p = P.withPromo(p0, c.promo), pv = P.vars(p), prot = P.protection(p);
    if (promoOk) k.push(h('div', { class: 'card', style: 'margin-top:12px' }, tick(q.enroll.promoToggle, c.promo, function (v) { c.promo = v; c.ack = {}; c.amountMatches = false; CD.save(c); R(); }, h('div', { class: 'small faint', text: q.enroll.promoNote }))));
    k.push(h('div', { class: 'card', style: 'margin-top:12px' }, h('h3', { text: q.enroll.ack.title }), h('div', { class: 'small muted', style: 'margin:4px 0 8px', text: BM.Wt.labels[prot] + ' ' + BM.Wt.labels.fee }),
      q.enroll.ack.items.map(function (it) { var txt = typeof it.say === 'string' ? it.say : it.say[prot]; return tick(h('b', { text: it.label }), c.ack[it.key], function (v) { c.ack[it.key] = v; CD.save(c); R(); }, h('div', { style: 'margin-top:4px' }, line(c, txt, pv))); }),
      h('div', { class: 'dont', text: q.enroll.ack.warn })));
    var missing = q.enroll.ack.items.filter(function (it) { return !c.ack[it.key]; }).map(function (it) { return it.label; });
    if (!String(c.closer || '').trim()) missing.push('closer name');
    var adOk = c.w.adSpend === 'Yes' || !!String(c.vars.adSpendPlan || '').trim();
    if (!adOk) missing.push('ad spend readiness');
    var linkCard = h('div', { class: 'card', style: 'margin-top:12px' });
    if (!String(c.closer || '').trim()) linkCard.appendChild(h('div', null, h('label', { class: 'label', text: q.closer.label }), h('input', { value: c.closer || '', placeholder: q.closer.placeholder, onchange: function (e) { c.closer = e.target.value.trim(); CD.setCloser(c.closer); CD.save(c); R(); } }), h('div', { class: 'small faint', text: q.closer.why })));
    if (c.w.adSpend !== 'Yes') linkCard.appendChild(wFieldPublic(c, 'adSpend'));
    if (c.w.adSpend && c.w.adSpend !== 'Yes') linkCard.appendChild(h('div', { style: 'margin-top:8px' }, h('div', { class: 'banner amber', text: 'Ad spend readiness is "' + c.w.adSpend + '", which blocks enrollment. ' + BM.it.money.more.dont[1] }), h('label', { class: 'label', style: 'display:block;margin-top:8px', text: 'Override: alternate acquisition plan (logged)' }), h('input', { value: c.vars.adSpendPlan || '', placeholder: 'Only if they will get clients another way. Say how.', onchange: function (e) { c.vars.adSpendPlan = e.target.value; CD.log(c, 'Ad spend override: ' + e.target.value); CD.save(c); R(); } })));
    if (missing.length) linkCard.appendChild(h('div', { class: 'banner amber', style: 'margin-top:8px', text: q.enroll.linkGated + ' ' + missing.join(', ') + '.' }));
    else {
      linkCard.appendChild(h('div', { class: 'label', text: 'Payment link' }));
      linkCard.appendChild(h('div', { class: 'row', style: 'margin-top:6px' }, h('a', { class: 'btn primary', href: p0.checkout.url, target: '_blank', rel: 'noopener' }, 'Open: ' + p0.checkout.label), h('button', { class: 'btn', onclick: function () { CD.copy(p0.checkout.url); } }, 'Copy link')));
      if (c.promo) linkCard.appendChild(h('div', { class: 'banner amber', style: 'margin-top:8px' }, line(c, q.enroll.promoCheckout, { PROMO_TOTAL: CD.money(p.total) })));
      linkCard.appendChild(h('p', { class: 'small muted' }, line(c, q.retired)));
      if (p0.type === 'deposit') linkCard.appendChild(h('div', { class: 'banner amber', text: q.enroll.reservation }));
      var warn = h('div', { class: 'small', style: 'color:var(--red)' });
      linkCard.appendChild(h('label', { class: 'label', style: 'display:block;margin-top:12px', text: q.paymentRef.label }));
      linkCard.appendChild(h('input', { value: c.paymentRef || '', placeholder: q.paymentRef.placeholder, oninput: function (e) {
        var v = e.target.value; if (/(?:\d[ -]?){13,19}/.test(v)) { e.target.value = ''; c.paymentRef = ''; warn.textContent = q.paymentRef.refused; } else { c.paymentRef = v; warn.textContent = ''; } CD.save(c);
      } }));
      linkCard.appendChild(warn); linkCard.appendChild(h('div', { class: 'small faint', text: q.paymentRef.help }));
      linkCard.appendChild(tick(line(c, q.paymentRef.amountLabel, pv), c.amountMatches, function (v) { c.amountMatches = v; CD.save(c); R(); }, h('div', { class: 'small faint' }, line(c, q.paymentRef.amountStop, pv))));
      linkCard.appendChild(h('p', { class: 'small faint', text: q.paymentRef.status }));
      linkCard.appendChild(h('button', { class: 'btn primary big', onclick: function () {
        if (!String(c.paymentRef || '').trim()) return CD.toast('Enter the payment reference from the receipt');
        if (!c.amountMatches) return CD.toast('Confirm the receipt shows the amount due today');
        c.enrolled = { planId: p0.id, promo: !!c.promo, by: c.closer, at: new Date().toISOString(), total: p.total, due: P.firstPay(p), protection: prot, ref: c.paymentRef, balanceDate: p0.id === 'deposit-1k-open' ? (c.gates.balanceDate || '') : undefined };
        c.outcome = p0.type === 'deposit' ? 'Reserved with deposit' : 'Enrolled'; c.outcomeLabel = P.outcomeLabel(p0); CD.log(c, c.outcomeLabel + ' logged by ' + c.closer); CD.save(c); CD.endCall(c);
      } }, p0.type === 'deposit' ? 'Log the reservation' : 'Log the enrollment'));
    }
    k.push(linkCard);
    return k;
  }
  function wFieldPublic(c, id) { return wField(c, id); }
  function followUI(c) {
    var q = BM.q.followup, vague = q.vague.filter(function (w) { return String(c.followUp.what || '').toLowerCase().indexOf(w) >= 0; });
    return [say(c, q.trial, 'First', 'sm'), h('div', { style: 'margin-top:10px' }, say(c, q.say, 'Say')),
      h('div', { class: 'grid g2', style: 'margin-top:12px' },
        h('div', null, h('label', { class: 'label', text: 'What has to happen first' }), h('input', { value: c.followUp.what || '', placeholder: 'e.g. you speak with your spouse tonight', oninput: function (e) { c.followUp.what = e.target.value; CD.save(c); L.refresh(); } })),
        h('div', null, h('label', { class: 'label', text: 'Decision call: day and time' }), h('input', { type: 'datetime-local', value: c.followUp.date || '', oninput: function (e) { c.followUp.date = e.target.value; CD.save(c); L.refresh(); } }))),
      vague.length ? h('div', { class: 'banner amber', style: 'margin-top:8px' }, 'Too vague (“' + vague[0] + '”). Not: “' + q.bad + '” Instead: “' + q.good + '”') : null,
      h('div', { style: 'margin-top:10px' }, say(c, c.priceShown ? q.frame : q.frameNoPrice, 'Frame the next call', 'sm')),
      h('button', { class: 'btn primary big', style: 'margin-top:14px', onclick: function () {
        if (!(c.followUp.what && c.followUp.date)) return CD.toast('Write what happens first and pick the day and time');
        var vg = q.vague.filter(function (w) { return String(c.followUp.what).toLowerCase().indexOf(w) >= 0; });
        if (vg.length) return CD.toast('Too vague ("' + vg[0] + '"). Name the specific step.');
        c.outcome = 'Follow-up required'; CD.save(c); CD.endCall(c);
      } }, 'Set the follow-up and wrap up')];
  }
  function notFitUI(c) {
    var q = BM.q.notfit;
    return [say(c, q.say, 'Say'), h('div', { class: 'label', style: 'margin-top:12px', text: 'Reason' }), h('div', { class: 'chips', style: 'margin-top:6px' }, q.reasons.map(function (r) { return h('button', { class: 'chip' + (c.notFitReason === r ? ' on' : ''), onclick: function () { c.notFitReason = r; CD.save(c); R(); } }, r); })),
      h('button', { class: 'btn primary big', style: 'margin-top:14px', disabled: !c.notFitReason, onclick: function () { c.outcome = c.notFitReason === 'Clear no' ? 'Not moving forward' : 'Not a fit'; CD.save(c); CD.endCall(c); } }, 'Log it and wrap up')];
  }
  L.decideUI = function (c) {
    var q = BM.q, tabs = [['enroll', c.type === 'payment' ? 'Take the payment' : 'They are in'], ['followup', 'Needs a follow-up'], ['notfit', 'Not moving forward']];
    var k = [h('div', { class: 'chips' }, tabs.map(function (t) { return h('button', { class: 'chip' + (c.decide === t[0] ? ' on' : ''), onclick: function () { c.decide = t[0]; CD.save(c); R(); } }, t[1]); }))];
    if (!c.decide) k.push(h('p', { class: 'muted small', text: 'Follow-up: ' + q.menu.followup + ' Not moving forward: ' + q.menu.notfit }), h('div', { class: 'small faint', text: 'Slide 8, then end the share, before you take a payment.' }));
    k.push(h('div', { style: 'margin-top:14px' }, c.decide === 'enroll' ? enrollUI(c) : c.decide === 'followup' ? followUI(c) : c.decide === 'notfit' ? notFitUI(c) : null));
    return k;
  };

  // ---------- drawers ----------
  function drawer(title, body) {
    return [h('div', { class: 'scrim', onclick: function () { S.drawer = null; R(); } }), h('aside', { class: 'drawer' }, h('div', { class: 'hd' }, h('h2', { text: title }), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: function () { S.drawer = null; R(); } }, 'Close')), h('div', { class: 'bd' }, body))];
  }
  L.drawer = function (c) {
    var d = S.drawer; if (!d) return null;
    if (d === 'prospect') return drawer(c.prospect.name || 'Prospect', CD.briefBody(c));
    if (d === 'objections') return drawer('Objections', L.resolveUI(c));
    if (d === 'slides') {
      var rec = { recommend: [2, 3, 6], fit: [4, 5, 7], decision: [8] }[c.stage] || [];
      return drawer('Slides', [h('p', { class: 'muted small', text: 'Slides open in their own window. Share that window only; this desk stays private.' }),
        h('div', { class: 'row', style: 'margin-bottom:12px' }, h('button', { class: 'btn primary', onclick: function () { window.bmPitch(); } }, 'Start the pitch (2 → 3 → 6)'), h('button', { class: 'btn danger', onclick: function () { window.bmEnd(); CD.toast('Slides closed'); } }, 'End share')),
        h('div', { class: 'slides' }, SLIDES.map(function (t, i) { return h('button', { class: rec.indexOf(i + 1) >= 0 ? 'rec' : '', onclick: function () { window.bmShow(i + 1); } }, h('div', { class: 'label', text: 'Slide ' + (i + 1) + (rec.indexOf(i + 1) >= 0 ? ' · fits this step' : '') }), t); }))]);
    }
    if (d === 'pricing') {
      var q = BM.q.implementation, body = [];
      if (!c.priceShown) body.push(h('div', { class: 'banner amber', style: 'margin-bottom:12px', text: 'You have not given the number yet. It belongs on the Investment step. If they ask directly, answer once, plainly.' }), drop(BM.q.earlyPrice.title, earlyPrice(c), true));
      body.push(h('div', { class: 'label', style: 'margin-top:12px', text: 'Approved plans' }), BM.sn.map(function (p) { return h('div', { class: 'plan' }, h('div', { class: 'row' }, h('b', { text: p.short }), h('span', { class: 'spacer' }), h('b', { text: CD.money(p.total) })), h('div', { class: 'small muted', text: P.schedule(p).join(' · ') }), h('div', { class: 'small faint', text: BM.Wb[p.group] || '' })); }),
        h('div', { class: 'label', style: 'margin-top:14px', text: 'Facts' }), ul(q.facts, c), h('div', { class: 'label', style: 'margin-top:10px', text: 'Never say' }), q.neverSay.map(function (t) { return h('div', { class: 'dont' }, line(c, t)); }));
      return drawer('Pricing', body);
    }
    if (d === 'recording') {
      var sc = c.recording.score;
      return drawer('Recording', [CD.recBox(c), sc ? h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'label', text: 'One thing for your next call' }), h('span', { class: 'spacer' }), h('b', { text: sc.total + ' / 100' })), h('p', { style: 'margin:8px 0 0', text: sc.note || '' }), h('div', { class: 'small faint', style: 'margin-top:6px', text: CD.scoreBasis(sc) })) : null,
        h('p', { class: 'small faint', style: 'margin-top:10px', text: 'This is the same box as on the wrap-up screen. Anything you keep here is already saved to the call.' })]);
    }
    if (d === 'lost') {
      var x = BM.xf;
      return drawer("I'm lost", [say(c, x.reset, 'Say this first'), x.paths.map(function (p) {
        return h('div', { class: 'card', style: 'margin-top:12px' }, h('h3', { text: p.label }), h('div', { class: 'small muted', text: p.when }), h('div', { style: 'margin-top:8px' }, say(c, p.say, null, 'sm')), h('div', { class: 'small', style: 'margin-top:6px' }, line(c, p.then)),
          h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: function () { S.drawer = null; var t = p.go.step || p.go.section; if (c.type !== 'first' && !L.stages(c).some(function (s) { return s.id === t; })) t = 'resolve'; L.go(c, t); } }, 'Take me there'));
      })]);
    }
    return null;
  };

  // ---------- the screen ----------
  L.render = function (c) {
    var stages = L.stages(c);
    if (!stages.some(function (s) { return s.id === c.stage; })) { c.stage = stages[0].id; if (c.visited.indexOf(c.stage) < 0) c.visited.push(c.stage); }
    var idx = stages.findIndex(function (s) { return s.id === c.stage; }), cur = stages[idx], view;
    if (cur.kind === 'disc') view = discovery(c, cur.id);
    else if (cur.id === 'recap') view = recap(c);
    else if (cur.id === 'recommend') view = recommend(c);
    else if (cur.id === 'fit') view = fit(c);
    else if (cur.id === 'investment') view = investment(c);
    else if (cur.id === 'resolve') view = { goal: BM.La[3].goal, body: L.resolveUI(c), fields: ['decision', 'leverage'] };
    else view = { goal: BM.La[4].goal, body: L.decideUI(c), fields: [] };
    var seenClose = false;
    var rail = h('nav', { class: 'rail' }, stages.map(function (s, i) {
      var sep = null; if (s.kind === 'close' && !seenClose && c.type === 'first') { seenClose = true; sep = h('div', { class: 'sep', text: 'Recommend + close' }); }
      return [sep, h('button', { class: (s.id === c.stage ? 'on' : c.visited.indexOf(s.id) >= 0 ? 'done' : '') + (c.setDone && c.setDone[s.id] ? ' set' : ''), onclick: function () { L.go(c, s.id); } }, h('span', { class: 'num', text: c.setDone && c.setDone[s.id] ? '✓' : String(i + 1) }), s.title, c.type === 'first' && (s.id === 'money' || s.id === 'investment') ? h('span', { class: 'badge', style: 'margin-left:6px', text: s.id === 'money' ? 'by min 15' : 'by min 30' }) : null)];
    }));
    var prev = stages[idx - 1], next = stages[idx + 1];
    var needPick = next && c.type === 'first' && cur.id === 'whyNow' && !c.prospect.startingPoint;
    var pace = h('div', { id: 'cd-pace', style: 'display:none;margin-bottom:12px' }); paintPace(pace, c);
    var main = h('main', null, pace, sayNext(c, cur.id, next), h('div', { class: 'card' }, h('div', { class: 'label', text: 'Step ' + (idx + 1) + ' of ' + stages.length + ' · ' + cur.title }), h('div', { class: 'objective', text: view.goal }), view.body));
    var hd = CD.parseHandoff(c.handoff), hints = { whyNow: hd['Why now'], outcome: hd['Goals'], problem: hd['Primary obstacle'], decision: hd['Decision-makers'] };
    var side = h('aside', { class: 'side' },
      c.practice && CD.practicePanel ? CD.practicePanel(c) : null, // v6.2.0
      c.type === 'first' && CD.pillarsCard ? CD.pillarsCard(c) : CD.listenCard ? CD.listenCard(c) : null, // v6.0.0: every call type can listen
      h('div', { class: 'card' }, h('div', { class: 'label', text: 'Notes' }), h('textarea', { style: 'margin-top:6px;min-height:150px', placeholder: 'Anything they say. One box for the whole call.', value: c.notes || '', oninput: function (e) { c.notes = e.target.value; CD.save(c); } })),
      view.fields.length ? h('div', { class: 'card' }, h('div', { class: 'label', text: 'Their words' }), h('div', { class: 'small faint', text: 'These fill your recap and the lines you hand back.' }), view.fields.map(function (id) { return wField(c, id, hints[id] && !CD.blankish(hints[id]) ? 'Setter heard: ' + hints[id] : ''); })) : null);
    var tool = function (id, label) { return h('button', { class: 'btn' + (S.drawer === id ? ' on' : ''), onclick: function () { S.drawer = S.drawer === id ? null : id; R(); } }, label); };
    var bar = h('div', { class: 'toolbar' }, tool('prospect', 'Prospect'), tool('objections', 'Objections'), tool('slides', 'Slides'), tool('pricing', 'Pricing'), tool('lost', "I'm lost"), c.practice ? null : tool('recording', 'Recording'), h('span', { class: 'spacer' }),
      prev ? h('button', { class: 'btn', onclick: function () { L.go(c, prev.id); } }, '← Back') : null,
      next ? h('button', { class: 'btn primary', disabled: needPick, title: needPick ? 'Pick where they are first' : '', onclick: function () { L.go(c, next.id); } }, 'Next: ' + next.title + ' →') : null,
      h('button', { class: 'btn danger', onclick: function () { CD.endCall(c); } }, 'End call'));
    return [h('div', { class: 'live' }, rail, main, side), bar, L.drawer(c)];
  };
})();
