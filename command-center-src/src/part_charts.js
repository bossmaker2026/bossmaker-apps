
// ---------- Charts ----------
function bmTip(box) { let t = box.querySelector('.bm-tip'); if (!t) { t = document.createElement('div'); t.className = 'bm-tip'; t.hidden = true; box.appendChild(t); } return t; }
window.bmTip = bmTip;

dash.draw('stageChart', (box) => {
  const s = dash.data('stages');
  box.replaceChildren();
  if (s.status !== 'ok') { box.textContent = s.status === 'error' ? "Couldn't load the pipeline." : '—'; return; }
  const rows = s.data; const W = box.clientWidth || 600; const rowH = 34; const H = rows.length * rowH + 10;
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Open leads by pipeline stage');
  const tmp = svg.append('g'); let lw = 0;
  rows.forEach((r) => { const t = tmp.append('text').text(r.stage); lw = Math.max(lw, t.node().getComputedTextLength()); });
  tmp.remove(); lw = Math.min(lw + 12, W * 0.45);
  const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.count) || 1]).range([0, Math.max(40, W - lw - 44)]);
  const tip = bmTip(box);
  const g = svg.selectAll('g.row').data(rows).join('g').attr('class', 'row').attr('transform', (r, i) => `translate(0,${i * rowH + 5})`);
  g.append('text').attr('x', lw - 10).attr('y', rowH / 2 - 2).attr('text-anchor', 'end').attr('dominant-baseline', 'middle').text((r) => r.stage);
  g.append('rect').attr('x', lw).attr('y', 4).attr('height', rowH - 14).attr('rx', 3).attr('width', (r) => Math.max(1, x(r.count))).style('fill', dash.colors[0])
    .on('mousemove', (ev, r) => { tip.hidden = false; tip.textContent = `${r.stage}: ${r.count} lead${r.count === 1 ? '' : 's'}${r.openValue ? ' · ' + BM.money(r.openValue) + ' open value' : ''}`; const b = box.getBoundingClientRect(); tip.style.left = Math.min(ev.clientX - b.left + 12, W - 220) + 'px'; tip.style.top = (ev.clientY - b.top - 30) + 'px'; })
    .on('mouseleave', () => { tip.hidden = true; });
  g.append('text').attr('x', (r) => lw + x(r.count) + 6).attr('y', rowH / 2 - 2).attr('dominant-baseline', 'middle').style('fill', 'var(--color-fg)').text((r) => r.count);
});

dash.draw('cashChart', (box) => {
  const s = dash.data('cashByMonth'); const st = BM.one('cashStats');
  box.replaceChildren();
  if (s.status !== 'ok') { box.textContent = s.status === 'error' ? "Couldn't load payments." : '—'; return; }
  const rows = s.data; const W = box.clientWidth || 600; const H = 220; const m = { t: 16, r: 12, b: 28, l: 52 };
  const costs = st ? st.costs : 0;
  const y = d3.scaleLinear().domain([0, Math.max(costs, d3.max(rows, (r) => r.cash) || 0) * 1.15 || 1]).nice().range([H - m.b, m.t]);
  const x = d3.scaleBand().domain(rows.map((r) => r.month)).range([m.l, W - m.r]).padding(0.3);
  const lab = (k) => { const [yy, mm] = k.split('-'); return new Date(Date.UTC(+yy, +mm - 1, 15)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }); };
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Cash collected per month for the last six months, against monthly costs');
  svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat((v) => BM.short(v)).tickSize(-(W - m.l - m.r))).call((g) => { g.select('.domain').remove(); g.selectAll('line').style('stroke', 'var(--cds-chart-grid)'); });
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickFormat(lab).tickSize(0)).call((g) => g.select('.domain').style('stroke', 'var(--cds-chart-axis)')).selectAll('text').attr('dy', '1.1em');
  const tip = bmTip(box);
  svg.selectAll('rect.bar').data(rows).join('rect').attr('class', 'bar').attr('x', (r) => x(r.month)).attr('width', x.bandwidth()).attr('y', (r) => y(r.cash)).attr('height', (r) => y(0) - y(r.cash)).attr('rx', 3).style('fill', dash.colors[0])
    .on('mousemove', (ev, r) => { tip.hidden = false; tip.textContent = `${lab(r.month)}: ${BM.money(r.cash)}`; const b = box.getBoundingClientRect(); tip.style.left = Math.min(ev.clientX - b.left + 12, W - 140) + 'px'; tip.style.top = (ev.clientY - b.top - 30) + 'px'; })
    .on('mouseleave', () => { tip.hidden = true; });
  svg.selectAll('text.val').data(rows).join('text').attr('class', 'val').attr('x', (r) => x(r.month) + x.bandwidth() / 2).attr('y', (r) => y(r.cash) - 5).attr('text-anchor', 'middle').style('fill', 'var(--color-fg)').text((r) => (r.cash ? BM.short(r.cash) : '$0'));
  if (costs) {
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(costs)).attr('y2', y(costs)).style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '5 4');
    svg.append('text').attr('x', W - m.r).attr('y', y(costs) - 5).attr('text-anchor', 'end').text('Costs ' + BM.short(costs) + '/mo');
  }
});
