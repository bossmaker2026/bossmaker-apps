// ---------- Sign-in, loading and refresh ----------
window.BMAPP = (function () {
  let payload = { sources: {}, errors: {} }; let timer = null;
  const $ = (id) => document.getElementById(id);
  const NAMES = { leads: 'HighLevel leads', stages: 'HighLevel pipeline', weekly: 'HighLevel weekly counts', convos: 'HighLevel conversations', calls: 'HighLevel calendar', txns: 'HighLevel payments', deals: 'HighLevel deals', whopPay: 'Whop payments', whopMem: 'Whop payment plans', fathom: 'Fathom', ads: 'Ad platforms', payroll: 'Payroll list', email: 'Instantly', disputes: 'Whop disputes', fulfill: 'Fulfillment Desk', settings: 'Settings' };

  function showLogin(msg) {
    $('bm-login').hidden = false; $('bm-app').hidden = true;
    const e = $('bm-login-err'); e.hidden = !msg; e.textContent = msg || '';
  }
  async function api(path, opts) {
    const r = await fetch(path, Object.assign({ credentials: 'same-origin', headers: { 'content-type': 'application/json' } }, opts || {}));
    if (r.status === 401) { showLogin(); throw new Error('signed out'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('Error ' + r.status));
    return data;
  }
  function stamp(at) {
    const el = $('bm-updated'); if (!el) return;
    el.textContent = at ? 'Updated ' + new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : 'Loading…';
  }
  function showErrors() {
    const el = $('bm-errors'); if (!el) return;
    const names = Object.keys(payload.errors || {});
    el.hidden = !names.length;
    el.textContent = names.length ? "Couldn't load: " + names.map((n) => (NAMES[n] || n) + ' (' + payload.errors[n] + ')').join(' · ') : '';
  }
  async function load(fresh) {
    const btn = $('bm-refresh'); if (btn) btn.disabled = true; stamp(null);
    try {
      const owner = window.BMROLE === 'owner';
      const [data, pay, set] = await Promise.all([api('/api/data' + (fresh ? '?fresh=1' : '')), owner ? api('/api/payroll').catch((e) => ({ error: e.message })) : Promise.resolve(null), owner ? api('/api/settings').catch((e) => ({ error: e.message })) : Promise.resolve(null)]);
      payload = data;
      if (pay && pay.rows) payload.sources.payroll = pay.rows; else if (pay && pay.error) payload.errors.payroll = pay.error;
      if (set && set.settings) payload.sources.settings = [set.settings]; else if (set && set.error) payload.errors.settings = set.error;
      await dash._set(payload, false); stamp(data.at); showErrors();
    } catch (e) { if (e.message !== 'signed out') { const el = $('bm-errors'); el.hidden = false; el.textContent = "Couldn't refresh: " + e.message; } }
    if (btn) btn.disabled = false;
  }
  async function start() {
    let me;
    try { me = await api('/api/me'); window.BMME = me; } catch (e) { return; }
    window.BMROLE = me.role;
    document.body.setAttribute('data-role', me.role);
    $('bm-login').hidden = true; $('bm-app').hidden = false;
    $('bm-user').textContent = me.name; $('bm-version').textContent = 'v' + me.version;
    if (me.role !== 'owner' && (!location.hash || document.querySelector('.bm-tab.owner-only[data-tab="' + location.hash.slice(1) + '"]'))) { const b = document.querySelector('.bm-tab[data-tab="leads"]'); if (b) b.click(); }
    await dash._set({ sources: {}, errors: {} }, true);
    await load(false);
    clearInterval(timer); timer = setInterval(() => { if (!document.hidden) load(false); }, 120000);
  }
  document.addEventListener('DOMContentLoaded', () => {
    $('bm-login-form').addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = ev.target; const btn = f.querySelector('button'); btn.disabled = true;
      try {
        const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: f.email.value, password: f.password.value }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) showLogin(d.error || 'Could not sign in.'); else { f.password.value = ''; await start(); }
      } finally { btn.disabled = false; }
    });
    $('bm-refresh').addEventListener('click', () => load(true));
    $('bm-logout').addEventListener('click', async () => { if (window.BMME && window.BMME.via === 'access') { location.href = '/cdn-cgi/access/logout'; return; } await fetch('/api/logout', { credentials: 'same-origin' }); clearInterval(timer); showLogin(); });
    start();
  });
  return {
    async savePayroll(row) { const d = await api('/api/payroll', { method: 'POST', body: JSON.stringify(row) }); payload.sources.payroll = d.rows; delete payload.errors.payroll; await dash._redraw(); },
    async saveSettings(st) { const d = await api('/api/settings', { method: 'POST', body: JSON.stringify(st) }); payload.sources.settings = [d.settings]; delete payload.errors.settings; await dash._redraw(); },
    async removePayroll(id) { const d = await api('/api/payroll?id=' + encodeURIComponent(id), { method: 'DELETE' }); payload.sources.payroll = d.rows; await dash._redraw(); }
  };
})();
