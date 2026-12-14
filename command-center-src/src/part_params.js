
(function () {
  // Calls window: start of this month through 15 days from today, at day boundaries.
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 15).getTime();
  const wkTo = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const wkFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  dash.setParams({ callsFrom: String(from), callsTo: String(to), wkFrom: wkFrom.toISOString(), wkTo: wkTo.toISOString() });
})();

window.BM = {
  TZ: 'America/New_York',
  GHL: 'https://app.gohighlevel.com/v2/location/WvkHlM6U3y7H35pOKYLg/contacts/detail/',
  money(n) { return n == null || isNaN(n) ? '—' : '$' + Math.round(n).toLocaleString('en-US'); },
  short(n) { if (n == null || isNaN(n)) return '—'; const a = Math.abs(n); return a >= 1000 ? '$' + (n / 1000).toFixed(a >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'K' : '$' + Math.round(n); },
  pct(x) { return x == null || isNaN(x) ? '—' : Math.round(x * 100) + '%'; },
  when(iso) { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); },
  day(iso) { if (!iso) return '—'; const d = new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso); return isNaN(d) ? '—' : d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }); },
  ago(iso) { if (!iso) return '—'; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); if (m < 60) return m + ' min'; const h = Math.floor(m / 60); if (h < 24) return h + 'h ' + (m % 60) + 'm'; const d = Math.floor(h / 24); return d + 'd ' + (h % 24) + 'h'; },
  one(id) { const s = dash.data(id); return s.status === 'ok' && Array.isArray(s.data) && s.data.length ? s.data[0] : null; },
  text(el, id, f) { const s = dash.data(id); if (s.status === 'loading') { el.textContent = '—'; return; } el.classList.remove('dash-skeleton'); el.textContent = s.status === 'ok' ? f(s) : '—'; },
  cell(tr, text, cls) { const td = document.createElement('td'); if (cls) td.className = cls; if (text instanceof Node) td.appendChild(text); else td.textContent = text == null || text === '' ? '—' : String(text); tr.appendChild(td); return td; },
  pill(text, kind) { const s = document.createElement('span'); s.className = 'bm-pill' + (kind ? ' ' + kind : ''); s.textContent = text; return s; },
  link(text, url) { if (!/^https?:\/\//.test(url || '')) { const s = document.createElement('span'); s.textContent = text; return s; } const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text; return a; },
  table(tbody, id, rows, cols, fill, emptyText) {
    const s = dash.data(id);
    tbody.replaceChildren();
    if (s.status !== 'ok') {
      if (s.status === 'error') { const tr = document.createElement('tr'); const td = BM.cell(tr, "Couldn't load this."); td.colSpan = cols; td.className = 'bm-empty'; tbody.appendChild(tr); }
      return;
    }
    if (!rows.length) { const tr = document.createElement('tr'); const td = BM.cell(tr, emptyText); td.colSpan = cols; td.className = 'bm-empty'; tbody.appendChild(tr); return; }
    rows.forEach((r) => { const tr = document.createElement('tr'); fill(tr, r); tbody.appendChild(tr); });
  }
};

// Series colors for legends drawn in HTML.
document.querySelectorAll('.bm').forEach((el) => { ['--bm-c0', '--bm-c1', '--bm-c2'].forEach((v, i) => el.style.setProperty(v, dash.colors[i === 2 ? 3 : i] || 'gray')); });
