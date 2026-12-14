// ---------- v1.1: email campaigns, funnel, unit economics, runway, refunds and disputes, client delivery, team scorecards ----------
(function () {
  const fm = (n) => '$' + Math.round(n).toLocaleString('en-US');
  const pc = (x, d) => (x == null || isNaN(x) ? '—' : (x * 100).toFixed(d == null ? 1 : d).replace(/\.0$/, '') + '%');
  const DAY = 864e5;
  window.BMX = { fm, pc };

  // ===== Loaders =====
  dash.loader('email', { description: 'Instantly cold email: campaign totals, last 14 days by day, and sending inboxes.', fn: ({ answer }) => ({ rows: [answer || { connected: false }] }) });
  dash.loader('disputes', {
    description: 'Whop disputes and chargebacks.',
    fn: ({ answer }) => {
      const a = answer || {}; const rows = (a.data || []).map((d) => ({ id: d.id, status: d.status || '', amount: Number(d.amount) || 0, name: (d.buyer && (d.buyer.name || d.buyer.username || d.buyer.email)) || '', reason: d.reason || '', createdAt: d.created_at || '', dueAt: d.evidence_due_at || '' }));
      if (a.note) rows.push({ noteOnly: true, note: a.note });
      return { rows };
    }
  });
  dash.loader('fulfill', { description: 'Fulfillment Desk clients and open approvals.', fn: ({ answer }) => ({ rows: [answer || { connected: false }] }) });

  // ===== Email =====
  const STATUS = { 0: 'Draft', 1: 'Active', 2: 'Paused', 3: 'Completed', 4: 'Running follow-ups', '-99': 'Account suspended', '-1': 'Inboxes unhealthy', '-2': 'Bounce protection' };
  dash.calc('emailCampaigns', {
    title: 'Email campaigns', description: 'Each Instantly campaign: leads, contacted, sent, real replies (auto-replies left out), bounces and interested leads.',
    inputs: ['email'],
    fn: (email) => {
      const e = email[0] || {}; if (!e.connected) return [];
      return (e.campaigns || []).map((c) => {
        const contacted = Number(c.contacted_count) || 0; const leads = Number(c.leads_count) || 0;
        const repliesAll = Number(c.reply_count_unique != null ? c.reply_count_unique : c.reply_count) || 0;
        const auto = Number(c.reply_count_automatic_unique != null ? c.reply_count_automatic_unique : c.reply_count_automatic) || 0;
        const replies = Math.max(0, repliesAll - auto); const bounced = Number(c.bounced_count) || 0;
        return { id: c.campaign_id, name: c.campaign_name || '(no name)', statusCode: Number(c.campaign_status), status: STATUS[c.campaign_status] || String(c.campaign_status), leads, contacted, left: Math.max(0, leads - contacted), sent: Number(c.emails_sent_count) || 0, replies, autoReplies: auto, bounced, unsub: Number(c.unsubscribed_count) || 0, interested: Number(c.total_opportunities) || 0, clicks: Number(c.link_click_count_unique || c.link_click_count) || 0, replyRate: contacted ? replies / contacted : null, bounceRate: contacted ? bounced / contacted : null };
      }).sort((a, b) => (b.statusCode === 1) - (a.statusCode === 1) || b.sent - a.sent);
    }
  });
  dash.calc('emailDaily', {
    title: 'Email by day', description: 'Emails sent and replies on each of the last 14 days, all campaigns.', inputs: ['email'],
    fn: (email) => {
      const e = email[0] || {}; if (!e.connected) return []; const by = {};
      (e.daily || []).forEach((d) => { const k = String(d.date || '').slice(0, 10); if (!k) return; by[k] = by[k] || { day: k, sent: 0, replies: 0 }; by[k].sent += Number(d.sent) || 0; by[k].replies += Number(d.unique_replies != null ? d.unique_replies : d.replies) || 0; });
      const out = []; if (!e.start) return Object.values(by).sort((a, b) => a.day.localeCompare(b.day));
      for (let t = new Date(e.start + 'T12:00:00Z'); t <= new Date(e.end + 'T12:00:00Z'); t = new Date(t.getTime() + DAY)) { const k = t.toISOString().slice(0, 10); out.push(by[k] || { day: k, sent: 0, replies: 0 }); }
      return out;
    }
  });
  dash.calc('emailInboxes', {
    title: 'Sending inboxes', description: 'Each Instantly sending inbox with its status and warm-up score.', inputs: ['email'],
    fn: (email) => {
      const e = email[0] || {}; const st = { 1: 'Active', 2: 'Paused', '-1': 'Connection error', '-2': 'Soft bounce error', '-3': 'Sending error' };
      return (e.accounts || []).map((a) => ({ email: a.email || '', name: [a.first_name, a.last_name].filter(Boolean).join(' '), status: st[a.status] || String(a.status == null ? '' : a.status), healthy: Number(a.status) === 1, warmup: a.stat_warmup_score == null ? null : Number(a.stat_warmup_score), limit: Number(a.daily_limit) || null }));
    }
  });
  dash.calc('coldLeads', {
    title: 'Cold-email applications', description: 'HighLevel leads from the last 10 days whose campaign tag starts with cold- or whose source is coldemail.', inputs: ['leads'],
    fn: (leads) => {
      const since = Date.now() - 10 * DAY; const good = ['Qualified - Did Not Book', 'Interested - Follow Up', 'Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid']; const bk = ['Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid'];
      const rows = leads.filter((l) => new Date(l.createdAt).getTime() >= since && (/^cold-/i.test(l.campaign || '') || /coldemail/i.test(l.source || '')));
      return [{ leads: rows.length, qualified: rows.filter((l) => good.indexOf(l.stage) >= 0).length, booked: rows.filter((l) => bk.indexOf(l.stage) >= 0).length }];
    }
  });
  dash.calc('emailStats', {
    title: 'Email totals', description: 'Totals across all Instantly campaigns, and the last 14 days.', inputs: ['email', 'emailCampaigns', 'emailDaily', 'emailInboxes'],
    fn: (email, camps, daily, inboxes) => {
      const e = email[0] || {}; const sum = (k) => camps.reduce((s, c) => s + (c[k] || 0), 0);
      const contacted = sum('contacted'); const replies = sum('replies');
      return [{ connected: !!e.connected, campaigns: camps.length, active: camps.filter((c) => c.statusCode === 1).length, contacted, sent: sum('sent'), replies, bounced: sum('bounced'), interested: sum('interested'), replyRate: contacted ? replies / contacted : null, bounceRate: contacted ? sum('bounced') / contacted : null, sent14: daily.reduce((s, d) => s + d.sent, 0), replies14: daily.reduce((s, d) => s + d.replies, 0), inboxes: inboxes.length, healthy: inboxes.filter((i) => i.healthy).length }];
    }
  });
  dash.calc('insEmail', {
    title: 'Suggestions: email', description: 'Rules on cold email health, from your own outreach rules (25 a day per inbox, stop under about 1.5% replies).', inputs: ['emailStats', 'emailCampaigns', 'emailInboxes', 'coldLeads'],
    fn: (stats, camps, inboxes, cold) => {
      const out = []; const s = stats[0] || {}; const cl = cold[0] || { leads: 0 };
      if (!s.connected) { out.push({ sev: 3, title: "Instantly isn't connected yet", detail: 'Cold email results will show here once the key is added.', action: 'Add INSTANTLY_API_KEY in Cloudflare (setup guide, step 3).' }); return out; }
      camps.filter((c) => c.statusCode < 0).forEach((c) => out.push({ sev: 1, title: c.name + ': ' + c.status, detail: 'Instantly has stopped this campaign from sending.', action: c.statusCode === -2 ? 'Clean the list (remove bounced and risky addresses), then resume.' : 'Open Instantly, fix the inboxes it flags, then resume.' }));
      camps.filter((c) => c.contacted >= 50 && c.bounceRate > 0.02).forEach((c) => out.push({ sev: c.bounceRate > 0.03 ? 1 : 2, title: 'Bounce rate ' + pc(c.bounceRate) + ' on ' + c.name, detail: c.bounced + ' bounced of ' + c.contacted + ' contacted. Above 3% puts every inbox at risk.', action: 'Pause it and re-verify the remaining leads before sending more.' }));
      camps.filter((c) => c.contacted >= 300 && c.replyRate != null && c.replyRate < 0.015).forEach((c) => out.push({ sev: 2, title: 'Replies ' + pc(c.replyRate) + ' on ' + c.name + ', under your 1.5% line', detail: c.replies + ' real replies from ' + c.contacted + ' contacted.', action: 'Hold volume. Test a new email 1 or a different job title before adding inboxes.' }));
      camps.filter((c) => c.statusCode === 1 && c.leads > 0 && (c.left < 30 || c.left / c.leads < 0.15)).forEach((c) => out.push({ sev: 2, title: c.name + ' is almost out of leads', detail: c.left + ' of ' + c.leads + ' not yet contacted.', action: 'Approve and load the next verified batch so sending doesn’t stop.' }));
      if (s.interested > 0) out.push({ sev: 2, title: s.interested + ' interested ' + (s.interested === 1 ? 'reply' : 'replies') + ' in Instantly', detail: 'Marked as opportunities across your campaigns.', action: 'Check each got the training link and a setter follow-up within the hour.' });
      if (s.replies > 0 && cl.leads === 0) out.push({ sev: 2, title: s.replies + ' real ' + (s.replies === 1 ? 'reply' : 'replies') + ', 0 cold-email applications in 10 days', detail: 'Nobody from cold email reached the application, or their links lost the tag.', action: 'Every link needs utm_campaign=cold-<batch>. Check the yes-reply sends it.' });
      const bad = inboxes.filter((i) => !i.healthy || (i.warmup != null && i.warmup < 80));
      if (bad.length) out.push({ sev: 2, title: bad.length + ' sending ' + (bad.length === 1 ? 'inbox needs' : 'inboxes need') + ' attention', detail: bad.slice(0, 3).map((i) => i.email + ' (' + i.status + (i.warmup != null ? ', warm-up ' + i.warmup : '') + ')').join(', ') + '.', action: 'Pause sending from them until warm-up is back above 80.' });
      out.push({ sev: 4, title: 'Last 14 days: ' + s.sent14.toLocaleString('en-US') + ' sent, ' + s.replies14 + ' replies', detail: 'All time: ' + s.contacted.toLocaleString('en-US') + ' contacted, ' + pc(s.replyRate) + ' reply rate, ' + pc(s.bounceRate) + ' bounced. ' + cl.leads + ' cold-email applications in 10 days.', action: s.healthy ? 'Volume grows by adding inboxes at 25 a day each, not by raising the limit.' : '' });
      return out.sort((a, b) => a.sev - b.sev);
    }
  });

  // ===== Funnel =====
  dash.calc('funnel', {
    title: 'Funnel', description: 'Ad clicks to applications, qualified and booked (last 10 days), then calls held and clients won this month.', inputs: ['ads', 'leads', 'callStats', 'deals'],
    fn: (ads, leads, callStats, deals) => {
      const since = Date.now() - 10 * DAY; const good = ['Qualified - Did Not Book', 'Interested - Follow Up', 'Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid']; const bk = ['Discovery Call Booked', 'Follow-Up Call Booked', 'Extraction Paid'];
      const l10 = leads.filter((l) => new Date(l.createdAt).getTime() >= since);
      const m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0); const c = callStats[0] || {};
      const won = deals.filter((d) => d.status === 'won' && d.offer !== 'Strategy Session' && new Date(d.createdAt) >= m0).length;
      const clicks = ads.reduce((s, a) => s + a.clicks, 0);
      const rows = [];
      if (ads.length) rows.push({ step: 'Ad clicks', n: clicks, window: '10 days' });
      rows.push({ step: 'Applications', n: l10.length, window: '10 days' }, { step: 'Qualified', n: l10.filter((l) => good.indexOf(l.stage) >= 0).length, window: '10 days' }, { step: 'Booked a call', n: l10.filter((l) => bk.indexOf(l.stage) >= 0).length, window: '10 days' }, { step: 'Calls held', n: c.held || 0, window: 'this month' }, { step: 'Clients won', n: won, window: 'this month' });
      // Typical rates for a high-ticket application funnel; the weakest step is the one furthest below its typical rate.
      const TYPICAL = { Applications: 0.05, Qualified: 0.4, 'Booked a call': 0.4, 'Clients won': 0.2 };
      rows.forEach((r, i) => { const p = rows[i - 1]; r.rate = p && p.window === r.window && p.n ? r.n / p.n : null; r.typical = TYPICAL[r.step] || null; r.prevN = p ? p.n : 0; });
      const scored = rows.filter((r) => r.rate != null && r.typical && r.prevN >= 5).map((r) => ({ r, gap: r.rate / r.typical }));
      const worst = scored.sort((a, b) => a.gap - b.gap)[0];
      rows.forEach((r) => { r.worst = !!worst && worst.gap < 1 && r === worst.r; });
      return rows;
    }
  });

  // ===== Unit economics, runway =====
  dash.calc('unitEcon', {
    title: 'Unit economics', description: 'Cost to win a client (all monthly costs, and ads alone), cash per held sales call, and cash back per ad dollar, over the last 30 days.', inputs: ['cash', 'deals', 'callStats', 'cashStats', 'ads'],
    fn: (cash, deals, callStats, cashStats, ads) => {
      const since = Date.now() - 30 * DAY; const costs = 16300;
      const wonRows = deals.filter((d) => d.status === 'won' && d.offer !== 'Strategy Session' && new Date(d.createdAt).getTime() >= since);
      const wins = wonRows.length; const cash30 = cash.filter((r) => new Date(r.date).getTime() >= since).reduce((s, r) => s + r.amount, 0);
      const adSpend10 = ads.reduce((s, a) => s + a.spend, 0); const adMonth = ads.length ? adSpend10 * 3 : 7600; const adMeasured = ads.length > 0;
      const c = callStats[0] || {}; const cm = cashStats[0] || {};
      const avgDeal = wins ? wonRows.reduce((s, d) => s + d.value, 0) / wins : 9800;
      return [{ wins, cash30, costPerClient: wins ? costs / wins : null, adPerClient: wins ? adMonth / wins : null, adMonth, adMeasured, cashPerCall: c.held ? (cm.thisMonth || 0) / c.held : null, held: c.held || 0, returnPerAdDollar: adMonth ? cash30 / adMonth : null, avgDeal, clientsNeeded: Math.ceil(100000 / 9800), breakEvenClients: Math.ceil(costs / 9800) }];
    }
  });
  dash.calc('runway', {
    title: 'Cash runway', description: 'Weeks your cash on hand lasts at the average shortfall of the last three months (costs minus cash collected).', inputs: ['settings', 'cashByMonth'],
    fn: (settings, months) => {
      const st = settings[0] || {}; const full = months.slice(-4, -1); const avg = full.length ? full.reduce((s, m) => s + (m.cash || m.amount || m.total || 0), 0) / full.length : 0;
      const burn = 16300 - avg; const has = st.cashOnHand != null && st.cashOnHand !== '';
      return [{ has, cashOnHand: has ? Number(st.cashOnHand) : null, asOf: st.cashAsOf || '', avgCash: avg, burn, weeks: !has ? null : burn <= 0 ? Infinity : Number(st.cashOnHand) / (burn / 4.33) }];
    }
  });

  // ===== Refunds and disputes =====
  dash.calc('refunds', {
    title: 'Refunds and disputes', description: 'Refunds from HighLevel and Whop payments (counted once) and Whop disputes, last 180 days.', inputs: ['txns', 'whopPay', 'disputes'],
    fn: (txns, whopPay, disputes) => {
      const since = Date.now() - 180 * DAY; const out = []; const seen = {};
      txns.filter((t) => t.refunded > 0).forEach((t) => { if (t.chargeId) seen[t.chargeId] = 1; out.push({ key: 'h-' + t.id, kind: 'Refund', date: t.date, name: t.name, amount: t.refunded, status: t.refunded >= t.amount ? 'Full' : 'Partial', due: '' }); });
      whopPay.filter((p) => p.refunded > 0 && !seen[p.id]).forEach((p) => out.push({ key: 'w-' + p.id, kind: 'Refund', date: p.date, name: p.name, amount: p.refunded, status: p.refunded >= p.amount ? 'Full' : 'Partial', due: '' }));
      const label = { needs_response: 'Needs response', warning_needs_response: 'Inquiry: needs response', under_review: 'Under review', warning_under_review: 'Inquiry under review', generating_response: 'Preparing response', won: 'Won', lost: 'Lost', prevented: 'Prevented', warning_closed: 'Inquiry closed' };
      disputes.filter((d) => !d.noteOnly).forEach((d) => out.push({ key: 'd-' + d.id, kind: 'Dispute', date: d.createdAt, name: d.name, amount: d.amount, status: label[d.status] || d.status, due: /needs_response/.test(d.status) ? d.dueAt : '', reason: d.reason }));
      const note = disputes.find((d) => d.noteOnly);
      const rows = out.filter((r) => !r.date || new Date(r.date).getTime() >= since).sort((a, b) => String(b.date).localeCompare(String(a.date)));
      if (note) rows.noteDisputes = note.note;
      return rows;
    }
  });

  // ===== Client delivery =====
  const PHASES = ['Onboarding', 'Offer', 'Assets', 'Build', 'Launch', 'Live', 'Sales team'];
  dash.calc('delivery', {
    title: 'Client delivery', description: 'Each Done For You build: phase, day of the 60-day program, tasks done, blocked items and what is next. From the Fulfillment Desk when connected, otherwise from won deals.', inputs: ['fulfill', 'deals'],
    fn: (fulfill, deals) => {
      const f = fulfill[0] || {};
      const daysSince = (iso) => (iso ? Math.floor((Date.now() - new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).getTime()) / DAY) : null);
      if (f.connected) {
        return (f.clients || []).map((c) => {
          const items = c.items || []; const open = items.filter((i) => i.st !== 'done' && i.st !== 'na'); const blocked = items.filter((i) => i.st === 'blocked');
          const next = blocked[0] || open.find((i) => i.st === 'waiting') || open[0] || null; const day = c.dayStart ? daysSince(c.dayStart) + 1 : null;
          const onClient = open.filter((i) => /^client/i.test(i.owner || '') || (c.first && String(i.owner || '').indexOf(c.first) === 0)).length;
          const live = c.phase === 'Live' || c.phase === 'Sales team';
          return { id: c.id, name: c.name, phase: c.phase || 'Onboarding', phaseIdx: PHASES.indexOf(c.phase), day, done: items.length - open.length, total: items.length, blocked: blocked.length, next: next ? next.task + (next.owner ? ' (' + next.owner + ')' : '') : '', onClient, approvals: (f.openApprovals || []).filter((a) => a.clientId === c.id).length, late: !live && day != null && day > 60, atRisk: !live && day != null && day > 45 && PHASES.indexOf(c.phase) < 4, live, source: 'desk' };
        }).sort((a, b) => (b.late - a.late) || (b.atRisk - a.atRisk) || (b.day || 0) - (a.day || 0));
      }
      return deals.filter((d) => d.status === 'won' && /DFY|DWY/.test(d.offer)).map((d) => ({ id: d.id, name: d.name, phase: 'Not tracked here', phaseIdx: -1, day: daysSince(d.createdAt) + 1, done: null, total: null, blocked: 0, next: '', onClient: 0, approvals: 0, late: false, atRisk: false, live: false, source: 'deals' }));
    }
  });
  dash.calc('insDelivery', {
    title: 'Suggestions: client delivery', description: 'Rules on late or at-risk builds, blocked tasks and approvals waiting.', inputs: ['delivery', 'fulfill'],
    fn: (rows, fulfill) => {
      const out = []; const f = fulfill[0] || {};
      if (!f.connected) out.push({ sev: 3, title: 'Connect the Fulfillment Desk to track each build', detail: rows.length + ' won ' + (rows.length === 1 ? 'client' : 'clients') + ' shown from HighLevel, without phase or tasks.', action: 'Bind the bm-setter-store database as FULFILL_DB (setup guide).' });
      rows.filter((r) => r.late).forEach((r) => out.push({ sev: 1, title: r.name + ' is on day ' + r.day + ' of 60', detail: 'Phase: ' + r.phase + '. ' + (r.next ? 'Next: ' + r.next + '.' : ''), action: 'Agree a finish date with the client today. Late builds turn into refunds.' }));
      rows.filter((r) => r.atRisk && !r.late).forEach((r) => out.push({ sev: 2, title: r.name + ' may miss day 60', detail: 'Day ' + r.day + ', still in ' + r.phase + '.', action: 'Clear the next step this week: ' + (r.next || 'see the Fulfillment Desk') + '.' }));
      rows.filter((r) => r.blocked).forEach((r) => out.push({ sev: 2, title: r.name + ': ' + r.blocked + ' blocked ' + (r.blocked === 1 ? 'task' : 'tasks'), detail: r.next ? 'First: ' + r.next + '.' : '', action: 'Unblock it today or tell the client what you need.' }));
      const ap = rows.reduce((s, r) => s + r.approvals, 0); if (ap) out.push({ sev: 2, title: ap + ' ' + (ap === 1 ? 'approval' : 'approvals') + ' waiting on Jane', detail: 'Agents are paused until these are approved.', action: 'Jane clears the approvals queue in the Fulfillment Desk.' });
      rows.filter((r) => r.onClient >= 3 && !r.live).forEach((r) => out.push({ sev: 3, title: r.name + ' owes ' + r.onClient + ' items', detail: 'Open tasks the client has to do.', action: 'Jane sends one message listing them, with a date.' }));
      return out.sort((a, b) => a.sev - b.sev);
    }
  });

  // ===== Team scorecards =====
  dash.calc('scorecards', {
    title: 'Team scorecards', description: 'Each person against today’s targets: setter touches and speed to lead, closer show rate and logging, clients won against the monthly goal.', inputs: ['setterToday', 'queueStats', 'replies', 'callStats', 'deals', 'settings'],
    fn: (setter, queueStats, replies, callStats, deals, settings) => {
      const st = settings[0] || {}; const target = Number(st.setterTarget) || 40; const q = queueStats[0] || {}; const c = callStats[0] || {};
      const m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0);
      const won = deals.filter((d) => d.status === 'won' && d.offer !== 'Strategy Session' && new Date(d.createdAt) >= m0).length;
      const dayFrac = Math.min(1, Math.max(0.05, (new Date().getDate()) / new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate()));
      const goalWins = Math.ceil(100000 / 9800);
      const person = (name) => setter.find((r) => r.owner === name) || { touchedToday: 0, unread: 0 };
      const a = person('Andrae');
      const cards = [{ who: 'Andrae', role: 'Setter', metrics: [
        { label: 'Leads touched today', value: a.touchedToday, target: target, ok: a.touchedToday >= target, show: a.touchedToday + ' / ' + target },
        { label: 'New leads with no touch (3 days)', value: q.untouched || 0, ok: !(q.untouched > 0), show: String(q.untouched || 0), goal: '0' },
        { label: 'Replies waiting on him', value: replies.filter((r) => r.owner === 'Andrae').length, ok: !replies.some((r) => r.owner === 'Andrae'), show: String(replies.filter((r) => r.owner === 'Andrae').length), goal: '0' }
      ] }];
      cards.push({ who: 'Errol', role: 'Closer', metrics: [
        { label: 'Show rate this month', value: c.showRate, ok: c.showRate == null || c.showRate >= 0.7, show: pc(c.showRate, 0), goal: '70%' },
        { label: 'Calls not logged', value: c.unlogged || 0, ok: !(c.unlogged > 0), show: String(c.unlogged || 0), goal: '0' },
        { label: 'Clients won this month', value: won, ok: won >= Math.floor(goalWins * dayFrac), show: won + ' / ' + goalWins, goal: Math.floor(goalWins * dayFrac) + ' by today' }
      ] });
      setter.filter((r) => r.owner !== 'Andrae' && r.owner !== 'Errol' && r.touchedToday > 0).forEach((r) => cards.push({ who: r.owner, role: 'Setter', metrics: [{ label: 'Leads touched today', value: r.touchedToday, ok: true, show: String(r.touchedToday) }, { label: 'Unread replies', value: r.unread, ok: !(r.unread > 0), show: String(r.unread), goal: '0' }] }));
      cards.forEach((k) => { k.score = k.metrics.filter((m) => m.ok).length + ' of ' + k.metrics.length; });
      return cards;
    }
  });

  // ===== Money suggestions added in v1.1 =====
  dash.calc('insEcon', {
    title: 'Suggestions: runway, unit economics, refunds', description: 'Runway against cash on hand, cost to win a client, refunds and disputes.', inputs: ['runway', 'unitEcon', 'refunds'],
    fn: (runway, econ, refunds) => {
      const out = []; const r = runway[0] || {}; const u = econ[0] || {};
      if (!r.has) out.push({ sev: 3, title: 'Enter cash on hand to see your runway', detail: 'One number: what’s in the business accounts today.', action: 'Money tab, Runway box. Update it when you check the bank.' });
      else if (r.weeks !== Infinity) out.push({ sev: r.weeks < 8 ? 1 : r.weeks < 16 ? 2 : 4, title: 'Runway: about ' + Math.round(r.weeks) + ' weeks', detail: fm(r.cashOnHand) + ' on hand (' + (r.asOf || 'date not set') + '). Average shortfall ' + fm(r.burn) + ' a month over the last three months.', action: r.weeks < 16 ? 'Every week counts: ' + u.breakEvenClients + ' DFY clients a month covers costs.' : 'Room to invest in what ranks Scale.' });
      if (!u.wins) out.push({ sev: 3, title: 'No new clients in 30 days', detail: 'Costs of about $16,300 a month are running with no client to spread them over. Break-even is ' + u.breakEvenClients + ' clients a month; the $100K goal is ' + u.clientsNeeded + '.', action: 'Put every follow-up call on the calendar; ask for the decision on each one.' });
      else out.push({ sev: 4, title: 'Cost to win a client: ' + fm(u.costPerClient), detail: 'Ads alone ' + fm(u.adPerClient) + (u.adMeasured ? '' : ' (estimate, no ad data)') + ' per client. Average deal ' + fm(u.avgDeal) + '.', action: u.adPerClient > u.avgDeal * 0.3 ? 'Ads take more than 30% of each sale. Cut the ads marked Cut first.' : 'Healthy. There’s room to spend more on ads that rank Scale.' });
      const since = Date.now() - 30 * DAY; const ref = refunds.filter((x) => x.kind === 'Refund' && new Date(x.date).getTime() >= since);
      if (ref.length) out.push({ sev: 2, title: ref.length + ' ' + (ref.length === 1 ? 'refund' : 'refunds') + ' in 30 days (' + fm(ref.reduce((s, x) => s + x.amount, 0)) + ')', detail: ref.slice(0, 3).map((x) => x.name).join(', ') + '.', action: 'Find out why from each one; fix it in the sales call or the build.' });
      refunds.filter((x) => x.kind === 'Dispute' && x.due).forEach((x) => out.push({ sev: 1, title: 'Dispute: ' + x.name + ' (' + fm(x.amount) + ')', detail: 'Evidence due ' + BM.day(x.due) + (x.reason ? '. Reason: ' + x.reason : '') + '.', action: 'Submit the signed agreement, call recordings and delivery proof in Whop before the deadline.' }));
      if (refunds.noteDisputes) out.push({ sev: 3, title: 'Disputes aren’t visible yet', detail: 'The Whop key can’t read disputes.', action: 'Give the Whop key the payment:dispute:read permission.' });
      return out.sort((a, b) => a.sev - b.sev);
    }
  });
  dash.calc('insScore', {
    title: 'Suggestions: scorecards', description: 'Targets missed on the team scorecards.', inputs: ['scorecards'],
    fn: (cards) => {
      const out = []; const hour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }));
      cards.forEach((k) => k.metrics.forEach((m) => {
        if (m.ok) return;
        if (m.label === 'Leads touched today' && hour >= 15) out.push({ sev: 2, title: k.who + ' is at ' + m.show + ' touches today', detail: 'Below the daily target with the afternoon gone.', action: 'Work the untouched list first, then follow-ups.' });
        if (m.label === 'Show rate this month') out.push({ sev: 2, title: 'Show rate ' + m.show + ', under 70%', detail: 'No-shows are the cheapest leak to fix.', action: 'Andrae confirms every call by text the day before and an hour before.' });
        if (m.label === 'Clients won this month') out.push({ sev: 3, title: 'Clients won: ' + m.show + ' this month', detail: 'Behind the pace for $100K (' + m.goal + ').', action: 'Book more held calls; each held call is worth about ' + fm(9800 * 0.25) + ' at a 25% close rate.' });
      }));
      return out.sort((a, b) => a.sev - b.sev);
    }
  });

  // ===== Drawings =====
  const one = BM.one;
  const tx = (el, id, f) => BM.text(el, id, () => f(one(id)));
  dash.draw('em-sent', (el) => tx(el, 'emailStats', (s) => (s.connected ? s.sent14.toLocaleString('en-US') : 'Not connected')));
  dash.draw('em-reply', (el) => tx(el, 'emailStats', (s) => pc(s.replyRate)));
  dash.draw('em-bounce', (el) => { tx(el, 'emailStats', (s) => pc(s.bounceRate)); const s = one('emailStats'); el.classList.toggle('bm-bad', !!s && s.bounceRate > 0.02); });
  dash.draw('em-int', (el) => tx(el, 'emailStats', (s) => String(s.interested)));
  dash.draw('em-cold', (el) => tx(el, 'coldLeads', (c) => c.leads + ' applied · ' + c.qualified + ' qualified · ' + c.booked + ' booked'));
  dash.draw('em-inboxes', (el) => tx(el, 'emailStats', (s) => s.healthy + ' of ' + s.inboxes + ' healthy'));
  dash.draw('emailTable', (tb) => {
    const s = dash.data('emailCampaigns');
    BM.table(tb, 'emailCampaigns', s.status === 'ok' ? s.data : [], 9, (tr, r) => {
      const n = document.createElement('div'); n.textContent = r.name; n.style.fontWeight = '500'; BM.cell(tr, n);
      BM.cell(tr, BM.pill(r.status, r.statusCode === 1 ? 'ok' : r.statusCode < 0 ? 'bad' : r.statusCode === 2 ? 'warn' : ''));
      BM.cell(tr, r.contacted + ' / ' + r.leads, 'num'); BM.cell(tr, r.sent.toLocaleString('en-US'), 'num'); BM.cell(tr, String(r.replies), 'num');
      const rr = BM.cell(tr, pc(r.replyRate), 'num'); if (r.contacted >= 300 && r.replyRate < 0.015) rr.classList.add('bm-bad');
      const br = BM.cell(tr, pc(r.bounceRate), 'num'); if (r.bounceRate > 0.02) br.classList.add('bm-bad');
      BM.cell(tr, String(r.interested), 'num'); BM.cell(tr, String(r.left), 'num');
    }, 'No campaigns in Instantly yet, or Instantly isn’t connected.');
  });
  dash.draw('emailInboxTable', (tb) => {
    const s = dash.data('emailInboxes');
    BM.table(tb, 'emailInboxes', s.status === 'ok' ? s.data : [], 4, (tr, r) => {
      BM.cell(tr, r.email); BM.cell(tr, r.name); BM.cell(tr, BM.pill(r.status, r.healthy ? 'ok' : 'bad')); const w = BM.cell(tr, r.warmup == null ? '—' : String(r.warmup), 'num'); if (r.warmup != null && r.warmup < 80) w.classList.add('bm-bad');
    }, 'No inboxes found.');
  });
  dash.draw('emailChart', (box) => {
    const s = dash.data('emailDaily'); box.replaceChildren();
    if (s.status !== 'ok') { box.textContent = s.status === 'error' ? "Couldn't load email." : '—'; return; }
    const rows = s.data; if (!rows.length) { box.textContent = 'Nothing sent yet, or Instantly isn’t connected.'; return; }
    const W = box.clientWidth || 600; const H = 220; const m = { t: 18, r: 8, b: 26, l: 36 };
    const x = d3.scaleBand().domain(rows.map((r) => r.day)).range([m.l, W - m.r]).padding(0.25);
    const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.sent) || 1]).nice().range([H - m.b, m.t]);
    const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Emails sent and replies per day');
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(rows.filter((r, i) => i % 2 === 0).map((r) => r.day)).tickFormat((d) => { const t = new Date(d + 'T12:00:00Z'); return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }).tickSizeOuter(0));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSizeOuter(0));
    svg.selectAll('rect.s').data(rows).join('rect').attr('x', (r) => x(r.day)).attr('width', x.bandwidth()).attr('y', (r) => y(r.sent)).attr('height', (r) => y(0) - y(r.sent)).attr('rx', 2).style('fill', dash.colors[1]);
    svg.selectAll('text.r').data(rows.filter((r) => r.replies > 0)).join('text').attr('x', (r) => x(r.day) + x.bandwidth() / 2).attr('y', (r) => y(r.sent) - 4).attr('text-anchor', 'middle').style('fill', 'var(--color-fg)').style('font-weight', '600').text((r) => r.replies + (r.replies === 1 ? ' reply' : ' replies'));
  });
  dash.draw('insEmailList', (ol) => bmInsList(ol, ['insEmail'], 10, false));

  dash.draw('funnelChart', (box) => {
    const s = dash.data('funnel'); box.replaceChildren();
    if (s.status !== 'ok') { box.textContent = s.status === 'error' ? "Couldn't load the funnel." : '—'; return; }
    const rows = s.data; const W = box.clientWidth || 600; const rowH = 34; const lw = 130; const H = rows.length * rowH + 6;
    const max = d3.max(rows, (r) => r.n) || 1; const x = d3.scaleSqrt().domain([0, max]).range([2, Math.max(60, W - lw - 190)]);
    const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Funnel from ad click to client won');
    const g = svg.selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rowH + 3})`);
    g.append('text').attr('x', lw - 8).attr('y', rowH / 2 - 2).attr('text-anchor', 'end').attr('dominant-baseline', 'middle').text((r) => r.step);
    g.append('rect').attr('x', lw).attr('y', 4).attr('height', rowH - 12).attr('rx', 2).attr('width', (r) => (r.n ? x(r.n) : 1)).style('fill', (r) => (r.worst ? 'var(--color-bad)' : r.window === 'this month' ? dash.colors[0] : dash.colors[1]));
    g.append('text').attr('x', (r) => lw + (r.n ? x(r.n) : 1) + 6).attr('y', rowH / 2 - 2).attr('dominant-baseline', 'middle').style('fill', 'var(--color-fg)')
      .text((r) => r.n.toLocaleString('en-US') + (r.rate != null ? ' · ' + pc(r.rate, 0) + ' of the step before' : '') + (r.worst ? ' · weakest step' : ''));
  });
  dash.draw('funnelNote', (el) => { const s = dash.data('funnel'); if (s.status !== 'ok') { el.textContent = ''; return; } const w = s.data.find((r) => r.worst); el.textContent = w ? 'Weakest step: ' + w.step.toLowerCase() + ', ' + pc(w.rate, 0) + ' against a typical ' + pc(w.typical, 0) + '. Fix that step before buying more traffic.' : 'Every step with enough volume is at or above a typical rate.'; });

  dash.draw('ec-client', (el) => tx(el, 'unitEcon', (u) => (u.costPerClient == null ? 'No wins' : fm(u.costPerClient))));
  dash.draw('ec-ads', (el) => tx(el, 'unitEcon', (u) => (u.adPerClient == null ? 'No wins' : fm(u.adPerClient))));
  dash.draw('ec-call', (el) => tx(el, 'unitEcon', (u) => (u.cashPerCall == null ? '—' : fm(u.cashPerCall))));
  dash.draw('ec-roas', (el) => tx(el, 'unitEcon', (u) => (u.returnPerAdDollar == null ? '—' : '$' + u.returnPerAdDollar.toFixed(2))));
  dash.draw('ec-sub', (el) => tx(el, 'unitEcon', (u) => u.wins + ' clients won in 30 days · ' + fm(u.cash30) + ' collected · ' + u.held + ' calls held this month' + (u.adMeasured ? '' : ' · ad spend estimated at $7,600/month')));
  dash.draw('rw-weeks', (el) => { tx(el, 'runway', (r) => (!r.has ? 'Enter cash' : r.weeks === Infinity ? 'Cash positive' : Math.round(r.weeks) + ' weeks')); const r = one('runway'); el.classList.toggle('bm-bad', !!r && r.has && r.weeks < 8); });
  dash.draw('rw-sub', (el) => tx(el, 'runway', (r) => (r.has ? fm(r.cashOnHand) + ' on hand (' + (r.asOf || '—') + ') · ' : '') + 'avg shortfall ' + fm(Math.max(0, r.burn)) + '/month'));
  dash.draw('rw-form', (f) => { const r = one('runway'); if (r && r.has && document.activeElement !== f.elements.cash) f.elements.cash.value = r.cashOnHand; });
  dash.draw('sc-form', (f) => { const s = dash.data('settings'); const st = s.status === 'ok' && s.data[0] ? s.data[0] : null; if (st && document.activeElement !== f.elements.target) f.elements.target.value = st.setterTarget || 40; });

  dash.draw('refundsTable', (tb) => {
    const s = dash.data('refunds');
    BM.table(tb, 'refunds', s.status === 'ok' ? s.data : [], 5, (tr, r) => {
      BM.cell(tr, BM.day(r.date)); BM.cell(tr, r.kind); BM.cell(tr, r.name);
      BM.cell(tr, BM.pill(r.status + (r.due ? ' by ' + BM.day(r.due) : ''), r.due || r.status === 'Lost' ? 'bad' : r.status === 'Won' ? 'ok' : 'warn'));
      BM.cell(tr, fm(r.amount), 'num');
    }, 'No refunds or disputes in the last 180 days.');
  });
  dash.draw('refundsNote', (el) => { const s = dash.data('refunds'); el.textContent = s.status === 'ok' && s.data.noteDisputes ? 'Disputes not shown: the Whop key needs the payment:dispute:read permission.' : ''; });

  dash.draw('deliveryTable', (tb) => {
    const s = dash.data('delivery');
    BM.table(tb, 'delivery', s.status === 'ok' ? s.data : [], 5, (tr, r) => {
      const n = document.createElement('div'); n.textContent = r.name; n.style.fontWeight = '500'; BM.cell(tr, n);
      BM.cell(tr, r.phaseIdx < 0 ? r.phase : BM.pill(r.phase, r.live ? 'ok' : r.late ? 'bad' : r.atRisk ? 'warn' : ''));
      const d = BM.cell(tr, r.day == null ? 'Not started' : r.source === 'deals' ? r.day + ' days since paid' : 'Day ' + r.day + (r.live ? '' : ' of 60'), 'num'); if (r.late) d.classList.add('bm-bad');
      if (r.total) { const w = document.createElement('div'); w.className = 'bm-prog'; const b = document.createElement('span'); b.style.width = Math.round((r.done / r.total) * 100) + '%'; w.appendChild(b); const t = document.createElement('div'); t.className = 'bm-note'; t.style.margin = '2px 0 0'; t.textContent = r.done + ' of ' + r.total + ' done' + (r.blocked ? ' · ' + r.blocked + ' blocked' : ''); const c = document.createElement('div'); c.appendChild(w); c.appendChild(t); BM.cell(tr, c); } else BM.cell(tr, '—');
      BM.cell(tr, r.next || (r.source === 'deals' ? 'Connect the Fulfillment Desk' : '—'));
    }, 'No won clients yet.');
  });
  dash.draw('deliveryNote', (el) => { const s = dash.data('fulfill'); const f = s.status === 'ok' && s.data[0]; el.textContent = f && f.connected ? 'From the Fulfillment Desk. 60-day program from day 1 (activation).' : 'Fulfillment Desk not connected: showing won clients from HighLevel, days since they paid.'; });
  dash.draw('insDeliveryList', (ol) => bmInsList(ol, ['insDelivery'], 10, false));

  dash.draw('scoreCards', (box) => {
    const s = dash.data('scorecards'); box.replaceChildren();
    if (s.status !== 'ok') { box.textContent = s.status === 'error' ? "Couldn't load scorecards." : '—'; return; }
    s.data.forEach((k) => {
      const c = document.createElement('div'); c.className = 'bm-score';
      const h = document.createElement('div'); h.className = 'bm-score-h'; const nm = document.createElement('b'); nm.textContent = k.who; const rl = document.createElement('span'); rl.className = 'bm-note'; rl.style.margin = '0'; rl.textContent = k.role + ' · ' + k.score + ' on target'; h.appendChild(nm); h.appendChild(rl); c.appendChild(h);
      k.metrics.forEach((m) => { const r = document.createElement('div'); r.className = 'bm-score-r'; const l = document.createElement('span'); l.textContent = m.label + (m.goal ? ' (goal ' + m.goal + ')' : ''); const v = document.createElement('b'); v.textContent = m.show; v.className = m.ok ? 'bm-ok' : 'bm-bad'; r.appendChild(l); r.appendChild(v); c.appendChild(r); });
      box.appendChild(c);
    });
  });

  // Forms: cash on hand and the setter's daily target, saved on the server.
  const settingsNow = () => { const s = dash.data('settings'); return s.status === 'ok' && s.data[0] ? s.data[0] : {}; };
  document.addEventListener('submit', async (ev) => {
    const f = ev.target; if (f.id !== 'runway-form' && f.id !== 'score-form') return; ev.preventDefault();
    const cur = settingsNow(); const next = { cashOnHand: cur.cashOnHand, setterTarget: cur.setterTarget || 40 };
    if (f.id === 'runway-form') next.cashOnHand = Number(f.elements.cash.value) || 0; else next.setterTarget = Number(f.elements.target.value) || 40;
    const msg = f.querySelector('.bm-msg'); try { await BMAPP.saveSettings(next); msg.textContent = 'Saved.'; msg.className = 'bm-msg bm-ok'; } catch (e) { msg.textContent = 'Not saved: ' + e.message; msg.className = 'bm-msg bm-bad'; } msg.hidden = false;
  });
})();
