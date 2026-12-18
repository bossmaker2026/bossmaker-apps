// ---------- Closing Desk live feed (v1.5.0) ----------
// Who is on a desk, calls in progress with a running clock, and how long each finished call ran (/api/desk, owner only).
// The data is the Closing Desk's own call records in the desks' shared database. Checked every 20 seconds while the page
// is open (every 2 minutes when the tab is in the background). The cards stay hidden until that database is linked.
window.BMDESK = (function () {
  const POLL_MS = 20000; const HIDDEN_POLL_MS = 120000; const HELD_MS = 60000; const DAY = 86400000;
  let data = null; let err = ''; let checkedAt = 0; let skew = 0; let lastPoll = 0; let busy = false; let off = false; let tick = null;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const serverNow = () => Date.now() + skew;
  const len = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(x).padStart(2, '0'); };
  const mins = (ms) => Math.round(ms / 60000) + ' min';
  const elapsed = (c) => c.base + (c.running && c.since ? Math.max(0, serverNow() - c.since) : 0);
  const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = (ms) => { const d = new Date(ms); const n = new Date(serverNow()); return d.toDateString() === n.toDateString() ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); };
  const cap = (s) => { s = String(s || ''); return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; };
  const kind = (c) => (c.type === 'followup' ? 'follow-up call' : c.type === 'first' ? 'first call' : 'call');
  // What a call record means right now. A call left open for hours is treated as stale, not live.
  function state(c) {
    const quiet = serverNow() - c.updatedAt;
    if (c.status === 'live' && c.running && elapsed(c) < 4 * 3600000) return 'live';
    if (c.status === 'live' && quiet < 30 * 60000) return 'paused';
    if (c.status === 'prep' && quiet < 30 * 60000) return 'prep';
    if (c.status === 'wrap' && quiet < 30 * 60000) return 'wrap';
    return c.status === 'done' || c.status === 'wrap' ? 'done' : 'old';
  }
  const LABEL = { live: 'On a call', paused: 'Call paused', prep: 'Getting ready', wrap: 'Wrapping up' };
  function nowRow(c, st) {
    const r = el('div', 'bm-desk-row' + (st === 'live' ? ' live' : ''));
    r.appendChild(el('span', 'bm-desk-dot ' + (st === 'live' ? 'call' : 'on')));
    r.appendChild(el('b', '', c.closer || 'Closer'));
    r.appendChild(el('span', 'bm-desk-sub', LABEL[st] + ' with ' + (c.prospect || 'a prospect') + ' · ' + kind(c) + (st === 'live' && c.stage ? ' · step: ' + cap(c.stage) : '')));
    const t = el('span', 't', st === 'prep' ? '' : len(elapsed(c))); if (st === 'live') t.setAttribute('data-desk-live', c.id); r.appendChild(t);
    return r;
  }
  function doneRow(c) {
    const r = el('div', 'bm-desk-row');
    r.appendChild(el('b', '', c.prospect || 'No name'));
    r.appendChild(el('span', 'bm-desk-sub', (c.closer ? c.closer + ' · ' : '') + (c.outcome || 'No outcome logged') + ' · ' + day(c.updatedAt) + ' ' + clock(c.updatedAt)));
    r.appendChild(el('span', 't', c.base >= 1000 ? len(c.base) : 'no call time'));
    return r;
  }
  function teamRow(t) {
    const r = el('div', 'bm-desk-row');
    r.appendChild(el('span', 'bm-desk-dot ' + (t.onCall ? 'call' : t.online ? 'on' : '')));
    r.appendChild(el('b', '', t.name));
    r.appendChild(el('span', 'bm-desk-sub', t.online ? (t.onCall ? 'On a call' : 'Online') + (t.desk ? ' · ' + cap(t.desk) + ' Desk' : '') : 'Last on ' + day(t.lastSeen).toLowerCase() + ' ' + clock(t.lastSeen) + (t.desk ? ' · ' + cap(t.desk) + ' Desk' : '')));
    return r;
  }
  function fill(box, compact) {
    if (!box || !data) return; box.textContent = '';
    if (err && !data.calls.length) { box.appendChild(el('p', 'bm-note', "Couldn't load the Closing Desk feed: " + err)); return; }
    const active = data.calls.map((c) => [c, state(c)]).filter((x) => LABEL[x[1]]);
    const done = data.calls.filter((c) => state(c) === 'done' && serverNow() - c.updatedAt < 7 * DAY).slice(0, compact ? 3 : 10);
    box.appendChild(el('div', 'bm-desk-h', 'Right now'));
    if (active.length) active.forEach((x) => box.appendChild(nowRow(x[0], x[1]))); else box.appendChild(el('p', 'bm-note', 'No call in progress.'));
    if (data.team.length) { box.appendChild(el('div', 'bm-desk-h', 'Team')); data.team.slice(0, compact ? 3 : 8).forEach((t) => box.appendChild(teamRow(t))); }
    box.appendChild(el('div', 'bm-desk-h', compact ? 'Latest calls' : 'Finished calls, last 7 days'));
    if (done.length) done.forEach((c) => box.appendChild(doneRow(c))); else box.appendChild(el('p', 'bm-note', 'No finished calls in the last 7 days.'));
  }
  function render() {
    const show = !!(data && data.connected) && window.BMROLE === 'owner';
    document.querySelectorAll('.bm-desk-card').forEach((n) => { n.hidden = !show; });
    if (!show) return;
    fill(document.getElementById('desk-list'), false); fill(document.getElementById('desk-mini'), true);
    const now = serverNow(); const d = new Date(now); const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const held = data.calls.filter((c) => c.base >= HELD_MS && state(c) !== 'live');
    const today = held.filter((c) => c.updatedAt >= midnight); const week = held.filter((c) => now - c.updatedAt < 7 * DAY);
    const sum = (a) => a.reduce((n, c) => n + c.base, 0);
    const set = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = v; };
    set('desk-now', String(data.calls.filter((c) => state(c) === 'live').length));
    set('desk-today', String(today.length)); set('desk-today-sub', today.length ? mins(sum(today)) + ' on calls today' : 'Calls longer than a minute count');
    set('desk-avg', week.length ? mins(sum(week) / week.length) : '—'); set('desk-avg-sub', week.length ? week.length + ' calls, longest ' + mins(Math.max.apply(null, week.map((c) => c.base))) : '');
    document.querySelectorAll('.bm-desk-status').forEach((n) => { n.textContent = 'Live · checked ' + new Date(checkedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) + (err ? ' · last check had a problem' : ''); });
    clearInterval(tick);
    const live = data.calls.filter((c) => state(c) === 'live');
    if (live.length) tick = setInterval(() => { live.forEach((c) => document.querySelectorAll('[data-desk-live="' + c.id + '"]').forEach((n) => { n.textContent = len(elapsed(c)); })); }, 1000);
  }
  async function poll() {
    if (busy || off || window.BMROLE !== 'owner') return; busy = true; lastPoll = Date.now();
    try {
      const r = await fetch('/api/desk', { credentials: 'same-origin' });
      if (r.status === 401 || r.status === 403) return;
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || ('Error ' + r.status));
      if (!d.connected) { off = true; data = null; return; } // database not linked: keep the cards hidden, stop asking
      if (d.now) skew = d.now - Date.now();
      err = d.error || ''; checkedAt = Date.now();
      if (!data || !d.error) data = { connected: true, team: d.team || [], calls: d.calls || [] };
    } catch (e) { err = String((e && e.message) || e); }
    finally { busy = false; render(); }
  }
  function start() {
    setInterval(() => { if (Date.now() - lastPoll >= (document.hidden ? HIDDEN_POLL_MS : POLL_MS) - 500) poll(); }, 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastPoll > 8000) poll(); });
  }
  document.addEventListener('DOMContentLoaded', start);
  return { poll, _state: () => ({ data, err, checkedAt, off }), _demo: (d) => { data = d; checkedAt = Date.now(); off = false; render(); } };
})();
