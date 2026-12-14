
// ---------- Calculations ----------
dash.calc('queue', {
  title: 'New leads and first human touch',
  description: 'Leads from the last 72 hours in the early pipeline stages, matched to their conversation to see whether a person has touched them.',
  inputs: ['leads', 'convos'],
  fn: (leads, convos) => {
    const byContact = {}; convos.forEach((c) => { byContact[c.contactId] = c; });
    const since = Date.now() - 72 * 3600 * 1000;
    const early = ['Application Submitted', 'Qualified - Did Not Book', 'Interested - Follow Up'];
    return leads
      .filter((l) => early.indexOf(l.stage) >= 0 && l.status === 'open' && new Date(l.createdAt).getTime() >= since)
      .map((l) => {
        const c = byContact[l.contactId];
        const touchedAt = c && c.lastHumanTouchAt ? c.lastHumanTouchAt : '';
        return { contactId: l.contactId, name: l.name, stage: l.stage, createdAt: l.createdAt, touched: touchedAt ? 'Yes' : (c ? 'No' : 'Unknown'), lastHumanTouchAt: touchedAt, owner: l.owner, phone: l.phone };
      })
      .sort((a, b) => { const rank = { No: 0, Unknown: 1, Yes: 2 }; return rank[a.touched] - rank[b.touched] || (a.touched === 'Yes' ? b.lastHumanTouchAt.localeCompare(a.lastHumanTouchAt) : a.createdAt.localeCompare(b.createdAt)); });
  }
});

dash.calc('queueStats', {
  title: 'Speed-to-lead totals',
  description: 'How many of the last 72 hours of new leads have and haven\'t had a human touch.',
  inputs: ['queue'],
  fn: (queue) => {
    const waiting = queue.filter((q) => q.touched === 'No');
    const oldest = waiting.reduce((m, q) => (!m || q.createdAt < m ? q.createdAt : m), '');
    return [{ untouched: waiting.length, touched: queue.filter((q) => q.touched === 'Yes').length, unknown: queue.filter((q) => q.touched === 'Unknown').length, total: queue.length, oldestUntouchedAt: oldest }];
  }
});

dash.calc('setterToday', {
  title: 'Setter activity today',
  description: 'Leads each person messaged or called by hand today, and unread replies, from the most recent conversations.',
  inputs: ['convos'],
  fn: (convos) => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const by = {};
    convos.filter((c) => c.isLead).forEach((c) => {
      const o = c.owner; by[o] = by[o] || { owner: o, touchedToday: 0, unread: 0 };
      if (c.lastHumanTouchAt && new Date(c.lastHumanTouchAt) >= start) by[o].touchedToday += 1;
      by[o].unread += c.unread;
    });
    return Object.values(by).sort((a, b) => b.touchedToday - a.touchedToday);
  }
});

dash.calc('replies', {
  title: 'Leads waiting on our reply',
  description: 'Lead conversations where the lead sent the last message.',
  inputs: ['convos'],
  fn: (convos) => convos
    .filter((c) => c.isLead && c.lastDirection === 'inbound')
    .map((c) => ({ contactId: c.contactId, name: c.name, lastMessageAt: c.lastMessageAt, owner: c.owner }))
    .sort((a, b) => a.lastMessageAt.localeCompare(b.lastMessageAt))
});

dash.calc('callStats', {
  title: 'Call totals',
  description: 'Sales and strategy calls this month by outcome, the show rate, and calls booked for the next 7 days.',
  inputs: ['calls'],
  fn: (calls) => {
    const now = Date.now(); const m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0);
    const sales = calls.filter((c) => c.calendar === 'Sales call' || c.calendar === 'Strategy session');
    const past = sales.filter((c) => { const t = new Date(c.start).getTime(); return t < now && t >= m0.getTime(); });
    const n = (s) => past.filter((c) => c.status === s).length;
    const held = n('showed'); const noshow = n('noshow');
    const upcoming7 = sales.filter((c) => { const t = new Date(c.start).getTime(); return t >= now && t < now + 7 * 864e5 && c.status !== 'cancelled' && c.status !== 'invalid'; }).length;
    return [{ held, noshow, cancelled: n('cancelled'), unlogged: past.filter((c) => c.status === 'confirmed' || c.status === 'new').length, showRate: held + noshow ? held / (held + noshow) : null, upcoming7 }];
  }
});

dash.calc('cash', {
  title: 'Cash ledger',
  description: 'Successful payments from HighLevel (Stripe and Whop-routed) plus Whop payments HighLevel never recorded, net of refunds, without test purchases.',
  inputs: ['txns', 'whopPay'],
  fn: (txns, whopPay) => {
    const isTest = (r) => /thebossmaker\.com|errol\.henry/i.test(r.email || '') || /qa test|test product/i.test((r.name || '') + ' ' + (r.product || ''));
    const out = [];
    txns.filter((t) => t.status === 'succeeded' && !isTest(t)).forEach((t) => {
      const net = t.amount - t.refunded; if (net > 0) out.push({ key: 'h-' + t.id, date: t.date, name: t.name, product: t.product, amount: net, rail: t.provider === 'Stripe' ? 'Stripe' : 'Whop' });
    });
    const seen = {}; txns.forEach((t) => { if (t.chargeId) seen[t.chargeId] = true; });
    whopPay.filter((p) => p.status === 'paid' && !p.viaHighLevel && !seen[p.id] && !isTest(p)).forEach((p) => {
      const net = p.amount - p.refunded; if (net > 0) out.push({ key: 'w-' + p.id, date: p.date, name: p.name, product: p.product, amount: net, rail: 'Whop' });
    });
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }
});

dash.calc('cashStats', {
  title: 'Cash this month vs target and costs',
  description: 'Cash collected this calendar month and last, the month-end pace, against the $100K monthly target and about $16,300 of monthly costs.',
  inputs: ['cash'],
  fn: (cash) => {
    const goal = 100000; const costs = 16300;
    const now = new Date(); const m0 = new Date(now.getFullYear(), now.getMonth(), 1); const p0 = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const sum = (a, b) => cash.filter((c) => { const t = new Date(c.date); return t >= a && t < b; }).reduce((s, c) => s + c.amount, 0);
    const thisMonth = sum(m0, new Date(now.getFullYear(), now.getMonth() + 1, 1)); const lastMonth = sum(p0, m0);
    const daysIn = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(); const daysGone = now.getDate();
    return [{ thisMonth, lastMonth, goal, costs, pctGoal: thisMonth / goal, pctCosts: thisMonth / costs, pace: Math.round(thisMonth / daysGone * daysIn), daysLeft: daysIn - daysGone, dfyPrice: 9800 }];
  }
});

dash.calc('cashByMonth', {
  title: 'Cash by month',
  description: 'Cash collected in each of the last six calendar months.',
  inputs: ['cash'],
  fn: (cash) => {
    const now = new Date(); const rows = [];
    for (let i = 5; i >= 0; i--) {
      const a = new Date(now.getFullYear(), now.getMonth() - i, 1); const b = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      const month = a.getFullYear() + '-' + String(a.getMonth() + 1).padStart(2, '0');
      rows.push({ month, cash: cash.filter((c) => { const t = new Date(c.date); return t >= a && t < b; }).reduce((s, c) => s + c.amount, 0) });
    }
    return rows;
  }
});

dash.calc('dues', {
  title: 'Upcoming payments',
  description: 'Whop plan installments still owed, plus $4,300 activations due 30 days after each $1,000 deposit that was kept.',
  inputs: ['whopMem', 'whopPay'],
  fn: (whopMem, whopPay) => {
    const nameByMem = {}; whopPay.forEach((p) => { if (p.membershipId && p.name && !nameByMem[p.membershipId]) nameByMem[p.membershipId] = p.name; });
    const out = [];
    whopMem.filter((m) => ['active', 'trialing', 'past_due'].indexOf(m.status) >= 0 && !m.cancelAtPeriodEnd && m.renewal > 0 && (m.paymentsRequired == null || m.paymentsMade < m.paymentsRequired))
      .forEach((m) => out.push({ key: 'm-' + m.id, due: m.periodEnd, name: nameByMem[m.id] || '', what: m.product + (m.paymentsRequired ? ' (payment ' + (m.paymentsMade + 1) + ' of ' + m.paymentsRequired + ')' : ''), amount: m.renewal, pastDue: m.status === 'past_due' }));
    whopPay.filter((p) => p.status === 'paid' && /down payment|deposit/i.test(p.product) && p.refunded < p.amount && !/thebossmaker\.com|errol\.henry/i.test(p.email))
      .forEach((p) => out.push({ key: 'd-' + p.id, due: new Date(new Date(p.date).getTime() + 30 * 864e5).toISOString(), name: p.name, what: 'DFY activation (after $1K deposit)', amount: 4300, pastDue: false }));
    return out.sort((a, b) => a.due.localeCompare(b.due));
  }
});

dash.calc('dueStats', {
  title: 'Payments due totals',
  description: 'Amount and count due in the next 14 days, and the amount already overdue.',
  inputs: ['dues'],
  fn: (dues) => {
    const now = Date.now();
    const next = dues.filter((d) => { const t = new Date(d.due).getTime(); return t >= now && t < now + 14 * 864e5; });
    const late = dues.filter((d) => d.pastDue || new Date(d.due).getTime() < now);
    return [{ due14: next.reduce((s, d) => s + d.amount, 0), count14: next.length, overdue: late.reduce((s, d) => s + d.amount, 0) }];
  }
});

dash.calc('failed', {
  title: 'Failed payments',
  description: 'Payments that failed in HighLevel or Whop in the last 90 days and were not paid afterwards, without test purchases.',
  inputs: ['txns', 'whopPay'],
  fn: (txns, whopPay) => {
    const since = Date.now() - 90 * 864e5;
    const isTest = (r) => /thebossmaker\.com|errol\.henry/i.test(r.email || '');
    const out = [];
    txns.filter((t) => t.status === 'failed' && !isTest(t)).forEach((t) => out.push({ key: 'h-' + t.id, date: t.date, name: t.name, email: t.email, product: t.product, amount: t.amount, reason: t.reason || 'Declined' }));
    const seen = {}; txns.forEach((t) => { if (t.chargeId) seen[t.chargeId] = true; });
    whopPay.filter((p) => p.substatus === 'failed' && !p.viaHighLevel && !seen[p.id] && !isTest(p)).forEach((p) => out.push({ key: 'w-' + p.id, date: p.date, name: p.name, email: p.email, product: p.product, amount: p.amount, reason: p.reason || 'Declined' }));
    const paidLater = (r) => txns.some((t) => t.status === 'succeeded' && t.email && t.email === r.email && t.date >= r.date) || whopPay.some((p) => p.status === 'paid' && p.email && p.email === r.email && p.date >= r.date);
    return out.filter((r) => new Date(r.date).getTime() >= since && !paidLater(r)).sort((a, b) => b.date.localeCompare(a.date));
  }
});

dash.calc('payrollStats', {
  title: 'Payroll per payday',
  description: 'Total base pay due each payday, and how many people are on the payroll list.',
  inputs: ['payroll'],
  fn: (payroll) => [{ perPayday: payroll.reduce((s, p) => s + (Number(p.amount) || 0), 0), people: payroll.length }]
});

dash.calc('failedStats', {
  title: 'Failed payments count',
  description: 'How many payments failed in the last 90 days.',
  inputs: ['failed'],
  fn: (failed) => [{ count: failed.length, amount: failed.reduce((s, f) => s + f.amount, 0) }]
});
