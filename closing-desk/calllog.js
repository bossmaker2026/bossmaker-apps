/* Closing Desk 6.6.0: call log and an optional one-line note.
   Errol, Dec 17 (call): when the closer presses Call, the desk writes the call onto that contact in HighLevel,
   with who called and when ("Exactly what you're suggesting"). He also said yes to asking for a one-line note
   after each call, "but it shouldn't be a barrier to progress if they don't want to do it."
   Any Call link on the desk (tel:) still dials from the closer's own phone or computer as before. On the press the
   desk also writes a note on the contact: "Call logged from Closing Desk: Savannah called Jane at ... on ...".
   A small box in the top-right corner then asks for one line. Nothing else waits on it, Skip or Escape closes it, and the
   call is logged whether or not a line is added. Internal only: nothing goes to the prospect. */
(function () {
  'use strict';
  var CD = window.CD; if (!CD) return;
  var h = CD.h, S = CD.S;
  var box = null, cur = null, hideT = 0, lastKey = '', lastAt = 0;

  function digits(s) { return String(s || '').replace(/\D+/g, '').slice(-10); }
  function firstOf(s) { return String(s || '').trim().split(/\s+/)[0] || ''; }
  // the HighLevel contact behind a phone number the desk already knows (saved calls, then the follow-up list)
  function lookup(d) {
    var cs = S.calls || {};
    for (var k in cs) { var c = cs[k]; if (c && !c.practice && c.contactId && c.prospect && digits(c.prospect.phone) === d) return { cid: c.contactId, name: c.prospect.name || '' }; }
    var fu = (CD.fu && CD.fu.items) || [];
    for (var i = 0; i < fu.length; i++) if (fu[i] && fu[i].contactId && digits(fu[i].phone) === d) return { cid: fu[i].contactId, name: fu[i].name || '' };
    return null;
  }
  function post(o) {
    return fetch('/api/calllog', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(o) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('Request failed (' + r.status + ')')); return j; }); });
  }
  function close() { if (box && box.parentNode) box.parentNode.removeChild(box); box = null; clearTimeout(hideT); }
  function msg(t) { var m = box && box.querySelector('.cd-cl-m'); if (m) m.textContent = t; }
  function draw() {
    close();
    var fn = firstOf(cur.name) || 'them';
    var inp = h('input', { type: 'text', class: 'cd-cl-i', maxlength: '300', placeholder: 'How did it go? One line (optional)',
      onkeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); save(); } else if (e.key === 'Escape') { close(); } } });
    box = h('div', { id: 'cd-calllog', class: 'cd-cl', role: 'status' },
      h('div', { class: 'cd-cl-m', text: 'Logging your call to ' + fn + '…' }),
      h('div', { class: 'cd-cl-r' }, inp,
        h('button', { class: 'btn sm primary', onclick: save }, 'Save'),
        h('button', { class: 'btn sm', title: 'The call is still logged', onclick: close }, 'Skip')));
    document.body.appendChild(box);
    hideT = setTimeout(close, 15 * 60000);
  }
  function save() {
    if (!box || !cur) return;
    var inp = box.querySelector('.cd-cl-i'), t = inp ? String(inp.value || '').trim() : '';
    if (!t) { close(); return; }
    cur.note = t;
    var mine = cur;
    msg('Saving your note…');
    (mine.ready || Promise.resolve()).then(function () {
      if (!mine.noteId) throw new Error('the call itself was not logged');
      return post({ contactId: mine.cid, noteId: mine.noteId, phone: mine.phone, name: mine.name, at: mine.at, note: mine.note });
    }).then(function () {
      if (cur === mine) { msg('Note saved on ' + (firstOf(mine.name) || 'their') + '\'s contact.'); var r = box && box.querySelector('.cd-cl-r'); if (r) r.style.display = 'none'; clearTimeout(hideT); hideT = setTimeout(close, 3000); }
    }, function (e) { if (cur === mine) msg('Note not saved: ' + e.message); });
  }
  function log(o) {
    var key = o.cid || digits(o.phone);
    if (key === lastKey && Date.now() - lastAt < 30000) return; // a double press is one call
    lastKey = key; lastAt = Date.now();
    cur = { cid: o.cid, phone: o.phone, name: o.name, at: new Date().toISOString(), noteId: '' };
    var mine = cur;
    draw();
    mine.ready = post({ contactId: mine.cid, phone: mine.phone, name: mine.name, at: mine.at }).then(function (j) {
      if (!j.ok) throw new Error(j.error || 'not logged');
      mine.noteId = j.noteId || ''; mine.cid = j.contactId || mine.cid;
      if (cur === mine) msg('Call logged on ' + (firstOf(mine.name) || 'their') + '\'s contact in HighLevel. Add a line if you like.');
    }, function (e) { if (cur === mine) msg('Call not logged: ' + e.message); });
  }
  CD.logCall = log;

  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href^="tel:"]') : null;
    if (!a || a.closest('[data-nolog]')) return;
    var phone = decodeURIComponent(String(a.getAttribute('href') || '').slice(4)), d = digits(phone);
    if (d.length < 10) return;
    var cid = a.getAttribute('data-cid') || '', name = a.getAttribute('data-name') || '';
    if (!cid) { var f = lookup(d); if (f) { cid = f.cid; name = name || f.name; } }
    if (!name) name = String(a.textContent || '').replace(/^\s*1\.\s*Call\s*/i, '').trim();
    if (/^[\d\s()+.-]+$/.test(name)) name = '';
    log({ cid: cid, phone: phone, name: name });
  }, true);
})();
