// Boss Maker Closing Desk <-> HighLevel bridge (Cloudflare Pages, "advanced mode" _worker.js).
//
// Serves the Closing Desk (index.html) and a small /api/* that talks to HighLevel with a
// Private Integration token kept in an encrypted Pages secret. The token never reaches the browser.
//
// Required settings (Pages > Settings > Variables and Secrets):
//   GHL_TOKEN       (secret)  HighLevel Private Integration token, sub-account "The Boss Maker"
//   GHL_LOCATION_ID           WvkHlM6U3y7H35pOKYLg
//   CALENDAR_IDS              R3zVS21uFquMEHFNPLtq,v1Mitiui8YH5T4mnQ8kY   (Consultation Call v2.0, Consultation Call)
//   ALLOWED_EMAILS            comma list of people allowed to use the API, e.g. owner@example.com
//   TIME_ZONE                 America/New_York  (which "day" the call list uses)
//   ANTHROPIC_API_KEY (secret) for "Fill from recording" (reads a Fathom transcript, fills blank desk fields, scores the call)
//   DB              (binding, optional) D1 database, same one as the Setter Desk (bm-setter-store): closer scores land in it
//   AI              (binding, optional) Workers AI: transcribes the live call for the pillars (V5.1). Without it the desk
//                   falls back to the browser's own speech recognition (the closer's mic only).
//   CLOSER_NAMES    (optional) email=Name pairs, comma separated, e.g. jane@x.com=Jane. A name a closer types is saved too.
//   LIVE_MODEL      (optional) Claude model for the live pillar check. Default below.
//   OWNER_EMAILS    (optional, v5.12.0) comma list of people who see every closer's coaching board.
//                   Default: hello@thebossmaker.com, errol.henry@gmail.com
//
// The whole project must sit behind Cloudflare Access (Zero Trust > Access > Applications).
// Access adds the Cf-Access-Authenticated-User-Email header; requests without it are refused.

const GHL = 'https://services.leadconnectorhq.com';
const STATUSES = new Set(['showed', 'noshow', 'cancelled', 'confirmed']);
const HANDOFF_MARK = 'BOSS MAKER HAND-OFF';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const user = (request.headers.get('Cf-Access-Authenticated-User-Email') || '').toLowerCase();
    const allowed = (env.ALLOWED_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    if (!user || (allowed.length && !allowed.includes(user))) {
      return json({ error: 'Not signed in. Open the desk through its Cloudflare Access login.' }, 401);
    }
    const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean); // ['api', ...]
    if (parts[1] === 'followup-draft') { // v5.12.0
      try { return await followupDraft(request, env, user); } catch (e) { return json({ error: e.message || String(e) }, e.status || 502); }
    }
    if (parts[1] === 'followup-sent') { // v6.1.1: was a follow-up already sent to this prospect since the call?
      try { return await followupSent(env, url); } catch (e) { return json({ error: e.message || String(e) }, e.status || 502); }
    }
    if (parts[1] === 'fathom') { // v6.0.0: find this call's Fathom recording by itself (no link to paste)
      try { return await fathomFind(request, env, url); } catch (e) { return json({ error: e.message || String(e) }, e.status || 502); }
    }
    if (parts[1] === 'recording') {
      try { return await recording(request, env, user); } catch (e) { return json({ error: e.message || String(e) }, e.status || 502); }
    }
    if (parts[1] === 'rescore') {
      try { return await rescore(request, env, parts, user); } catch (e) { return json({ error: e.message || String(e) }, e.status || 502); }
    }
    if (parts[1] === 'store') {
      try { return await store(request, env, url, parts, user); } catch (e) { return json({ error: e.message || String(e) }, 500); }
    }
    if (parts[1] === 'inbox' || parts[1] === 'events') { // Team Inbox (shared/inbox-server.js)
      try { return await inboxRoute(request, env, url, parts, user); } catch (e) { return json({ error: e.message || String(e) }, 500); }
    }
    if (parts[1] === 'whoami') {
      try { return await whoami(env, user); } catch (e) { return json({ email: user, name: KNOWN_NAMES[user] || (user.endsWith('@thebossmaker.com') ? touchGuessName(user) : ''), owner: isOwner(env, user) }); }
    }
    if (parts[1] === 'live') {
      try { return await live(request, env, parts, user); } catch (e) { return json({ error: e.message || String(e) }, e.status || 502); }
    }
    if (parts[1] === 'touches') {
      try { return await touches(request, env, parts, user); } catch (e) { return json({ error: e.message || String(e) }, 500); }
    }
    if (!env.GHL_TOKEN || !env.GHL_LOCATION_ID) return json({ error: 'Bridge is missing GHL_TOKEN or GHL_LOCATION_ID.' }, 500);

    try {
      if (request.method === 'GET' && parts[1] === 'followups' && parts.length === 2) {
        return json(await followups(env));
      }
      if (request.method === 'GET' && parts[1] === 'appointments' && parts.length === 2) {
        return json(await listAppointments(env, url.searchParams.get('date')));
      }
      if (request.method === 'GET' && parts[1] === 'contact' && parts[2]) {
        return json(await getContact(env, parts[2]));
      }
      // v6.1.0: Text button (iMessage first, SMS fallback). See textSend below.
      if (parts[1] === 'text' && parts[2] && /^[A-Za-z0-9]{6,40}$/.test(parts[2])) {
        if (request.method === 'GET') return json(await textPlan(env, parts[2]));
        if (request.method === 'POST') { const body = await request.json().catch(() => ({})); return json(await textSend(env, parts[2], body, user)); }
      }
      if (request.method === 'POST' && parts[1] === 'appointments' && parts[2] && parts[3] === 'status') {
        const body = await request.json().catch(() => ({}));
        const status = String(body.status || '').toLowerCase();
        if (!STATUSES.has(status)) return json({ error: 'Status must be showed, noshow, cancelled or confirmed.' }, 400);
        await ghl(env, `/calendars/events/appointments/${enc(parts[2])}`, '2021-04-15', {
          method: 'PUT',
          body: JSON.stringify({ appointmentStatus: status }),
        });
        return json({ ok: true, id: parts[2], status, by: user });
      }
      // v5.9.1 (Errol, Dec 15): open times on the booking's own calendar for one day, for the Reschedule picker.
      if (request.method === 'GET' && parts[1] === 'appointments' && parts[2] && parts[3] === 'slots') {
        const day = String(url.searchParams.get('date') || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ error: 'Pick a day first.' }, 400);
        return json(await openSlots(env, parts[2], day));
      }
      // Move an appointment to a new time (closer picked it with the prospect). Keeps the original length.
      if (request.method === 'POST' && parts[1] === 'appointments' && parts[2] && parts[3] === 'reschedule') {
        const body = await request.json().catch(() => ({}));
        const start = new Date(String(body.startTime || ''));
        if (isNaN(start.getTime())) return json({ error: 'New start time is missing or not a date.' }, 400);
        if (start.getTime() < Date.now() - 5 * 60000) return json({ error: 'New start time is in the past.' }, 400);
        let mins = 45;
        let ev = {};
        try {
          const cur = await ghl(env, `/calendars/events/appointments/${enc(parts[2])}`, '2021-04-15');
          ev = cur.appointment || cur.event || cur;
          const d = (new Date(ev.endTime).getTime() - new Date(ev.startTime).getTime()) / 60000;
          if (d >= 5 && d <= 480) mins = Math.round(d);
        } catch (e) { /* keep 45 minutes */ }
        const end = new Date(start.getTime() + mins * 60000);
        // v5.6.3 (Errol, Dec 14): never move a call on top of another one. Rachel was moved to 4:30 PM over Jean's
        // 4:00-4:45 call because this move skipped HighLevel's open-time check. Check the same owner's calendar first.
        const clash = await reschedClash(env, ev, parts[2], start, end);
        if (clash) return json({ error: `That overlaps ${clash}. Pick a time that's open.` }, 409);
        await ghl(env, `/calendars/events/appointments/${enc(parts[2])}`, '2021-04-15', {
          method: 'PUT',
          body: JSON.stringify({ startTime: start.toISOString(), endTime: end.toISOString(), appointmentStatus: 'confirmed', ignoreFreeSlotValidation: true, ignoreDateRange: true }),
        });
        // v5.9.1: read it back so the desk only says "moved" when HighLevel shows the new time. HighLevel's own
        // calendar sync then moves the Google Calendar event that it made for this booking.
        let saved = start.toISOString();
        try {
          const back = await ghl(env, `/calendars/events/appointments/${enc(parts[2])}`, '2021-04-15');
          const b = back.appointment || back.event || back;
          const t = new Date(b.startTime).getTime();
          if (!isNaN(t) && Math.abs(t - start.getTime()) > 60000) return json({ error: 'HighLevel still shows the old time after the move. Check the booking in HighLevel.' }, 502);
          if (!isNaN(t)) saved = new Date(t).toISOString();
        } catch (e) { /* the move itself went through; keep the requested time */ }
        return json({ ok: true, id: parts[2], startTime: saved, endTime: end.toISOString(), minutes: mins, from: ev.startTime || '', by: user });
      }
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      return json({ error: e.message || String(e) }, e.status || 502);
    }
  },
};

const EXTRA_CALENDAR_IDS = ['PqNoPcbrdT1Cbaaax8hV']; // Boss Maker - Strategy Session

// Another live appointment for the same owner (or on the same calendar) that overlaps [start, end), as
// "Name at 4:00 PM ET", or '' if the time is free. Cancelled and invalid appointments don't count.
async function reschedClash(env, ev, selfId, start, end) {
  const q = ev && ev.assignedUserId ? `userId=${enc(ev.assignedUserId)}` : ev && ev.calendarId ? `calendarId=${enc(ev.calendarId)}` : '';
  if (!q) return '';
  const res = await ghl(env, `/calendars/events?${q}&startTime=${start.getTime() - 8 * 3600000}&endTime=${end.getTime() + 8 * 3600000}`, '2021-04-15').catch(() => null);
  const list = (res && res.events) || [];
  const tz = env.TIME_ZONE || 'America/New_York';
  for (const e of list) {
    if (!e || e.id === selfId || e.deleted) continue;
    const st = String(e.appointmentStatus || e.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'invalid') continue;
    const s = new Date(e.startTime).getTime(), f = new Date(e.endTime).getTime();
    if (isNaN(s) || isNaN(f)) continue;
    if (s < end.getTime() && f > start.getTime()) {
      const t = new Date(s).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
      return `${e.title || 'another call'} at ${t}${tz === 'America/New_York' ? ' ET' : ''}`;
    }
  }
  return '';
}

// v5.9.1: open start times for one day (YYYY-MM-DD in the desk's time zone) on the booking's own calendar, as ISO
// strings, earliest first. Times already past, and times that overlap another call of the same owner, are left out.
async function openSlots(env, apptId, day) {
  const tz = env.TIME_ZONE || 'America/New_York';
  const cur = await ghl(env, `/calendars/events/appointments/${enc(apptId)}`, '2021-04-15');
  const ev = cur.appointment || cur.event || cur;
  if (!ev || !ev.calendarId) return { day, slots: [], error: 'This booking has no calendar in HighLevel.' };
  let mins = 45;
  const d = (new Date(ev.endTime).getTime() - new Date(ev.startTime).getTime()) / 60000;
  if (d >= 5 && d <= 480) mins = Math.round(d);
  const noon = new Date(day + 'T12:00:00Z').getTime();
  const start = noon - 36 * 3600000, end = noon + 36 * 3600000;
  const data = await ghl(env, `/calendars/${enc(ev.calendarId)}/free-slots?startDate=${start}&endDate=${end}&timezone=${enc(tz)}`, '2021-04-15');
  let all = [];
  for (const v of Object.values(data || {})) { if (v && Array.isArray(v.slots)) all = all.concat(v.slots); }
  const ymd = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
  const now = Date.now();
  const seen = new Set(), slots = [];
  for (const x of all) {
    const t = new Date(x).getTime();
    if (isNaN(t) || t < now + 5 * 60000 || ymd(t) !== day) continue;
    const iso = new Date(t).toISOString();
    if (seen.has(iso)) continue;
    seen.add(iso);
    slots.push(iso);
  }
  slots.sort();
  // Same owner's other calendars (e.g. the Strategy Session calendar) can still clash: one read of that day, then
  // drop any time that overlaps a live call other than this one.
  const q = ev.assignedUserId ? `userId=${enc(ev.assignedUserId)}` : `calendarId=${enc(ev.calendarId)}`;
  const busyRes = await ghl(env, `/calendars/events?${q}&startTime=${start}&endTime=${end}`, '2021-04-15').catch(() => null);
  const busy = ((busyRes && busyRes.events) || []).filter(e => e && e.id !== apptId && !e.deleted &&
    !['cancelled', 'invalid'].includes(String(e.appointmentStatus || e.status || '').toLowerCase()))
    .map(e => [new Date(e.startTime).getTime(), new Date(e.endTime).getTime()]).filter(b => !isNaN(b[0]) && !isNaN(b[1]));
  const ok = slots.filter(iso => { const a = new Date(iso).getTime(), z = a + mins * 60000; return !busy.some(b => b[0] < z && b[1] > a); });
  return { day, minutes: mins, calendarId: ev.calendarId, current: ev.startTime || '', slots: ok };
}

// v5.9.0: only a real Google Meet room address counts. Anything else on the booking gives '' (no guessing).
function meetLink(addr) {
  const m = String(addr || '').trim().match(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:[?#][^\s]*)?$/i);
  return m ? m[0].split(/[?#]/)[0] : '';
}

async function listAppointments(env, date) {
  const tz = env.TIME_ZONE || 'America/New_York';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : todayIn(tz);
  const start = zonedMidnight(day, tz);
  const end = start + 24 * 60 * 60 * 1000 - 1;
  // Dec 11, 2026: 'Boss Maker - Strategy Session' is always read too, so strategy sessions show without a settings change.
  const ids = [...new Set((env.CALENDAR_IDS || '').split(',').concat(EXTRA_CALENDAR_IDS).map(s => s.trim()).filter(Boolean))];
  const out = [];
  const failed = [];
  for (const calendarId of ids) {
    const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, calendarId, startTime: String(start), endTime: String(end) });
    let data;
    try { data = await ghl(env, `/calendars/events?${q}`, '2021-04-15'); }
    catch (e) { failed.push(calendarId); if (failed.length === ids.length) throw e; continue; }
    for (const ev of data.events || []) {
      out.push({
        id: ev.id,
        title: ev.title || '',
        contactId: ev.contactId || '',
        calendarId: ev.calendarId || calendarId,
        startTime: ev.startTime,
        status: ev.appointmentStatus || ev.status || '',
        meetLink: meetLink(ev.address), // v5.9.0: the booking's Google Meet room, for the pre-call screen
      });
    }
  }
  out.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
  return { date: day, timeZone: tz, appointments: out, calendarsFailed: failed };
}

async function getContact(env, contactId) {
  const [c, defs, notes] = await Promise.all([
    ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28'),
    customFieldNames(env),
    ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28').catch(() => ({ notes: [] })),
  ]);
  const contact = c.contact || c;
  const fields = {};
  for (const f of contact.customFields || contact.customField || []) {
    const name = defs[f.id] || f.id;
    const v = Array.isArray(f.value) ? f.value.join(', ') : f.value;
    if (v !== undefined && v !== null && String(v).trim() !== '') fields[name] = String(v);
  }
  const handoffs = (notes.notes || [])
    .map(n => ({ text: stripHtml(n.body || ''), date: n.dateAdded || '' }))
    .filter(n => n.text.includes(HANDOFF_MARK))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  // v4.8.3: the Setter Desk now writes "Setter: ..." fields. When they exist they are the freshest hand-off,
  // so build the hand-off text from them (same line format as the Setter Desk's note); else use the newest note.
  const fromFields = handoffFromFields(contact, fields);
  if (fromFields) handoffs.unshift({ text: fromFields, date: new Date().toISOString() });
  // v5.6.2: Sean (the AI caller) writes "Sean: ..." fields after every call. Add his last result to the hand-off,
  // or make it the hand-off when the setter hasn't written one yet.
  const sean = seanLines(fields);
  if (sean) {
    if (handoffs[0]) handoffs[0] = { ...handoffs[0], text: handoffs[0].text + '\n' + sean };
    else handoffs.unshift({ text: HANDOFF_MARK + ' (from Sean, AI caller)\n' + sean, date: new Date().toISOString() });
  }
  const attr = contact.attributionSource || {};
  return {
    id: contact.id,
    name: [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.contactName || contact.name || '',
    firstName: contact.firstName || '',
    phone: contact.phone || '',
    email: contact.email || '',
    timezone: contact.timezone || '',
    companyName: contact.companyName || '',
    utmContent: attr.utmContent || attr.utm_content || fields['utm_content'] || fields['UTM Content'] || '',
    campaign: attr.campaign || attr.utmCampaign || '',
    origin: originOf(fields, attr),
    fields,
    handoff: handoffs[0] ? handoffs[0].text : '',
    handoffDate: handoffs[0] ? handoffs[0].date : '',
  };
}

// One plain line saying where the lead came from, read from the contact's Utm fields (same rule as the Setter Desk).
// Cold email = utm_source "coldemail" or a campaign starting "cold-" (the training page's Apply button rewrites
// the source to "webinar" but keeps the campaign).
function originOf(fields, attr) {
  const get = name => {
    const want = name.toLowerCase();
    for (const k of Object.keys(fields)) if (k.trim().toLowerCase().replace(/[\s_]+/g, '_') === want) return String(fields[k]).trim();
    return '';
  };
  const srcRaw = get('utm_source') || String(attr.utmSource || '').trim();
  const src = srcRaw.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const camp = get('utm_campaign') || String(attr.utmCampaign || attr.campaign || '').trim();
  const content = get('utm_content') || String(attr.utmContent || '').trim();
  const lc = camp.toLowerCase();
  if (src === 'coldemail' || lc.indexOf('cold-') === 0) {
    return 'Cold email' + (camp ? ' (' + camp + ')' : '') + (src === 'webinar' ? ', watched the training first' : ', straight to the application');
  }
  if (content.toLowerCase().indexOf('partner-') === 0) return 'Partner link (' + content + ')';
  if (src === 'fbad') return 'Meta ad' + (content ? ' (' + content + ')' : '');
  if (src === 'webinar') return 'Expendable training' + (camp && lc !== 'expendable' ? ' (campaign ' + camp + ')' : '');
  if (srcRaw) return srcRaw + (camp ? ' (' + camp + ')' : '');
  return '';
}

function seanLines(f) {
  const g = k => String(f['Sean: ' + k] || '').trim();
  if (!g('Last Outcome')) return '';
  const out = ['Sean (AI caller), last call: ' + (g('Last Call') || 'date not saved') + ' - ' + g('Last Outcome')];
  if (g('Last Summary')) out.push('Sean summary: ' + g('Last Summary'));
  if (g('Next Step')) out.push('Sean next step: ' + g('Next Step'));
  if (Number(g('Call Count')) > 1) out.push('Sean calls so far: ' + g('Call Count'));
  return out.join('\n');
}

function handoffFromFields(contact, f) {
  const s = k => String(f['Setter: ' + k] || '').trim();
  const keys = Object.keys(f).filter(k => k.indexOf('Setter: ') === 0 && String(f[k]).trim() !== '' && k !== 'Setter: Price Asked');
  if (!keys.length) return '';
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.contactName || '';
  const app = k => String(f[k] || '').trim();
  const lines = [HANDOFF_MARK + ' — ' + (name || '(no name)') + (contact.phone ? ' · ' + contact.phone : '')];
  const add = (label, v, fallback) => { if (v) lines.push(label + ': ' + v); else if (fallback !== undefined) lines.push(label + ': ' + fallback); };
  add('Lead source', s('Lead Source'));
  add('What changed', s('What Changed'));
  add('Desired business', s('Desired Business'), 'Not captured');
  add('Professional situation', s('Professional Situation') || app('App: Background'));
  add('Goals', s('Goals'), 'Not captured');
  add('Why now', s('Why Now'), 'Not captured');
  add('Primary obstacle', s('Primary Obstacle'));
  add('Timeline', s('Timeline') || app('App: Start Timing'), 'Not captured');
  add('Time available', s('Time Available'), 'Not captured');
  add('Commitment answer', app('App: Investment Readiness'), 'Not captured');
  const dm = s('Decision Makers') || app('App: Decision Makers');
  lines.push('Decision-makers: ' + (dm || 'Not captured') + (s('DM Can Join') ? ' (' + s('DM Can Join') + ')' : ''));
  add('Decision-maker support', s('DM Support'));
  add('Restrictions', s('Restrictions'), 'None noted');
  add('Main objection', s('Main Objection'), 'None noted');
  add('Next action', s('Next Action'), 'Not captured');
  add('Triage', s('Triage'));
  if (s('Call Notes')) lines.push('Setter notes: ' + s('Call Notes').split(/\s*\n+\s*/).join(' | '));
  add('Booking', s('Booking State'));
  lines.push('Human confirmation: ' + (s('Confirmation') || 'Not captured') + (s('Confirmed Appointment') ? ' — appointment ' + s('Confirmed Appointment') : ''));
  const asked = Number(f['Setter: Price Asked'] || 0);
  lines.push(asked >= 2 ? 'Price asked ' + asked + 'x — escalated to Errol; setter introduced no number.'
    : asked === 1 ? 'Price asked once — used the script; setter introduced no number.' : 'Never asked about price.');
  return lines.join('\n');
}

let fieldCache = null;
async function customFieldNames(env) {
  if (fieldCache && Date.now() - fieldCache.at < 10 * 60 * 1000) return fieldCache.map;
  const data = await ghl(env, `/locations/${enc(env.GHL_LOCATION_ID)}/customFields`, '2021-07-28');
  const map = {};
  for (const f of data.customFields || []) map[f.id] = f.name;
  fieldCache = { at: Date.now(), map };
  return map;
}

async function ghl(env, path, version, init = {}) {
  const res = await fetch(GHL + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GHL_TOKEN}`,
      Version: version,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const where = path.split('?')[0].replace(/\/[A-Za-z0-9]{15,}/g, '/:id');
    const err = new Error(`HighLevel ${res.status} on ${(init.method || 'GET')} ${where}: ${data.message || data.error || text.slice(0, 200)}`);
    err.status = res.status === 401 || res.status === 403 ? 502 : res.status;
    throw err;
  }
  return data;
}

// ---------- Fill from recording (V4.9.1) ----------
// POST /api/recording  body: { url?: Fathom share link, transcript?: pasted text,
//                              fields: [{key,label,kind:'text'|'select'|'choice'|'date'|'datetime',options?:[]}],
//                              known?: {label: value}, closer?: name, scoreOnly?: bool }
//   -> { fields: {key: value}, score: {...}, source: {kind,title,date,chars} }
// The transcript comes from the Fathom share page (its "copy transcript" JSON, no sign-in needed) or from pasted text.
// Claude fills only the fields the desk sent (the blank ones) and scores the closer against the rubric below.
const CLAUDE_MODEL = 'claude-sonnet-5-5';
// V5.11.0: the call type is decided first, then the call is scored on the rubric for that type.
// A first consultation is scored on RUBRIC. A follow-up or a payment check-in is scored on FOLLOWUP_RUBRIC,
// so a short "are you ready to pay?" call that gets a clear answer can score high.
const RUBRIC_VERSION = 2;
const RUBRIC = [
  ['frame', 'Frame', 10, 'Set the agenda, time and purpose; took control of the call politely.'],
  ['whynow', 'Why now', 15, 'Found the trigger: what changed and why the prospect is looking now.'],
  ['outcome', 'Outcome', 15, 'Got a specific desired outcome: revenue number, lifestyle, timeline.'],
  ['gap', 'Current gap', 15, 'Explored what they tried, why it failed, what is missing; the cost of waiting.'],
  ['money', 'Money and decision', 15, 'Checked funding and who decides before presenting; no price dropped early.'],
  ['close', 'Recommend and close', 20, 'Clear recommendation tied to their words; asked for the decision once objections were cleared, or booked a dated follow-up to finish clearing them; handled silence.'],
  ['obj', 'Objections', 10, 'Found the real objection behind the stated one; isolated and answered it without arguing.'],
];
const FOLLOWUP_RUBRIC = [
  ['decision', 'Clear answer', 35, 'Left the call with a clear yes, a clear no, or a firm date for the decision or the payment. Full marks for any clear answer, a no included.'],
  ['objection', 'New objection handled', 20, 'If a new or leftover objection came up, found the real one and answered it without arguing or pushing. If none came up, give full marks.'],
  ['nextstep', 'Next step locked', 25, 'Ended with a specific next step: payment taken or the link sent with a time to pay, a dated follow-up on the calendar, or a clean close-out on a no.'],
  ['tight', 'Short and on point', 20, 'Kept it as short as the purpose needed: no re-running discovery or the full pitch unless the prospect asked for it. A five-minute call that gets the answer earns full marks.'],
];
const CALL_TYPES = { first: 'First consultation', followup: 'Follow-up', payment: 'Payment check-in' };
function rubricFor(type) { return type === 'first' ? RUBRIC : FOLLOWUP_RUBRIC; }
function scorePropsFor(rubric) {
  const p = {};
  for (const r of rubric) p[r[0]] = { type: 'integer', minimum: 0, maximum: r[2], description: `${r[1]} (0-${r[2]}): ${r[3]}` };
  return p;
}
function cleanType(t) { t = String(t || '').toLowerCase(); return CALL_TYPES[t] ? t : ''; }

const SCORE_SYSTEM = `You read a transcript of a Boss Maker sales call and fill the closer's desk.
The Boss Maker helps experienced professionals turn their expertise into a premium online service business. The closer (usually Errol, the founder, or a closer he trained) runs a 45-minute first consultation: frame, why now, desired outcome, current gap, money and decision-maker, recommendation (DFY done-for-you program; DWY done-with-you), close, objections. After that there can be follow-up calls with the same prospect.
Step 1, the call type. Decide it from the transcript itself:
- "first": the first sales consultation, with discovery (why now, outcome, gap) and a recommendation.
- "followup": a later call with someone who already had the consultation, to answer questions, clear an objection or get the decision.
- "payment": a short check-in about paying, a deposit, a payment link or a payment date.
The desk may say what type the closer picked, but that is often left at its default ("first"), so go by what the call actually is. A call where the prospect already knows the offer and the price, or the closer refers to an earlier call, is not "first".
Step 2, the score. Score the CLOSER, not the prospect, on the rubric for that type: first_scores for "first", followup_scores for "followup" and "payment". Fill only that one.
- First consultation: be strict and specific; a typical decent call lands 60-75. Points come off for skipped steps, leading questions, talking over the prospect, pitching before the gap and money were established, no clear ask.
- Follow-up or payment check-in: judge it by its own purpose, not by the first-call steps. Do not take points off for skipping discovery, the frame or the pitch. A tight call that gets a clear yes, no or firm date and locks the next step should score 85 or more. Points come off for leaving with no clear answer, no next step, ignoring a new objection, or dragging the call out.
Red lines for any call: promising a result or income, pushing someone who is clearly not a fit, misquoting the offer. Mention timestamps from the transcript where you can.
How Boss Maker closers are coached on price: hold the price until every objection and barrier is worked out, then disclose it. Not stating the price on a first call, or booking a follow-up before the price, is the method, not a mistake (it also lifts show rates on follow-ups). Do not take points off for it, and do not count it as "no clear ask". Judge instead whether the closer surfaced and cleared the real objections before the price, and whether a follow-up was booked for a specific day and time. If the prospect asks the price early, answering it once plainly is correct.
Rules for fields: use only what the transcript says. Quote or closely paraphrase the prospect for their-words fields. Never invent numbers, dates or names. Leave a field "" when the call does not cover it. Keep each text field to one or two short sentences. Money fields: plain figures. For option fields pick exactly one of the given options or "".
Always answer by calling the fill_desk tool once, with no other text.`;

// Calls Claude on one transcript. fields: desk fields to fill (may be empty). Returns { input, data }.
async function askClaude(env, { fields, known, closer, typeHint, source }) {
  const text = source.text.slice(0, 180000);
  const props = {};
  const lines = [];
  for (const f of fields) {
    const k = String(f.key).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60);
    if (f.kind === 'select' || f.kind === 'choice') {
      const opts = (f.options || []).map(String).filter(Boolean).slice(0, 30);
      props[k] = { type: 'string', enum: opts.concat(['']), description: f.label + '. Pick the one option that fits, or "" if the call does not say.' };
      lines.push(`- ${k}: ${f.label} (one of: ${opts.join(' | ')})`);
    } else if (f.kind === 'date') {
      props[k] = { type: 'string', description: f.label + '. YYYY-MM-DD, or "" if not stated.' };
      lines.push(`- ${k}: ${f.label} (date YYYY-MM-DD)`);
    } else if (f.kind === 'datetime') {
      props[k] = { type: 'string', description: f.label + '. YYYY-MM-DDTHH:MM in the prospect\'s local time, or "" if not stated.' };
      lines.push(`- ${k}: ${f.label} (YYYY-MM-DDTHH:MM)`);
    } else if (f.kind === 'number') {
      props[k] = { type: 'string', description: f.label + '. Plain figure like "10000" (monthly, USD) or "" if not stated.' };
      lines.push(`- ${k}: ${f.label} (figure)`);
    } else {
      props[k] = { type: 'string', description: f.label + '. One or two short sentences in the prospect\'s own words where possible; "" if the call does not cover it.' };
      lines.push(`- ${k}: ${f.label}`);
    }
  }
  const tool = {
    name: 'fill_desk',
    description: 'Fill the blank Closing Desk fields from the call transcript, decide the call type and score the closer on the rubric for that type.',
    input_schema: {
      type: 'object',
      properties: {
        fields: { type: 'object', properties: props, additionalProperties: false },
        score: {
          type: 'object',
          properties: {
            call_type: { type: 'string', enum: Object.keys(CALL_TYPES), description: 'first = first consultation; followup = later call to clear questions or get the decision; payment = short check-in about paying.' },
            call_type_why: { type: 'string', description: 'One short sentence on why this call type.' },
            first_scores: { type: 'object', properties: scorePropsFor(RUBRIC), additionalProperties: false, description: 'Required when call_type is "first": a number for every item.' },
            followup_scores: { type: 'object', properties: scorePropsFor(FOLLOWUP_RUBRIC), additionalProperties: false, description: 'Required when call_type is "followup" or "payment": a number for every item.' },
            outcome: { type: 'string', description: 'How the call ended, in under 8 words (e.g. "Enrolled DFY", "Paying Friday", "Follow-up Nov 12", "Not a fit").' },
            prospect: { type: 'string', description: 'Prospect first and last name as said on the call.' },
            note: { type: 'string', description: 'Two sentences for the closer: the single biggest thing to fix next call, with a quote or moment from this call. If the call was strong, say what to keep doing.' },
            weak: { type: 'array', items: { type: 'string' }, description: 'Up to three specific moments where points were lost (timestamp if known, what happened, what to do instead). Empty if none.' },
            red_line: { type: 'string', description: 'A red line if crossed (promised an outcome, pressured a non-fit, misquoted price/terms); else "".' },
          },
          required: ['call_type', 'outcome', 'prospect', 'note', 'weak', 'red_line'],
        },
      },
      required: ['fields', 'score'],
    },
  };
  const knownLines = Object.keys(known || {}).filter(k => String(known[k]).trim()).map(k => `- ${k}: ${String(known[k]).trim().slice(0, 300)}`);
  const hint = cleanType(typeHint);
  const userMsg = `Fields to fill (key: meaning). Fill only these; they are the ones still blank on the desk:\n${lines.join('\n') || '(none; score only)'}\n\n` +
    (knownLines.length ? `Already known from the application and earlier notes (do not repeat these in other fields unless the call adds to them):\n${knownLines.join('\n')}\n\n` : '') +
    (closer ? `Closer on this call: ${closer}.\n\n` : '') +
    (hint ? `The desk has this call marked as: ${CALL_TYPES[hint]} (may be the default; decide from the transcript).\n\n` : '') +
    `TRANSCRIPT${source.title ? ' — ' + source.title : ''}${source.date ? ' (' + source.date + ')' : ''}:\n${text}`;

  // V5.11.2/5.11.3: the tool call is asked for and checked. A reply with no rubric scores (or cut off) is asked for again,
  // up to 3 tries, and never stored as a 0 / 100.
  let lastStop = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: env.CLAUDE_MODEL || CLAUDE_MODEL,
        max_tokens: 16000,
        system: SCORE_SYSTEM,
        tools: [tool],
        tool_choice: { type: 'auto' }, // V5.11.3: this model refuses forced tool_choice ("tool"/"any"); the prompt and the retry below make it call fill_desk
        messages: [{ role: 'user', content: userMsg + '\n\nAnswer only by calling the fill_desk tool once, with every field and the full score.' + (attempt > 1 ? '\n\nIMPORTANT: your last answer had no rubric scores. Fill score.first_scores (first consultation) or score.followup_scores (follow-up or payment) with a number for every item, plus the note.' : '') }],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if ((res.status === 429 || res.status >= 500) && attempt < 3) continue;
      const msg = (data.error && data.error.message) || res.statusText;
      const err = new Error(`Claude ${res.status}: ${msg}`); err.status = res.status === 401 ? 500 : 502; throw err;
    }
    lastStop = data.stop_reason || '';
    let use = (data.content || []).find(c => c.type === 'tool_use');
    if (!use || !use.input) {
      // some models answer in text instead of calling the tool: take the JSON object out of the text
      const t = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
      const m = t.match(/\{[\s\S]*\}/);
      if (m) { try { use = { input: JSON.parse(m[0]) }; } catch { use = null; } }
    }
    if (use && use.input && scoreLooksReal(use.input)) return { input: use.input, data, attempts: attempt };
  }
  const err = new Error('The recording was read, but the score came back empty 3 times' + (lastStop ? ' (' + lastStop + ')' : '') + '. Nothing was saved. Press Fill from recording again.');
  err.status = 502; throw err;
}

// A real score has rubric numbers that add up to more than 0 and a note for the closer.
function scoreLooksReal(input) {
  const sc = input && (input.score || input);
  if (!sc || typeof sc !== 'object') return false;
  const sets = [sc.first_scores, sc.followup_scores, sc.scores].filter(o => o && typeof o === 'object');
  const sum = sets.reduce((t, o) => t + Object.values(o).reduce((a, v) => a + (Number(v) || 0), 0), 0);
  return sum > 0 && String(sc.note || '').trim().length > 0;
}

// Turns Claude's score block into the stored score object (total out of 100 on the rubric for the call type).
function buildScore(input, { typeHint }) {
  const sc = input.score || (input.scores || input.first_scores || input.followup_scores ? input : {});
  let type = cleanType(sc.call_type);
  const has = o => o && typeof o === 'object' && Object.keys(o).length > 0;
  const fu = has(sc.followup_scores) ? sc.followup_scores : null;
  const fi = has(sc.first_scores) ? sc.first_scores : has(sc.scores) ? sc.scores : null;
  if (!type) type = fu && !fi ? 'followup' : fi && !fu ? 'first' : (cleanType(typeHint) || 'first');
  // the model filled the other rubric than its own call type: go by the rubric it filled
  if (type === 'first' && !fi && fu) type = 'followup';
  if (type !== 'first' && !fu && fi) type = 'first';
  const rubric = rubricFor(type), raw = (type === 'first' ? fi : fu) || {};
  const scores = {};
  let total = 0;
  for (const r of rubric) { const n = Math.max(0, Math.min(r[2], Math.round(Number(raw[r[0]] || 0)))); scores[r[0]] = n; total += n; }
  return {
    callType: type, callTypeLabel: CALL_TYPES[type], callTypeWhy: String(sc.call_type_why || '').slice(0, 200),
    rubric: type === 'first' ? 'first' : 'followup', rubricV: RUBRIC_VERSION,
    total, scores,
    outcome: String(sc.outcome || '').slice(0, 60),
    prospectSaid: String(sc.prospect || ''),
    note: String(sc.note || '').slice(0, 600),
    weak: Array.isArray(sc.weak) ? sc.weak.map(String).slice(0, 3) : [],
    redLine: String(sc.red_line || '').slice(0, 200),
  };
}

// ---------- v5.12.0 / v5.13.0: post-call communications written from the call itself ----------
// POST /api/followup-draft  body: { url?: Fathom share link, transcript?: text (pasted or the live transcript),
//   prospect: {name, background, role}, closer, closerPhone, outcome, objection, nextStep, nextDate, desk: {label: value},
//   payLink?: {url, label, total} (only the plan the closer picked on the call) }
// v5.13.0 follows Errol's 7-point standard for every prospect communication. For the closer only: personality,
// psychology, buying readiness and a follow-up strategy, each tied to what the prospect said. For the prospect: an
// email in the closer's voice from the actual conversation, two or three references picked for them, and a short SMS.
// Nothing is sent: the closer edits, copies and sends it themselves.
const FU_LINKS = ['https://thebossmaker.com/success-stories', 'https://thebossmaker.com', 'https://www.tdues.com', 'https://www.cjl4realestate.com',
  'https://drive.google.com/file/d/1w7p_4eGE9gQPSELPa-_vp7Ctyjbf4t78/view?usp=drive_link'];
const FU_LINK_ALIASES = { 'https://tdues.com': 'https://www.tdues.com', 'https://cjl4realestate.com': 'https://www.cjl4realestate.com', 'https://www.thebossmaker.com': 'https://thebossmaker.com', 'https://www.thebossmaker.com/success-stories': 'https://thebossmaker.com/success-stories' };
// The references a closer may cite. Facts here come from Errol's own emails (Dec 16). Add one here to offer it.
const FU_REFS = [
  { id: 'tdues', name: 'TDUES', link: 'https://www.tdues.com', fits: 'governance, compliance, public sector, boards, agencies, consultants selling to leadership', line: 'A governance business. Agency leaders responsible for governance reach out to them because the messaging speaks to the problem they are already under pressure to solve.' },
  { id: 'clarence', name: 'Clarence Long, real estate', link: 'https://www.cjl4realestate.com', fits: 'real estate, local service businesses, anyone outside tech, proof the system works in a very different industry', line: 'First-time home buyers come to him through the same client acquisition system. He was at $55K by his third month.' },
  { id: 'dannie', name: 'Dr. Dannie (video)', link: 'https://drive.google.com/file/d/1w7p_4eGE9gQPSELPa-_vp7Ctyjbf4t78/view?usp=drive_link', fits: 'doctors, clinicians, licensed professionals, anyone who wants to hear it from a client in their own words', line: 'A short video of a Boss Maker client telling her own story.' },
  { id: 'stories', name: 'Success Stories page', link: 'https://thebossmaker.com/success-stories', fits: 'anyone; add it when one more proof point helps', line: 'More client stories.' },
];
const FU_STOCK = [/i hope (this|you)[^.!?]*(finds|well|doing)[^.!?]*[.!?]?/gi, /just (wanted|reaching|checking|following)[^.!?]*?(to |in |up )/gi, /happy to /gi, /at your earliest convenience/gi,
  /let me know if you (have any|need anything)[^.!?]*[.!?]?/gi, /don'?t hesitate to[^.!?]*[.!?]?/gi, /feel free to /gi, /circling back/gi, /touching base/gi, /(i )?wanted to take a moment[^.!?]*[.!?]?/gi,
  /\b(delve|leverage|unlock|elevate|game[- ]changer|seamless(ly)?|journey|navigate the|in today'?s)\b/gi];
const FU_SYSTEM = `You prepare a Boss Maker closer's post-call communication, following the owner's standard for every prospect communication.
Boss Maker builds a premium service business around a professional's existing expertise: Construct (expertise extraction, market research, buyer, offer, price), Build (messaging, funnel, application and booking flow, sales scripts), Acquire (ads, tracking, guided launch). The prospect just spoke with the closer.

Read the whole call first. Then produce two things.

A. For the closer only (never sent):
1. Personality: how they communicate and how they decide, as observed on the call (talks in detail or short, data or story, decides alone or with someone, plans or moves fast). Each point carries the prospect's own words or what they did on the call as evidence, with the timestamp when the transcript shows one.
2. Psychology: their motivations and aspirations, their objections (open and resolved), and what they need to trust the closer. Evidence for each.
3. Buying readiness: a 1 to 10 score with one line on why, and the barriers still in the way (time, money, a person to consult, doubt). Evidence for each.
4. Follow-up strategy: timing (when to reach out, and what to do if nothing happens by when), tone, and the next appropriate action, as 2 to 4 short steps. Use the agreed next step and date if there is one.
5. Promises: every promise the closer made on the call (refund or guarantee, price, bonus, timeline, what is included), quoted word for word with the timestamp. The email must state each one it mentions on exactly the same terms. If the closer promised no refund or guarantee, the email says nothing about refunds.
6. Checks: each fact the email states about the prospect (employers, titles, numbers, dates, goals), with the quote it rests on, so the closer can check it in seconds.
Ground everything in what the prospect actually said or did. No diagnoses, no labels for their character or mental state, no guesses about health, money or family that they did not state. If a personal matter they raised bears on timing, say it plainly and briefly. If the call does not show something, say "Not clear from the call."

B. For the prospect:
7. Email in the closer's voice, written from the actual conversation. Open with "Hi" and their first name on its own line. Show you understood their situation in their own terms; name the value of their experience with specifics they gave; lay out a structured plan for their business (the Construct, Build, Acquire steps, shaped to them); point to evidence of the method with the references you picked; make the next step clear and comfortable. Answer their open objection directly and calmly. Keep it tight and scannable: short paragraphs, and short lines starting with "- " are fine for the plan. Sign off with the closer's full name, then "The Boss Maker", then the closer's phone if given, then https://thebossmaker.com.
8. References: pick 2 or 3 from the reference list for their situation and say in a few words why each fits them. Put them in the email, each name with its link written in full on its own line and the one line about it (use only the facts in the list).
9. SMS: short and conversational, 1 to 3 sentences, from the closer by first name, ending in an easy question that invites a reply. No link unless it is the payment link and they are about to pay.

How it should land: they feel understood, they feel their experience is valued, they see a structured plan for their business, they see evidence of the method, and they feel comfortable taking the next step.

Writing rules for the email and SMS:
- No em dashes or en dashes anywhere. Commas or full stops.
- No markdown: no bold, no headings, no asterisks, no emoji.
- None of these or anything like them: "I hope this finds you well", "I hope you're doing well", "just wanted to", "just checking in", "happy to", "at your earliest convenience", "don't hesitate", "feel free", "touching base", "circling back", "let me know if you have any questions", "delve", "leverage", "unlock", "elevate", "game changer", "seamless", "journey".
- No promises of income or results. Never invent facts, numbers, dates, prices, names or offers the call does not contain. Never add a bonus, extra support or guarantee the closer did not offer on the call.
- Links: only the exact addresses in the reference list, https://thebossmaker.com, and the payment link if one is given below, each written in full and plain. No other links, never shortened or wrapped.
- If the outcome was a no or not a fit, write a kind, short close-out that leaves the door open, with no plan, no references beyond one, no push and no payment link.
- If they enrolled, write a warm welcome that confirms the next step, with no selling and no payment link.`;

function cleanLinks(s, payUrl, removed) {
  return s.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '$2').replace(/https?:\/\/[^\s)>\]]+/g, u => {
    const v = u.replace(/[.,;:!?]+$/, ''), tail = u.slice(v.length), n = v.replace(/\/+$/, '');
    if (payUrl && v === payUrl) return v + tail;
    const ok = FU_LINKS.find(l => n === l || v === l) || FU_LINK_ALIASES[n];
    if (!ok && removed) removed.push(v);
    return ok ? ok + tail : '';
  });
}
function cleanFollowup(t, opts) {
  const o = opts || {};
  let s = String(t || '').replace(/\r/g, '');
  s = s.replace(/\s*[\u2014\u2013]\s*/g, ', ').replace(/ -- /g, ', ');
  s = s.replace(/\*\*|__|`/g, '').replace(/^[ \t]*#+[ \t]+/gm, '');
  if (o.bullets) s = s.replace(/^[ \t]*[*\u2022][ \t]+/gm, '- ');
  else s = s.replace(/^[ \t]*([-*\u2022]|\d+[.)])[ \t]+/gm, '');
  // the stock openers people spot as written by a machine: drop the sentence, or the filler word
  s = s.replace(/[^.!?\n]*\bI hope (this|you|your|all|everything)\b[^.!?\n]*\b(finds|well|good|great|going)\b[^.!?\n]*[.!?]?[ \t]*/gi, '');
  s = s.replace(/\b(I )?just (wanted|reaching|checking|following)\b/gi, (m, i, w) => (i ? 'I ' : '') + w).replace(/(^|[.!?]\s+|\n)([a-z])(?!ttps?:\/\/|ww\.)/g, (m, a, b) => a + b.toUpperCase()); // v6.1.1: never capitalize a link
  s = cleanLinks(s, o.payUrl, o.removed);
  s = s.replace(/,\s*,/g, ',').replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return s;
}
function stockWarnings(t) { const w = []; for (const r of FU_STOCK) { r.lastIndex = 0; const m = String(t).match(r); if (m) w.push(m[0].trim()); } return [...new Set(w)]; }
const cleanList = (a, n) => (Array.isArray(a) ? a : []).map(x => cleanFollowup(typeof x === 'string' ? x : (x && x.point || '') + (x && x.evidence ? ' (' + x.evidence + ')' : ''))).filter(Boolean).slice(0, n || 8);

async function followupDraft(request, env, user) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'ANTHROPIC_API_KEY is not set on this Pages project.' }, 500);
  const b = await request.json().catch(() => ({}));
  let source;
  if (b.url && /fathom\.video\/share\//.test(String(b.url))) source = await fathomTranscript(String(b.url));
  else if (b.transcript && String(b.transcript).trim().length > 300) source = { kind: 'text', title: '', date: '', text: String(b.transcript) };
  else return json({ error: 'Add the Fathom link (or paste the transcript) first, so the follow-up is written from this call.' }, 400);
  const p = b.prospect || {}, desk = b.desk && typeof b.desk === 'object' ? b.desk : {};
  const first = String(p.name || '').trim().split(/\s+/)[0] || '';
  const closer = String(b.closer || '').trim(), closerFirst = closer.split(/\s+/)[0] || '';
  const phone = String(b.closerPhone || '').replace(/[^\d()+ -]/g, '').trim().slice(0, 20);
  const pay = b.payLink && /^https:\/\/link\.fastpaydirect\.com\/payment-link\/[a-f0-9]{24}$/.test(String(b.payLink.url || '')) ? { url: String(b.payLink.url), label: String(b.payLink.label || '').slice(0, 80), total: String(b.payLink.total || '').slice(0, 20) } : null;
  const deskLines = Object.keys(desk).slice(0, 30).map(k => `- ${k}: ${String(desk[k]).slice(0, 300)}`).filter(l => !/: $/.test(l));
  const refs = FU_REFS.map(r => `- ${r.id}: ${r.name}. Link: ${r.link}. Fits: ${r.fits}. What to say: ${r.line}`).join('\n');
  const userMsg = `Prospect: ${p.name || 'unknown'}${first ? ' (first name ' + first + ')' : ''}${p.role ? ', ' + p.role : ''}.\n` +
    (p.background ? `From their application: ${String(p.background).slice(0, 800)}\n` : '') +
    `Closer (you write as them): ${closer || 'the closer'}${closerFirst ? ' (first name ' + closerFirst + ')' : ''}${phone ? ', phone ' + phone : ''}.\n` +
    `Outcome the closer logged: ${b.outcome || 'not logged yet'}.\n` +
    (b.objection ? `Open objection the closer logged: ${b.objection}\n` : '') +
    (b.nextStep ? `Agreed next step: ${b.nextStep}${b.nextDate ? ' (' + b.nextDate + ')' : ''}\n` : '') +
    (pay ? `Payment link for the plan the closer picked on the call (${pay.label}${pay.total ? ', ' + pay.total : ''}): ${pay.url}\nUse it, exactly as written, only if they agreed to enroll or asked for the link.\n` : 'No payment link: do not include one.\n') +
    (deskLines.length ? `Notes from the desk:\n${deskLines.join('\n')}\n` : '') +
    `\nReference list (pick 2 or 3 by id):\n${refs}\n` +
    `\nTRANSCRIPT${source.date ? ' (' + source.date + ')' : ''}:\n${source.text.slice(-150000)}`;
  const pt = { type: 'object', properties: { point: { type: 'string' }, evidence: { type: 'string', description: 'Their words or what they did, with timestamp if shown.' } }, required: ['point', 'evidence'] };
  const arr = d => ({ type: 'array', items: pt, description: d });
  const tool = { name: 'post_call', description: 'The closer-only read and the prospect messages for this one call.', input_schema: { type: 'object', properties: {
    personality: arr('How they communicate and decide.'),
    motivations: arr('What they want and why now.'),
    objections: arr('Objections raised, each marked open or resolved.'),
    trust: arr('What they need to trust the closer.'),
    readiness: { type: 'object', properties: { score: { type: 'integer', minimum: 1, maximum: 10 }, why: { type: 'string' }, barriers: arr('What is still in the way.') }, required: ['score', 'why', 'barriers'] },
    strategy: { type: 'object', properties: { timing: { type: 'string' }, tone: { type: 'string' }, steps: { type: 'array', items: { type: 'string' } } }, required: ['timing', 'tone', 'steps'] },
    promises: { type: 'array', items: { type: 'object', properties: { what: { type: 'string' }, quote: { type: 'string' }, at: { type: 'string' } }, required: ['what', 'quote'] } },
    checks: { type: 'array', items: { type: 'object', properties: { fact: { type: 'string' }, source: { type: 'string' } }, required: ['fact', 'source'] } },
    references: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', enum: FU_REFS.map(r => r.id) }, why: { type: 'string' } }, required: ['id', 'why'] } },
    subject: { type: 'string' }, email: { type: 'string', description: 'The email body, greeting line to signature.' }, text: { type: 'string', description: 'The SMS.' } },
    required: ['personality', 'motivations', 'objections', 'trust', 'readiness', 'strategy', 'promises', 'checks', 'references', 'subject', 'email', 'text'] } };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: env.CLAUDE_MODEL || CLAUDE_MODEL, max_tokens: 16000, system: FU_SYSTEM, tools: [tool], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content: userMsg + '\n\nAnswer only by calling the post_call tool once, with every field filled.' }] }), // v6.0.0: this model refuses a forced tool_choice (same fix as 5.11.3)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error('Claude ' + res.status + ': ' + ((data.error && data.error.message) || res.statusText)); e.status = 502; throw e; }
  let use = (data.content || []).find(c => c.type === 'tool_use');
  if (!use || !use.input) { // v6.0.0: a model that answers in text instead of calling the tool: take the JSON object out of the text
    const txt = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    const a = txt.indexOf('{'), b = txt.lastIndexOf('}');
    if (a >= 0 && b > a) { try { use = { input: JSON.parse(txt.slice(a, b + 1)) }; } catch (e) { use = null; } }
  }
  if (!use || !use.input) return json({ error: 'No draft came back. Try again.' }, 502);
  const i = use.input, rd = i.readiness || {}, st = i.strategy || {};
  // v6.1.1: the read fields come first, so a long call could use up the budget before subject, email and text were
  // written (the email came back empty). Take other key names the model may use, then write the messages on their own.
  const pick = (...ks) => { for (const k of ks) { const v = i[k]; if (typeof v === 'string' && v.trim()) return v; } return ''; };
  i.email = pick('email', 'email_body', 'emailBody', 'body'); i.text = pick('text', 'sms', 'SMS', 'text_message'); i.subject = pick('subject', 'email_subject', 'emailSubject');
  if (i.email.trim().length < 80 || !i.text.trim() || !i.subject.trim()) {
    const m = await followupMessages(env, userMsg, i).catch(() => null);
    if (m) { if (i.email.trim().length < 80 && m.email) i.email = m.email; if (!i.text.trim() && m.text) i.text = m.text; if (!i.subject.trim() && m.subject) i.subject = m.subject; }
  }
  const payUrl = pay && pay.url, removed = [];
  const out = {
    v: '6.1.1',
    read: {
      personality: cleanList(i.personality), motivations: cleanList(i.motivations), objections: cleanList(i.objections), trust: cleanList(i.trust),
      readiness: { score: Math.max(1, Math.min(10, Math.round(Number(rd.score) || 0))) || null, why: cleanFollowup(rd.why), barriers: cleanList(rd.barriers) },
      strategy: { timing: cleanFollowup(st.timing), tone: cleanFollowup(st.tone), steps: cleanList(st.steps, 5) },
      promises: (Array.isArray(i.promises) ? i.promises : []).slice(0, 8).map(x => ({ what: cleanFollowup(x.what), quote: String(x.quote || '').replace(/[\u2014\u2013]/g, ',').slice(0, 400), at: String(x.at || '').slice(0, 12) })),
      checks: (Array.isArray(i.checks) ? i.checks : []).slice(0, 10).map(x => ({ fact: cleanFollowup(x.fact), source: String(x.source || '').slice(0, 300) })),
    },
    references: (Array.isArray(i.references) ? i.references : []).map(x => { const r = FU_REFS.find(f => f.id === x.id); return r ? { name: r.name, link: r.link, why: cleanFollowup(x.why) } : null; }).filter(Boolean).slice(0, 3),
    text: cleanFollowup(i.text, { payUrl, removed }), subject: cleanFollowup(i.subject).replace(/\n/g, ' '), email: cleanFollowup(i.email, { bullets: true, payUrl, removed }),
    payLink: payUrl || '', source: source.kind === 'fathom' ? 'Fathom recording' : 'call transcript', by: user,
  };
  out.warnings = stockWarnings(out.text + '\n' + out.email);
  if (!out.email) out.warnings.push('The email did not come back. Press Write it again');
  if (removed.length) out.warnings.push('A link that is not on the approved list was taken out (' + removed.slice(0, 2).join(', ') + '). Check the line it was on');
  if (/refund|money.back|guarantee/i.test(out.email) && !out.read.promises.some(x => /refund|money.back|guarantee/i.test(x.what + ' ' + x.quote))) out.warnings.push('The email mentions a refund or guarantee, but none was found in what the closer promised on the call');
  return json(out);
}

// v6.1.1: second pass that writes only the prospect messages, from the call and the read already made.
async function followupMessages(env, userMsg, read) {
  const keep = {}; for (const k of ['personality', 'motivations', 'objections', 'trust', 'readiness', 'strategy', 'promises', 'checks', 'references']) if (read[k]) keep[k] = read[k];
  const tool = { name: 'messages', description: 'The email and text to the prospect.', input_schema: { type: 'object', properties: {
    subject: { type: 'string' }, email: { type: 'string', description: 'The full email body, greeting line to signature.' }, text: { type: 'string', description: 'The SMS.' } }, required: ['subject', 'email', 'text'] } };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: env.CLAUDE_MODEL || CLAUDE_MODEL, max_tokens: 6000, system: FU_SYSTEM, tools: [tool], tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: userMsg + '\n\nYour read of this prospect, already done (use it, and the references picked in it):\n' + JSON.stringify(keep).slice(0, 20000) +
        '\n\nNow write only parts 7 and 9 of the standard: the full email (with the picked references in it) and the SMS. Answer only by calling the messages tool once, with subject, email and text filled.' }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return null;
  let use = (data.content || []).find(c => c.type === 'tool_use');
  if (!use || !use.input) { const txt = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n'); const a = txt.indexOf('{'), b = txt.lastIndexOf('}'); if (a >= 0 && b > a) { try { use = { input: JSON.parse(txt.slice(a, b + 1)) }; } catch (e) { use = null; } } }
  const x = (use && use.input) || {};
  return { subject: String(x.subject || ''), email: String(x.email || x.email_body || x.body || ''), text: String(x.text || x.sms || '') };
}

// v6.1.1: GET /api/followup-sent?contactId=&since=<ISO, end of the call>
// Looks in the prospect's HighLevel conversation for a text or email someone on the team sent after the call.
// Automated messages (workflows, campaigns, bulk sends) and failed sends do not count. Mail sent straight from Gmail
// only shows here if that mailbox syncs into HighLevel, so the desk also has an "I already sent it" mark.
const FS_KINDS = /SMS|EMAIL|IMESSAGE|WHATSAPP|FB|IG|GMB|LIVE_CHAT/i, FS_AUTO = /workflow|campaign|bulk|automation|trigger|drip/i;
async function followupSent(env, url) {
  const contactId = String(url.searchParams.get('contactId') || '').trim();
  const since = Date.parse(url.searchParams.get('since') || '');
  if (!contactId || !since) return json({ error: 'contactId and since are needed.' }, 400);
  const convs = await ghl(env, `/conversations/search?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, contactId, limit: '5' })}`, '2021-04-15');
  const found = [];
  for (const conv of (convs.conversations || []).slice(0, 3)) {
    if (!conv || !conv.id) continue;
    const m = await ghl(env, `/conversations/${enc(conv.id)}/messages?limit=60`, '2021-04-15');
    const list = (m && m.messages && (m.messages.messages || m.messages)) || [];
    for (const x of Array.isArray(list) ? list : []) {
      const t = Date.parse(x.dateAdded || '');
      if (!t || t < since || String(x.direction || '').toLowerCase() !== 'outbound') continue;
      if (!FS_KINDS.test(String(x.messageType || '')) || /ACTIVITY|CALL|COMMENT/i.test(String(x.messageType || ''))) continue;
      if (FS_AUTO.test(String(x.source || '')) || /fail|undeliver|error/i.test(String(x.status || ''))) continue;
      found.push({ at: x.dateAdded, via: /EMAIL/i.test(x.messageType) ? 'email' : 'text', preview: stripHtml(String(x.body || '')).replace(/\s+/g, ' ').slice(0, 120) });
    }
  }
  found.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return json({ sent: found.length > 0, at: found.length ? found[0].at : '', via: [...new Set(found.map(f => f.via))].join(' and '), items: found.slice(0, 5) });
}

// ---------- v6.0.0: find the call's Fathom recording through the Fathom API ----------
// GET /api/fathom/find?meet=<Google Meet link>&email=<prospect email>&name=<prospect name>&since=<ISO start of call>
// Needs the secret FATHOM_API_KEY (Fathom > Settings > API Access). Without it the desk says so and the closer pastes
// the share link as before. Matches the Meet room first, then the prospect's email on the invite, then the name in the title.
async function fathomFind(request, env, url) {
  if (!env.FATHOM_API_KEY) return json({ configured: false });
  const meet = String(url.searchParams.get('meet') || '').toLowerCase().match(/[a-z]{3}-[a-z]{4}-[a-z]{3}/);
  const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
  const name = String(url.searchParams.get('name') || '').trim().toLowerCase();
  const sinceT = Date.parse(url.searchParams.get('since') || '') || (Date.now() - 6 * 3600000);
  const after = new Date(sinceT - 3 * 3600000).toISOString();
  let cursor = '', best = null;
  for (let page = 0; page < 3 && !best; page++) {
    const q = new URLSearchParams({ created_after: after, include_transcript: 'true' });
    if (cursor) q.set('cursor', cursor);
    const r = await fetch('https://api.fathom.ai/external/v1/meetings?' + q, { headers: { 'X-Api-Key': env.FATHOM_API_KEY } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error('Fathom answered ' + r.status + (d && d.message ? ': ' + d.message : '')); e.status = 502; throw e; }
    const items = d.items || [];
    const score = m => {
      const mu = String(m.meeting_url || '').toLowerCase();
      if (meet && mu.indexOf(meet[0]) >= 0) return 3;
      if (email && (m.calendar_invitees || []).some(i => String(i.email || '').toLowerCase() === email)) return 2;
      const first = name.split(/\s+/)[0];
      if (first && first.length > 2 && String(m.title || m.meeting_title || '').toLowerCase().indexOf(first) >= 0) return 1;
      return 0;
    };
    for (const m of items) { const sc = score(m); if (sc && (!best || sc > best.sc)) best = { sc, m }; }
    cursor = d.next_cursor || '';
    if (!cursor) break;
  }
  if (!best) return json({ configured: true, found: false });
  const m = best.m;
  const text = (m.transcript || []).map(t => (t.timestamp ? '[' + t.timestamp + '] ' : '') + ((t.speaker && t.speaker.display_name) || 'Speaker') + ': ' + t.text).join('\n');
  return json({ configured: true, found: true, match: ['', 'name', 'email', 'meet'][best.sc], url: m.share_url || m.url || '', title: m.title || m.meeting_title || '', date: m.recording_start_time || m.created_at || '', transcript: text, ready: text.length > 200 });
}

async function recording(request, env, user) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'ANTHROPIC_API_KEY is not set on this Pages project (Settings > Variables and Secrets).' }, 500);
  const body = await request.json().catch(() => ({}));
  const fields = Array.isArray(body.fields) ? body.fields.filter(f => f && f.key && f.label).slice(0, 80) : [];
  let source;
  if (body.url && body.transcript && String(body.transcript).trim().length > 200) source = { kind: 'fathom', title: String(body.title || ''), date: String(body.date || ''), text: String(body.transcript) }; // v6.0.0: found through the Fathom API
  else if (body.url) source = await fathomTranscript(String(body.url));
  else if (body.transcript && String(body.transcript).trim().length > 200) source = { kind: 'pasted', title: '', date: '', text: String(body.transcript) };
  else return json({ error: 'Send a Fathom share link or paste the transcript.' }, 400);
  const known = body.known && typeof body.known === 'object' ? body.known : {};
  const { input, data } = await askClaude(env, { fields, known, closer: body.closer, typeHint: body.callType, source });

  const out = {};
  for (const f of fields) {
    const k = String(f.key).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60);
    const v = input.fields && input.fields[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') out[f.key] = String(v).trim();
  }
  const b = buildScore(input, { typeHint: body.callType });
  const score = {
    date: (source.date || new Date().toISOString()).slice(0, 10),
    prospect: String(b.prospectSaid || known['Name'] || '').slice(0, 80),
    closer: String(body.closer || user || '').slice(0, 80),
    callType: b.callType, callTypeLabel: b.callTypeLabel, callTypeWhy: b.callTypeWhy, rubric: b.rubric, rubricV: b.rubricV,
    total: b.total, scores: b.scores,
    outcome: b.outcome, note: b.note, weak: b.weak, redLine: b.redLine,
    source: source.kind === 'fathom' ? String(body.url) : 'pasted transcript',
    by: user,
    model: data.model || CLAUDE_MODEL,
  };
  let stored = false;
  if (env.DB) {
    try {
      await ensureStore(env);
      const id = 'c' + Date.now().toString(36);
      await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)')
        .bind('closerscores', id, JSON.stringify(score), new Date().toISOString(), user).run();
      score.id = id; stored = true;
    } catch (e) { score.storeError = e.message; }
  }
  const meta = { stop: data.stop_reason || '', parts: (data.content || []).map(c => c.type), inputKeys: Object.keys(input || {}), scoreKeys: Object.keys(input.score || {}) };
  return json({ fields: out, score, stored, meta, source: { kind: source.kind, title: source.title, date: source.date, chars: source.text.length } });
}

// ---------- Re-score a stored call on the new rubric (V5.11.0) ----------
// POST /api/rescore/:id  (id of a closerscores doc). Reads the Fathom transcript again, decides the call type and,
// for a follow-up or payment check-in, replaces the score with the follow-up rubric score. The score it replaces is
// kept whole under "original". A first consultation keeps its score as it was (only the call type is noted).
// The matching call record (closercalls, same recording link) gets the same score so the call screen agrees.
// Already re-checked docs are returned as they are, unless ?force=1.
async function rescore(request, env, parts, user) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.DB) return json({ error: 'Shared store not connected (no DB binding on bm-closing-desk).' }, 503);
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'ANTHROPIC_API_KEY is not set on this Pages project.' }, 500);
  await ensureStore(env);
  const id = parts[2] || '';
  if (!STORE_ID.test(id) || parts.length > 3) return json({ error: 'Bad id' }, 400);
  const force = new URL(request.url).searchParams.get('force') === '1';
  const row = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('closerscores', id).first();
  if (!row) return json({ error: 'Not found' }, 404);
  const doc = JSON.parse(row.data);
  if (!force && Number(doc.rubricV || 0) >= RUBRIC_VERSION) return json({ id, status: 'already', score: doc });
  const save = async d => {
    await env.DB.prepare('UPDATE docs SET data = ?, updated_at = ?, updated_by = ? WHERE coll = ? AND id = ?')
      .bind(JSON.stringify(d), new Date().toISOString(), user, 'closerscores', id).run();
  };
  const link = String(doc.source || '');
  if (!/^https?:\/\/(www\.)?fathom\.video\/share\//.test(link)) {
    doc.rubricV = RUBRIC_VERSION; doc.rescoreSkipped = 'No recording link saved (scored from a pasted transcript), so it could not be read again.';
    await save(doc);
    return json({ id, status: 'skipped', score: doc });
  }
  // the call record for this recording, if the desk has one: its call type is a hint, and it gets the new score too
  let callRow = null;
  try {
    const { results } = await env.DB.prepare('SELECT id, data FROM docs WHERE coll = ? AND data LIKE ? LIMIT 5').bind('closercalls', '%' + link.replace(/[%_]/g, '') + '%').all();
    for (const r of results || []) { const d = JSON.parse(r.data); if (d.recording && d.recording.url === link) { callRow = { id: r.id, data: d }; break; } }
  } catch (e) { callRow = null; }
  let source;
  try { source = await fathomTranscript(link); }
  catch (e) { return json({ id, status: 'error', error: e.message }, 200); }
  const typeHint = callRow ? callRow.data.type : '';
  const { input, data } = await askClaude(env, { fields: [], known: { Name: doc.prospect || '' }, closer: doc.closer, typeHint, source });
  const b = buildScore(input, { typeHint });
  const original = doc.original || { total: doc.total, scores: doc.scores, note: doc.note, weak: doc.weak, outcome: doc.outcome, redLine: doc.redLine, rubric: doc.rubric || 'first', model: doc.model, at: doc.rescoredAt || '' };
  let status;
  if (b.callType === 'first') {
    // first consultation: keep the score it had; only note the type
    Object.assign(doc, { callType: 'first', callTypeLabel: CALL_TYPES.first, callTypeWhy: b.callTypeWhy, rubric: doc.rubric || 'first', rubricV: RUBRIC_VERSION, rescoredAt: new Date().toISOString() });
    status = 'kept';
  } else {
    Object.assign(doc, {
      original, callType: b.callType, callTypeLabel: b.callTypeLabel, callTypeWhy: b.callTypeWhy, rubric: b.rubric, rubricV: RUBRIC_VERSION,
      total: b.total, scores: b.scores, note: b.note, weak: b.weak, redLine: b.redLine, outcome: b.outcome || doc.outcome,
      model: data.model || CLAUDE_MODEL, rescoredAt: new Date().toISOString(), rescoredBy: user,
    });
    status = 'rescored';
  }
  await save(doc);
  if (callRow && status === 'rescored') {
    try {
      const c = callRow.data; const old = (c.recording && c.recording.score) || null;
      c.recording.score = Object.assign({}, doc, { id });
      if (old && !c.recording.score.original) c.recording.score.original = { total: old.total, scores: old.scores, note: old.note };
      // updatedAt is left as it was so the call keeps its date; the desk takes a re-checked score from the server (see core.js)
      await env.DB.prepare('UPDATE docs SET data = ? WHERE coll = ? AND id = ?').bind(JSON.stringify(c), 'closercalls', callRow.id).run();
    } catch (e) { doc.callUpdateError = e.message; }
  }
  return json({ id, status, score: doc, call: callRow ? callRow.id : null });
}

// Fathom share page -> transcript text. The page carries a data-page JSON with copyTranscriptUrl; that URL returns
// {html, plain_text} without a login as long as the share link is valid.
async function fathomTranscript(link) {
  const m = link.match(/https?:\/\/(?:www\.)?fathom\.video\/share\/([A-Za-z0-9_-]{8,})/);
  if (!m) { const e = new Error('Only Fathom share links work here (https://fathom.video/share/...). For a Zoom recording, paste the transcript text instead.'); e.status = 400; throw e; }
  const shareUrl = 'https://fathom.video/share/' + m[1];
  const page = await fetch(shareUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) BossMakerDesk/1.0', Accept: 'text/html' } });
  const html = await page.text();
  if (!page.ok) { const e = new Error(`Fathom answered ${page.status} for that link. Is the share link still valid?`); e.status = 502; throw e; }
  const dp = html.match(/data-page="([^"]+)"/);
  let props = null;
  if (dp) { try { props = JSON.parse(decodeEntities(dp[1])).props; } catch { props = null; } }
  let copyUrl = props && props.copyTranscriptUrl;
  if (!copyUrl) {
    const cm = html.match(/https:\/\/fathom\.video\/calls\/\d+\/copy_transcript\?token=[A-Za-z0-9_-]+/);
    copyUrl = cm ? cm[0] : '';
  }
  if (!copyUrl) { const e = new Error('Fathom page loaded but no transcript link was found (the share may need a sign-in).'); e.status = 502; throw e; }
  const tr = await fetch(copyUrl, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) BossMakerDesk/1.0', Referer: shareUrl } });
  const tj = await tr.json().catch(() => ({}));
  const text = (tj.plain_text && String(tj.plain_text).trim()) || (tj.html ? stripHtml(String(tj.html)) : '');
  if (!tr.ok || text.length < 200) { const e = new Error(`Fathom transcript not available (${tr.status}). Open the share page, Transcript tab, copy it and paste it into the notes instead.`); e.status = 502; throw e; }
  const call = (props && props.call) || {};
  return { kind: 'fathom', title: call.title || '', date: (call.started_at || '').slice(0, 10), text };
}

function decodeEntities(s) {
  return s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// ---------- shared store (same table and routes as the Setter Desk; needs the DB binding) ----------
const STORE_COLLS = new Set(['closerscores', 'closercalls', 'closers']); // closercalls: V5 call records; closers: name per sign-in email (V5.1)
// v5.12.0 (Errol, Dec 16): coaching board. coachgoals: one doc per closer (id = sign-in email) with the goals they set.
// coachdone: one doc per closer per day (id = email:YYYY-MM-DD) with the daily actions and which were checked off.
// A closer reads and writes only their own docs; an owner (OWNER_EMAILS) reads everyone's.
const COACH_COLLS = new Set(['coachgoals', 'coachdone']);
COACH_COLLS.forEach(c => STORE_COLLS.add(c));
const DEFAULT_OWNERS = ['hello@thebossmaker.com', 'errol.henry@gmail.com'];
function isOwner(env, user) {
  const list = String(env.OWNER_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return (list.length ? list : DEFAULT_OWNERS).includes(String(user || '').toLowerCase());
}
function coachOwnId(id, user) { const u = String(user || '').toLowerCase(); return id === u || id.startsWith(u + ':'); }
const STORE_ID = /^[A-Za-z0-9._:@+-]{1,200}$/;
let storeReady = false;
async function ensureStore(env) {
  if (storeReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
  storeReady = true;
}
async function store(request, env, url, parts, user) {
  if (!env.DB) return json({ error: 'Shared store not connected (no DB binding on bm-closing-desk).' }, 503);
  await ensureStore(env);
  const coll = parts[2] || '', id = parts[3] || '';
  if (!STORE_COLLS.has(coll) || parts.length > 4) return json({ error: 'Not found' }, 404);
  if (id && !STORE_ID.test(id)) return json({ error: 'Bad id' }, 400);
  const coach = COACH_COLLS.has(coll), owner = isOwner(env, user);
  if (coach && id && !owner && !coachOwnId(id, user)) return json({ error: 'You can only see your own coaching board.' }, 403);
  if (coach && id && request.method !== 'GET' && !coachOwnId(id, user)) return json({ error: 'Only the closer can change their own goals and checklist.' }, 403);
  if (coach && request.method === 'GET' && !id && !owner) {
    const u = user.toLowerCase();
    const { results } = await env.DB.prepare('SELECT id, data FROM docs WHERE coll = ? AND (id = ? OR id LIKE ?) ORDER BY updated_at DESC LIMIT 200').bind(coll, u, u + ':%').all();
    return json({ docs: (results || []).map(r => ({ id: r.id, data: JSON.parse(r.data) })) });
  }
  if (request.method === 'GET' && id) {
    const r = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind(coll, id).first();
    return json(r ? { exists: true, data: JSON.parse(r.data) } : { exists: false });
  }
  if (request.method === 'PUT' && id) {
    const text = await request.text();
    if (text.length > 100000) return json({ error: 'Too large' }, 413);
    let obj; try { obj = JSON.parse(text); } catch (e) { return json({ error: 'Not JSON' }, 400); }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return json({ error: 'Not an object' }, 400);
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .bind(coll, id, JSON.stringify(obj), new Date().toISOString(), user).run();
    return json({ ok: true });
  }
  if (request.method === 'DELETE' && id) {
    await env.DB.prepare('DELETE FROM docs WHERE coll = ? AND id = ?').bind(coll, id).run();
    return json({ ok: true });
  }
  if (request.method === 'GET' && !id) {
    const limit = Math.max(1, Math.min(500, parseInt(url.searchParams.get('limit') || '200', 10) || 200));
    const { results } = await env.DB.prepare('SELECT id, data FROM docs WHERE coll = ? ORDER BY updated_at DESC LIMIT ?').bind(coll, limit).all();
    return json({ docs: (results || []).map(r => ({ id: r.id, data: JSON.parse(r.data) })) });
  }
  return json({ error: 'Method not allowed' }, 405);
}

function stripHtml(s) {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function todayIn(tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// Epoch ms of 00:00 on `day` in time zone `tz` (handles daylight saving).
function zonedMidnight(day, tz) {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const offsetMin = tzOffsetMinutes(guess, tz);
  const t = guess - offsetMin * 60000;
  return guess - tzOffsetMinutes(t, tz) * 60000;
}

function tzOffsetMinutes(epoch, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(epoch));
  const g = t => Number(parts.find(p => p.type === t).value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - epoch) / 60000);
}

function enc(s) { return encodeURIComponent(s); }

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// ---------- shared called-log (both desks; D1 collection "touches", one doc per HighLevel contact) ----------
// Dec 11, 2026 (Errol): the closer and the setter must see each other's calls so the same person is not
// contacted twice. Either desk's "Mark called" writes here; both desks read it. Needs the DB binding
// (D1 bm-setter-store, the same database on both Pages projects). Nothing here talks to HighLevel.
//   GET  /api/whoami                 -> { name }   a first-name guess from the Access sign-in, for the "who" label
//   GET  /api/touches                -> { touches: { <contactId>: { name, count, last, log:[newest first, max 5] } } }  (last 14 days)
//   POST /api/touches/<contactId>    body { outcome: noanswer|spoke|voicemail, who, desk: setter|closing, name }
//                                    -> { ok, touch, previous }   previous = the last call before this one, if any
const TOUCH_OUTCOMES = new Set(['noanswer', 'spoke', 'voicemail']);
const TOUCH_DESKS = new Set(['setter', 'closing']);
const TOUCH_KEEP_DAYS = 14;
const TOUCH_ID = /^[A-Za-z0-9]{6,60}$/;
let touchReady = false;
function touchGuessName(email) {
  const local = String(email || '').split('@')[0].split(/[._+-]/)[0].replace(/[^a-z]/gi, '');
  if (!local || /^(hello|info|admin|team|sales|support|office)$/i.test(local)) return '';
  return local.charAt(0).toUpperCase() + local.slice(1).toLowerCase();
}
function touchView(d) {
  const log = Array.isArray(d.log) ? d.log : [];
  return { name: d.name || '', count: log.length, last: log[0] || null, log: log.slice(0, 5) };
}
async function touches(request, env, parts, user) {
  if (parts[1] === 'whoami') return json({ name: touchGuessName(user) });
  if (!env.DB) return json({ error: 'Shared store not connected (no DB binding).' }, 503);
  if (!touchReady) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
    touchReady = true;
  }
  if (request.method === 'GET' && parts.length === 2) {
    const since = new Date(Date.now() - TOUCH_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { results } = await env.DB.prepare('SELECT id, data FROM docs WHERE coll = ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT 500').bind('touches', since).all();
    const out = {};
    for (const r of results || []) { try { out[r.id] = touchView(JSON.parse(r.data)); } catch (e) { /* skip a bad row */ } }
    return json({ at: new Date().toISOString(), touches: out });
  }
  if (request.method === 'POST' && parts[2] && parts.length === 3) {
    const id = parts[2];
    if (!TOUCH_ID.test(id)) return json({ error: 'Bad contact id.' }, 400);
    const body = await request.json().catch(() => ({}));
    const outcome = String(body.outcome || '').toLowerCase();
    const desk = String(body.desk || '').toLowerCase();
    if (!TOUCH_OUTCOMES.has(outcome)) return json({ error: 'Outcome must be noanswer, spoke or voicemail.' }, 400);
    if (!TOUCH_DESKS.has(desk)) return json({ error: 'Desk must be setter or closing.' }, 400);
    const who = String(body.who || '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 30) || touchGuessName(user) || (desk === 'closing' ? 'Closer' : 'Setter');
    const row = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('touches', id).first();
    let doc = { contactId: id, name: '', log: [] };
    if (row) { try { const d = JSON.parse(row.data); if (d && Array.isArray(d.log)) doc = d; } catch (e) { /* start fresh */ } }
    const previous = doc.log[0] || null;
    const now = new Date().toISOString();
    doc.contactId = id;
    doc.name = String(body.name || doc.name || '').slice(0, 120);
    doc.log.unshift({ at: now, who, desk, outcome });
    doc.log = doc.log.slice(0, 20);
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .bind('touches', id, JSON.stringify(doc), now, user).run();
    return json({ ok: true, touch: touchView(doc), previous });
  }
  return json({ error: 'Not found' }, 404);
}

// ---------- qualified, didn't book: the closer's between-calls list (Dec 11, 2026) ----------
// GET /api/followups -> { at, items: [{ contactId, name, phone, timezone, appliedAt, commitment, startTiming,
//                                       background, origin, priority, noText }] }
// Same rule as the Setter Desk's "Qualified - didn't book" lane: tag app-v2-qualified, applied in the last
// 14 days, no live appointment from yesterday on. Read-only: this writes nothing to HighLevel.
const FU_TAG = 'app-v2-qualified';
const FU_DAYS = 14;
const FU_DAY = 24 * 60 * 60 * 1000;
const FU_SKIP = ['app-v2-not-a-fit', 'setter-skip'];
function fuNorm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function fuPick(fields, words) {
  const keys = Object.keys(fields || {});
  for (const w0 of words) { const w = fuNorm(w0); for (const k of keys) if (fuNorm(k).indexOf(w) !== -1) return fields[k]; }
  return '';
}
function fuFields(contact, defs) {
  const out = {};
  for (const f of contact.customFields || contact.customField || []) {
    const name = defs[f.id] || f.id;
    const raw = f.value !== undefined ? f.value : f.fieldValue;
    const v = Array.isArray(raw) ? raw.join(', ') : raw;
    if (v !== undefined && v !== null && String(v).trim() !== '') out[name] = String(v);
  }
  return out;
}
// "Most Recent Application Date" is date-only; same reading as the Setter Desk bridge.
function fuApplied(c, f) {
  let raw = String(fuPick(f, ['most recent application date']) || '').trim();
  if (/^\d{10,13}$/.test(raw)) {
    const ms = Number(raw) * (raw.length === 10 ? 1000 : 1);
    if (ms % FU_DAY === 0) raw = new Date(ms).toISOString().slice(0, 10);
  } else if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(raw)) raw = raw.slice(0, 10);
  const created = Date.parse(c.dateAdded || '') || 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const etDay = created ? new Date(created).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : '';
    return etDay === raw ? created : Date.parse(raw + 'T12:00:00-05:00');
  }
  return Date.parse(raw) || created || 0;
}
function fuOrigin(f) {
  const src = fuNorm(fuPick(f, ['utm source']));
  const camp = String(fuPick(f, ['utm campaign']) || '').trim();
  const content = String(fuPick(f, ['utm content', 'utm_content']) || '').trim();
  if (src === 'coldemail' || camp.toLowerCase().indexOf('cold-') === 0) return 'Cold email';
  if (src === 'fb ad') return 'Meta ad' + (content ? ' (' + content + ')' : '');
  if (src === 'webinar') return 'Expendable training';
  return src ? String(fuPick(f, ['utm source'])) : '';
}
async function followups(env) {
  const now = Date.now();
  const ids = [...new Set((env.CALENDAR_IDS || '').split(',').concat(EXTRA_CALENDAR_IDS).map(s => s.trim()).filter(Boolean))];
  const [defs, found, ...cals] = await Promise.all([
    customFieldNames(env),
    ghl(env, '/contacts/search', '2021-07-28', {
      method: 'POST',
      body: JSON.stringify({
        locationId: env.GHL_LOCATION_ID, pageLimit: 100,
        filters: [{ field: 'tags', operator: 'contains', value: FU_TAG }],
        sort: [{ field: 'dateAdded', direction: 'desc' }],
      }),
    }),
    ...ids.map(calendarId => {
      const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, calendarId, startTime: String(now - FU_DAY), endTime: String(now + FU_DAYS * FU_DAY) });
      return ghl(env, `/calendars/events?${q}`, '2021-04-15').then(d => d.events || []).catch(() => []);
    }),
  ]);
  const booked = new Set();
  for (const a of cals.flat()) {
    const st = String(a.appointmentStatus || a.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'invalid') continue;
    if (a.contactId) booked.add(a.contactId);
  }
  const items = [];
  for (const c of found.contacts || []) {
    const tags = (c.tags || []).map(t => String(t).toLowerCase());
    if (booked.has(c.id) || tags.some(t => FU_SKIP.includes(t) || t.indexOf('purchased') === 0)) continue;
    const f = fuFields(c, defs);
    const applied = fuApplied(c, f);
    if (!applied || now - applied > FU_DAYS * FU_DAY) continue;
    items.push({
      contactId: c.id,
      name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.contactName || c.name || '',
      phone: c.phone || '',
      timezone: c.timezone || '',
      appliedAt: new Date(applied).toISOString(),
      commitment: fuPick(f, ['investment readiness', 'commitment']),
      startTiming: fuPick(f, ['start timing', 'decide and get started']),
      background: fuPick(f, ['app background', 'background']) || fuPick(f, ['industry']),
      origin: fuOrigin(f),
      priority: tags.includes('setter-priority'),
      noText: !!c.dnd || tags.includes('sms unsubscribed'),
    });
  }
  items.sort((a, b) => (a.appliedAt < b.appliedAt ? 1 : -1));
  return { at: new Date(now).toISOString(), items };
}


// ---------- V5.1: who is signed in ----------
// v5.10.1: Savannah (closer from Dec 21) signs in with a personal address for now, so her name is set here
// rather than guessed from it. Andrae is the setter.
const KNOWN_NAMES = { 'hello@thebossmaker.com': 'Errol', 'errol.henry@gmail.com': 'Errol', 'andrae@thebossmaker.com': 'Andrae', 'osugradtx@gmail.com': 'Savannah', 'thesavannahrossi@gmail.com': 'Savannah' };
async function whoami(env, user) {
  if (env.DB) {
    try {
      await ensureStore(env);
      const r = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('closers', user).first();
      if (r) { const d = JSON.parse(r.data); if (d && d.name) return json({ email: user, name: String(d.name), saved: true, owner: isOwner(env, user) }); }
    } catch (e) { /* fall through */ }
  }
  const map = {};
  String(env.CLOSER_NAMES || '').split(',').forEach(p => { const [e, n] = p.split('='); if (e && n) map[e.trim().toLowerCase()] = n.trim(); });
  // A guess from the address is only used for a company address (first@thebossmaker.com). A personal address
  // like abc123@gmail.com gives no name, so the desk asks the closer to type it once (it is then saved).
  const guess = user.endsWith('@thebossmaker.com') ? touchGuessName(user) : '';
  return json({ email: user, name: map[user] || KNOWN_NAMES[user] || guess, owner: isOwner(env, user) });
}

// ---------- V5.1: live pillars ----------
// POST /api/live/transcribe  body: one short audio file (webm/ogg). Returns { text }. Audio is not stored.
// POST /api/live/assist      body: { beliefs:[{id,label,test}], heard:[ids], skip:[ids], transcript, stage,
//                                    fields?:[{key,label,choices?}] }   (v5.7.0: the desk fields still open)
//                            Returns { found:[{id, quote}], next: id, fill: {key: value} }.
const LIVE_MODEL = 'claude-haiku-5-5';
async function live(request, env, parts, user) {
  if (request.method === 'GET' && parts[2] === 'caps') return json({ call: !!env.AI, assist: !!env.ANTHROPIC_API_KEY });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (parts[2] === 'transcribe') {
    if (!env.AI) return json({ error: 'Call listening is not switched on for this desk (no AI binding).' }, 503);
    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.length < 1000) return json({ text: '' });
    if (buf.length > 5 * 1024 * 1024) return json({ error: 'Audio piece too large.' }, 413);
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    const out = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: btoa(bin), language: 'en', vad_filter: true });
    return json({ text: String((out && out.text) || '').trim() });
  }
  if (parts[2] === 'assist') {
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'ANTHROPIC_API_KEY is not set.' }, 503);
    const b = await request.json().catch(() => ({}));
    const beliefs = (Array.isArray(b.beliefs) ? b.beliefs : []).slice(0, 12).map(x => ({ id: String(x.id).slice(0, 30), label: String(x.label).slice(0, 40), test: String(x.test).slice(0, 300) }));
    const heard = new Set((b.heard || []).map(String)), skip = new Set((b.skip || []).map(String));
    const open = beliefs.filter(x => !heard.has(x.id));
    // v5.7.0 (Errol, Dec 15): fill the desk fields as the answers are heard, so everything is filled by the pitch.
    const fields = (Array.isArray(b.fields) ? b.fields : []).filter(f => f && f.key && f.label).slice(0, 20).map(f => ({
      key: String(f.key).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40), label: String(f.label).slice(0, 60),
      choices: Array.isArray(f.choices) ? f.choices.map(String).slice(0, 10) : null, now: String(f.now || '').slice(0, 300) }));
    if (!open.length && !fields.length) return json({ found: [], next: '', fill: {} });
    const transcript = String(b.transcript || '').slice(-9000);
    const fillProps = {};
    for (const f of fields) fillProps[f.key] = f.choices
      ? { type: 'string', enum: f.choices.concat(['']), description: f.label + '. The option the prospect\'s answer fits, or "" if not heard yet.' }
      : { type: 'string', description: f.label + '. One short sentence, in the prospect\'s own words where possible, or "" if not heard yet.' };
    const props = {
      found: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', enum: open.length ? open.map(x => x.id) : [''] }, quote: { type: 'string', description: 'The prospect\'s own words that show it, under 20 words.' } }, required: ['id', 'quote'] } },
      next: { type: 'string', enum: open.map(x => x.id).concat(['']), description: 'The open pillar that fits best as the next question right now ("" if none are open).' },
    };
    if (fields.length) props.fill = { type: 'object', properties: fillProps, additionalProperties: false, description: 'Desk fields the prospect has now answered. Leave out or "" any field not answered yet.' };
    const tool = {
      name: 'pillars', description: 'Report which open pillars the prospect has clearly covered, which pillar to ask about next, and any desk fields the prospect has answered.',
      input_schema: { type: 'object', properties: props, required: ['found', 'next'] },
    };
    // v6.0.2: on "Listen to my mic" only the closer is heard, so the closer's own restatement of an answer counts.
    const micOnly = !!b.micOnly;
    const system = (micOnly ? 'Only the CLOSER\'s microphone is heard on this call, not the prospect. Treat the closer repeating back or summarising what the prospect said (for example "so you want 5K a month", "you said it is all you") as the prospect having said it. ' : '') +
      'You listen along to a live Boss Maker sales consultation (the transcript has both people, unlabeled, and may have transcription errors). ' +
      'The closer must hear the prospect cover each pillar below. Mark a pillar found only when the PROSPECT clearly said something that meets its test. ' +
      'The closer asking about it is not enough. If unsure, leave it out. Then pick the open pillar that would be the most natural next question given where the conversation is (current step: ' + String(b.stage || 'unknown').slice(0, 40) + '). ' +
      'Also fill each desk field the prospect has now answered, using only what they said; never guess or invent numbers, names or dates. A field that shows a current value was filled earlier in this call: give a better value only if the prospect has since said more, otherwise leave it out.';
    const msg = 'Open pillars:\n' + (open.map(x => `- ${x.id} (${x.label}): ${x.test}`).join('\n') || '(none)') +
      (fields.length ? '\n\nDesk fields still open:\n' + fields.map(f => `- ${f.key}: ${f.label}` + (f.choices ? ` (one of: ${f.choices.join(' | ')})` : '') + (f.now ? ` [current: ${f.now}]` : '')).join('\n') : '') +
      '\n\nTranscript so far (latest at the end):\n' + transcript;
    const call = async (model, forced) => fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: fields.length ? 1400 : 600, system, tools: [tool], tool_choice: forced ? { type: 'tool', name: 'pillars' } : { type: 'auto' }, messages: [{ role: 'user', content: msg + (forced ? '' : '\n\nAnswer only by calling the pillars tool.') }] }),
    });
    let r = await call(env.LIVE_MODEL || LIVE_MODEL, true);
    // model name not available, or it refuses a forced tool call (V5.11.3): use the desk's main model, tool not forced
    if (r.status === 404 || r.status === 400) r = await call(CLAUDE_MODEL, false);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: (d.error && d.error.message) || ('Claude answered ' + r.status) }, 502);
    let use = (d.content || []).find(c => c.type === 'tool_use');
    if (!use) { // v6.0.2: the model answered in text instead of calling the tool: read the JSON out of the text
      const txt = (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n'), m = txt.match(/\{[\s\S]*\}/);
      let inp = {}; try { inp = m ? JSON.parse(m[0]) : {}; } catch (e) { inp = {}; }
      use = { input: inp };
    }
    use.input = use.input || {};
    const found = (Array.isArray(use.input.found) ? use.input.found : []).filter(f => f && open.some(x => x.id === f.id) && !skip.has(f.id)).map(f => ({ id: f.id, quote: String(f.quote || '').slice(0, 200) }));
    const fill = {}, got = use.input.fill || {};
    for (const f of fields) {
      const raw = got[f.key], v = (raw == null ? '' : typeof raw === 'object' ? Object.values(raw).filter(x => typeof x === 'string').join(' ') : String(raw)).trim().slice(0, 400); // v6.0.2: no more "[object Object]"
      if (!v || (f.choices && f.choices.indexOf(v) < 0) || v === f.now) continue;
      fill[f.key] = v;
    }
    return json({ found, next: open.some(x => x.id === use.input.next) ? use.input.next : '', fill });
  }
  return json({ error: 'Not found' }, 404);
}

// ==== TEAM INBOX server (from shared/inbox-server.js; run tools/sync-shared.py after editing) ====
// Team messages, voice notes, video-call rings and Errol's daily agenda, shared by every desk through the
// one D1 database (bm-setter-store). Routes, all behind Cloudflare Access (the caller is the Access email):
//   GET  /api/inbox?desk=setter          -> { me, team, messages, room, ring }   (also marks me as online)
//   POST /api/inbox                      { to, kind: text|voice|ring|agenda|missed, body, audio?, meet? } -> { ok, id }
//   DELETE /api/inbox/:id                delete a message (its sender, or Errol for any message he is in)
//   POST /api/inbox/read                 { with }       mark messages from that person to me as read
//   POST /api/inbox/answer               { id, answer: joined|declined }
//   GET  /api/inbox/audio/:id            the voice note (only for its sender or receiver)
//   POST /api/inbox/room                 { url, phone? }  the team's standing Google Meet room and its join-by-phone line (Errol only)
//   POST /api/inbox/huddle               { to: [emails], meet?, create?, phone?, topic?, saveRoom? }   Team Inbox 2.6.0: group huddle.
//                                        Sends each picked person the Meet link in the Team inbox and rings the ones who aren't busy.
//                                        create: true makes a fresh Meet room through the Google Meet API, only when the desk has the
//                                        GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_MEET_REFRESH_TOKEN secrets; otherwise meet (a link) or the team room is used.
//   POST /api/inbox/status               { status: busy|available, minutes? }   busy: calls don't ring (409 to the caller)
//   POST /api/inbox/rtc                  { to, offer }  start an in-app video call (WebRTC, browser to browser); rings `to`
//   GET  /api/inbox/rtc/:id              { state, offer, answer }   both sides poll this while the call is set up / running
//   POST /api/inbox/rtc/:id              { answer } | { state: 'ended'|'declined' }
//   POST /api/events                     { events: [{ type, ref?, data? }] }   activity log for Command Center
// One person, one address. Extra sign-ins for the same person can be linked with the optional TEAM_ALIASES
// setting on a desk (other@example.com=person@thebossmaker.com, comma separated).
const INBOX_ALIASES = { 'errol.henry@gmail.com': 'hello@thebossmaker.com' };
const INBOX_NAMES = { 'hello@thebossmaker.com': 'Errol', 'andrae@thebossmaker.com': 'Andrae' };
// The Team list shows these from day one, plus every company address on the desk's ALLOWED_EMAILS,
// before they first open a desk. Anyone else appears once they sign in.
const INBOX_SEED = ['hello@thebossmaker.com', 'andrae@thebossmaker.com'];
const INBOX_DOMAIN = '@thebossmaker.com';
const INBOX_KINDS = new Set(['text', 'voice', 'ring', 'agenda', 'missed']);
let inboxReady = false, inboxEnvAliases = null;
function inboxWho(email, env) {
  const e = String(email || '').toLowerCase();
  if (env && inboxEnvAliases === null) {
    inboxEnvAliases = {};
    String(env.TEAM_ALIASES || '').split(',').forEach(p => { const [a, b] = p.split('='); if (a && b) inboxEnvAliases[a.trim().toLowerCase()] = b.trim().toLowerCase(); });
  }
  return INBOX_ALIASES[e] || (inboxEnvAliases && inboxEnvAliases[e]) || e;
}
async function inboxSetup(env) {
  if (inboxReady) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, to_addr TEXT NOT NULL, from_addr TEXT NOT NULL, from_name TEXT, kind TEXT NOT NULL, body TEXT, meet TEXT, audio TEXT, created_at TEXT NOT NULL, read_at TEXT, answer TEXT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS inbox_to ON inbox (to_addr, created_at)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS inbox_from ON inbox (from_addr, created_at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS team (email TEXT PRIMARY KEY, name TEXT, desk TEXT, last_seen TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS rtc (id TEXT PRIMARY KEY, from_addr TEXT NOT NULL, to_addr TEXT NOT NULL, offer TEXT, answer TEXT, state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT, desk TEXT, type TEXT NOT NULL, ref TEXT, data TEXT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS events_at ON events (at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))'),
  ]);
  for (const col of ['status TEXT', 'status_until TEXT', 'oncall INTEGER']) { try { await env.DB.prepare('ALTER TABLE team ADD COLUMN ' + col).run(); } catch (e) { /* already there */ } }
  try { await env.DB.prepare('ALTER TABLE inbox ADD COLUMN extra TEXT').run(); } catch (e) { /* already there (2.6.0: huddle join-by-phone line) */ }
  inboxReady = true;
}
async function inboxName(env, email) {
  if (INBOX_NAMES[email]) return INBOX_NAMES[email];
  try { const r = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('closers', email).first(); if (r) { const d = JSON.parse(r.data); if (d.name) return String(d.name); } } catch (e) { }
  const t = await env.DB.prepare('SELECT name FROM team WHERE email = ?').bind(email).first();
  if (t && t.name) return t.name;
  const local = email.split('@')[0].split(/[._+-]/)[0].replace(/[^a-z]/gi, '');
  return local ? local.charAt(0).toUpperCase() + local.slice(1).toLowerCase() : email;
}
// 'oncall' while the Closing Desk shows a live sales call (and the desk checked in within 70 s); 'busy' when set by hand.
function inboxBusy(t, now) {
  if (t.oncall && t.last_seen && t.last_seen >= new Date(Date.now() - 70 * 1000).toISOString()) return 'oncall';
  if (t.status === 'busy' && (!t.status_until || t.status_until > now)) return 'busy';
  return '';
}
// 2.6.0 huddles: a Google Meet room address, without anything after it.
function inboxMeetUrl(u) { const m = String(u || '').trim().match(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?=$|[?#])/i); return m ? m[0].toLowerCase() : ''; }
function inboxPhone(p) { return String(p || '').replace(/[^0-9A-Za-z+()#*.,:\- ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120); }
function inboxCanMakeMeet(env) { return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_MEET_REFRESH_TOKEN); }
// A fresh Meet room from the Google Meet API, owned by the Google account that gave the refresh token (hello@thebossmaker.com).
async function inboxNewMeet(env) {
  const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: env.GOOGLE_MEET_REFRESH_TOKEN, grant_type: 'refresh_token' }) });
  const tj = await tr.json().catch(() => ({}));
  if (!tr.ok || !tj.access_token) throw new Error('Google did not give a sign-in token for Meet (' + (tj.error || tr.status) + ').');
  const sr = await fetch('https://meet.googleapis.com/v2/spaces', { method: 'POST', headers: { authorization: 'Bearer ' + tj.access_token, 'content-type': 'application/json' }, body: '{}' });
  const sj = await sr.json().catch(() => ({}));
  const url = inboxMeetUrl(sj.meetingUri);
  if (!sr.ok || !url) throw new Error('Google Meet could not make a room (' + ((sj.error && sj.error.message) || sr.status) + ').');
  return url;
}
function inboxJson(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); }
async function inboxRoute(request, env, url, parts, rawUser) {
  if (!env.DB) return inboxJson({ error: 'Team inbox needs the shared database (DB binding).' }, 503);
  await inboxSetup(env);
  const me = inboxWho(rawUser, env), now = new Date().toISOString();
  if (parts[1] === 'events' || (parts[1] === 'inbox' && parts[2] === 'log')) { // /api/inbox/log: same thing, a path tracker blockers leave alone
    if (request.method !== 'POST') return inboxJson({ error: 'Method not allowed' }, 405);
    const b = await request.json().catch(() => ({}));
    const list = (Array.isArray(b.events) ? b.events : []).slice(0, 50);
    if (list.length) await env.DB.batch(list.map(e => env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(String(e.at || now).slice(0, 30), me, String(b.desk || '').slice(0, 20), String(e.type || 'event').slice(0, 60), String(e.ref || '').slice(0, 120), JSON.stringify(e.data || {}).slice(0, 4000))));
    return inboxJson({ ok: true, n: list.length });
  }
  const sub = parts[2] || '';
  if (request.method === 'GET' && !sub) {
    const desk = String(url.searchParams.get('desk') || '').slice(0, 20);
    const myName = await inboxName(env, me);
    const oncall = url.searchParams.get('oncall') === '1' ? 1 : 0; // the Closing Desk sends 1 while a sales call is live
    await env.DB.prepare('INSERT INTO team (email, name, desk, last_seen, oncall) VALUES (?, ?, ?, ?, ?) ON CONFLICT (email) DO UPDATE SET name = excluded.name, desk = excluded.desk, last_seen = excluded.last_seen, oncall = excluded.oncall').bind(me, myName, desk, now, oncall).run();
    const seed = [...new Set(INBOX_SEED.concat(String(env.ALLOWED_EMAILS || '').split(',').map(x => inboxWho(x, env)).filter(x => x.endsWith(INBOX_DOMAIN)).concat(String(env.TEAM_ONLY_EMAILS || '').split(',').map(x => inboxWho(x.split('=')[0].trim(), env)).filter(x => x.includes('@')))))];
    // TEAM_ONLY_EMAILS entries may carry a name: va@example.com=Jane
    String(env.TEAM_ONLY_EMAILS || '').split(',').forEach(x => { const [e, n] = x.split('='); if (e && n) INBOX_NAMES[inboxWho(e.trim(), env)] = n.trim(); });
    for (const e of seed) await env.DB.prepare('INSERT OR IGNORE INTO team (email, name, desk, last_seen) VALUES (?, ?, ?, ?)').bind(e, INBOX_NAMES[e] || await inboxName(env, e), '', '').run();
    const { results: team } = await env.DB.prepare('SELECT email, name, desk, last_seen, status, status_until, oncall FROM team ORDER BY name').all();
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    const { results: msgs } = await env.DB.prepare("SELECT id, to_addr, from_addr, from_name, kind, body, meet, extra, CASE WHEN audio IS NULL THEN 0 ELSE 1 END AS has_audio, created_at, read_at, answer FROM inbox WHERE (to_addr = ? OR from_addr = ? OR to_addr = 'team') AND created_at >= ? ORDER BY created_at DESC LIMIT 300").bind(me, me, since).all();
    const room = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('teamconfig', 'meet').first();
    const ringCut = new Date(Date.now() - 90 * 1000).toISOString(), huddleCut = new Date(Date.now() - 3 * 60 * 1000).toISOString();
    const ring = (msgs || []).find(m => m.to_addr === me && !m.answer && ((m.kind === 'ring' && m.created_at >= ringCut) || (m.kind === 'huddle' && m.created_at >= huddleCut))) || null;
    const roomCfg = room ? JSON.parse(room.data) : {};
    const view = t => { const online = !!t.last_seen && t.last_seen >= new Date(Date.now() - 70 * 1000).toISOString(); return { email: t.email, name: t.name, desk: t.desk, last_seen: t.last_seen, online, busy: inboxBusy(t, now), busy_until: t.status === 'busy' ? (t.status_until || '') : '' }; };
    const mine = (team || []).find(t => t.email === me);
    return inboxJson({ me: { email: me, name: myName, busy: mine ? inboxBusy(mine, now) : '', busy_until: mine && mine.status === 'busy' ? (mine.status_until || '') : '' }, team: (team || []).map(view), messages: msgs || [], room: roomCfg.url || '', room_phone: roomCfg.phone || '', can_make_meet: inboxCanMakeMeet(env), ring, now });
  }
  if (request.method === 'POST' && !sub) {
    const b = await request.json().catch(() => ({}));
    const kind = String(b.kind || 'text');
    if (!INBOX_KINDS.has(kind)) return inboxJson({ error: 'Unknown message kind.' }, 400);
    const to = b.to === 'team' ? 'team' : inboxWho(b.to);
    if (!to || (to !== 'team' && !/^[^@\s]+@[^@\s]+$/.test(to))) return inboxJson({ error: 'Pick who it goes to.' }, 400);
    const body = String(b.body || '').slice(0, 8000);
    let audio = null;
    if (kind === 'voice') { audio = String(b.audio || ''); if (!/^data:audio\/[a-z0-9.+;=-]+;base64,/i.test(audio)) return inboxJson({ error: 'Voice note missing.' }, 400); if (audio.length > 1500000) return inboxJson({ error: 'Voice note too long (keep it under about 2 minutes).' }, 413); }
    if (kind !== 'voice' && kind !== 'ring' && !body.trim()) return inboxJson({ error: 'Empty message.' }, 400);
    const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    await env.DB.prepare('INSERT INTO inbox (id, to_addr, from_addr, from_name, kind, body, meet, audio, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, to, me, await inboxName(env, me), kind, body, String(b.meet || '').slice(0, 300), audio, now).run();
    await env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)').bind(now, me, String(b.desk || '').slice(0, 20), 'team.' + kind, to, '{}').run();
    return inboxJson({ ok: true, id });
  }
  if (request.method === 'POST' && sub === 'read') {
    const b = await request.json().catch(() => ({}));
    const w = b.with === 'team' ? 'team' : inboxWho(b.with);
    if (w === 'team') await env.DB.prepare("UPDATE inbox SET read_at = ? WHERE to_addr = 'team' AND from_addr != ? AND read_at IS NULL").bind(now, me).run();
    else await env.DB.prepare('UPDATE inbox SET read_at = ? WHERE to_addr = ? AND from_addr = ? AND read_at IS NULL').bind(now, me, w).run();
    return inboxJson({ ok: true });
  }
  if (request.method === 'POST' && sub === 'answer') {
    const b = await request.json().catch(() => ({}));
    const ans = b.answer === 'joined' ? 'joined' : 'declined';
    await env.DB.prepare('UPDATE inbox SET answer = ?, read_at = COALESCE(read_at, ?) WHERE id = ? AND to_addr = ?').bind(ans, now, String(b.id || ''), me).run();
    return inboxJson({ ok: true });
  }
  if (request.method === 'GET' && sub === 'audio' && parts[3]) {
    const r = await env.DB.prepare("SELECT audio FROM inbox WHERE id = ? AND (to_addr = ? OR from_addr = ? OR to_addr = 'team')").bind(parts[3], me, me).first();
    if (!r || !r.audio) return inboxJson({ error: 'Not found' }, 404);
    const m = r.audio.match(/^data:([^;,]+)[^,]*,(.*)$/s);
    const bin = atob(m[2]); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return new Response(out, { headers: { 'content-type': m[1], 'cache-control': 'private, max-age=86400' } });
  }
  if (request.method === 'DELETE' && sub && sub !== 'rtc') { // the sender can delete a message; Errol can delete any message he is part of
    const row = await env.DB.prepare('SELECT from_addr, to_addr FROM inbox WHERE id = ?').bind(sub).first();
    if (!row) return inboxJson({ ok: true });
    const owner = me === 'hello@thebossmaker.com' && (row.to_addr === me || row.to_addr === 'team' || row.from_addr === me);
    if (row.from_addr !== me && !owner) return inboxJson({ error: 'Only the person who sent it (or Errol) can delete it.' }, 403);
    await env.DB.prepare('DELETE FROM inbox WHERE id = ?').bind(sub).run();
    await env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)').bind(now, me, '', 'team.delete', sub, '{}').run();
    return inboxJson({ ok: true });
  }
  if (request.method === 'POST' && sub === 'status') { // { status: 'busy'|'available', minutes? }  (no minutes = until changed)
    const b = await request.json().catch(() => ({}));
    const busy = b.status === 'busy', mins = Math.max(0, Math.min(24 * 60, parseInt(b.minutes, 10) || 0));
    const until = busy && mins ? new Date(Date.now() + mins * 60000).toISOString() : '';
    await env.DB.prepare('UPDATE team SET status = ?, status_until = ? WHERE email = ?').bind(busy ? 'busy' : '', until, me).run();
    await env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)').bind(now, me, '', busy ? 'team.busy' : 'team.available', '', JSON.stringify({ minutes: mins })).run();
    return inboxJson({ ok: true, busy: busy ? 'busy' : '', busy_until: until });
  }
  if (sub === 'rtc') {
    const cid = parts[3] || '';
    if (request.method === 'POST' && !cid) {
      const b = await request.json().catch(() => ({}));
      const to = inboxWho(b.to, env), offer = String(b.offer || '');
      const callee = await env.DB.prepare('SELECT * FROM team WHERE email = ?').bind(to).first();
      const busyNow = callee ? inboxBusy(callee, now) : '';
      if (busyNow) {
        await env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)').bind(now, me, String(b.desk || '').slice(0, 20), 'team.videocall.busy', to, '{}').run();
        return inboxJson({ busy: busyNow, error: (callee.name || 'They') + (busyNow === 'oncall' ? ' is on a sales call right now.' : ' is busy right now.') + ' Leave a voice note or a message.' }, 409);
      }
      if (!/^[^@\s]+@[^@\s]+$/.test(to) || offer.length < 50 || offer.length > 60000) return inboxJson({ error: 'Bad call request.' }, 400);
      const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      await env.DB.prepare('INSERT INTO rtc (id, from_addr, to_addr, offer, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, me, to, offer, 'ringing', now, now).run();
      await env.DB.prepare('INSERT INTO inbox (id, to_addr, from_addr, from_name, kind, body, meet, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind('m' + id, to, me, await inboxName(env, me), 'ring', String(b.body || '').slice(0, 200), 'rtc:' + id, now).run();
      await env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)').bind(now, me, String(b.desk || '').slice(0, 20), 'team.videocall', to, '{}').run();
      return inboxJson({ ok: true, id, ringId: 'm' + id });
    }
    const row = cid ? await env.DB.prepare('SELECT * FROM rtc WHERE id = ?').bind(cid).first() : null;
    if (!row || (row.from_addr !== me && row.to_addr !== me)) return inboxJson({ error: 'Call not found.' }, 404);
    if (request.method === 'GET') return inboxJson({ id: row.id, state: row.state, from: row.from_addr, to: row.to_addr, offer: row.to_addr === me ? row.offer : '', answer: row.from_addr === me ? (row.answer || '') : '' });
    if (request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (b.answer && row.to_addr === me && row.state === 'ringing') {
        await env.DB.prepare("UPDATE rtc SET answer = ?, state = 'live', updated_at = ? WHERE id = ?").bind(String(b.answer).slice(0, 60000), now, cid).run();
        await env.DB.prepare("UPDATE inbox SET answer = 'joined', read_at = COALESCE(read_at, ?) WHERE id = ?").bind(now, 'm' + cid).run();
        return inboxJson({ ok: true });
      }
      const st = b.state === 'declined' ? 'declined' : b.state === 'missed' ? 'missed' : 'ended';
      await env.DB.prepare('UPDATE rtc SET state = ?, updated_at = ? WHERE id = ?').bind(st, now, cid).run();
      if (st !== 'ended') await env.DB.prepare('UPDATE inbox SET answer = COALESCE(answer, ?) WHERE id = ?').bind(st === 'missed' ? 'missed' : 'declined', 'm' + cid).run();
      return inboxJson({ ok: true });
    }
  }
  if (request.method === 'POST' && sub === 'room') { // 2.6.0: Errol only; keeps the join-by-phone line with the room
    if (me !== 'hello@thebossmaker.com') return inboxJson({ error: 'Only Errol can change the team room.' }, 403);
    const b = await request.json().catch(() => ({}));
    const u = inboxMeetUrl(b.url);
    if (!u) return inboxJson({ error: 'Paste a Google Meet link like https://meet.google.com/abc-defg-hij' }, 400);
    const phone = inboxPhone(b.phone);
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind('teamconfig', 'meet', JSON.stringify({ url: u, phone }), now, me).run();
    return inboxJson({ ok: true, room: u, room_phone: phone });
  }
  if (request.method === 'POST' && sub === 'huddle') { // 2.6.0: group huddle on Google Meet
    const b = await request.json().catch(() => ({}));
    const picked = [...new Set((Array.isArray(b.to) ? b.to : []).map(x => inboxWho(x, env)).filter(x => /^[^@\s]+@[^@\s]+$/.test(x) && x !== me))].slice(0, 25);
    if (!picked.length) return inboxJson({ error: 'Pick at least one person for the huddle.' }, 400);
    const ph = picked.map(() => '?').join(',');
    const { results: rows } = await env.DB.prepare('SELECT * FROM team WHERE email IN (' + ph + ')').bind(...picked).all();
    const people = (rows || []);
    if (people.length !== picked.length) return inboxJson({ error: 'Someone picked is not on the team list. Reload and try again.' }, 400);
    const roomRow = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('teamconfig', 'meet').first();
    const roomCfg = roomRow ? JSON.parse(roomRow.data) : {};
    let meet = inboxMeetUrl(b.meet);
    if (!meet && b.create) { if (!inboxCanMakeMeet(env)) return inboxJson({ error: 'Making Meet rooms automatically is not set up yet. Paste a Meet link instead.' }, 400); meet = await inboxNewMeet(env); }
    if (!meet && String(b.meet || '').trim()) return inboxJson({ error: 'That is not a Google Meet link. It should look like https://meet.google.com/abc-defg-hij' }, 400);
    if (!meet) meet = inboxMeetUrl(roomCfg.url);
    if (!meet) return inboxJson({ error: 'Add a Google Meet link for the huddle.' }, 400);
    const phone = inboxPhone(b.phone !== undefined ? b.phone : (meet === roomCfg.url ? roomCfg.phone : ''));
    const topic = String(b.topic || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (b.saveRoom && me === 'hello@thebossmaker.com')
      await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind('teamconfig', 'meet', JSON.stringify({ url: meet, phone }), now, me).run();
    const myName = await inboxName(env, me), hid = 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const rang = [], quietly = [], away = [], onlineCut = new Date(Date.now() - 70 * 1000).toISOString();
    const stmts = people.map((t, i) => {
      const busy = inboxBusy(t, now); (busy ? quietly : t.last_seen && t.last_seen >= onlineCut ? rang : away).push(t.name || t.email);
      // busy (or on a sales call): the link waits in their inbox without ringing
      return env.DB.prepare('INSERT INTO inbox (id, to_addr, from_addr, from_name, kind, body, meet, extra, created_at, answer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(hid + i.toString(36), t.email, me, myName, 'huddle', topic, meet, phone, now, busy ? 'busy' : null);
    });
    stmts.push(env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)').bind(now, me, String(b.desk || '').slice(0, 20), 'team.huddle', hid, JSON.stringify({ meet, people: picked, rang: rang.length, busy: quietly.length, away: away.length, phone: !!phone, topic })));
    await env.DB.batch(stmts);
    return inboxJson({ ok: true, id: hid, meet, phone, rang, busy: quietly, away }); // away: not on a desk now (they get the ring if they open one within 3 minutes)
  }
  return inboxJson({ error: 'Not found' }, 404);
}
// ==== END TEAM INBOX server ====

// ---------- v6.1.0: Text button. iMessage (Sendblue) first, SMS from (347) 801-0920 when iMessage can't go. ----------
// Errol (Dec 16-17): reps do the whole job from the laptop. "We want to use iMessage as much as possible" and
// "we use Sendblue. To go high level." Every text goes through HighLevel, so it logs in the contact's conversation.
//   GET  /api/text/:contactId                -> { name, phone, checks, blocked, thread, plan }
//   POST /api/text/:contactId  {message}      -> { ok, channel: 'imessage'|'sms', status, fellBack, note } or { ok:false, blocked }
// Gates, all server side: no phone, DND (all or SMS), the person texted STOP, outside 8 AM to 9 PM their time
// (Eastern when HighLevel has no time zone), empty or over 480 characters.
// Order: iMessage through the Sendblue provider (the thread's own provider when there is one). The desk waits ~6 s
// and reads the message back; if Sendblue refused it (failed / undelivered, e.g. the 10-new-contacts-a-day cap or a
// number that isn't on iMessage), the same words go by SMS from SMS_FROM_NUMBER (default +13478010920).
// HighLevel adds its own "Reply STOP to unsubscribe" line to the first SMS (seen on the Dec 17 test), so the desk adds none.
const TXT_MAX = 480;
const TXT_STOP = /^\s*(stop|stopall|stop all|unsubscribe|cancel|end|quit|opt ?out)\s*[.!]*\s*$/i;
const TXT_SENDBLUE = ['67071eecc603f989028993e2', '66b11448be5932758ae751c6']; // "Sendblue iMessage" and "iMessage" providers (Dec 17)
const TXT_SMS_FROM = '+13478010920';
const TXT_WAIT_MS = 6000;

function txtKind(m) {
  const t = String(m.messageType || m.type || '').toUpperCase();
  return t.indexOf('SMS') !== -1 || t === '1' || t === '2' || t === '20' || t === '22';
}
function txtProviders(env) {
  const own = String(env.IMESSAGE_PROVIDER_ID || '').trim();
  return own ? [own].concat(TXT_SENDBLUE.filter(x => x !== own)) : TXT_SENDBLUE.slice();
}

async function textContext(env, contactId) {
  const [c, convs] = await Promise.all([
    ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28'),
    ghl(env, `/conversations/search?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, contactId, limit: '5' })}`, '2021-04-15'),
  ]);
  const contact = c.contact || c;
  const conv = (convs.conversations || [])[0];
  let raw = [];
  if (conv && conv.id) {
    const m = await ghl(env, `/conversations/${enc(conv.id)}/messages?limit=60`, '2021-04-15');
    const list = (m && m.messages && (m.messages.messages || m.messages)) || [];
    raw = Array.isArray(list) ? list : [];
  }
  return { contact, raw };
}

function textInfo(env, ctx) {
  const { contact, raw } = ctx;
  const texts = raw.filter(txtKind).sort((a, b) => String(a.dateAdded).localeCompare(String(b.dateAdded)));
  const dirOf = m => String(m.direction || '').toLowerCase();
  const optedOut = texts.some(m => dirOf(m) === 'inbound' && TXT_STOP.test(stripHtml(String(m.body || ''))));
  const provs = txtProviders(env);
  const ok = s => !/fail|undeliver|error/i.test(String(s || ''));
  // A working Sendblue thread: they texted us on it, or one of our texts on it went through.
  const sb = texts.filter(m => provs.includes(m.conversationProviderId) && (dirOf(m) === 'inbound' || ok(m.status)));
  const last = sb[sb.length - 1];
  const ds = contact.dndSettings || {};
  const dndSms = !!contact.dnd || !!(ds.SMS && ds.SMS.status === 'active');
  const tz = contact.timezone || '';
  let localHour = null;
  try { localHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date())); } catch { localHour = null; }
  if (localHour === 24) localHour = 0;
  const thread = texts.slice(-8).map(m => ({
    dir: dirOf(m) === 'inbound' ? 'in' : 'out',
    at: m.dateAdded || '',
    text: stripHtml(String(m.body || '')).slice(0, 400),
    via: provs.includes(m.conversationProviderId) ? 'iMessage' : 'SMS',
    failed: !ok(m.status),
  })).filter(x => x.text);
  return {
    name: [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.contactName || '',
    phone: contact.phone || '',
    dndSms, optedOut,
    timezone: tz, tzAssumed: !tz, localHour,
    inWindow: localHour !== null && localHour >= 8 && localHour < 21,
    sendblueThread: !!last,
    providerId: last ? last.conversationProviderId : provs[0],
    thread,
  };
}

function hourLabel(h) { return h === null ? '?' : ((h % 12) || 12) + (h < 12 ? ' AM' : ' PM'); }

function textBlocked(info, message) {
  const why = [];
  if (!info.phone) why.push('No phone number on this contact in HighLevel.');
  if (info.dndSms) why.push('This contact is on Do Not Disturb for texts in HighLevel.');
  if (info.optedOut) why.push('They texted STOP. No more texts to this person.');
  if (!info.inWindow) why.push(`It's ${hourLabel(info.localHour)} where they are${info.tzAssumed ? ' (no time zone in HighLevel, so Eastern)' : ''}. Texts go out 8 AM to 9 PM their time.`);
  if (message !== undefined) {
    if (!message) why.push('The message is empty.');
    if (message.length > TXT_MAX) why.push(`The message is ${message.length} characters. Keep it under ${TXT_MAX}.`);
  }
  return why;
}

async function textReadBack(env, id) {
  if (!id) return '';
  try {
    const r = await ghl(env, `/conversations/messages/${enc(id)}`, '2021-04-15');
    const m = r.message || r;
    return String(m.status || '').toLowerCase();
  } catch { return ''; }
}

async function textPlan(env, contactId) {
  const info = textInfo(env, await textContext(env, contactId));
  const blocked = textBlocked(info);
  return {
    name: info.name, phone: info.phone, blocked, thread: info.thread,
    plan: info.sendblueThread ? 'imessage' : 'imessage-new',
    checks: { dnd: info.dndSms, optedOut: info.optedOut, inWindow: info.inWindow, localHour: info.localHour, tzAssumed: info.tzAssumed },
  };
}

async function textSend(env, contactId, body, user) {
  const message = String((body && body.message) || '').replace(/\r\n/g, '\n').trim();
  const info = textInfo(env, await textContext(env, contactId));
  const blocked = textBlocked(info, message);
  if (blocked.length) return { ok: false, blocked };
  const post = async msg => {
    const r = await ghl(env, '/conversations/messages', '2021-04-15', { method: 'POST', body: JSON.stringify(msg) });
    return r.messageId || r.id || '';
  };
  let note = '';
  // 1) iMessage through Sendblue
  try {
    const id = await post({ type: 'SMS', contactId, message, conversationProviderId: info.providerId });
    await new Promise(res => setTimeout(res, TXT_WAIT_MS));
    const status = await textReadBack(env, id);
    if (!/fail|undeliver|error/.test(status)) {
      return { ok: true, channel: 'imessage', status: status || 'sent', fellBack: false, messageId: id, by: user };
    }
    note = info.sendblueThread ? 'iMessage did not go through.' : 'Sendblue would not start a new iMessage thread (daily new-contact limit, or the number is not on iMessage).';
  } catch (e) {
    note = 'iMessage was not available (' + String(e.message || e).slice(0, 120) + ').';
  }
  // 2) SMS from the Boss Maker number
  const id = await post({ type: 'SMS', contactId, message, fromNumber: env.SMS_FROM_NUMBER || TXT_SMS_FROM });
  await new Promise(res => setTimeout(res, 3000));
  const status = await textReadBack(env, id);
  if (/fail|undeliver|error/.test(status)) return { ok: false, blocked: [note, 'The SMS did not go through either. Check the conversation in HighLevel.'] };
  return { ok: true, channel: 'sms', status: status || 'sent', fellBack: true, note, messageId: id, by: user };
}
