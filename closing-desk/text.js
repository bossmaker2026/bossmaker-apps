/* Closing Desk 6.1.0: Send text from the desk.
   The words go to the prospect through HighLevel: iMessage (Sendblue) first, and a text message from the
   Boss Maker number (347) 801-0920 when iMessage can't reach them. Every text lands in the contact's HighLevel
   conversation. The server (/api/text/:contactId) checks Do Not Disturb, STOP and the 8 AM to 9 PM window
   before anything goes; the panel shows the same checks first. */
(function () {
  'use strict';
  var CD = window.CD, h = CD.h;
  var MAX = 480, BOSS_NUMBER = '(347) 801-0920';

  function close() { var m = document.getElementById('cd-text-modal'); if (m) m.remove(); document.removeEventListener('keydown', onKey); }
  function onKey(e) { if (e.key === 'Escape') close(); }
  function when(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }

  // CD.openText({ contactId, name, phone, text, onSent })
  CD.openText = function (o) {
    if (!o || !o.contactId) { CD.toast('This call is not linked to a HighLevel contact, so it can\'t text from here.'); return; }
    close();
    var state = { busy: false, plan: null, err: '' };
    var ta = h('textarea', { class: 'tx-in', rows: 4, placeholder: 'Write the text. Short, friendly, one question at the end.' });
    ta.value = o.text || '';
    var count = h('span', { class: 'small muted' });
    var checks = h('div', { class: 'tx-checks' }, h('div', { class: 'tx-spin small muted' }, h('span', { class: 'tx-dot' }), h('span', { class: 'tx-dot' }), h('span', { class: 'tx-dot' }), ' Checking HighLevel: opt-out, Do Not Disturb, their local time'));
    var thread = h('div', { class: 'tx-thread' });
    var stage = h('div', { class: 'tx-stage' });
    var send = h('button', { class: 'btn primary', disabled: true }, 'Send text');
    var cancel = h('button', { class: 'btn', onclick: close }, 'Close');
    function blockedNow() { return (state.plan && state.plan.blocked) || []; }
    function draw() {
      var n = ta.value.trim().length;
      count.textContent = n + ' / ' + MAX;
      count.className = 'small ' + (n > MAX ? 'tx-over' : 'muted');
      send.disabled = state.busy || !state.plan || blockedNow().length > 0 || !n || n > MAX;
    }
    ta.addEventListener('input', draw);

    function paintPlan(p) {
      checks.textContent = '';
      var b = p.blocked || [];
      if (b.length) {
        checks.appendChild(h('div', { class: 'banner red tx-pop' }, h('b', { text: 'Can\'t text right now' }), b.map(function (x) { return h('div', { class: 'small', style: 'margin-top:3px', text: x }); })));
      } else {
        var c = p.checks || {};
        var tick = function (t) { return h('div', { class: 'tx-ok tx-pop' }, h('span', { class: 'tx-tick', text: '✓' }), t); };
        checks.appendChild(tick('Not opted out, not on Do Not Disturb'));
        checks.appendChild(tick('It\'s ' + hour(c.localHour) + ' where they are' + (c.tzAssumed ? ' (Eastern, no time zone on file)' : '')));
        checks.appendChild(h('div', { class: 'tx-route small' },
          h('span', { class: 'tx-chip im', text: 'iMessage' }), p.plan === 'imessage' ? ' goes first, in your existing iMessage thread. ' : ' goes first. ',
          'If iMessage can\'t reach them, the same words go as a ', h('span', { class: 'tx-chip sms', text: 'text message' }), ' from ' + BOSS_NUMBER + '.'));
      }
      thread.textContent = '';
      var t = p.thread || [];
      if (t.length) {
        thread.appendChild(h('div', { class: 'label', style: 'margin-bottom:6px', text: 'Last texts with ' + (p.name || o.name || 'them') }));
        t.slice(-5).forEach(function (m) {
          thread.appendChild(h('div', { class: 'tx-b ' + m.dir + (m.failed ? ' failed' : '') + (m.via === 'iMessage' ? ' im' : '') },
            h('div', { text: m.text }), h('div', { class: 'tx-meta', text: (m.via === 'iMessage' ? 'iMessage' : 'Text') + ' · ' + when(m.at) + (m.failed ? ' · did not go through' : '') })));
        });
      }
    }
    function hour(x) { if (x === null || x === undefined) return '?'; var hh = Number(x); return ((hh % 12) || 12) + (hh < 12 ? ' AM' : ' PM'); }

    send.addEventListener('click', function () {
      var msg = ta.value.trim();
      if (!msg || send.disabled) return;
      state.busy = true; draw(); ta.disabled = true;
      send.textContent = 'Sending…';
      stage.textContent = '';
      var s1 = h('div', { class: 'tx-step on' }, h('span', { class: 'tx-fly im' }), 'Sending by iMessage…');
      stage.appendChild(s1);
      var t2 = setTimeout(function () { stage.appendChild(h('div', { class: 'tx-step on' }, h('span', { class: 'tx-fly sms' }), 'Checking it went through…')); }, 4500);
      CD.api('/api/text/' + encodeURIComponent(o.contactId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: msg }) }).then(function (r) {
        clearTimeout(t2); stage.textContent = '';
        if (!r.ok) {
          state.busy = false; ta.disabled = false; send.textContent = 'Send text';
          stage.appendChild(h('div', { class: 'banner red tx-pop' }, h('b', { text: 'Not sent' }), (r.blocked || []).map(function (x) { return h('div', { class: 'small', style: 'margin-top:3px', text: x }); })));
          draw(); return;
        }
        var im = r.channel === 'imessage';
        stage.appendChild(h('div', { class: 'tx-done tx-pop' },
          h('div', { class: 'tx-check' }, h('span', { text: '✓' })),
          h('div', null,
            h('b', { text: im ? 'Sent by iMessage' : 'Sent as a text message from ' + BOSS_NUMBER }),
            r.fellBack && r.note ? h('div', { class: 'small muted', text: r.note + ' So it went as a text message instead.' }) : null,
            h('div', { class: 'small muted', text: 'It is in their HighLevel conversation. Replies come in there.' }))));
        send.textContent = 'Sent'; ta.value = ''; ta.disabled = false; state.busy = false;
        send.disabled = true;
        if (o.onSent) try { o.onSent(r); } catch (e) { }
        CD.toast(im ? 'Text sent by iMessage' : 'Text sent from ' + BOSS_NUMBER);
      }, function (e) {
        clearTimeout(t2); stage.textContent = '';
        state.busy = false; ta.disabled = false; send.textContent = 'Send text';
        stage.appendChild(h('div', { class: 'banner red', text: 'Not sent: ' + e.message }));
        draw();
      });
    });

    var box = h('div', { class: 'tx-box', role: 'dialog', 'aria-label': 'Send a text' },
      h('div', { class: 'row' }, h('h2', { text: 'Text ' + (o.name || 'this person') }), h('span', { class: 'spacer' }), o.phone ? h('span', { class: 'small muted', text: o.phone }) : null),
      checks, thread, ta,
      h('div', { class: 'row', style: 'margin-top:8px' }, count, h('span', { class: 'spacer' }), cancel, send),
      stage);
    var modal = h('div', { id: 'cd-text-modal', class: 'tx-modal', onclick: function (e) { if (e.target === modal && !state.busy) close(); } }, box);
    document.body.appendChild(modal);
    document.addEventListener('keydown', onKey);
    draw(); setTimeout(function () { ta.focus(); }, 50);

    CD.api('/api/text/' + encodeURIComponent(o.contactId)).then(function (p) { state.plan = p; paintPlan(p); draw(); }, function (e) {
      state.plan = { blocked: ['Could not check this contact in HighLevel: ' + e.message] }; paintPlan(state.plan); draw();
    });
  };

  // A small "Send text" button for any spot that has a HighLevel contact.
  CD.textBtn = function (o, label, cls) {
    return h('button', { class: 'btn ' + (cls || 'sm'), title: 'Sends through HighLevel: iMessage first, else a text from ' + BOSS_NUMBER, onclick: function () { CD.openText(typeof o === 'function' ? o() : o); } },
      h('span', { class: 'tx-ico', 'aria-hidden': 'true' }), label || 'Send text');
  };

  // The animated "how texting works" picture, used by the guide and the What's new card.
  CD.textDemo = function () {
    return h('div', { class: 'tx-demo', 'aria-hidden': 'true' },
      h('div', { class: 'tx-d-desk' }, h('div', { class: 'tx-d-btn', text: 'Send text' })),
      h('div', { class: 'tx-d-lane' }, h('span', { class: 'tx-d-bub a', text: 'iMessage' }), h('span', { class: 'tx-d-bub b', text: 'Text from 347' })),
      h('div', { class: 'tx-d-phone' }, h('div', { class: 'tx-d-scr' }, h('span', { class: 'tx-d-in a' }), h('span', { class: 'tx-d-in b' }))),
      h('div', { class: 'tx-d-hl', text: 'Logged in HighLevel' }));
  };
})();
