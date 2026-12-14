// ---------- Ads: every connected ad platform, matched to the HighLevel leads each ad brought in ----------
dash.loader('ads', {
  description: 'One row per ad from each connected ad platform for the last 10 days.',
  fn: ({ answer }) => {
    const a = answer || {};
    return { rows: (a.rows || []).map((r) => ({ platform: r.platform, campaign: r.campaign || '', adset: r.adset || '', ad: r.ad || '', spend: Number(r.spend) || 0, impressions: Number(r.impressions) || 0, clicks: Number(r.clicks) || 0, platformLeads: Number(r.platformLeads) || 0 })), platforms: a.platforms || [] };
  }
});

dash.calc('adsRanked', {
  title: 'Ads ranked by cost per qualified lead',
  description: 'Each ad (campaign + ad name) with its spend from the ad platform and the leads, qualified leads and booked calls HighLevel attributes to it, last 10 days.',
  inputs: ['ads', 'leads'],
  fn: (ads, leads) => {
    const norm = (s) => String(s || '').toLowerCase().replace(/\+/g, ' ').replace(/\s+/g, ' ').trim(); // URL tags store spaces as +
    const since = Date.now() - 10 * 864e5;
    const good = ['Qualified - Did Not Book', 'Interested - Follow Up', 'Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid'];
    const booked = ['Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid'];
    const by = {};
    ads.forEach((a) => {
      const k = a.platform + '|' + norm(a.campaign) + '|' + norm(a.ad);
      by[k] = by[k] || { key: k, platform: a.platform, campaign: a.campaign, ad: a.ad, spend: 0, impressions: 0, clicks: 0, platformLeads: 0, leads: 0, qualified: 0, booked: 0 };
      const r = by[k]; r.spend += a.spend; r.impressions += a.impressions; r.clicks += a.clicks; r.platformLeads += a.platformLeads;
    });
    const index = {}; Object.values(by).forEach((r) => { index[norm(r.campaign) + '|' + norm(r.ad)] = r; });
    leads.filter((l) => new Date(l.createdAt).getTime() >= since).forEach((l) => {
      const r = index[norm(l.campaign) + '|' + norm(l.ad)]; if (!r) return;
      r.leads++; if (good.indexOf(l.stage) >= 0) r.qualified++; if (booked.indexOf(l.stage) >= 0) r.booked++;
    });
    const rows = Object.values(by).filter((r) => r.spend > 0 || r.leads > 0).map((r) => Object.assign(r, {
      ctr: r.impressions ? r.clicks / r.impressions : null, cpl: r.leads ? r.spend / r.leads : null, cpql: r.qualified ? r.spend / r.qualified : null
    }));
    const cpqls = rows.filter((r) => r.cpql != null).map((r) => r.cpql).sort((a, b) => a - b);
    const median = cpqls.length ? cpqls[Math.floor((cpqls.length - 1) / 2)] : null; // lower middle, so only the cheaper half is marked Scale
    rows.forEach((r) => {
      r.verdict = r.qualified >= 2 && median != null && r.cpql <= median ? 'Scale' : r.spend >= 150 && r.qualified === 0 ? 'Cut' : r.qualified === 0 ? 'Watch' : 'Keep';
    });
    rows.sort((a, b) => (a.cpql == null ? 1 : 0) - (b.cpql == null ? 1 : 0) || (a.cpql || 0) - (b.cpql || 0) || b.spend - a.spend);
    rows.forEach((r, i) => { r.rank = i + 1; });
    return rows;
  }
});

dash.calc('adStats', {
  title: 'Ad totals',
  description: 'Spend, leads, qualified leads and cost per qualified lead across all connected ad platforms, last 10 days.',
  inputs: ['adsRanked', 'ads'],
  fn: (adsRanked, ads) => {
    const spend = adsRanked.reduce((s, r) => s + r.spend, 0); const leads = adsRanked.reduce((s, r) => s + r.leads, 0); const q = adsRanked.reduce((s, r) => s + r.qualified, 0); const b = adsRanked.reduce((s, r) => s + r.booked, 0);
    const platforms = Array.from(new Set(ads.map((a) => a.platform)));
    return [{ spend, leads, qualified: q, booked: b, cpl: leads ? spend / leads : null, cpql: q ? spend / q : null, cpb: b ? spend / b : null, platforms: platforms.join(', '), connected: platforms.length > 0 }];
  }
});

dash.calc('insAds', {
  title: 'Suggestions: ads',
  description: 'Rules on which ads to scale, which to cut, and overall cost per qualified lead.',
  inputs: ['adsRanked', 'adStats'],
  fn: (adsRanked, adStats) => {
    const out = []; const s = adStats[0]; const fm = (n) => '$' + Math.round(n).toLocaleString('en-US');
    if (!s || !s.connected) { out.push({ sev: 3, title: 'No ad platform connected yet', detail: 'Add your Meta ad account to the server settings to see spend and rank every ad.', action: 'Set META_ACCESS_TOKEN and META_AD_ACCOUNT_ID (see the setup guide).' }); return out; }
    const scale = adsRanked.filter((r) => r.verdict === 'Scale');
    if (scale.length) out.push({ sev: 3, title: 'Scale: ' + scale[0].ad + ' (' + scale[0].platform + ')', detail: scale[0].qualified + ' qualified leads at ' + fm(scale[0].cpql) + ' each from ' + fm(scale[0].spend) + ' spend. Campaign: ' + scale[0].campaign + '.', action: 'Raise its budget 20% and watch cost per qualified lead for 3 days.' });
    const cut = adsRanked.filter((r) => r.verdict === 'Cut');
    if (cut.length) out.push({ sev: 2, title: 'Cut ' + cut.length + ' ad' + (cut.length > 1 ? 's' : '') + ' with spend and no qualified leads', detail: cut.slice(0, 3).map((r) => r.ad + ' (' + fm(r.spend) + ')').join(', ') + '.', action: 'Pause them and move the budget to the top-ranked ad.' });
    if (s.cpql != null) out.push({ sev: s.cpql > 400 ? 2 : 4, title: 'Cost per qualified lead: ' + fm(s.cpql), detail: fm(s.spend) + ' spend, ' + s.qualified + ' qualified and ' + s.booked + ' booked in 10 days' + (s.cpb ? ' (' + fm(s.cpb) + ' per booked call)' : '') + '.', action: s.cpql > 400 ? 'Cut the weakest ads before raising any budget.' : 'Healthy for a $9,800 offer; keep scaling what works.' });
    const unmatched = adsRanked.filter((r) => r.spend >= 50 && r.leads === 0 && r.platformLeads > 0);
    if (unmatched.length) out.push({ sev: 2, title: unmatched.length + ' ad' + (unmatched.length > 1 ? 's' : '') + ' report leads that HighLevel can’t match', detail: unmatched.slice(0, 3).map((r) => r.ad).join(', ') + '.', action: 'Check the URL tags on these ads: utm_campaign must be the campaign name and utm_content the ad name.' });
    return out.sort((a, b) => a.sev - b.sev);
  }
});

dash.draw('ad-spend', (el) => BM.text(el, 'adStats', () => BM.money(BM.one('adStats').spend)));
dash.draw('ad-cpl', (el) => BM.text(el, 'adStats', () => BM.money(BM.one('adStats').cpl)));
dash.draw('ad-cpql', (el) => BM.text(el, 'adStats', () => BM.money(BM.one('adStats').cpql)));
dash.draw('ad-cpb', (el) => BM.text(el, 'adStats', () => BM.money(BM.one('adStats').cpb)));
dash.draw('ad-platforms', (el) => { const r = BM.one('adStats'); el.textContent = r ? (r.platforms || 'none connected') : '—'; });

dash.draw('adsTable', (tb) => {
  const s = dash.data('adsRanked');
  BM.table(tb, 'adsRanked', s.status === 'ok' ? s.data : [], 9, (tr, r) => {
    BM.cell(tr, String(r.rank), 'num');
    const who = document.createElement('div'); const a = document.createElement('div'); a.textContent = r.ad || '(no ad name)'; a.style.fontWeight = '500'; const c = document.createElement('div'); c.textContent = r.platform + ' · ' + r.campaign; c.className = 'bm-note'; c.style.margin = '0'; who.appendChild(a); who.appendChild(c);
    BM.cell(tr, who);
    BM.cell(tr, BM.money(r.spend), 'num'); BM.cell(tr, r.ctr == null ? '—' : (r.ctr * 100).toFixed(1) + '%', 'num');
    BM.cell(tr, String(r.leads), 'num'); BM.cell(tr, String(r.qualified), 'num'); BM.cell(tr, String(r.booked), 'num');
    BM.cell(tr, r.cpql == null ? '—' : BM.money(r.cpql), 'num');
    BM.cell(tr, BM.pill(r.verdict, r.verdict === 'Scale' ? 'ok' : r.verdict === 'Cut' ? 'bad' : r.verdict === 'Watch' ? 'warn' : ''));
  }, 'No ad spend in the last 10 days, or no ad platform is connected yet.');
});

dash.draw('adsChart', (box) => {
  const s = dash.data('adsRanked'); box.replaceChildren();
  if (s.status !== 'ok') { box.textContent = s.status === 'error' ? "Couldn't load ads." : '—'; return; }
  const rows = s.data.slice().sort((a, b) => b.spend - a.spend).slice(0, 10);
  if (!rows.length) { box.textContent = 'No ad spend yet.'; return; }
  const W = box.clientWidth || 600; const rowH = 32; const H = rows.length * rowH + 8; const lw = Math.min(W * 0.42, 220);
  const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.spend) || 1]).range([0, Math.max(40, W - lw - 150)]);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Spend and qualified leads per ad');
  const g = svg.selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rowH + 4})`);
  const short = (t) => (t.length > 28 ? t.slice(0, 27) + '…' : t);
  g.append('text').attr('x', lw - 8).attr('y', rowH / 2 - 2).attr('text-anchor', 'end').attr('dominant-baseline', 'middle').text((r) => short(r.ad || r.campaign));
  g.append('rect').attr('x', lw).attr('y', 3).attr('height', rowH - 12).attr('rx', 2).attr('width', (r) => Math.max(1, x(r.spend))).style('fill', (r) => (r.verdict === 'Cut' ? 'var(--color-bad)' : r.verdict === 'Scale' ? 'var(--color-ok)' : dash.colors[0]));
  g.append('text').attr('x', (r) => lw + x(r.spend) + 6).attr('y', rowH / 2 - 2).attr('dominant-baseline', 'middle').style('fill', 'var(--color-fg)').text((r) => BM.short(r.spend) + ' · ' + r.qualified + ' qualified');
});
dash.draw('insAdsList', (ol) => bmInsList(ol, ['insAds'], 10, false));
