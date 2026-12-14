// Tabs: one area at a time; the link keeps the open tab.
(function () {
  const open = (id) => {
    document.querySelectorAll('.bm-panel').forEach((p) => { p.hidden = p.id !== id; });
    document.querySelectorAll('.bm-tab').forEach((b) => { b.setAttribute('aria-selected', b.dataset.tab === id ? 'true' : 'false'); });
  };
  document.querySelectorAll('.bm-tab').forEach((b) => b.addEventListener('click', () => { open(b.dataset.tab); dash.setLink(b.dataset.tab); }));
  const h = (location.hash || '').slice(1);
  if (h && document.getElementById(h) && document.getElementById(h).classList.contains('bm-panel')) open(h);
  else if (h) { const el = document.getElementById(h); const panel = el && el.closest('.bm-panel'); if (panel) open(panel.id); }
  let before = null;
  window.addEventListener('beforeprint', () => { if (before) return; before = [...document.querySelectorAll('.bm-panel')].map((p) => p.hidden); document.querySelectorAll('.bm-panel').forEach((p) => { p.hidden = false; }); });
  window.addEventListener('afterprint', () => { if (!before) return; document.querySelectorAll('.bm-panel').forEach((p, i) => { p.hidden = before[i]; }); before = null; });
})();
