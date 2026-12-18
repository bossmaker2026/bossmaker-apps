// ---------- Live DM chats (v1.4.0) ----------
// Instagram and Messenger chats from HighLevel, checked every 15 seconds while the page is open (/api/dm).
// A chat that has just started pulses for 60 seconds and plays three short tones (Sound button turns them off).
// Read-only: nothing here sends a message.
window.BMDM = (function () {
  const POLL_MS = 15000; const HIDDEN_POLL_MS = 60000; const PULSE_MS = 60000; const FRESH_MS = 180000;
  const seen = new Set(); const pulseUntil = new Map();
  let chats = []; let loc = ''; let err = ''; let checkedAt = 0; let skew = 0; let first = true; let lastPoll = 0; let busy = false;
  let audio = null; let sweep = null; const baseTitle = document.title;
  let soundOn = true; try { soundOn = localStorage.getItem('bm_dm_sound') !== 'off'; } catch (e) {}

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const serverNow = () => Date.now() + skew;
  function ago(ms) {
    if (!ms) return '';
    const s = Math.max(0, Math.round((serverNow() - ms) / 1000));
    if (s < 45) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const pulsing = (id) => (pulseUntil.get(id) || 0) > Date.now();

  function unlock() { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch (e) {} }
  function boop() {
    if (!soundOn) return;
    try {
      unlock(); if (!audio) return; const t0 = audio.currentTime + 0.03;
      [0, 0.3, 0.6].forEach((d) => {
        const o = audio.createOscillator(); const g = audio.createGain(); o.type = 'sine';
        o.frequency.setValueAtTime(620, t0 + d); o.frequency.exponentialRampToValueAtTime(880, t0 + d + 0.12);
        g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.22, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.2);
        o.connect(g); g.connect(audio.destination); o.start(t0 + d); o.stop(t0 + d + 0.22);
      });
    } catch (e) {}
  }
  function setSound(on) {
    soundOn = !!on; try { localStorage.setItem('bm_dm_sound', soundOn ? 'on' : 'off'); } catch (e) {}
    if (soundOn) boop(); // so you hear what the alert sounds like
    render();
  }

  function row(c, compact) {
    const r = el('div', 'bm-dm-row' + (pulsing(c.id) ? ' is-new' : ''));
    const top = el('div', 'bm-dm-top');
    top.appendChild(el('span', 'bm-dm-ch ' + (c.channel === 'Instagram' ? 'ig' : 'fb'), c.channel));
    top.appendChild(el('b', 'bm-dm-name', c.name));
    if (pulsing(c.id)) top.appendChild(el('span', 'bm-dm-new', 'New DM chat'));
    top.appendChild(el('span', 'bm-dm-when', ago(c.lastAt)));
    r.appendChild(top);
    const msg = el('div', 'bm-dm-msg' + (compact ? ' one' : ''));
    msg.appendChild(el('span', 'bm-dm-who', c.dir === 'in' ? 'Them: ' : 'Us: '));
    msg.appendChild(document.createTextNode(c.last || '(no text)'));
    r.appendChild(msg);
    if (!compact) {
      const foot = el('div', 'bm-dm-foot');
      foot.appendChild(el('span', '', 'Started ' + ago(c.startedAt) + (c.startedAt ? ' (' + clock(c.startedAt) + ')' : '') + (c.dir === 'in' ? ' · waiting on our reply' : '')));
      if (loc) { const a = el('a', '', 'Open in HighLevel'); a.href = 'https://app.gohighlevel.com/v2/location/' + encodeURIComponent(loc) + '/conversations/conversations/' + encodeURIComponent(c.id); a.target = '_blank'; a.rel = 'noopener'; foot.appendChild(a); }
      r.appendChild(foot);
    }
    return r;
  }
  function fill(box, list, compact) {
    if (!box) return; box.textContent = '';
    if (err && !list.length) { box.appendChild(el('p', 'bm-note', "Couldn't load the DM chats: " + err)); return; }
    if (!checkedAt) { box.appendChild(el('p', 'bm-note', 'Loading the DM chats…')); return; }
    if (!list.length) { box.appendChild(el('p', 'bm-note', 'No Instagram or Messenger chats yet.')); return; }
    list.forEach((c) => box.appendChild(row(c, compact)));
  }
  function render() {
    const anyNew = chats.some((c) => pulsing(c.id));
    fill(document.getElementById('dm-list'), chats, false);
    fill(document.getElementById('dm-mini'), chats.slice(0, 5), true);
    const now = serverNow(); const d = new Date(now); const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const set = (id, v) => { const n = document.getElementById(id); if (n) { n.textContent = v; n.classList.remove('dash-skeleton'); } };
    if (checkedAt) {
      set('dm-new-today', String(chats.filter((c) => c.startedAt >= midnight).length));
      set('dm-active-24', String(chats.filter((c) => now - c.lastAt < 86400000).length));
      set('dm-waiting', String(chats.filter((c) => c.dir === 'in' && now - c.lastAt < 86400000).length));
    }
    document.querySelectorAll('.bm-dm-status').forEach((n) => {
      n.textContent = checkedAt ? 'Live · checked ' + new Date(checkedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) + ' · checks every 15 seconds' + (err ? ' · last check had a problem: ' + err : '') : 'Connecting…';
    });
    document.querySelectorAll('.bm-dm-sound').forEach((b) => { b.textContent = soundOn ? 'Sound: on' : 'Sound: off'; b.setAttribute('aria-pressed', soundOn ? 'true' : 'false'); });
    const tab = document.querySelector('.bm-tab[data-tab="dm"]'); if (tab) tab.classList.toggle('dm-alert', anyNew);
    const cnt = document.getElementById('dm-tab-count'); if (cnt) cnt.textContent = anyNew ? String(chats.filter((c) => pulsing(c.id)).length) + ' new' : '';
    document.title = anyNew ? '● New DM chat · ' + baseTitle : baseTitle;
    clearTimeout(sweep);
    if (anyNew) { const next = Math.min.apply(null, chats.filter((c) => pulsing(c.id)).map((c) => pulseUntil.get(c.id))); sweep = setTimeout(render, Math.max(250, next - Date.now() + 50)); }
  }

  async function poll() {
    if (busy || !window.BMROLE) return; busy = true; lastPoll = Date.now();
    try {
      const r = await fetch('/api/dm', { credentials: 'same-origin' });
      if (r.status === 401) { err = 'signed out'; return; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || ('Error ' + r.status));
      if (d.now) skew = d.now - Date.now();
      loc = d.loc || loc; err = d.error || ''; checkedAt = Date.now();
      if (Array.isArray(d.chats) && (d.chats.length || !d.error)) {
        let fresh = 0;
        d.chats.forEach((c) => {
          if (seen.has(c.id)) return; seen.add(c.id);
          // New chat: on the first load, one that started in the last 3 minutes; after that, any chat this page
          // has not shown before that started after the page was opened (or in the 3 minutes before).
          const isNew = c.startedAt && (first ? serverNow() - c.startedAt < FRESH_MS : c.startedAt > openedAt - FRESH_MS);
          if (isNew) { pulseUntil.set(c.id, Date.now() + PULSE_MS); if (!first) fresh++; }
        });
        chats = d.chats; first = false;
        if (fresh) boop();
      }
    } catch (e) { err = String((e && e.message) || e); }
    finally { busy = false; render(); }
  }
  let openedAt = Date.now();
  function start() {
    openedAt = serverNow();
    document.addEventListener('pointerdown', unlock, { once: true }); document.addEventListener('keydown', unlock, { once: true });
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('.bm-dm-sound'); if (b) { setSound(!soundOn); return; }
      const g = ev.target.closest && ev.target.closest('[data-goto-tab]'); if (g) { const t = document.querySelector('.bm-tab[data-tab="' + g.getAttribute('data-goto-tab') + '"]'); if (t) t.click(); }
    });
    render();
    setInterval(() => { const gap = Date.now() - lastPoll; if (gap >= (document.hidden ? HIDDEN_POLL_MS : POLL_MS) - 500) poll(); }, 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastPoll > 5000) poll(); });
  }
  document.addEventListener('DOMContentLoaded', start);
  return { poll, testSound: boop, _state: () => ({ chats, err, checkedAt, pulsing: chats.filter((c) => pulsing(c.id)).map((c) => c.id) }), _demo: (id) => { pulseUntil.set(id, Date.now() + PULSE_MS); boop(); render(); } };
})();
