
// ---------- Tables ----------
dash.draw('queue', {
  mount: () => setInterval(() => dash.draw('queue'), 60000),
  update: (tb) => {
    const s = dash.data('queue');
    BM.table(tb, 'queue', s.status === 'ok' ? s.data : [], 7, (tr, r) => {
      tr.dataset.key = encodeURIComponent(r.contactId);
      BM.cell(tr, BM.link(r.name || 'Unnamed lead', BM.GHL + encodeURIComponent(r.contactId)));
      BM.cell(tr, r.stage);
      BM.cell(tr, BM.when(r.createdAt));
      const mins = (Date.now() - new Date(r.createdAt).getTime()) / 60000;
      if (r.touched === 'No') { const td = BM.cell(tr, BM.ago(r.createdAt)); if (mins > 5) td.className = 'bm-bad'; }
      else BM.cell(tr, '—');
      BM.cell(tr, r.touched === 'No' ? BM.pill(mins > 5 ? 'None, past 5 min' : 'None yet', mins > 5 ? 'bad' : 'warn') : r.touched === 'Unknown' ? BM.pill('No recent activity to check', '') : BM.pill(BM.ago(r.lastHumanTouchAt) + ' ago', 'ok'));
      BM.cell(tr, r.owner);
      BM.cell(tr, r.phone);
    }, 'No new leads in the last 3 days.');
  },
  unmount: (tb, t) => clearInterval(t)
});

dash.draw('setter', (tb) => {
  const s = dash.data('setterToday');
  BM.table(tb, 'setterToday', s.status === 'ok' ? s.data : [], 3, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.owner);
    BM.cell(tr, r.owner); BM.cell(tr, r.touchedToday, 'num'); const td = BM.cell(tr, r.unread, 'num'); if (r.unread > 0) td.classList.add('bm-warn');
  }, 'No lead conversations yet today.');
});

dash.draw('replies', (tb) => {
  const s = dash.data('replies');
  BM.table(tb, 'replies', s.status === 'ok' ? s.data.slice(0, 12) : [], 3, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.contactId);
    BM.cell(tr, BM.link(r.name || 'Unnamed', BM.GHL + encodeURIComponent(r.contactId)));
    BM.cell(tr, BM.ago(r.lastMessageAt) + ' ago'); BM.cell(tr, r.owner);
  }, 'Nobody is waiting on a reply.');
});

dash.draw('upcoming', (tb) => {
  const s = dash.data('calls'); const now = Date.now();
  const rows = s.status === 'ok' ? s.data.filter((c) => new Date(c.start).getTime() >= now - 3600e3 && c.status !== 'cancelled' && c.status !== 'invalid' && c.calendar !== 'Customer support') : [];
  BM.table(tb, 'calls', rows, 3, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.id);
    BM.cell(tr, BM.when(r.start)); BM.cell(tr, r.contactId ? BM.link(r.title, BM.GHL + encodeURIComponent(r.contactId)) : r.title); BM.cell(tr, r.calendar);
  }, 'Nothing booked in the next two weeks.');
});

dash.draw('unloggedList', (tb) => {
  const s = dash.data('calls'); const now = Date.now(); const m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0);
  const rows = s.status === 'ok' ? s.data.filter((c) => (c.calendar === 'Sales call' || c.calendar === 'Strategy session') && (c.status === 'confirmed' || c.status === 'new') && new Date(c.start).getTime() < now && new Date(c.start) >= m0) : [];
  BM.table(tb, 'calls', rows, 3, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.id);
    BM.cell(tr, BM.when(r.start)); BM.cell(tr, r.contactId ? BM.link(r.title, BM.GHL + encodeURIComponent(r.contactId)) : r.title); BM.cell(tr, r.calendar);
  }, 'Every past call has an outcome logged.');
});

dash.draw('recordings', (tb) => {
  const s = dash.data('fathom');
  BM.table(tb, 'fathom', s.status === 'ok' ? s.data.slice(0, 12) : [], 3, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.id);
    BM.cell(tr, BM.day(r.date)); BM.cell(tr, BM.link(r.title, r.url)); BM.cell(tr, r.invitees);
  }, 'No recorded calls found.');
});

dash.draw('dues', (tb) => {
  const s = dash.data('dues'); const now = Date.now();
  BM.table(tb, 'dues', s.status === 'ok' ? s.data : [], 4, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.key);
    const late = r.pastDue || new Date(r.due).getTime() < now;
    const td = BM.cell(tr, BM.day(r.due)); if (late) td.className = 'bm-bad';
    BM.cell(tr, r.name); BM.cell(tr, r.what); BM.cell(tr, BM.money(r.amount), 'num');
  }, 'No payments scheduled.');
});

dash.draw('failed', (tb) => {
  const s = dash.data('failed');
  BM.table(tb, 'failed', s.status === 'ok' ? s.data : [], 4, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.key);
    BM.cell(tr, BM.day(r.date)); BM.cell(tr, r.name); BM.cell(tr, BM.money(r.amount), 'num'); BM.cell(tr, r.reason);
  }, 'No failed payments in the last 90 days.');
});

dash.draw('ledger', (tb) => {
  const s = dash.data('cash');
  BM.table(tb, 'cash', s.status === 'ok' ? s.data.slice(0, 15) : [], 5, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.key);
    BM.cell(tr, BM.day(r.date)); BM.cell(tr, r.name); BM.cell(tr, r.product); BM.cell(tr, r.rail); BM.cell(tr, BM.money(r.amount), 'num');
  }, 'No payments yet.');
});

dash.draw('deals', (tb) => {
  const s = dash.data('deals');
  BM.table(tb, 'deals', s.status === 'ok' ? s.data : [], 6, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.id);
    BM.cell(tr, BM.link(r.name, BM.GHL + encodeURIComponent(r.contactId))); BM.cell(tr, r.offer); BM.cell(tr, r.plan);
    BM.cell(tr, BM.pill(r.status === 'won' ? 'Won' : r.status === 'open' ? 'Open' : r.status === 'lost' ? 'Lost' : r.status, r.status === 'won' ? 'ok' : r.status === 'lost' ? 'bad' : ''));
    BM.cell(tr, BM.money(r.value), 'num'); BM.cell(tr, BM.day(r.createdAt));
  }, 'No deals yet.');
});
