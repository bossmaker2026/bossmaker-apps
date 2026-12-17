/* Feedback button for Setter Desk (Dec 17, 2026, Errol: "What would you change? Let us know what kind of changes you would like.")
   Always visible bottom right. Saves to /api/feedback (D1 docs coll 'feedback') and sends Errol a Team message.
   On the main desk (3.0 top bar) it adds Practice and Feedback to the top bar; elsewhere it floats bottom right.
   Include once: <script src="/feedback.js" defer></script> */
(function () {
  'use strict';
  if (window.__bmFeedback) return; window.__bmFeedback = true;
  var onPractice = /practice/.test(location.pathname);
  function version() {
    if (window.BM_VERSION) return String(window.BM_VERSION);
    var v = document.querySelector('.ver'); if (v) { var m = v.textContent.match(/v?\d+\.\d+\.\d+/); if (m) return 'v' + m[0].replace(/^v/, ''); }
    return '';
  }
  function screen() {
    if (window.BM_SCREEN) return String(window.BM_SCREEN);
    var sel = document.querySelector('.bmtabs .bmtab.on, [role="tab"][aria-selected="true"], .tab.active, .tabs .on');
    return (sel ? sel.textContent.trim() : '') || document.title || location.pathname;
  }
  var css = document.createElement('style');
  css.textContent =
    '.bmfb-dock{position:fixed;right:16px;bottom:16px;z-index:50;display:flex;gap:8px;align-items:center}' +
    '.bmfb-btn{border:0;border-radius:22px;padding:9px 16px;font:600 14px/1 "DM Sans",system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.18)}' +
    '.bmfb-btn.fb{background:#241e12;color:#f6f1e6}.bmfb-btn.pr{background:#2f4f7a;color:#fff;text-decoration:none;display:inline-block}' +
    '@media (prefers-color-scheme: dark){.bmfb-btn.fb{background:#f1ead6;color:#171309}}' +
    '.bmfb-back{position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:70;display:grid;place-items:center;padding:16px}' +
    '.bmfb-box{background:var(--surface,#fdfbf4);color:var(--ink,#241e12);border-radius:14px;max-width:460px;width:100%;padding:18px;font:15px/1.45 "DM Sans",system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.3)}' +
    '.bmfb-box h2{margin:0 0 4px;font:700 19px "Libre Baskerville",Georgia,serif}.bmfb-box p{margin:0 0 10px;color:var(--muted,#8c7f60);font-size:14px}' +
    '.bmfb-box textarea{width:100%;min-height:120px;box-sizing:border-box;padding:10px;border-radius:10px;border:1px solid var(--line,#ded2b4);background:var(--bg,#f6f1e6);color:inherit;font:inherit}' +
    '.bmfb-row{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}.bmfb-row button{border:0;border-radius:9px;padding:9px 16px;font:600 14px "DM Sans",sans-serif;cursor:pointer}' +
    '.bmfb-send{background:#3f6b4f;color:#fff}.bmfb-cancel{background:var(--chipbg,#efe7d2);color:inherit}.bmfb-msg{font-size:13px;margin-top:8px}';
  document.head.appendChild(css);
  var dock = document.createElement('div'); dock.className = 'bmfb-dock';
  dock.innerHTML = (onPractice ? '' : '<a class="bmfb-btn pr" href="/practice.html" title="Practice calls with made-up prospects">Practice</a>') +
    '<button type="button" class="bmfb-btn fb" aria-haspopup="dialog">Feedback</button>';
  dock.querySelector('.fb').onclick = function () { open(); };
  // Setter Desk 3.0: put both in the top bar (nav.bmtabs) so nothing covers the sound button or Team pop-ups.
  function inBar(nav) {
    if (nav.querySelector('.bmfb-in')) return;
    if (!onPractice) {
      var p = document.createElement('button'); p.type = 'button'; p.className = 'bm3-x bmfb-in'; p.title = 'Practice calls with made-up prospects';
      p.appendChild(document.createElement('span')).textContent = 'Practice';
      p.onclick = function () { location.href = '/practice.html'; };
      nav.appendChild(p);
    }
    var f = document.createElement('button'); f.type = 'button'; f.className = 'bm3-x bmfb-in'; f.title = 'Tell Errol what you would change';
    f.appendChild(document.createElement('span')).textContent = 'Feedback';
    f.onclick = function () { open(); };
    nav.appendChild(f);
  }
  function mount() {
    if (onPractice) { document.body.appendChild(dock); return; }
    var tries = 0;
    (function look() {
      var nav = document.querySelector('nav.bmtabs');
      if (nav && (nav.getAttribute('data-bm3') || tries > 10)) { inBar(nav); return; }
      if (++tries < 25) return setTimeout(look, 200);
      document.body.appendChild(dock);
    })();
  }
  if (document.readyState !== 'loading') mount(); else document.addEventListener('DOMContentLoaded', mount);

  function open(prefill, extra) {
    var back = document.createElement('div'); back.className = 'bmfb-back';
    back.innerHTML = '<div class="bmfb-box" role="dialog" aria-modal="true" aria-labelledby="bmfb-h"><h2 id="bmfb-h">What would you change?</h2>' +
      '<p>Let us know what changes you\'d like. Errol reads every one.</p><textarea id="bmfb-t" maxlength="4000"></textarea>' +
      '<div class="bmfb-msg" id="bmfb-m"></div><div class="bmfb-row"><button class="bmfb-cancel" type="button">Close</button><button class="bmfb-send" type="button">Send</button></div></div>';
    document.body.appendChild(back);
    var t = back.querySelector('#bmfb-t'), m = back.querySelector('#bmfb-m');
    t.value = prefill || ''; t.focus();
    var close = function () { back.remove(); document.removeEventListener('keydown', esc); };
    var esc = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    back.onclick = function (e) { if (e.target === back) close(); };
    back.querySelector('.bmfb-cancel').onclick = close;
    back.querySelector('.bmfb-send').onclick = function () {
      var text = t.value.trim(); if (!text) { m.textContent = 'Write what you would change first.'; return; }
      var btn = this; btn.disabled = true; m.textContent = 'Sending...';
      fetch('/api/feedback', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ text: text, screen: screen(), version: version() }, extra || {})) })
        .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Could not send.'); return d; }); })
        .then(function () { m.textContent = 'Thanks. Errol has it.'; setTimeout(close, 1200); })
        .catch(function (e) { m.textContent = e.message; btn.disabled = false; });
    };
  }
  window.bmFeedback = open;
})();
