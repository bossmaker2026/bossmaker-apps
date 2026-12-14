// ---------- Weekly lead flow (8 weeks, one count query per week) ----------
dash.loader('weekly', {
  description: 'Counts new Sales Pipeline leads in each of the last 8 weeks by the stage they are in now.',
  fn: ({ items }) => {
    const parse = (a) => {
      if (!a || a.success === false) throw new Error('HighLevel returned no data');
      const d = a.data || a; const c = {}; (d.stageAggregations || []).forEach((x) => { c[x.pipelineStageId] = Number(x.totalCount) || 0; });
      const booked = (c['3aca3428-5625-457b-91f8-c516858a8ff2'] || 0) + (c['06aaefa2-9551-444c-a51c-0205549ee9f6'] || 0) + (c['9d48d7ce-f1d3-46e9-a3b1-5c82cf8336ff'] || 0);
      const qualOnly = (c['7e09c373-fd40-4b61-9f72-992a315a1ac7'] || 0) + (c['48443b80-5957-461b-a302-9358d33ccbac'] || 0);
      const total = Number(d.total) || 0;
      return { total, booked, qualifiedNotBooked: qualOnly, other: Math.max(0, total - booked - qualOnly) };
    };
    return { rows: (items || []).map((w) => Object.assign({ weekStart: w.weekStart }, parse(w.answer))) };
  }
});

dash.calc('weekStats', {
  title: 'Lead volume this week vs last',
  description: 'New leads in the last 7 days against the 7 days before, and the share that qualified.',
  inputs: ['weekly'],
  fn: (weekly) => {
    const a = weekly[weekly.length - 1] || { total: 0, booked: 0, qualifiedNotBooked: 0 }; const b = weekly[weekly.length - 2] || { total: 0, booked: 0, qualifiedNotBooked: 0 };
    const q = (w) => (w.total ? (w.booked + w.qualifiedNotBooked) / w.total : null);
    return [{ thisWeek: a.total, lastWeek: b.total, change: b.total ? (a.total - b.total) / b.total : null, qualRate: q(a), qualRateLast: q(b), bookedThisWeek: a.booked, avg8: weekly.length ? weekly.reduce((s, w) => s + w.total, 0) / weekly.length : 0 }];
  }
});

dash.calc('leadsByDay', {
  title: 'New leads per day',
  description: 'New Sales Pipeline leads on each of the last 10 days, split by where they are now.',
  inputs: ['leads'],
  fn: (leads) => {
    const out = []; const t = new Date(); t.setHours(0, 0, 0, 0);
    const booked = ['Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid']; const qual = ['Qualified - Did Not Book', 'Interested - Follow Up'];
    for (let i = 9; i >= 0; i--) {
      const a = new Date(t); a.setDate(a.getDate() - i); const b = new Date(a); b.setDate(b.getDate() + 1);
      const day = leads.filter((l) => { const d = new Date(l.createdAt); return d >= a && d < b; });
      out.push({ day: a.getFullYear() + '-' + String(a.getMonth() + 1).padStart(2, '0') + '-' + String(a.getDate()).padStart(2, '0'), booked: day.filter((l) => booked.indexOf(l.stage) >= 0).length, qualified: day.filter((l) => qual.indexOf(l.stage) >= 0).length, other: day.filter((l) => booked.indexOf(l.stage) < 0 && qual.indexOf(l.stage) < 0).length });
    }
    return out;
  }
});

dash.calc('campaigns', {
  title: 'Leads by ad campaign',
  description: 'Leads from each ad campaign in the last 10 days (names matched ignoring capitals), and how many are qualified or booked now.',
  inputs: ['leads'],
  fn: (leads) => {
    const since = Date.now() - 10 * 864e5; const good = ['Qualified - Did Not Book', 'Interested - Follow Up', 'Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid'];
    const by = {};
    leads.filter((l) => new Date(l.createdAt).getTime() >= since).forEach((l) => {
      const name = (l.campaign || '').trim() || (l.source ? 'No campaign (' + l.source + ')' : 'No campaign'); const k = name.toLowerCase();
      by[k] = by[k] || { campaign: name, leads: 0, qualified: 0 }; by[k].leads += 1; if (good.indexOf(l.stage) >= 0) by[k].qualified += 1;
    });
    return Object.values(by).map((r) => Object.assign(r, { rate: r.leads ? r.qualified / r.leads : 0 })).sort((a, b) => b.leads - a.leads).slice(0, 8);
  }
});

dash.calc('callsByWeek', {
  title: 'Sales calls by week',
  description: 'Sales and strategy calls each week from the start of the month, by outcome, plus calls booked ahead.',
  inputs: ['calls'],
  fn: (calls) => {
    const now = Date.now(); const by = {};
    const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    calls.filter((c) => c.calendar === 'Sales call' || c.calendar === 'Strategy session').forEach((c) => {
      const w = monday(c.start); const k = w.getFullYear() + '-' + String(w.getMonth() + 1).padStart(2, '0') + '-' + String(w.getDate()).padStart(2, '0');
      by[k] = by[k] || { week: k, showed: 0, noshow: 0, notLogged: 0, cancelled: 0, ahead: 0 };
      const past = new Date(c.start).getTime() < now;
      if (c.status === 'showed') by[k].showed++; else if (c.status === 'noshow') by[k].noshow++; else if (c.status === 'cancelled' || c.status === 'invalid') by[k].cancelled++; else if (past) by[k].notLogged++; else by[k].ahead++;
    });
    return Object.values(by).sort((a, b) => a.week.localeCompare(b.week));
  }
});

dash.calc('pipeValue', {
  title: 'Open pipeline value',
  description: 'Open value HighLevel holds across the Sales Pipeline stages, and the part already booked on a call.',
  inputs: ['stages'],
  fn: (stages) => [{ value: stages.reduce((s, r) => s + r.openValue, 0), booked: stages.filter((r) => /Booked/.test(r.stage)).reduce((s, r) => s + r.openValue, 0) }]
});

// ---------- Suggestions: rules applied to the live numbers ----------
// Each returns rows {sev, title, detail, action}: 1 urgent, 2 watch, 3 opportunity, 4 going well.
dash.calc('insLeads', {
  title: 'Suggestions: leads',
  description: 'Rules on speed to lead, replies, lead volume, qualification and campaigns.',
  inputs: ['queue', 'replies', 'stages', 'weekStats', 'campaigns'],
  fn: (queue, replies, stages, weekStats, campaigns) => {
    const out = []; const now = Date.now();
    const ago = (iso) => { const m = Math.round((now - new Date(iso).getTime()) / 60000); return m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'; };
    const names = (rows) => rows.slice(0, 4).map((r) => r.name).join(', ') + (rows.length > 4 ? ' and ' + (rows.length - 4) + ' more' : '');
    const hot = queue.filter((q) => q.touched === 'No' && (q.stage === 'Qualified - Did Not Book' || q.stage === 'Interested - Follow Up'));
    const cold = queue.filter((q) => q.touched === 'No' && q.stage === 'Application Submitted');
    if (hot.length) out.push({ sev: 1, title: hot.length + ' qualified lead' + (hot.length > 1 ? 's have' : ' has') + ' never been called', detail: names(hot) + '. Longest wait: ' + ago(hot.reduce((m, q) => (q.createdAt < m ? q.createdAt : m), hot[0].createdAt)) + '.', action: 'Andrae calls these before anything else. Booking odds drop fast after the first hour.' });
    if (cold.length) out.push({ sev: 2, title: cold.length + ' new applicant' + (cold.length > 1 ? 's' : '') + ' with no human touch', detail: names(cold) + '.', action: 'One call and one text each today, even if the application is incomplete.' });
    if (replies.length) out.push({ sev: 1, title: replies.length + ' lead' + (replies.length > 1 ? 's' : '') + ' replied and ' + (replies.length > 1 ? 'are' : 'is') + ' waiting on us', detail: names(replies) + '.', action: 'Answer within the hour. A reply is the warmest signal you get.' });
    if (!hot.length && !cold.length && queue.length) out.push({ sev: 4, title: 'Every new lead has been touched', detail: queue.length + ' leads in the last 3 days, all reached by a person.', action: 'Keep the 5-minute standard.' });
    const w = weekStats[0];
    if (w && w.change != null) {
      const pct = Math.round(w.change * 100);
      if (pct <= -20) out.push({ sev: 2, title: 'Lead volume down ' + Math.abs(pct) + '% this week', detail: w.thisWeek + ' new leads in the last 7 days vs ' + w.lastWeek + ' the week before.', action: 'Check ad delivery and spend in Ads Manager before changing anything else.' });
      else if (pct >= 20) out.push({ sev: 4, title: 'Lead volume up ' + pct + '% this week', detail: w.thisWeek + ' new leads vs ' + w.lastWeek + ' the week before.', action: 'Make sure setter capacity keeps up: watch the untouched count.' });
      if (w.qualRate != null && w.qualRateLast != null && w.qualRate < w.qualRateLast - 0.1) out.push({ sev: 2, title: 'Fewer leads qualifying', detail: Math.round(w.qualRate * 100) + '% qualified this week vs ' + Math.round(w.qualRateLast * 100) + '% last week.', action: 'Look at which campaign changed. Lead quality usually follows the ad, not the form.' });
    }
    const qnb = stages.find((s) => s.stage === 'Qualified - Did Not Book');
    if (qnb && qnb.count >= 10) out.push({ sev: 3, title: qnb.count + ' qualified applicants never booked', detail: 'HighLevel values them at $' + Math.round(qnb.openValue).toLocaleString('en-US') + ' open.', action: 'Run a re-booking push: a Sendblue text plus a call block with Andrae, oldest first.' });
    const solid = campaigns.filter((c) => c.leads >= 5);
    if (solid.length >= 2) {
      const best = solid.slice().sort((a, b) => b.rate - a.rate)[0]; const worst = solid.slice().sort((a, b) => a.rate - b.rate)[0];
      if (best.rate > 0) out.push({ sev: 3, title: 'Best campaign: ' + best.campaign, detail: best.qualified + ' of ' + best.leads + ' leads qualified (' + Math.round(best.rate * 100) + '%) in 10 days.', action: 'Shift budget toward it when you next change spend.' });
      if (worst !== best && worst.rate < 0.15) out.push({ sev: 2, title: 'Weak campaign: ' + worst.campaign, detail: worst.qualified + ' of ' + worst.leads + ' leads qualified (' + Math.round(worst.rate * 100) + '%).', action: 'Pause it or fix the targeting before it eats more budget.' });
    }
    return out.sort((a, b) => a.sev - b.sev);
  }
});

dash.calc('insSales', {
  title: 'Suggestions: sales calls',
  description: 'Rules on unlogged outcomes, show rate, no-shows, the calendar ahead and follow-up calls.',
  inputs: ['callStats', 'calls', 'stages'],
  fn: (callStats, calls, stages) => {
    const out = []; const s = callStats[0]; const now = Date.now(); const m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0);
    const sales = calls.filter((c) => c.calendar === 'Sales call' || c.calendar === 'Strategy session');
    const past = sales.filter((c) => new Date(c.start).getTime() < now && new Date(c.start) >= m0);
    const unlogged = past.filter((c) => c.status === 'confirmed' || c.status === 'new');
    const ns = past.filter((c) => c.status === 'noshow');
    const nm = (rows) => rows.slice(0, 5).map((r) => r.title.replace(/^(Strategy Session with|Follow-up with The Boss Maker:)\s*/i, '')).join(', ') + (rows.length > 5 ? ' and ' + (rows.length - 5) + ' more' : '');
    if (unlogged.length) out.push({ sev: unlogged.length >= 3 ? 1 : 2, title: 'Log ' + unlogged.length + ' call outcome' + (unlogged.length > 1 ? 's' : ''), detail: nm(unlogged) + '. Until they are marked, your show rate and follow-ups are wrong.', action: 'Mark each showed or no-show in HighLevel today (2 minutes).' });
    if (s && s.showRate != null && s.held + s.noshow >= 4) {
      if (s.showRate < 0.7) out.push({ sev: 2, title: 'Show rate ' + Math.round(s.showRate * 100) + '% this month', detail: s.held + ' showed, ' + s.noshow + ' no-shows.', action: 'Have Andrae confirm every call by phone the day before and an hour before.' });
      else out.push({ sev: 4, title: 'Show rate ' + Math.round(s.showRate * 100) + '% this month', detail: s.held + ' showed, ' + s.noshow + ' no-shows.', action: 'Keep the confirmation routine as it is.' });
    }
    if (ns.length) out.push({ sev: 2, title: ns.length + ' no-show' + (ns.length > 1 ? 's' : '') + ' to rebook', detail: nm(ns) + '.', action: 'Text a rebooking link the same day; no-shows rebooked within 24 hours often still close.' });
    if (s && s.upcoming7 < 5) out.push({ sev: 2, title: 'Thin calendar: ' + s.upcoming7 + ' sales call' + (s.upcoming7 === 1 ? '' : 's') + ' in the next 7 days', detail: 'At $9,800 a client you need about 11 closes a month for the $100K target.', action: 'Work the qualified-not-booked list and the re-booking push to fill the week.' });
    const fu = stages.find((x) => x.stage === 'Follow-Up Call Booked');
    if (fu && fu.count) out.push({ sev: 3, title: fu.count + ' follow-up calls in the pipeline', detail: 'Open value $' + Math.round(fu.openValue).toLocaleString('en-US') + '. These are the closest money.', action: 'Prep each one in the Closing Desk with the named condition from the first call.' });
    const nextStrat = sales.filter((c) => c.calendar === 'Strategy session' && new Date(c.start).getTime() >= now && c.status !== 'cancelled');
    if (nextStrat.length) out.push({ sev: 3, title: nextStrat.length + ' strategy session' + (nextStrat.length > 1 ? 's' : '') + ' coming up', detail: nm(nextStrat) + '.', action: 'Treat each as a decision call: one condition, one owner, one date.' });
    return out.sort((a, b) => a.sev - b.sev);
  }
});

dash.calc('insMoney', {
  title: 'Suggestions: money',
  description: 'Rules on cash against costs and target, payments coming due, overdue and failed payments.',
  inputs: ['cashStats', 'dues', 'failed', 'pipeValue'],
  fn: (cashStats, dues, failed, pipeValue) => {
    const out = []; const c = cashStats[0]; const now = Date.now(); const fm = (n) => '$' + Math.round(n).toLocaleString('en-US');
    if (c) {
      if (c.thisMonth < c.costs) out.push({ sev: 1, title: 'Cash this month is ' + fm(c.thisMonth) + ' against ' + fm(c.costs) + ' of costs', detail: c.daysLeft + ' days left in the month. You need ' + fm(c.costs - c.thisMonth) + ' more just to break even.', action: 'That is ' + Math.ceil((c.costs - c.thisMonth) / c.dfyPrice) + ' DFY close' + (Math.ceil((c.costs - c.thisMonth) / c.dfyPrice) > 1 ? 's' : '') + ' at $9,800. Put every follow-up call on the calendar this week.' });
      else out.push({ sev: 4, title: 'This month’s costs are covered', detail: fm(c.thisMonth) + ' collected vs ' + fm(c.costs) + ' of costs.', action: 'Everything from here builds toward the target.' });
      if (c.thisMonth > 0 && c.pace < c.goal) out.push({ sev: 2, title: 'On pace for ' + fm(c.pace) + ' this month', detail: 'Target is ' + fm(c.goal) + '. Last month was ' + fm(c.lastMonth) + '.', action: 'Closing ' + Math.ceil((c.goal - c.thisMonth) / c.dfyPrice) + ' more DFY clients this month would hit it.' });
    }
    dues.filter((d) => { const t = new Date(d.due).getTime(); return t < now + 7 * 864e5; }).forEach((d) => {
      const late = d.pastDue || new Date(d.due).getTime() < now;
      out.push({ sev: late ? 1 : 2, title: (late ? 'Overdue: ' : 'Due soon: ') + d.name + ' ' + fm(d.amount), detail: d.what + ', due ' + new Date(d.due).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '.', action: late ? 'Call today and resend the payment link.' : 'Send the payment link now and confirm the date by text.' });
    });
    failed.forEach((f) => out.push({ sev: 1, title: 'Failed payment: ' + f.name + ' ' + fm(f.amount), detail: f.reason + '.', action: 'Ask for another card or ACH and resend the link.' }));
    if (pipeValue[0] && pipeValue[0].booked) out.push({ sev: 3, title: fm(pipeValue[0].booked) + ' sits in booked calls', detail: 'Open value of leads with a discovery or follow-up call on the calendar.', action: 'Protect show rate on these first; they are the fastest cash.' });
    return out.sort((a, b) => a.sev - b.sev);
  }
});

dash.calc('insTeam', {
  title: 'Suggestions: team',
  description: 'Rules on setter activity and whether cash covers payroll.',
  inputs: ['setterToday', 'payrollStats', 'cashStats', 'queueStats'],
  fn: (setterToday, payrollStats, cashStats, queueStats) => {
    const out = []; const p = payrollStats[0]; const c = cashStats[0]; const q = queueStats[0]; const fm = (n) => '$' + Math.round(n).toLocaleString('en-US');
    const andrae = setterToday.find((r) => r.owner === 'Andrae');
    if (andrae) out.push({ sev: andrae.touchedToday >= 10 ? 4 : 2, title: 'Andrae worked ' + andrae.touchedToday + ' lead' + (andrae.touchedToday === 1 ? '' : 's') + ' by hand today', detail: (andrae.unread ? andrae.unread + ' unread repl' + (andrae.unread === 1 ? 'y' : 'ies') + ' in his conversations. ' : '') + (q && q.untouched ? q.untouched + ' new leads still untouched.' : 'No untouched leads.'), action: q && q.untouched ? 'Clear the untouched list before working older follow-ups.' : 'Move to the qualified-not-booked list.' });
    if (p && c && c.thisMonth < p.perPayday * 2) out.push({ sev: 2, title: 'Payroll this month ' + fm(p.perPayday * 2) + ' vs cash ' + fm(c.thisMonth), detail: 'Two paydays of base pay for ' + p.people + ' people, before commissions.', action: 'Keep payroll funded from reserves until December cash comes in.' });
    if (p && p.people < 3) out.push({ sev: 3, title: 'Payroll list has ' + p.people + ' people', detail: 'Your new closer and any night setter aren’t on it yet.', action: 'Add them with their per-payday amount so payday warnings are complete.' });
    return out.sort((a, b) => a.sev - b.sev);
  }
});

dash.calc('insClients', {
  title: 'Suggestions: clients',
  description: 'Rules on deposits waiting for activation, deals that need cleaning up, and won clients.',
  inputs: ['deals', 'whopPay'],
  fn: (deals, whopPay) => {
    const out = []; const fm = (n) => '$' + Math.round(n).toLocaleString('en-US');
    const key = (n) => { const p = (n || '').toLowerCase().trim().split(/\s+/); return p[0] + ' ' + (p[1] || '').charAt(0); };
    deals.filter((d) => d.plan === 'Deposit' && d.status === 'open').forEach((d) => {
      const pays = whopPay.filter((p) => /down payment|deposit/i.test(p.product) && key(p.name) === key(d.name));
      const kept = pays.find((p) => p.status === 'paid' && p.refunded < p.amount);
      if (kept) { const days = Math.round((Date.now() - new Date(kept.date).getTime()) / 864e5); out.push({ sev: days >= 25 ? 1 : 2, title: d.name + ': deposit ' + days + ' days old', detail: '$1,000 paid ' + new Date(kept.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '. Activation ($4,300) is due by day 30, or the spot is released.', action: 'Book the activation conversation and send the link.' }); }
      else if (pays.some((p) => p.refunded > 0)) out.push({ sev: 2, title: 'Clean up ' + d.name, detail: 'Still an open deposit deal in HighLevel, but the deposit was refunded.', action: 'Mark the deal lost so the pipeline is accurate.' });
    });
    const won = deals.filter((d) => d.status === 'won');
    if (won.length) out.push({ sev: 4, title: won.length + ' client' + (won.length > 1 ? 's' : '') + ' won', detail: won.map((d) => d.name).join(', ') + ' (' + fm(won.reduce((s, d) => s + d.value, 0)) + ').', action: 'Ask each for a testimonial at their next milestone.' });
    return out.sort((a, b) => a.sev - b.sev);
  }
});

// ---------- Drawings: new tiles, suggestion lists, tab counts ----------
dash.draw('leadsWeek', (el) => BM.text(el, 'weekStats', () => String(BM.one('weekStats').thisWeek)));
dash.draw('leadsChange', (el) => { BM.text(el, 'weekStats', () => { const c = BM.one('weekStats').change; return c == null ? '—' : (c >= 0 ? '+' : '') + Math.round(c * 100) + '%'; }); const r = BM.one('weekStats'); el.classList.toggle('bm-bad', !!r && r.change != null && r.change <= -0.2); el.classList.toggle('bm-ok', !!r && r.change != null && r.change >= 0.2); });
dash.draw('qualRate', (el) => BM.text(el, 'weekStats', () => BM.pct(BM.one('weekStats').qualRate)));
dash.draw('m-cash', (el) => BM.text(el, 'cashStats', () => BM.money(BM.one('cashStats').thisMonth)));
dash.draw('m-pace', (el) => BM.text(el, 'cashStats', () => BM.short(BM.one('cashStats').pace)));
dash.draw('m-pipe', (el) => BM.text(el, 'pipeValue', () => BM.short(BM.one('pipeValue').value)));

window.BMINS = ['insLeads', 'insSales', 'insAds', 'insEmail', 'insMoney', 'insEcon', 'insTeam', 'insScore', 'insClients', 'insDelivery'];
const BMINS_TAG = { insLeads: 'Leads', insSales: 'Sales', insAds: 'Ads', insEmail: 'Email', insMoney: 'Money', insEcon: 'Money', insTeam: 'Team', insScore: 'Team', insClients: 'Clients', insDelivery: 'Clients' };
window.bmInsList = bmInsList;
function bmInsList(ol, ids, max, withTag) {
  ol.replaceChildren();
  let items = []; let loading = false; let failed = false;
  ids.forEach((id) => { const s = dash.data(id); if (s.status === 'ok') items = items.concat((s.data || []).map((r) => Object.assign({ tag: BMINS_TAG[id] }, r))); else if (s.status === 'loading') loading = true; else if (window.BMROLE === 'owner') failed = true; });
  if (ids.indexOf('insTeam') >= 0 && window.BMROLE === 'owner') {
    const p = BMPAY.upcoming(1)[0]; const toPay = BMPAY.daysUntil(p.pay); const toSend = BMPAY.daysUntil(p.sendBy);
    if (toPay <= BMPAY.WARN_DAYS) items.push({ tag: 'Team', sev: toSend <= 0 ? 1 : 2, title: (toSend < 0 ? 'Payroll is late: payday ' : 'Payday ') + BMPAY.fmt(p.pay), detail: 'Send the ACH by ' + BMPAY.fmt(p.sendBy) + ' (' + BMPAY.inWords(toSend) + ').', action: 'Pay Andrae and the team, with commission statements.' });
  }
  items.sort((a, b) => a.sev - b.sev);
  if (!items.length) { const li = document.createElement('li'); li.className = 'bm-empty'; li.textContent = loading ? 'Reading the numbers…' : failed ? "Couldn't load all the data for suggestions." : 'Nothing needs you here right now.'; ol.appendChild(li); return; }
  items.slice(0, max).forEach((r) => {
    const li = document.createElement('li'); li.className = 's' + r.sev;
    const t = document.createElement('div'); t.className = 't';
    if (withTag) { const g = document.createElement('span'); g.className = 'tag'; g.textContent = r.tag; t.appendChild(g); }
    t.appendChild(document.createTextNode(r.title)); li.appendChild(t);
    if (r.detail) { const d = document.createElement('div'); d.className = 'd'; d.textContent = r.detail; li.appendChild(d); }
    if (r.action) { const a = document.createElement('div'); a.className = 'a'; a.textContent = r.action; li.appendChild(a); }
    ol.appendChild(li);
  });
}
dash.draw('insOverview', (ol) => bmInsList(ol, BMINS, 8, true));
dash.draw('insLeadsList', (ol) => bmInsList(ol, ['insLeads'], 10, false));
dash.draw('insSalesList', (ol) => bmInsList(ol, ['insSales'], 10, false));
dash.draw('insMoneyList', (ol) => bmInsList(ol, ['insMoney', 'insEcon'], 10, false));
dash.draw('insTeamList', (ol) => bmInsList(ol, ['insTeam', 'insScore'], 10, false));
dash.draw('insClientsList', (ol) => bmInsList(ol, ['insClients'], 10, false));

const bmUrgent = (id) => { const s = dash.data(id); return s.status === 'ok' ? (s.data || []).filter((r) => r.sev === 1).length : 0; };
const bmPayUrgent = () => { if (window.BMROLE !== 'owner') return 0; const p = BMPAY.upcoming(1)[0]; return BMPAY.daysUntil(p.sendBy) <= 0 ? 1 : 0; };
dash.draw('cnt-leads', (el) => { const n = bmUrgent('insLeads'); el.textContent = n ? String(n) : ''; });
dash.draw('cnt-sales', (el) => { const n = bmUrgent('insSales'); el.textContent = n ? String(n) : ''; });
dash.draw('cnt-money', (el) => { const n = bmUrgent('insMoney') + bmUrgent('insEcon') + bmUrgent('insClients') + bmUrgent('insDelivery'); el.textContent = n ? String(n) : ''; });
dash.draw('cnt-team', (el) => { const n = bmUrgent('insTeam') + bmUrgent('insScore') + bmPayUrgent(); el.textContent = n ? String(n) : ''; });
dash.draw('cnt-ads', (el) => { const n = bmUrgent('insAds'); el.textContent = n ? String(n) : ''; });
dash.draw('cnt-email', (el) => { const n = bmUrgent('insEmail'); el.textContent = n ? String(n) : ''; });
dash.draw('cnt-overview', (el) => { el.textContent = ''; });
dash.draw('h-urgent', (el) => { const n = BMINS.reduce((s, id) => s + bmUrgent(id), 0) + bmPayUrgent(); el.textContent = String(n); el.classList.toggle('bm-bad', n > 0); });
