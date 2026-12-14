// ---------- New charts ----------
function bmStacked(box, rows, keyFn, labelFn, series, opts) {
  box.replaceChildren();
  const W = box.clientWidth || 600; const H = (opts && opts.h) || 210; const m = { t: 18, r: 8, b: 26, l: 34 };
  const totals = rows.map((r) => series.reduce((s, k) => s + (r[k.key] || 0), 0));
  const y = d3.scaleLinear().domain([0, Math.max(1, d3.max(totals) || 1)]).nice().range([H - m.b, m.t]);
  const x = d3.scaleBand().domain(rows.map(keyFn)).range([m.l, W - m.r]).padding(0.25);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', (opts && opts.label) || 'Chart');
  svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format('d')).tickSize(-(W - m.l - m.r))).call((g) => { g.select('.domain').remove(); g.selectAll('line').style('stroke', 'var(--cds-chart-grid)'); });
  const every = Math.ceil(rows.length / Math.max(1, Math.floor((W - m.l) / 46)));
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickSize(0).tickFormat((k, i) => (i % every === 0 ? labelFn(k) : ''))).call((g) => g.select('.domain').style('stroke', 'var(--cds-chart-axis)')).selectAll('text').attr('dy', '1.1em');
  const tip = bmTip(box);
  rows.forEach((r, i) => {
    let acc = 0;
    series.forEach((sr) => {
      const v = r[sr.key] || 0; if (!v) return;
      svg.append('rect').attr('x', x(keyFn(r))).attr('width', x.bandwidth()).attr('y', y(acc + v)).attr('height', y(acc) - y(acc + v)).style('fill', sr.color)
        .on('mousemove', (ev) => { tip.hidden = false; tip.textContent = labelFn(keyFn(r)) + ': ' + series.map((q) => q.name + ' ' + (r[q.key] || 0)).join(' · '); const b = box.getBoundingClientRect(); tip.style.left = Math.max(0, Math.min(ev.clientX - b.left + 12, W - 260)) + 'px'; tip.style.top = (ev.clientY - b.top - 34) + 'px'; })
        .on('mouseleave', () => { tip.hidden = true; });
      acc += v;
    });
    if (totals[i]) svg.append('text').attr('x', x(keyFn(r)) + x.bandwidth() / 2).attr('y', y(totals[i]) - 4).attr('text-anchor', 'middle').style('fill', 'var(--color-fg)').text(totals[i]);
  });
}
const bmFail = (box, id, msg) => { const s = dash.data(id); box.replaceChildren(); box.textContent = s.status === 'error' ? msg : '—'; };
const bmDay = (k) => { const [y, mo, d] = k.split('-'); return new Date(+y, +mo - 1, +d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };

dash.draw('weeklyChart', (box) => {
  const s = dash.data('weekly'); if (s.status !== 'ok') return bmFail(box, 'weekly', "Couldn't load lead counts.");
  bmStacked(box, s.data, (r) => r.weekStart, (k) => new Date(k).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    [{ key: 'booked', name: 'Booked', color: dash.colors[0] }, { key: 'qualifiedNotBooked', name: 'Qualified', color: dash.colors[1] }, { key: 'other', name: 'Other', color: dash.colors[3] || 'var(--cds-chart-muted)' }], { label: 'New leads per week by outcome' });
});

dash.draw('dailyChart', (box) => {
  const s = dash.data('leadsByDay'); if (s.status !== 'ok') return bmFail(box, 'leadsByDay', "Couldn't load leads.");
  bmStacked(box, s.data, (r) => r.day, bmDay,
    [{ key: 'booked', name: 'Booked', color: dash.colors[0] }, { key: 'qualified', name: 'Qualified', color: dash.colors[1] }, { key: 'other', name: 'Other', color: dash.colors[3] || 'var(--cds-chart-muted)' }], { label: 'New leads per day by outcome' });
});

dash.draw('callsWeekChart', (box) => {
  const s = dash.data('callsByWeek'); if (s.status !== 'ok') return bmFail(box, 'callsByWeek', "Couldn't load calls.");
  if (!s.data.length) { box.replaceChildren(); box.textContent = 'No sales calls this month yet.'; return; }
  bmStacked(box, s.data, (r) => r.week, (k) => 'Wk of ' + bmDay(k),
    [{ key: 'showed', name: 'Showed', color: 'var(--color-ok)' }, { key: 'noshow', name: 'No-show', color: 'var(--color-bad)' }, { key: 'notLogged', name: 'Not logged', color: 'var(--color-warn)' }, { key: 'cancelled', name: 'Cancelled', color: 'var(--cds-chart-muted)' }, { key: 'ahead', name: 'Booked ahead', color: dash.colors[0] }], { label: 'Sales calls per week by outcome' });
});

dash.draw('campaignChart', (box) => {
  const s = dash.data('campaigns'); if (s.status !== 'ok') return bmFail(box, 'campaigns', "Couldn't load campaigns.");
  box.replaceChildren();
  const rows = s.data; if (!rows.length) { box.textContent = 'No leads in the last 10 days.'; return; }
  const W = box.clientWidth || 600; const rowH = 30; const H = rows.length * rowH + 8;
  const lw = Math.min(W * 0.5, 240); const short = (t) => (t.length > 34 ? t.slice(0, 33) + '…' : t);
  const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.leads) || 1]).range([0, Math.max(40, W - lw - 70)]);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Leads and qualified leads by campaign');
  const tip = bmTip(box);
  const g = svg.selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rowH + 4})`);
  g.append('text').attr('x', lw - 8).attr('y', rowH / 2 - 2).attr('text-anchor', 'end').attr('dominant-baseline', 'middle').text((r) => short(r.campaign));
  g.append('rect').attr('x', lw).attr('y', 3).attr('height', rowH - 12).attr('rx', 2).attr('width', (r) => Math.max(1, x(r.leads))).style('fill', dash.colors[3] || 'var(--cds-chart-muted)');
  g.append('rect').attr('x', lw).attr('y', 3).attr('height', rowH - 12).attr('rx', 2).attr('width', (r) => (r.qualified ? Math.max(1, x(r.qualified)) : 0)).style('fill', dash.colors[1]);
  g.append('text').attr('x', (r) => lw + x(r.leads) + 6).attr('y', rowH / 2 - 2).attr('dominant-baseline', 'middle').style('fill', 'var(--color-fg)').text((r) => r.qualified + '/' + r.leads + ' (' + Math.round(r.rate * 100) + '%)');
  g.append('rect').attr('x', 0).attr('y', 0).attr('width', W).attr('height', rowH).style('fill', 'transparent')
    .on('mousemove', (ev, r) => { tip.hidden = false; tip.textContent = r.campaign + ': ' + r.leads + ' leads, ' + r.qualified + ' qualified'; const b = box.getBoundingClientRect(); tip.style.left = Math.max(0, Math.min(ev.clientX - b.left + 12, W - 300)) + 'px'; tip.style.top = (ev.clientY - b.top - 34) + 'px'; })
    .on('mouseleave', () => { tip.hidden = true; });
});

dash.draw('touchBar', (box) => {
  const r = BM.one('queueStats'); box.replaceChildren(); if (!r) { box.textContent = '—'; return; }
  const W = box.clientWidth || 600; const H = 56; const tot = r.total || 1;
  const parts = [{ n: r.touched, c: 'var(--color-ok)', l: 'Touched' }, { n: r.untouched, c: 'var(--color-bad)', l: 'No touch' }, { n: r.unknown || 0, c: 'var(--cds-chart-muted)', l: 'Unknown' }];
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'New leads by human touch status');
  let x0 = 0;
  parts.forEach((p) => { if (!p.n) return; const w = (p.n / tot) * W; svg.append('rect').attr('x', x0).attr('y', 4).attr('width', Math.max(1, w - 2)).attr('height', 22).attr('rx', 3).style('fill', p.c); if (w > 70) svg.append('text').attr('x', x0 + 6).attr('y', 44).text(p.l + ' ' + p.n); x0 += w; });
});

dash.draw('payVsCash', (box) => {
  const c = BM.one('cashStats'); const p = BM.one('payrollStats'); box.replaceChildren();
  if (!c || !p) { box.textContent = '—'; return; }
  const rows = [{ k: 'Cash collected', v: c.thisMonth, col: dash.colors[0] }, { k: 'Payroll (2 paydays)', v: p.perPayday * 2, col: 'var(--color-warn)' }, { k: 'All fixed costs', v: c.costs, col: 'var(--color-bad)' }];
  const W = box.clientWidth || 500; const rowH = 40; const H = rows.length * rowH + 6; const lw = 140;
  const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.v) || 1]).range([0, Math.max(40, W - lw - 70)]);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Cash this month compared with payroll and fixed costs');
  const g = svg.selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rowH + 4})`);
  g.append('text').attr('x', lw - 8).attr('y', rowH / 2 - 4).attr('text-anchor', 'end').attr('dominant-baseline', 'middle').text((r) => r.k);
  g.append('rect').attr('x', lw).attr('y', 4).attr('height', rowH - 16).attr('rx', 3).attr('width', (r) => Math.max(1, x(r.v))).style('fill', (r) => r.col);
  g.append('text').attr('x', (r) => lw + x(r.v) + 6).attr('y', rowH / 2 - 4).attr('dominant-baseline', 'middle').style('fill', 'var(--color-fg)').text((r) => BM.money(r.v));
});

function bmSpark(box, vals, labels, fmt) {
  box.replaceChildren(); const W = box.clientWidth || 160; const H = 34; if (!vals.length) return;
  const x = d3.scaleBand().domain(vals.map((v, i) => i)).range([0, W]).padding(0.25);
  const y = d3.scaleLinear().domain([0, d3.max(vals) || 1]).range([H - 2, 2]);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', labels.map((l, i) => l + ' ' + fmt(vals[i])).join(', '));
  const tip = bmTip(box);
  svg.selectAll('rect').data(vals).join('rect').attr('x', (v, i) => x(i)).attr('width', x.bandwidth()).attr('y', (v) => y(v)).attr('height', (v) => Math.max(1, H - 2 - y(v))).attr('rx', 1)
    .style('fill', (v, i) => (i === vals.length - 1 ? dash.colors[0] : 'var(--cds-chart-muted)'))
    .on('mousemove', (ev, v) => { const i = vals.indexOf(v); tip.hidden = false; tip.textContent = labels[i] + ': ' + fmt(v); const b = box.getBoundingClientRect(); tip.style.left = Math.max(0, Math.min(ev.clientX - b.left + 8, W - 120)) + 'px'; tip.style.top = '-26px'; })
    .on('mouseleave', () => { tip.hidden = true; });
}
dash.draw('sparkCash', (box) => { const s = dash.data('cashByMonth'); if (s.status !== 'ok') { box.replaceChildren(); return; } bmSpark(box, s.data.map((r) => r.cash), s.data.map((r) => { const [y, m] = r.month.split('-'); return new Date(+y, +m - 1, 15).toLocaleDateString('en-US', { month: 'short' }); }), BM.short); });
dash.draw('sparkLeads', (box) => { const s = dash.data('weekly'); if (s.status !== 'ok') { box.replaceChildren(); return; } bmSpark(box, s.data.map((r) => r.total), s.data.map((r) => 'Week of ' + new Date(r.weekStart).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })), String); });
