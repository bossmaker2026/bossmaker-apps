// Minimal runtime for the standalone page: the same dash.* calls the Claude dashboard used,
// fed from this site's own /api/data.
window.dash = (function () {
  const loaders = {}; const calcs = {}; const draws = {}; const made = new WeakMap();
  let raw = { sources: {}, errors: {} }; let cache = {}; let loading = true;
  const colors = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)'];
  function rowsOf(out) { if (Array.isArray(out)) return out; if (out && Array.isArray(out.rows)) return out.rows; if (out && Array.isArray(out.data)) return out.data; return []; }
  async function loadSource(id) {
    if (raw.errors[id]) return { status: 'error', data: [], message: raw.errors[id] };
    if (!(id in raw.sources)) return { status: loading ? 'loading' : 'missing', data: [] };
    const answer = raw.sources[id];
    if (!loaders[id]) return { status: 'ok', data: rowsOf(answer) };
    try {
      const items = Array.isArray(answer) ? answer : [answer];
      const out = await loaders[id]({ answer, items, args: {}, call: () => Promise.reject(new Error('not available')) });
      return { status: 'ok', data: rowsOf(out), truncated: !!(out && out.truncated) };
    } catch (e) { return { status: 'error', data: [], message: String(e && e.message || e) }; }
  }
  async function compute() {
    const next = {};
    for (const id of Object.keys(loaders).concat(Object.keys(raw.sources))) if (!next[id]) next[id] = await loadSource(id);
    const resolve = (id, seen) => {
      if (next[id]) return next[id];
      const c = calcs[id]; if (!c) return { status: loading ? 'loading' : 'missing', data: [] };
      if (seen.has(id)) return { status: 'error', data: null };
      seen.add(id);
      const ins = c.inputs.map((i) => resolve(i, seen));
      let r;
      if (ins.some((x) => x.status === 'loading')) r = { status: 'loading', data: null };
      else if (ins.some((x) => x.status !== 'ok')) r = { status: 'error', data: null, message: 'An input did not load' };
      else { try { r = { status: 'ok', data: c.fn(...ins.map((x) => x.data)) }; } catch (e) { console.error(id, e); r = { status: 'error', data: null, message: String(e && e.message || e) }; } }
      next[id] = r; return r;
    };
    Object.keys(calcs).forEach((id) => resolve(id, new Set()));
    cache = next;
  }
  function runDraws(only) {
    (only ? [only] : Object.keys(draws)).forEach((name) => {
      if (!draws[name]) return;
      document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => {
        if (el.closest('[hidden]')) return;
        const d = draws[name];
        try {
          if (typeof d === 'function') d(el);
          else { if (!made.has(el)) made.set(el, d.mount ? d.mount(el) : undefined); if (d.update) d.update(el, made.get(el)); }
        } catch (e) { console.error('draw ' + name, e); }
      });
    });
  }
  let resizeT;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => runDraws(), 150); });
  return {
    colors,
    loader: (id, o) => { loaders[id] = o.fn; },
    calc: (id, o) => { calcs[id] = o; },
    draw: (name, f) => { if (f === undefined) { runDraws(name); return; } draws[name] = f; },
    data: (id) => cache[id] || { status: loading ? 'loading' : 'missing', data: [] },
    params: () => ({}), setParams: () => {}, resetParams: () => {},
    setLink: (name) => { try { history.replaceState(null, '', '#' + name); } catch (e) {} runDraws(); },
    refresh: () => {}, onData: () => {},
    _set: async (payload, stillLoading) => { raw = payload; loading = !!stillLoading; await compute(); runDraws(); },
    _redraw: async () => { await compute(); runDraws(); },
    _drawOnly: () => runDraws()
  };
})();
