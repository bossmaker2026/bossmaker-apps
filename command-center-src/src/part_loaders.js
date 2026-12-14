
// ---------- Loaders: turn each connector answer into rows ----------
dash.loader('leads', {
  description: 'Flattens each HighLevel opportunity into one row, with its stage and owner named.',
  fn: ({ answer }) => {
    if (!answer || answer.success === false) throw new Error((answer && (answer.error && (answer.error.message || answer.error))) || 'HighLevel returned no data');
    const d = answer.data || answer;
    const st = { '2ce43fe9-53d1-44da-8a9e-ed42480cd4fb': 'Application Submitted', '7e09c373-fd40-4b61-9f72-992a315a1ac7': 'Qualified - Did Not Book', '48443b80-5957-461b-a302-9358d33ccbac': 'Interested - Follow Up', '9efd81c6-4772-4c26-b27f-a7e8ee12c736': 'Nurture - Not Now', '3aca3428-5625-457b-91f8-c516858a8ff2': 'Discovery Call Booked', '06aaefa2-9551-444c-a51c-0205549ee9f6': 'Follow-Up Call Booked', '9d48d7ce-f1d3-46e9-a3b1-5c82cf8336ff': 'Extraction Paid' };
    const who = { tFzOdiAm8cUFhMf5BLVB: 'Andrae', KovStUJUyA20Wy8BacBk: 'Errol', mLi5SuDXRcqqMYuWbD6p: 'Concierge Desk' };
    const rows = (d.opportunities || []).map((o) => ({
      id: o.id, contactId: o.contactId, name: o.name || (o.contact && o.contact.name) || '',
      stage: st[o.pipelineStageId] || 'Other', status: o.status, createdAt: o.createdAt,
      owner: o.assignedTo ? (who[o.assignedTo] || 'Other') : 'Unassigned',
      phone: (o.contact && o.contact.phone) || '', source: o.source || '',
      campaign: (o.attributions && o.attributions[0] && o.attributions[0].utmCampaign) || '',
      ad: (o.attributions && o.attributions[0] && o.attributions[0].utmContent) || '',
      adset: (o.attributions && o.attributions[0] && o.attributions[0].utmMedium) || ''
    }));
    return { rows, columns: ['id', 'contactId', 'name', 'stage', 'status', 'createdAt', 'owner', 'phone', 'source', 'campaign', 'ad', 'adset'], truncated: (d.total || 0) > rows.length };
  }
});

dash.loader('stages', {
  description: "Reads HighLevel's count of leads in each Sales Pipeline stage, in pipeline order.",
  fn: ({ answer }) => {
    if (!answer || answer.success === false) throw new Error((answer && (answer.error && (answer.error.message || answer.error))) || 'HighLevel returned no data');
    const d = answer.data || answer;
    const order = [['2ce43fe9-53d1-44da-8a9e-ed42480cd4fb', 'Application Submitted'], ['7e09c373-fd40-4b61-9f72-992a315a1ac7', 'Qualified - Did Not Book'], ['48443b80-5957-461b-a302-9358d33ccbac', 'Interested - Follow Up'], ['9efd81c6-4772-4c26-b27f-a7e8ee12c736', 'Nurture - Not Now'], ['3aca3428-5625-457b-91f8-c516858a8ff2', 'Discovery Call Booked'], ['06aaefa2-9551-444c-a51c-0205549ee9f6', 'Follow-Up Call Booked'], ['9d48d7ce-f1d3-46e9-a3b1-5c82cf8336ff', 'Extraction Paid']];
    const agg = {}; (d.stageAggregations || []).forEach((a) => { agg[a.pipelineStageId] = a; });
    const rows = order.map(([id, name], i) => ({ order: i + 1, stage: name, count: agg[id] ? Number(agg[id].totalCount) || 0 : 0, openValue: agg[id] ? Number(agg[id].openValue) || 0 : 0 }));
    return { rows, columns: ['order', 'stage', 'count', 'openValue'] };
  }
});

dash.loader('convos', {
  description: 'One row per HighLevel conversation: who owns it, when a person last messaged or called, and whether the lead spoke last.',
  fn: ({ answer }) => {
    if (!answer || answer.success === false) throw new Error((answer && (answer.error && (answer.error.message || answer.error))) || 'HighLevel returned no data');
    const d = answer.data || answer;
    const who = { tFzOdiAm8cUFhMf5BLVB: 'Andrae', KovStUJUyA20Wy8BacBk: 'Errol', mLi5SuDXRcqqMYuWbD6p: 'Concierge Desk' };
    const iso = (ms) => (ms ? new Date(Number(ms)).toISOString() : '');
    const rows = (d.conversations || []).filter((c) => c.contactId).map((c) => {
      const manual = c.lastOutboundMessageAction === 'manual';
      const human = c.lastManualMessageDate || (manual ? (c.lastCallTimestamp || c.lastMessageDate) : null);
      return {
        contactId: c.contactId, name: c.fullName || c.contactName || '',
        owner: c.assignedTo ? (who[c.assignedTo] || 'Other') : 'Unassigned',
        lastMessageAt: iso(c.lastMessageDate), lastDirection: c.lastMessageDirection || '',
        lastHumanTouchAt: iso(human), unread: Number(c.unreadCount) || 0,
        isLead: Array.isArray(c.opportunities) && c.opportunities.length > 0
      };
    });
    return { rows, columns: ['contactId', 'name', 'owner', 'lastMessageAt', 'lastDirection', 'lastHumanTouchAt', 'unread', 'isLead'], truncated: (d.total || 0) > rows.length };
  }
});

dash.loader('calls', {
  description: "One row per appointment on Errol's HighLevel calendars, with the calendar named.",
  fn: ({ answer }) => {
    if (!answer || answer.success === false) throw new Error((answer && (answer.error && (answer.error.message || answer.error))) || 'HighLevel returned no data');
    const d = answer.data || answer;
    const cal = { R3zVS21uFquMEHFNPLtq: 'Sales call', v1Mitiui8YH5T4mnQ8kY: 'Sales call', PqNoPcbrdT1Cbaaax8hV: 'Strategy session', Qp09H2O6oUIJK8naDESV: 'Extraction session', '5aebrsBElsGhb1SQJ33X': 'Implementation', uWQhmW2JtFgjZFILP23n: 'Boss Maker review', wh14DtoqhKmwz9eCjHKg: "Founder's session", '9PwmDaoK5SZRhXwpvKv3': 'Complimentary session', ncfncayKri0zhNm1RHPj: 'Customer support', kruKvmstZ3AIUSvjwau4: 'Quick call (Andrae)', qFncvkoPDtI2S2zwgX59: 'Lane review' };
    const rows = (d.events || []).filter((e) => !e.deleted).map((e) => ({
      id: e.id, contactId: e.contactId || '', title: e.title || '', calendar: cal[e.calendarId] || 'Other',
      start: e.startTime ? new Date(e.startTime).toISOString() : '', status: e.appointmentStatus || e.appoinmentStatus || ''
    }));
    rows.sort((a, b) => a.start.localeCompare(b.start));
    return { rows, columns: ['id', 'contactId', 'title', 'calendar', 'start', 'status'] };
  }
});

dash.loader('txns', {
  description: 'One row per HighLevel payment transaction (Stripe and Whop-routed).',
  fn: ({ answer }) => {
    if (!answer || answer.success === false) throw new Error((answer && (answer.error && (answer.error.message || answer.error))) || 'HighLevel returned no data');
    const d = answer.data || answer;
    const list = Array.isArray(d.data) ? d.data : [];
    const rows = list.map((t) => ({
      id: t._id, date: t.createdAt || '', name: t.contactName || '', email: (t.contactEmail || '').toLowerCase(),
      product: t.entitySourceName || '', amount: Number(t.amount) || 0, refunded: Number(t.amountRefunded) || 0,
      status: t.status || '', provider: t.paymentProviderType === 'stripe' ? 'Stripe' : (t.customProvider && /whop/i.test(t.customProvider.name || '') ? 'Whop' : (t.paymentProviderType || '')),
      chargeId: t.chargeId || '',
      reason: (t.chargeSnapshot && t.chargeSnapshot.last_payment_error && t.chargeSnapshot.last_payment_error.decline_code) || ''
    }));
    return { rows, columns: ['id', 'date', 'name', 'email', 'product', 'amount', 'refunded', 'status', 'provider', 'chargeId', 'reason'], truncated: (Number(d.totalCount) || 0) > rows.length };
  }
});

dash.loader('whopPay', {
  description: 'One row per Whop payment, with the buyer name from the billing address.',
  fn: ({ answer, items }) => {
    const all = items && items.length ? items : [answer];
    const bad = all.find((x) => x && x.error); if (bad) throw new Error(bad.error.message || String(bad.error));
    const a = all.find((x) => x && Array.isArray(x.data));
    if (!a) throw new Error('Whop returned no payment list');
    const list = a.data;
    const rows = list.map((p) => ({
      id: p.id, date: p.paid_at || p.created_at || '', name: (p.billing_address && p.billing_address.name) || (p.user && p.user.name) || '',
      email: (p.customer_email || '').toLowerCase(),
      product: (p.line_items && p.line_items[0] && p.line_items[0].product_title) || '',
      amount: Number(p.usd_total && p.usd_total.amount) || 0, refunded: Number(p.refunded_amount && p.refunded_amount.amount) || 0,
      status: p.status || '', substatus: p.substatus || '', membershipId: p.membership_id || '',
      viaHighLevel: !!(p.metadata && p.metadata.source === 'gohighlevel'), reason: p.failure_message || ''
    }));
    return { rows, columns: ['id', 'date', 'name', 'email', 'product', 'amount', 'refunded', 'status', 'substatus', 'membershipId', 'viaHighLevel', 'reason'], truncated: !!(a.page_info && a.page_info.has_next_page) };
  }
});

dash.loader('whopMem', {
  description: 'One row per live Whop membership, with how many plan payments are made and owed.',
  fn: ({ answer, items }) => {
    const all = items && items.length ? items : [answer];
    const bad = all.find((x) => x && x.error); if (bad) throw new Error(bad.error.message || String(bad.error));
    const a = all.find((x) => x && Array.isArray(x.data));
    if (!a) throw new Error('Whop returned no membership list');
    const list = a.data;
    const rows = list.map((m) => ({
      id: m.id, product: (m.product && m.product.title) || '', status: m.status || '',
      renewal: Number(m.renewal_price && m.renewal_price.amount) || 0,
      paymentsMade: m.split_pay_current_payments == null ? null : Number(m.split_pay_current_payments),
      paymentsRequired: m.split_pay_required_payments == null ? null : Number(m.split_pay_required_payments),
      periodEnd: m.current_period_end || '', cancelAtPeriodEnd: !!m.cancel_at_period_end
    }));
    return { rows, columns: ['id', 'product', 'status', 'renewal', 'paymentsMade', 'paymentsRequired', 'periodEnd', 'cancelAtPeriodEnd'] };
  }
});

dash.loader('deals', {
  description: 'One row per deal in the DFY, DWY and Strategy Session pipelines, with the offer and plan named.',
  fn: ({ answer }) => {
    if (!answer || answer.success === false) throw new Error((answer && (answer.error && (answer.error.message || answer.error))) || 'HighLevel returned no data');
    const d = answer.data || answer;
    const pipe = { bFXHti2GcN3TSLYbeZsc: 'DFY ($9,800)', QCJUMmsS3xDuSxycFX3E: 'DFY ($12K series)', oosMogPqwj49WvkLwmMZ: 'DWY', tK04xBQ1lBEEyexVC8J5: 'Strategy Session' };
    const st = { 'c8e47a22-3b64-4201-b33a-7e163db71d62': 'Pay in full', '418197ee-8e12-496f-b18b-6238d8cce574': '2-pay', 'fee9d9a3-f25d-42c5-ae99-d14aba97f554': '3-pay', 'd4f364f1-436f-42b1-97cf-a7a8f4ed4adf': '4-pay', 'e9022e50-2f6d-49cf-b84b-cf7e47adf5df': 'Deposit', '49bc8b59-1b21-441d-bcc9-d93b4ae3ab5a': 'Pay in full', 'ef926d55-ee98-4bf1-b338-990645847623': 'Payment plan', '53851c54-53a3-44a9-bd97-e9ace5e4a98c': '2-pay', '55590302-bd72-47cc-92f7-74230daeefa1': '$4K x 3', '9a03e69a-6dff-4c97-bd71-3ec909e9245a': '$3K x 4', 'cb2ae1da-e01d-4141-933d-af3bc48d5c91': 'Bridge', 'b0417b59-77ee-419b-9f53-48a86acc429b': 'Deposit', '0a265e5a-3db8-48a6-9508-c23cfa13aa30': 'Pay in full', '483ca8cd-1680-4ddc-bb47-7dcf609d1da2': 'Payment plan', '80f86c96-9225-4609-8c8d-485242808131': 'Call booked', '07635478-1eec-4320-b13b-29df626c544c': 'WhatsApp', '9be0d5eb-097c-4bc9-9b9f-e106257d577b': 'Slack', 'cf99b9a2-7f2d-4d8d-a815-152eddefd3b1': 'Onboarding complete', 'd86cddfc-70d3-453d-a476-3f3c1f09f454': 'Card failed (plan)', 'd65b85fe-e233-4ee6-a19b-f3b8c7e920b3': 'Purchased', 'f79bb14b-b2fa-467e-9483-766bc74b3350': 'Call booked', '7759f403-95e6-475f-be4c-f7b59acf4f0a': 'WhatsApp' };
    const rows = (d.opportunities || []).map((o) => ({
      id: o.id, contactId: o.contactId, name: o.name || '', offer: pipe[o.pipelineId] || 'Other', plan: st[o.pipelineStageId] || 'Other',
      status: o.status || '', value: Number(o.monetaryValue) || 0, createdAt: o.createdAt || ''
    }));
    return { rows, columns: ['id', 'contactId', 'name', 'offer', 'plan', 'status', 'value', 'createdAt'], truncated: (d.total || 0) > rows.length };
  }
});

dash.loader('fathom', {
  description: "Fathom's recent meetings, one row each.",
  fn: ({ answer }) => {
    const items = (answer && answer.items) || [];
    return { rows: items.map((m) => ({
      id: String(m.recording_id || ''), date: (m.recording_start_time || m.created_at || m.scheduled_start_time || '').slice(0, 10),
      title: m.title || m.meeting_title || 'Meeting', url: m.share_url || m.url || '',
      invitees: (m.calendar_invitees || []).filter((p) => p.is_external).map((p) => p.name || p.email).join(', ')
    })).sort((a, b) => b.date.localeCompare(a.date)), columns: ['id', 'date', 'title', 'url', 'invitees'] };
  }
});
