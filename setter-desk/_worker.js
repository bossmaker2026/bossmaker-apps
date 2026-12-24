// Boss Maker Setter Desk <-> HighLevel bridge (Cloudflare Pages, "advanced mode" _worker.js).
//
// Serves the Setter Desk (index.html + video) and a small /api/* that reads HighLevel with a
// Private Integration token kept in an encrypted Pages secret. The token never reaches the browser.
// What it writes to HighLevel: contact Notes, the "Setter:" custom fields, messages through the guarded
// send (v1.7.4), one fixed tag (v1.7.9) that starts the recovery email workflow, and callback tasks (v1.8.3).
// v1.8.4 adds a read-only POST /api/firstcalls: when the setter first called each new lead (Speed SLA).
// v1.8.5 adds a read-only GET /api/report: every v2 applicant, their answers and calls, show rate by investment answer,
// and per-day counts for the STA sheet.
// v1.8.6 adds the triage lane ('triage' / 'triagebk' rows from tag app-v2-nurture-not-now) and
// POST /api/contact/:id/triage (one outcome tag + a note). Qualified rows now use the exact application time.
// v1.9.4 adds POST /api/contact/:id/priority: adds or removes the tag setter-priority (the desk's Priority flag).
// v2.0.0 adds the shared called-log (/api/touches, /api/whoami) that the Closing Desk reads and writes too.
// v2.12.0 marks follow-up bookings on queue rows (followUp: earlier call + the Closing Desk's notes on it).
// v2.13.2 retries HighLevel 429 (busy) answers up to 3 times.
// v2.14.0 sends every upcoming booking (7 days): lane 'confirmnow' for calls today or tomorrow (Eastern), with
//         touch 'dayof' / 'daybefore' and callDay, so the desk puts a call-to-confirm row at the top.
// v2.13.0 adds POST /api/contact/:id/expect (what-to-expect video + booking link) and /api/contact/:id/pause
//         (tag automations-paused; HighLevel workflow "Setter Desk: pause automations when Andrae takes over"
//         removes the lead from the follow-up workflows). A manual send from the desk pauses automations too,
//         and Sean skips paused leads (booking reminders still go).
// v3.5.2 adds POST /voice/cc-read: a read-only relay the Command Center's server uses (key CC_RELAY_KEY, reads only).
// v3.11.0 adds GET /voice/booking-alerts: Slack alerts when a text to a booked lead fails or a new booking has had
//         no call in 60 minutes of shift time (see bookingAlertsSweep). It contacts no prospect.
// v3.13.0 adds the call type tag and note on booked contacts (follow-up, rebooked after no-show, rescheduled): see
//         callKind and callLabelSweep, GET /voice/call-labels. It contacts no prospect.
//
// Settings (Pages > Settings > Variables and Secrets):
//   GHL_TOKEN       (secret)  Private Integration "Setter Desk bridge", sub-account "The Boss Maker"
//                             scopes: View Contacts, Edit Contacts, View Calendars, View Calendar Events,
//                                     View Conversations, View Conversation Messages, View Custom Fields
//   GHL_LOCATION_ID           WvkHlM6U3y7H35pOKYLg
//   CALENDAR_IDS              R3zVS21uFquMEHFNPLtq,v1Mitiui8YH5T4mnQ8kY   (Consultation Call v2.0, Consultation Call)
//   ALLOWED_EMAILS            comma list allowed to use the API (e.g. errol.henry@gmail.com,drae_e@yahoo.com)
//   CC_RELAY_KEY    (secret)  shared key for the Command Center relay (/voice/cc-read). Made by a script, never typed.
//   DB              (binding) D1 database "bm-setter-store": the shared store (queue, scorecards, config).
//                             Optional: without it the desk falls back to "this device only".
//
// The whole project must sit behind Cloudflare Access. Access adds Cf-Access-Authenticated-User-Email.

const GHL = 'https://services.leadconnectorhq.com';
const DAY = 24 * 60 * 60 * 1000;
const QUALIFIED_TAG = 'app-v2-qualified';
const PARTIAL_TAG = 'app-partial';
const SUBMITTED_TAG = 'app-v2-submitted';
const QUALIFIED_DAYS = 14;   // qualified applicants who haven't booked, applied in the last N days
const PARTIAL_DAYS = 3;
const REPLY_DAYS = 3;
const CONFIRM_HOURS = 48;   // (before v2.14.0) the confirm window
const CONFIRM_DAYS = 7;     // v2.14.0: upcoming bookings shown on the desk
const etDayOf = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const nextDay = d => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + 1)).toISOString().slice(0, 10); };
const NOSHOW_DAYS = 3;
// v1.7.9: recovery call lane. Old leads (applied before Sendblue went live, Oct 29) are tagged recovery-nov.
const RECOVERY_TAG = 'recovery-nov';
const CANCELLED_TAG = 'appt-cancelled-by-reapply';      // the ones whose call our system cancelled
const FOLLOWUP_TAG = 'setter-email-followup';           // added by the desk button; starts the email workflow in HighLevel
const OPENER_TAG = 'setter-opener-sent';                // lead was already emailed by hand; WF9 skips email 1
const OPENER_SINCE = Date.parse('2026-11-06T00:00:00-05:00');
// a recovery lead with any of these tags is left out of the call lane
const RECOVERY_SKIP = [FOLLOWUP_TAG, 'setter-email-followup-done', 'human-conversation', 'app-v2-not-a-fit', 'setter-skip'];
// v1.8.6: triage lane. "Not in a position" applicants get a short text check from the setter before a call.
const NOTNOW_TAG = 'app-v2-nurture-not-now';
const TRIAGE_DAYS = 7;
const TRIAGE_SINCE = Date.parse('2026-11-06T00:00:00-05:00'); // triage started with the post-fix cohort; earlier leads were already called
const TRIAGE_TAGS = { pass: 'app-v2-triage-pass', notyet: 'app-v2-triage-notyet', notfit: 'app-v2-triage-notfit' };
// v1.9.1: Andrae's own 10-minute phone calendar (override with var QUICK_CALENDAR_ID)
const QUICK_CALENDAR_DEFAULT = 'kruKvmstZ3AIUSvjwau4';
const TRIAGE_LABEL = { pass: 'Pass (send the booking link)', notyet: 'Not yet (stays in nurture)', notfit: 'Not a fit' };

// When they applied. "Most Recent Application Date" is a date-only field ("2026-11-10"): read as midnight UTC it
// lands the evening before in Eastern time. If the contact was created that same Eastern day, use the exact
// creation time; otherwise (a re-applicant) use noon Eastern that day.
function appliedAtOf(c, f) {
  let raw = String(pick(f, ['most recent application date']) || '').trim();
  // contacts/search returns date fields as a timestamp at midnight UTC (e.g. 1762732800000): that's the plain date
  if (/^\d{10,13}$/.test(raw)) {
    const ms = Number(raw) * (raw.length === 10 ? 1000 : 1);
    if (ms % DAY === 0) raw = new Date(ms).toISOString().slice(0, 10);
  } else if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(raw)) raw = raw.slice(0, 10);
  const created = Date.parse(c.dateAdded || '') || 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const etDay = created ? new Date(created).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : '';
    return etDay === raw ? created : Date.parse(raw + 'T12:00:00-05:00');
  }
  return Date.parse(raw) || created || 0;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // v2.4.0: TEAM_ONLY_EMAILS (comma list) can sign in for the Team page only (messages, voice notes, video calls):
    // they never see the queue, leads or any HighLevel data. Their Cloudflare Access policy must include them too.
    const user = (request.headers.get('Cf-Access-Authenticated-User-Email') || '').toLowerCase();
    const teamOnly = (env.TEAM_ONLY_EMAILS || '').toLowerCase().split(',').map(s => s.split('=')[0].trim()).filter(Boolean).includes(user); // entries: email or email=Name
    if (teamOnly) {
      const p0 = url.pathname;
      if (p0.startsWith('/api/')) { const seg = p0.split('/')[2]; if (seg !== 'inbox' && seg !== 'events') return json({ error: 'This sign-in is for the Team page only.' }, 403); }
      else if (p0 !== '/team.html' && p0 !== '/team' && !p0.startsWith('/team-inbox.js')) return Response.redirect(url.origin + '/team.html', 302);
    }
    // v2.6.0: Sean (Retell voice agent) checks Errol's open times and books on the consultation calendar.
    // /voice/* is reached by Retell, not a signed-in person: it needs a Cloudflare Access bypass for /voice
    // and checks the shared key VOICE_FN_SECRET sent by Retell in the X-Voice-Key header.
    if (url.pathname.startsWith('/voice/')) {
      try { return await voiceRoute(request, env, url); } catch (e) { return json({ error: e.message || String(e) }, e.status || 500); }
    }
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const allowed = (env.ALLOWED_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    if (!user || (!teamOnly && allowed.length && !allowed.includes(user))) {
      return json({ error: 'Not signed in. Open the desk through its login page.' }, 401);
    }
    const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean); // ['api', ...]
    if (parts[1] === 'store') {
      try { return await store(request, env, url, parts, user); }
      catch (e) { return json({ error: e.message || String(e) }, e.status || 500); }
    }
    if (parts[1] === 'inbox' || parts[1] === 'events') { // Team Inbox (shared/inbox-server.js)
      try { return await inboxRoute(request, env, url, parts, user); } catch (e) { return json({ error: e.message || String(e) }, 500); }
    }
    if (parts[1] === 'sean' && request.method === 'GET') { // v2.8.4: Sean's calls panel
      try { return json(await seanFeed(env, url)); } catch (e) { return json({ error: e.message || String(e) }, 500); }
    }
    if (parts[1] === 'touches' || parts[1] === 'whoami') {
      try { return await touches(request, env, parts, user); } catch (e) { return json({ error: e.message || String(e) }, 500); }
    }
    // Practice mode and the Feedback button never touch HighLevel, so they work before the GHL check.
    if (parts[1] === 'practice') {
      try { return await practiceRoute(request, env, url, parts, user); } catch (e) { return json({ error: e.message || String(e) }, e.status || 500); }
    }
    if (parts[1] === 'feedback') {
      try { return await feedbackRoute(request, env, url, parts, user); } catch (e) { return json({ error: e.message || String(e) }, e.status || 500); }
    }
    if (!env.GHL_TOKEN || !env.GHL_LOCATION_ID) return json({ error: 'Bridge is missing GHL_TOKEN or GHL_LOCATION_ID.' }, 500);
    // v3.2.0: while the desk is open, check for blocked iMessages too (at most once a minute; see textFallbackSweep).
    if (ctx && ctx.waitUntil) ctx.waitUntil(textFallbackSweep(env).catch(() => null));

    try {
      if (request.method === 'GET' && parts[1] === 'queue' && parts.length === 2) {
        return json(await buildQueue(env));
      }
      if (request.method === 'GET' && parts[1] === 'followups' && parts.length === 2) {
        return json(await followups(env));
      }
      if (request.method === 'GET' && parts[1] === 'report' && parts.length === 2) {
        return json(await report(env, url));
      }
      if (request.method === 'GET' && parts[1] === 'missedcalls' && parts.length === 2) {
        return json(await missedCalls(env, url));
      }
      if (request.method === 'POST' && parts[1] === 'firstcalls' && parts.length === 2) {
        const body = await request.json().catch(() => ({}));
        return json(await firstCalls(env, body.items || []));
      }
      // v3.7.0: call log. A Call press writes who called and when on the contact; see callLog below.
      if (request.method === 'POST' && parts[1] === 'calllog' && parts.length === 2) {
        const body = await request.json().catch(() => ({}));
        return json(await callLog(env, body, String(body.who || '').trim() || touchGuessName(user) || user, 'Setter Desk'));
      }
      if (request.method === 'GET' && parts[1] === 'contact' && parts[2] && parts.length === 3) {
        return json(await getContact(env, parts[2]));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'note') {
        const body = await request.json().catch(() => ({}));
        const text = String(body.body || '').trim();
        if (!text) return json({ error: 'Note is empty.' }, 400);
        if (text.length > 8000) return json({ error: 'Note is too long.' }, 400);
        const r = await ghl(env, `/contacts/${enc(parts[2])}/notes`, '2021-07-28', {
          method: 'POST',
          body: JSON.stringify({ body: text }),
        });
        return json({ ok: true, id: (r.note && r.note.id) || '', by: user });
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'send') {
        const body = await request.json().catch(() => ({}));
        const r = await guardedSend(env, parts[2], body, user, { manual: true });
        // v2.13.0: a person messaging the lead from the desk takes over, so the automations stop for this lead.
        if (r && r.ok) r.paused = await autoPause(env, parts[2], user, 'sent a ' + (r.channel === 'email' ? 'manual email' : 'manual text'));
        return json(r);
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'expect' && parts.length === 4) {
        const body = await request.json().catch(() => ({}));
        return json(await sendWhatToExpect(env, parts[2], body, user));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'pause' && parts.length === 4) {
        const body = await request.json().catch(() => ({}));
        return json(await setPaused(env, parts[2], body, user));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'fields') {
        const body = await request.json().catch(() => ({}));
        return json(await saveSetterFields(env, parts[2], body.fields || {}));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'callback' && parts.length === 4) {
        const body = await request.json().catch(() => ({}));
        return json(await scheduleCallback(env, parts[2], body, user));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'callback' && parts[4] === 'done') {
        const body = await request.json().catch(() => ({}));
        return json(await finishCallback(env, parts[2], body, user));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'triage' && parts.length === 4) {
        const body = await request.json().catch(() => ({}));
        return json(await triageOutcome(env, parts[2], body, user));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'priority' && parts.length === 4) {
        const body = await request.json().catch(() => ({}));
        return json(await setPriority(env, parts[2], body, user));
      }
      if (request.method === 'POST' && parts[1] === 'contact' && parts[2] && parts[3] === 'followup') {
        const body = await request.json().catch(() => ({}));
        return json(await startFollowup(env, parts[2], body, user));
      }
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      return json({ error: e.message || String(e) }, e.status || 502);
    }
  },
};

// ---------- shared store (Cloudflare D1, binding DB) ----------
// The desk's own save points (queue rows, scorecards, shift checklist, role-plays, booking link, stage)
// land here, so the queue and scorecards follow Andrae to any browser and Errol sees the same thing.
//   GET /api/store/<coll>/<id>                       -> {exists, data}
//   PUT /api/store/<coll>/<id>   body: JSON object   -> {ok}
//   GET /api/store/<coll>?order=<field>&dir=desc&limit=200 -> {docs:[{id,data}]}
const STORE_COLLS = new Set(['config', 'leads', 'shifts', 'scorecards', 'roleplays']);

// v3.5.0 (Dec 17, 2026): fewer D1 row reads. On Dec 17 Cloudflare blocked reads after the account passed the free
// 5,000,000 rows a day: every open desk re-read the whole leads list each minute (about 850 rows a time), the queue
// scanned every Closing Desk call record up to 10 times a build, and the called-log was read whole every 45 seconds.
// Now: an index on (coll, updated_at) so "what changed since" reads only the changed rows, a list by ?since=,
// and a small in-memory copy of two collections that asks D1 only for rows changed since its last look.
let docsIdxReady = false, docsIdxTriedAt = 0;
async function docsIndex(env) {
  // Never throws: without the indexes every query here still answers, it only reads more rows. Tries again after 5 minutes.
  if (docsIdxReady || Date.now() - docsIdxTriedAt < 5 * 60 * 1000) return;
  docsIdxTriedAt = Date.now();
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS docs_coll_updated ON docs (coll, updated_at)').run();
    docsIdxReady = true;
  } catch (e) { /* tried; the queries below work without them */ }
}
// A collection kept in this worker's memory. First use (and every 30 minutes, so deleted rows drop out) reads it
// whole; in between it reads only rows changed since the newest one it holds, with 15 seconds of overlap for a save
// that was stamped just before another but landed just after. Returns rows newest first: [{ id, data, updated_at }].
const COLL_CACHE = new Map();
const COLL_FULL_MS = 30 * 60 * 1000, COLL_OVERLAP_MS = 15 * 1000, COLL_MAX = 2000;
async function collRows(env, coll, sinceIso) {
  await docsIndex(env);
  const now = Date.now(), from = sinceIso || '';
  let c = COLL_CACHE.get(coll);
  if (!c || now - c.fullAt > COLL_FULL_MS || c.from > from) {
    const { results } = await env.DB.prepare('SELECT id, data, updated_at FROM docs WHERE coll = ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT ?').bind(coll, from, COLL_MAX).all();
    c = { rows: new Map(), hi: '', fullAt: now, from };
    for (const r of results || []) { c.rows.set(r.id, r); if (r.updated_at > c.hi) c.hi = r.updated_at; }
    COLL_CACHE.set(coll, c);
  } else {
    const t = Date.parse(c.hi);
    const after = isNaN(t) ? from : new Date(t - COLL_OVERLAP_MS).toISOString();
    const { results } = await env.DB.prepare('SELECT id, data, updated_at FROM docs WHERE coll = ? AND updated_at > ? ORDER BY updated_at ASC LIMIT ?').bind(coll, after, COLL_MAX).all();
    for (const r of results || []) { c.rows.set(r.id, r); if (r.updated_at > c.hi) c.hi = r.updated_at; }
    if ((results || []).length >= COLL_MAX) c.fullAt = 0; // too much changed at once: read it whole next time
  }
  const out = [];
  for (const r of c.rows.values()) if (r.updated_at >= from) out.push(r);
  out.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
  return out;
}
const STORE_ID = /^[A-Za-z0-9._:@+-]{1,200}$/;
const STORE_MAX = 100000;
let storeReady = false;
async function store(request, env, url, parts, user) {
  if (!env.DB) return json({ error: 'Shared store not connected (no DB binding).' }, 503);
  if (!storeReady) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
    storeReady = true;
  }
  const coll = parts[2] || '', id = parts[3] || '';
  if (!STORE_COLLS.has(coll) || parts.length > 4) return json({ error: 'Not found' }, 404);
  if (id && !STORE_ID.test(id)) return json({ error: 'Bad id' }, 400);

  if (request.method === 'GET' && id) {
    const r = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind(coll, id).first();
    return json(r ? { exists: true, data: JSON.parse(r.data) } : { exists: false });
  }
  if (request.method === 'PUT' && id) {
    const text = await request.text();
    if (text.length > STORE_MAX) return json({ error: 'Too large' }, 413);
    let obj; try { obj = JSON.parse(text); } catch (e) { return json({ error: 'Not JSON' }, 400); }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return json({ error: 'Not an object' }, 400);
    // v3.5.0: a save of exactly what is already stored changes nothing (the desk re-sends old leads on every page load)
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by WHERE docs.data IS NOT excluded.data')
      .bind(coll, id, JSON.stringify(obj), new Date().toISOString(), user).run();
    return json({ ok: true });
  }
  if (request.method === 'GET' && !id) {
    const order = url.searchParams.get('order') || '';
    const dir = url.searchParams.get('dir') === 'asc' ? 'ASC' : 'DESC';
    const limit = Math.max(1, Math.min(500, parseInt(url.searchParams.get('limit') || '200', 10) || 200));
    // v3.5.0: ?since=<time> answers only the rows saved after it (the desk's once-a-minute check); "at" is the time to ask from next.
    const since = url.searchParams.get('since') || '';
    const at = new Date().toISOString();
    await docsIndex(env);
    let stmt;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(since)) {
      stmt = env.DB.prepare('SELECT id, data FROM docs WHERE coll = ? AND updated_at > ? ORDER BY updated_at DESC LIMIT ?').bind(coll, since, limit);
    } else if (coll === 'leads' && order === 'addedAt') {
      // v3.5.1: the whole leads list comes from the in-memory copy too, so a desk tab still open on an older page
      // (it asks for the whole list every minute) costs a changed-rows read, not a scan of every lead.
      // Same order as the SQL it replaces: by addedAt, a lead without one counts as the oldest.
      const rank = v => (v === null || v === undefined ? 0 : typeof v === 'number' ? 1 : 2);
      const list = (await collRows(env, 'leads', '')).map(r => { let d = null; try { d = JSON.parse(r.data); } catch (e) { /* skip a bad row */ } return { id: r.id, data: d, k: d && typeof d === 'object' ? d.addedAt : null }; })
        .filter(x => x.data && typeof x.data === 'object')
        .map(x => (typeof x.k === 'number' || typeof x.k === 'string' ? x : { ...x, k: null }));
      list.sort((a, b) => { const ra = rank(a.k), rb = rank(b.k); const c = ra !== rb ? ra - rb : ra === 0 ? 0 : a.k < b.k ? -1 : a.k > b.k ? 1 : 0; return dir === 'ASC' ? c : -c; });
      return json({ at, docs: list.slice(0, limit).map(x => ({ id: x.id, data: x.data })) });
    } else if (/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(order)) {
      stmt = env.DB.prepare(`SELECT id, data FROM docs WHERE coll = ? ORDER BY json_extract(data, ?) ${dir} LIMIT ?`).bind(coll, '$.' + order, limit);
    } else {
      stmt = env.DB.prepare(`SELECT id, data FROM docs WHERE coll = ? ORDER BY updated_at ${dir} LIMIT ?`).bind(coll, limit);
    }
    const { results } = await stmt.all();
    return json({ at, docs: (results || []).map(r => ({ id: r.id, data: JSON.parse(r.data) })) });
  }
  return json({ error: 'Method not allowed' }, 405);
}

// ---------- queue ----------
async function buildQueue(env) {
  const now = Date.now();
  const defs = await customFieldNames(env);
  const ids = (env.CALENDAR_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  // v2.0.3: the page drops leads this list no longer carries, so say when a HighLevel read failed
  // (complete: false) and the page then drops nothing on that pull.
  let complete = true;
  const miss = () => { complete = false; return []; };

  const [qualified, partial, recovery, notNow, convs, ...cals] = await Promise.all([
    searchByTag(env, QUALIFIED_TAG),
    searchByTag(env, PARTIAL_TAG).catch(miss),
    searchByTag(env, RECOVERY_TAG).catch(miss),
    searchByTag(env, NOTNOW_TAG).catch(miss),
    unreadInbound(env).catch(miss),
    ...ids.map(calendarId => events(env, calendarId, now - NOSHOW_DAYS * DAY, now + QUALIFIED_DAYS * DAY)),
  ]);
  const appts = cals.flat();

  const items = [];
  const known = new Map(); // contactId -> {name, phone, ...}
  for (const c of [...qualified, ...partial, ...recovery]) known.set(c.id, c);

  // contacts with a live (not cancelled) appointment from yesterday on: they're booked
  const booked = new Set();
  for (const a of appts) {
    const st = String(a.appointmentStatus || a.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'invalid') continue;
    if (Date.parse(a.startTime) >= now - DAY) booked.add(a.contactId);
  }

  // 1. Qualified, didn't book
  for (const c of qualified) {
    const f = fieldsOf(c, defs);
    const applied = appliedAtOf(c, f);
    if (!applied || now - applied > QUALIFIED_DAYS * DAY) continue;
    if (booked.has(c.id)) continue;
    items.push(row('qnb', c, f, new Date(applied).toISOString(), {}));
  }

  // 2. Partial applicants (tagged by WF7)
  for (const c of partial) {
    const tags = (c.tags || []).map(t => String(t).toLowerCase());
    if (tags.includes(SUBMITTED_TAG)) continue;
    const added = Date.parse(c.dateAdded || '') || 0;
    if (!added || now - added > PARTIAL_DAYS * DAY) continue;
    items.push(row('partial', c, fieldsOf(c, defs), new Date(added).toISOString(), {}));
  }

  // 2b. Recovery calls (v1.7.9): old leads to phone. Left out: booked, DND, no phone, already in the
  //     email follow-up, already talking to a person, not a fit, or tagged setter-skip.
  const inQnb = new Set(items.filter(x => x.lane === 'qnb').map(x => x.contactId));
  for (const c of recovery) {
    const tags = (c.tags || []).map(t => String(t).toLowerCase());
    if (booked.has(c.id) || inQnb.has(c.id) || c.dnd || !c.phone) continue;
    if (tags.some(t => RECOVERY_SKIP.includes(t) || t.indexOf('purchased') === 0)) continue;
    const f = fieldsOf(c, defs);
    const applied = Date.parse(pick(f, ['most recent application date']) || '') || Date.parse(c.dateAdded || '') || now;
    items.push(row(tags.includes(CANCELLED_TAG) ? 'recovc' : 'recov', c, f, new Date(applied).toISOString(), {}));
  }

  // 2c. v1.8.6 triage: "not in a position" applicants from the last 7 days who haven't been triaged.
  //     Booked a call anyway -> 'triagebk' (triage before the call; the call stays). Otherwise -> 'triage'.
  for (const c of notNow) {
    const tags = (c.tags || []).map(t => String(t).toLowerCase());
    if (tags.some(t => Object.values(TRIAGE_TAGS).includes(t) || t.indexOf('purchased') === 0) || c.dnd) continue;
    const f = fieldsOf(c, defs);
    const applied = appliedAtOf(c, f);
    if (!applied || applied < TRIAGE_SINCE || now - applied > TRIAGE_DAYS * DAY) continue;
    items.push(row(booked.has(c.id) ? 'triagebk' : 'triage', c, f, new Date(applied).toISOString(), {}));
  }

  // 3. Upcoming calls to confirm (v2.14.0: every booking in the next 7 days), and fresh no-shows
  const todayET = etDayOf(now);
  const tomorrowET = nextDay(todayET);
  const needContact = new Set();
  const apptRows = [];
  for (const a of appts) {
    const st = String(a.appointmentStatus || a.status || '').toLowerCase();
    const start = Date.parse(a.startTime);
    if (!a.contactId || isNaN(start)) continue;
    let lane = '', touch = '', callDay = '';
    // v2.14.0 (Errol, Dec 16): every upcoming booking shows. A call today or tomorrow (Eastern) is 'confirmnow',
    // top of the queue, for Andrae to call and confirm. Later calls show as 'confirm' and move up the day before.
    if (start > now && start - now <= CONFIRM_DAYS * DAY && !['cancelled', 'invalid', 'noshow', 'showed'].includes(st)) {
      callDay = etDayOf(start);
      if (callDay === todayET) { lane = 'confirmnow'; touch = 'dayof'; }
      else if (callDay === tomorrowET) { lane = 'confirmnow'; touch = 'daybefore'; }
      else { lane = 'confirm'; touch = 'ahead'; }
    }
    if (st === 'noshow' && now - start <= NOSHOW_DAYS * DAY) lane = 'noshow';
    // v1.7.7: the call time has passed (45-min call + 15 min) and nobody marked Showed / No-show / Cancelled
    if (!lane && start + 60 * 60 * 1000 < now && now - start <= NOSHOW_DAYS * DAY &&
        !['showed', 'noshow', 'cancelled', 'invalid'].includes(st)) lane = 'unmarked';
    // v1.7.5: booked within the last hour (and the call is still ahead) -> "Just booked — confirm now"
    const booked = Date.parse(a.dateAdded || a.createdAt || '') || 0;
    if (start > now && booked && now - booked <= 60 * 60 * 1000 && st !== 'cancelled' && st !== 'invalid' && st !== 'noshow') lane = 'justbooked';
    if (!lane) continue;
    apptRows.push({ lane, a, start, st, booked, touch: lane === 'justbooked' || lane === 'confirm' || lane === 'confirmnow' ? (touch || 'ahead') : '', callDay: callDay || etDayOf(start) });
    if (!known.has(a.contactId)) needContact.add(a.contactId);
  }

  // 3b. v1.9.1: 10-minute calls booked on Andrae's own calendar ("Quick Call with Andrae"). He calls them at the
  //     booked time. Upcoming ones (7 days) and ones whose time passed in the last 24 hours without an outcome.
  const quickId = String(env.QUICK_CALENDAR_ID || QUICK_CALENDAR_DEFAULT).trim();
  const quick = quickId && !ids.includes(quickId) ? await events(env, quickId, now - DAY, now + 8 * DAY).catch(miss) : [];
  for (const a of quick) {
    const st = String(a.appointmentStatus || a.status || '').toLowerCase();
    const start = Date.parse(a.startTime);
    if (!a.contactId || isNaN(start) || ['cancelled', 'invalid', 'noshow', 'showed'].includes(st)) continue;
    if (start < now - DAY) continue;
    apptRows.push({ lane: 'quickcall', a, start, st, booked: Date.parse(a.dateAdded || a.createdAt || '') || 0 });
    if (!known.has(a.contactId)) needContact.add(a.contactId);
  }

  // 4. Unread inbound replies
  for (const cv of convs) if (cv.contactId && !known.has(cv.contactId)) needContact.add(cv.contactId);

  // fetch the few contacts we don't have yet (capped to stay well inside the subrequest limit)
  const toFetch = [...needContact].slice(0, 25);
  const fetched = await Promise.all(toFetch.map(id => ghl(env, `/contacts/${enc(id)}`, '2021-07-28').then(r => r.contact || r).catch(() => null)));
  for (const c of fetched) if (c && c.id) known.set(c.id, c);

  for (const r of apptRows) {
    const c = known.get(r.a.contactId) || { id: r.a.contactId, contactName: r.a.title || '' };
    items.push(row(r.lane, c, fieldsOf(c, defs), new Date(r.start).toISOString(), {
      apptId: r.a.id, apptStatus: r.st, calendarId: r.a.calendarId || '', apptTitle: String(r.a.title || '').slice(0, 120),
      bookedAt: r.booked ? new Date(r.booked).toISOString() : '',
      touch: r.touch || '', callDay: r.callDay || '',
    }));
  }
  for (const cv of convs) {
    const c = known.get(cv.contactId) || { id: cv.contactId, contactName: cv.fullName || cv.contactName || '', phone: cv.phone || '' };
    const when = Number(cv.lastMessageDate) || Date.parse(cv.dateUpdated || '') || now;
    items.push(row('reply', c, fieldsOf(c, defs), new Date(when).toISOString(), {
      message: String(cv.lastMessageBody || '').slice(0, 300), messageType: cv.lastMessageType || '',
    }));
  }

  // v2.9.1 (Errol, Dec 14): leads Sean promised Andre would reach out to. Top of the queue for 3 days,
  // gone once they book. Each promise is its own row (apptId 'sp-<call>'), so a later promise shows again.
  try {
    const since = new Date(now - 3 * DAY).toISOString();
    const pr = await env.DB.prepare("SELECT id, data, updated_at FROM docs WHERE coll = 'sean_promise' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 40").bind(since).all();
    const seen = new Set();
    for (const r of (pr.results || [])) {
      let d = {}; try { d = JSON.parse(r.data); } catch { continue; }
      if (!d.contact_id || seen.has(d.contact_id) || booked.has(d.contact_id)) continue;
      seen.add(d.contact_id);
      let c = known.get(d.contact_id);
      if (!c) { const g = await ghl(env, `/contacts/${enc(d.contact_id)}`, '2021-07-28').catch(() => null); c = (g && (g.contact || g)) || { id: d.contact_id, contactName: d.name || '', phone: d.phone || '' }; if (!c.id) c.id = d.contact_id; }
      items.push(row('seanpromise', c, fieldsOf(c, defs), r.updated_at, {
        apptId: 'sp-' + String(d.call_id || r.id).slice(-12),
        message: clip(`Sean said: "${d.line || 'Andre will reach out'}". ${d.summary || ''}`, 300),
      }));
    }
  } catch (e) { /* no D1 or no promises yet */ }

  // v2.12.0 (Errol, Dec 16): mark follow-up bookings so the setter can tell them from fresh ones.
  try { await markFollowUps(env, items); } catch (e) { /* the queue still works without the follow-up marks */ }

  return { at: new Date(now).toISOString(), complete, items };
}

// v2.12.0 (Errol, Dec 16): "It should be tagged follow up so he knows that this is a follow up appointment."
// A booking is a follow-up when its title says follow-up (the closer's follow-up booking), when the person already
// had a call marked Showed before this one, or when the contact carries the tag first-call-held. The row gets
// followUp: { why, prevAt, prevTitle, outcome, objection, next, notes, closer } for context on the desk.
const FOLLOWUP_TITLE = /follow[\s-]*up/i;
const HELD_TAG = 'first-call-held';
const FU_LANES = { justbooked: 1, confirm: 1, confirmnow: 1, unmarked: 1, noshow: 1, quickcall: 1 };
async function markFollowUps(env, items) {
  const rows = items.filter(x => FU_LANES[x.lane] && x.apptId && x.contactId);
  if (!rows.length) return;
  // each person's own appointments (all calendars), capped to stay inside the subrequest limit
  const ids = [...new Set(rows.map(r => r.contactId))].slice(0, 10);
  const hist = new Map();
  await Promise.all(ids.map(id => ghl(env, `/contacts/${enc(id)}/appointments`, '2021-07-28')
    .then(r => { hist.set(id, (r && (r.events || r.appointments)) || []); }).catch(() => null)));
  const fuIds = new Set();
  for (const r of rows) {
    const evs = hist.get(r.contactId) || [];
    const me = evs.find(e => e.id === r.apptId);
    const title = String((me && me.title) || r.apptTitle || '');
    // this endpoint gives local times without a zone ("2026-12-16 09:45:00"), so compare within it as text
    const myStart = me ? String(me.startTime || '') : '';
    const prev = evs.filter(e => e.id !== r.apptId && !e.deleted &&
        String(e.appointmentStatus || e.status || '').toLowerCase() === 'showed' &&
        (!myStart || String(e.startTime || '') < myStart))
      .sort((a, b) => String(b.startTime || '').localeCompare(String(a.startTime || '')))[0];
    const byTitle = FOLLOWUP_TITLE.test(title);
    const byTag = (r.tags || []).some(t => String(t).toLowerCase() === HELD_TAG);
    if (!byTitle && !prev && !byTag) continue;
    r.followUp = {
      why: byTitle ? 'title' : prev ? 'earlier call' : 'tag',
      prevAt: prev ? String(prev.startTime || '').slice(0, 16) : '',
      prevTitle: prev ? String(prev.title || '').slice(0, 100) : '',
    };
    fuIds.add(r.contactId);
  }
  // the closer's record of the earlier call (Closing Desk, same D1 store): outcome, objection, agreed next step
  if (!env.DB || !fuIds.size) return;
  const desk = new Map();
  // v3.5.0: one in-memory copy of the call records (collRows) instead of up to 10 scans of all of them per queue build
  const calls = await collRows(env, 'closercalls', '').catch(() => []);
  for (const id of [...fuIds].slice(0, 10)) {
    const needle = '"contactId":"' + id.replace(/[%_"]/g, '') + '"';
    let n = 0;
    for (const x of calls) { // newest first; the latest 3 for this person, as before
      if (String(x.data).indexOf(needle) < 0) continue;
      if (++n > 3) break;
      let d = null; try { d = JSON.parse(x.data); } catch { continue; }
      if (d && d.contactId === id && (d.outcome || d.objection || (d.followUp && d.followUp.what) || d.notes)) { desk.set(id, d); break; }
    }
  }
  for (const r of rows) {
    const d = r.followUp && desk.get(r.contactId);
    if (!d) continue;
    r.followUp.outcome = clip(String(d.outcome || ''), 80);
    r.followUp.objection = clip(String(d.objection || ''), 200);
    r.followUp.next = clip(String((d.followUp && d.followUp.what) || ''), 200);
    r.followUp.notes = clip(String(d.notes || ''), 240);
    r.followUp.closer = clip(String(d.closer || ''), 40);
    if (!r.followUp.prevAt && d.apptTime) r.followUp.prevAt = String(d.apptTime).slice(0, 16);
  }
}

function row(lane, c, f, eventAt, extra) {
  const tags = (c.tags || []).map(t => String(t));
  return {
    lane,
    contactId: c.id,
    name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.contactName || c.name || '',
    phone: c.phone || '',
    email: c.email || '',
    timezone: c.timezone || '',
    dnd: !!c.dnd,
    tags,
    eventAt,
    app: appSummary(f),
    sean: f['Sean: Last Outcome'] ? { outcome: f['Sean: Last Outcome'], at: f['Sean: Last Call'] || '', next: f['Sean: Next Step'] || '' } : null,
    ...extra,
  };
}

// The application answers the Setter Desk can pre-fill (same field-name matching as the Closing Desk).
function appSummary(f) {
  return {
    background: pick(f, ['app background', 'background']) || pick(f, ['industry']),
    helpType: pick(f, ['help type']),
    startTiming: pick(f, ['start timing', 'decide and get started']),
    commitment: pick(f, ['investment readiness', 'commitment']),
    decisionMakers: pick(f, ['decision maker']),
    canAttend: pick(f, ['can attend', 'attend 45']),
    smsConsent: pick(f, ['sms optin', 'sms opt in', 'consent sms', 'consent: sms']),
    utmContent: pick(f, ['utm content', 'utm_content', 'ad hook']),
    utmSource: pick(f, ['utm source']),
    utmMedium: pick(f, ['utm medium']),
    utmCampaign: pick(f, ['utm campaign']),
    origin: originOf(f),
    applications: pick(f, ['application count']),
    noShows: pick(f, ['no show count']),
  };
}

// v1.9.3: one plain line saying where the lead came from, read from the contact's Utm fields.
// Cold email is recognised by utm_source=coldemail or a campaign starting "cold-" (the training page's
// Apply button rewrites the source to "webinar" but keeps the campaign).
function originOf(f) {
  const src = norm(pick(f, ['utm source']));
  const camp = String(pick(f, ['utm campaign']) || '').trim();
  const content = String(pick(f, ['utm content', 'utm_content']) || '').trim();
  const lc = camp.toLowerCase();
  if (src === 'coldemail' || lc.indexOf('cold-') === 0) {
    return 'Cold email' + (camp ? ' (' + camp + ')' : '') + (src === 'webinar' ? ', watched the training first' : ', straight to the application');
  }
  if (content.toLowerCase().indexOf('partner-') === 0) return 'Partner link (' + content + ')';
  if (src === 'fb ad') return 'Meta ad' + (content ? ' (' + content + ')' : '');
  if (src === 'webinar') return 'Expendable training' + (camp && lc !== 'expendable' ? ' (campaign ' + camp + ')' : '');
  if (src) return pick(f, ['utm source']) + (camp ? ' (' + camp + ')' : '');
  return '';
}

async function searchByTag(env, tag) {
  const data = await ghl(env, '/contacts/search', '2021-07-28', {
    method: 'POST',
    body: JSON.stringify({
      locationId: env.GHL_LOCATION_ID,
      pageLimit: 100,
      filters: [{ field: 'tags', operator: 'contains', value: tag }],
      sort: [{ field: 'dateAdded', direction: 'desc' }],
    }),
  });
  return data.contacts || [];
}

async function unreadInbound(env) {
  const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, status: 'unread', limit: '50', sortBy: 'last_message_date', sort: 'desc' });
  const data = await ghl(env, `/conversations/search?${q}`, '2021-04-15');
  const cutoff = Date.now() - REPLY_DAYS * DAY;
  return (data.conversations || []).filter(cv =>
    String(cv.lastMessageDirection || '').toLowerCase() === 'inbound' &&
    (Number(cv.lastMessageDate) || Date.parse(cv.dateUpdated || '') || 0) >= cutoff);
}

async function events(env, calendarId, start, end) {
  const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, calendarId, startTime: String(start), endTime: String(end) });
  const data = await ghl(env, `/calendars/events?${q}`, '2021-04-15');
  return (data.events || []).map(e => ({ ...e, calendarId: e.calendarId || calendarId }));
}

// ---------- v1.8.5: read-only funnel report ----------
// GET /api/report?from=YYYY-MM-DD&to=YYYY-MM-DD   (Eastern dates; default from 2026-10-17 to 14 days ahead)
// Every v2 applicant (tag app-v2-submitted) with their application answers and consultation calls, plus:
//   byInvestment: first-call outcome grouped by the investment answer (does the answer predict a show?)
//   days: per Eastern date, applications / qualified (by application date) and bookings / showed / no-show /
//         cancelled (by call date, first calls only; "Follow-up" titles are counted separately)
//   contactsTotal: HighLevel total contact count (sheet column L)
// Reads HighLevel only. Writes nothing. Test and staff contacts are left out.
const REPORT_START = '2026-10-17';
const REPORT_EXCLUDE = /test|errol\.henry|hello@thebossmaker\.com|@thebossmaker\.slack\.com|andrae solomon|^jane\b/i;
async function report(env, url) {
  const day = s => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : '');
  const etDate = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const fromDay = day(url.searchParams.get('from')) || REPORT_START;
  const toDay = day(url.searchParams.get('to')) || etDate(Date.now() + 14 * DAY);
  const from = Date.parse(fromDay + 'T00:00:00-05:00');
  const to = Date.parse(toDay + 'T23:59:59-05:00');
  if (!(to > from)) return { error: 'Bad date range.' };
  if (to - from > 200 * DAY) return { error: 'Pick a range of 200 days or less.' };

  const defs = await customFieldNames(env);
  const ids = (env.CALENDAR_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const windows = [];
  for (let s = from; s < to; s += 30 * DAY) windows.push([s, Math.min(to, s + 30 * DAY)]);
  const [applicants, total, ...evs] = await Promise.all([
    searchAllByTag(env, SUBMITTED_TAG),
    contactsTotal(env).catch(() => null),
    ...ids.flatMap(cal => windows.map(([a, b]) => events(env, cal, a, b).catch(() => []))),
  ]);

  // appointments, one per id
  const appts = new Map();
  for (const e of evs.flat()) {
    if (!e || !e.id || appts.has(e.id) || !e.contactId) continue;
    const start = Date.parse(e.startTime);
    if (isNaN(start)) continue;
    const st = String(e.appointmentStatus || e.status || '').toLowerCase().replace(/[^a-z]/g, '');
    const title = String(e.title || '');
    appts.set(e.id, {
      id: e.id, contactId: e.contactId, start, date: etDate(start), title,
      status: st === 'noshow' ? 'noshow' : st || 'unknown',
      followup: /^follow-?up/i.test(title.trim()),
      created: Date.parse(e.dateAdded || e.createdAt || '') || 0,
    });
  }
  const byContact = new Map();
  for (const a of appts.values()) {
    if (!byContact.has(a.contactId)) byContact.set(a.contactId, []);
    byContact.get(a.contactId).push(a);
  }
  for (const list of byContact.values()) list.sort((x, y) => x.start - y.start);

  const people = [];
  const seen = new Set();
  for (const c of applicants) {
    if (!c || !c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    const name = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.contactName || '';
    if (REPORT_EXCLUDE.test(name) || REPORT_EXCLUDE.test(c.email || '')) continue;
    const f = fieldsOf(c, defs);
    // A date-only field is that Eastern day, not midnight UTC (which is the evening before in ET). See appliedAtOf.
    const applied = appliedAtOf(c, f);
    const tags = (c.tags || []).map(t => String(t).toLowerCase());
    const calls = (byContact.get(c.id) || []).map(a => ({ date: a.date, start: new Date(a.start).toISOString(), status: a.status, followup: a.followup, title: a.title }));
    const firstCall = calls.find(a => !a.followup && a.status !== 'cancelled' && a.status !== 'invalid') || null;
    people.push({
      contactId: c.id, name, appliedAt: applied ? new Date(applied).toISOString() : '', appliedDate: applied ? etDate(applied) : '',
      app: appSummary(f),
      investment: investmentGroup(appSummary(f).commitment),
      qualified: tags.includes(QUALIFIED_TAG),
      nurture: tags.filter(t => t.indexOf('nurture') !== -1),
      firstCall: firstCall ? { date: firstCall.date, status: firstCall.status } : null,
      calls,
    });
  }
  people.sort((a, b) => String(b.appliedAt).localeCompare(String(a.appliedAt)));

  // does the investment answer predict a show? first (non-follow-up, not cancelled) call per applicant
  const now = Date.now();
  const byInvestment = {};
  for (const p of people) {
    if (p.appliedAt && Date.parse(p.appliedAt) < from) continue;
    const g = byInvestment[p.investment] || (byInvestment[p.investment] = { applicants: 0, booked: 0, showed: 0, noshow: 0, upcoming: 0, unmarked: 0, names: { showed: [], noshow: [], upcoming: [], unmarked: [] } });
    g.applicants++;
    if (!p.firstCall) continue;
    g.booked++;
    const k = p.firstCall.status === 'showed' ? 'showed' : p.firstCall.status === 'noshow' ? 'noshow'
      : (Date.parse(p.firstCall.date + 'T23:59:59-05:00') > now ? 'upcoming' : 'unmarked');
    g[k]++; g.names[k].push(p.name);
  }

  // per Eastern day
  const days = {};
  const d = k => days[k] || (days[k] = { applications: 0, qualified: 0, bookings: 0, showed: 0, noshow: 0, cancelled: 0, unmarked: 0, followups: 0 });
  for (const p of people) {
    if (!p.appliedDate || Date.parse(p.appliedAt) < from || Date.parse(p.appliedAt) > to) continue;
    d(p.appliedDate).applications++;
    if (p.qualified) d(p.appliedDate).qualified++;
  }
  const nameOf = new Map(applicants.map(c => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ') || c.contactName || '']));
  for (const a of appts.values()) {
    if (a.start < from || a.start > to) continue;
    if (REPORT_EXCLUDE.test(nameOf.get(a.contactId) || a.title)) continue;
    const r = d(a.date);
    if (a.followup) { if (a.status !== 'cancelled' && a.status !== 'invalid') r.followups++; continue; }
    if (a.status === 'cancelled') { r.cancelled++; continue; }
    if (a.status === 'invalid') continue;
    r.bookings++;
    if (a.status === 'showed') r.showed++;
    else if (a.status === 'noshow') r.noshow++;
    else if (a.start < now) r.unmarked++;
  }

  return {
    at: new Date(now).toISOString(), from: fromDay, to: toDay, contactsTotal: total,
    byInvestment, days, applicants: people,
  };
}

function investmentGroup(answer) {
  const s = String(answer || '').toLowerCase();
  if (!s) return 'no answer';
  if (s.indexOf('not in a position') !== -1) return 'not in a position';
  if (s.indexOf('committed') !== -1) return 'committed';
  if (s.indexOf('figure out') !== -1) return 'figure it out';
  return 'other';
}

async function searchAllByTag(env, tag) {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const data = await ghl(env, '/contacts/search', '2021-07-28', {
      method: 'POST',
      body: JSON.stringify({
        locationId: env.GHL_LOCATION_ID, page, pageLimit: 100,
        filters: [{ field: 'tags', operator: 'contains', value: tag }],
        sort: [{ field: 'dateAdded', direction: 'desc' }],
      }),
    });
    const list = data.contacts || [];
    out.push(...list);
    if (list.length < 100) break;
  }
  return out;
}

async function contactsTotal(env) {
  const data = await ghl(env, '/contacts/search', '2021-07-28', {
    method: 'POST', body: JSON.stringify({ locationId: env.GHL_LOCATION_ID, page: 1, pageLimit: 1 }),
  });
  return typeof data.total === 'number' ? data.total : null;
}

// ---------- v1.8.4: first outbound call after a time (Speed SLA) ----------
// POST /api/firstcalls  body {items:[{contactId, since}]}  (up to 8 per request)
//   -> {items:[{contactId, firstCallAt, calls, error}]}
// A call is any outbound conversation message whose type mentions CALL (HighLevel calls and Sendblue
// calls both log there). Read-only. Looks back through up to 300 messages.
const FIRSTCALL_MAX = 8;
async function firstCalls(env, list) {
  const items = (Array.isArray(list) ? list : []).slice(0, FIRSTCALL_MAX)
    // v1.8.6: texts:true (triage rows) also counts an outbound text that wasn't sent by a workflow
    .map(x => ({ contactId: String((x && x.contactId) || ''), since: Date.parse((x && x.since) || '') || 0, texts: !!(x && x.texts) }))
    .filter(x => /^[A-Za-z0-9]{6,40}$/.test(x.contactId));
  const out = await Promise.all(items.map(async x => {
    try {
      const convs = await ghl(env, `/conversations/search?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, contactId: x.contactId, limit: '5' })}`, '2021-04-15');
      const conv = (convs.conversations || [])[0];
      if (!conv || !conv.id) return { contactId: x.contactId, firstCallAt: '', calls: 0 };
      let first = 0, calls = 0, last = '', pages = 0;
      while (pages < 3) {
        const q = new URLSearchParams({ limit: '100' });
        if (last) q.set('lastMessageId', last);
        const m = await ghl(env, `/conversations/${enc(conv.id)}/messages?${q}`, '2021-04-15');
        const box = (m && m.messages) || {};
        const msgs = Array.isArray(box) ? box : (box.messages || []);
        pages++;
        let older = false;
        for (const msg of msgs) {
          const at = Date.parse(msg.dateAdded || '') || 0;
          if (at && at < x.since) { older = true; continue; }
          const type = String(msg.messageType || msg.type || '').toUpperCase();
          const isCall = type.indexOf('CALL') !== -1;
          const isHumanText = x.texts && type.indexOf('SMS') !== -1 && String(msg.source || '').toLowerCase() !== 'workflow';
          if (!isCall && !isHumanText) continue;
          if (String(msg.direction || '').toLowerCase() !== 'outbound') continue;
          calls++;
          if (!first || at < first) first = at;
        }
        if (older || !box.nextPage || !msgs.length) break;
        last = box.lastMessageId || (msgs[msgs.length - 1] || {}).id || '';
        if (!last) break;
      }
      return { contactId: x.contactId, firstCallAt: first ? new Date(first).toISOString() : '', calls };
    } catch (e) {
      return { contactId: x.contactId, firstCallAt: '', calls: 0, error: e.message || String(e) };
    }
  }));
  return { at: new Date().toISOString(), items: out };
}

// ---------- v1.9.0: inbound calls nobody answered (missed-call alarm on the Desk) ----------
// GET /api/missedcalls?minutes=180   (10 to 4320; default 180)
//   -> {at, items:[{id, contactId, name, phone, at, status, missed, calledBack}], seen:[...]}
// Reads the conversations with activity in the window and looks for inbound CALL messages. A call counts as
// missed when its status says so (missed / no-answer / busy / failed / canceled / voicemail) or its duration is 0.
// missed:null = HighLevel gave no status or duration we recognise (the Desk shows it quietly, no alarm).
// calledBack = an outbound call was logged on that conversation after the inbound one. Read-only.
// `seen` lists the raw type/status/duration of the first few inbound calls so the field names can be checked live.
const MISSED_CONVS = 12;
function callFacts(msg) {
  const meta = (msg && msg.meta) || {}, call = meta.call || meta.callDetails || {};
  const status = String(call.status || msg.callStatus || meta.callStatus || msg.status || '').toLowerCase();
  const rawDur = call.duration != null ? call.duration : (msg.callDuration != null ? msg.callDuration : (meta.callDuration != null ? meta.callDuration : meta.duration));
  const dur = rawDur == null || rawDur === '' || isNaN(Number(rawDur)) ? null : Number(rawDur);
  let missed = null;
  if (/miss|no[-_ ]?answer|busy|fail|cancel|voicemail|unanswered/.test(status)) missed = true;
  else if (dur != null) missed = dur <= 0;
  else if (/complet|answered|connected/.test(status)) missed = false;
  return { status, dur, missed };
}
async function missedCalls(env, url) {
  const minutes = Math.max(10, Math.min(4320, Number(url.searchParams.get('minutes')) || 180));
  const cutoff = Date.now() - minutes * 60000;
  const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, limit: '30', sortBy: 'last_message_date', sort: 'desc' });
  const data = await ghl(env, `/conversations/search?${q}`, '2021-04-15');
  const convs = (data.conversations || [])
    .filter(cv => (Number(cv.lastMessageDate) || Date.parse(cv.dateUpdated || '') || 0) >= cutoff)
    .slice(0, minutes > 180 ? 30 : MISSED_CONVS); // the wide pull (night / weekend) runs only every 15 minutes
  const items = [], seen = [];
  await Promise.all(convs.map(async cv => {
    try {
      const m = await ghl(env, `/conversations/${enc(cv.id)}/messages?limit=30`, '2021-04-15');
      const box = (m && m.messages) || {};
      const msgs = (Array.isArray(box) ? box : (box.messages || []))
        .map(x => ({ x, at: Date.parse(x.dateAdded || '') || 0, type: String(x.messageType || x.type || '').toUpperCase(), dir: String(x.direction || '').toLowerCase() }))
        .filter(o => o.at && o.type.indexOf('CALL') !== -1);
      const lastOut = msgs.filter(o => o.dir === 'outbound').reduce((a, o) => Math.max(a, o.at), 0);
      for (const o of msgs) {
        if (o.dir !== 'inbound' || o.at < cutoff) continue;
        const f = callFacts(o.x);
        if (seen.length < 6) seen.push({ type: o.type, status: f.status, dur: f.dur, keys: Object.keys(o.x).slice(0, 24), metaKeys: Object.keys(o.x.meta || {}).slice(0, 12) });
        if (f.missed === false) continue;
        items.push({
          id: String(o.x.id || (cv.id + ':' + o.at)), contactId: cv.contactId || '',
          name: cv.fullName || cv.contactName || '', phone: cv.phone || '',
          at: new Date(o.at).toISOString(), status: f.status, missed: f.missed, calledBack: lastOut > o.at,
        });
      }
    } catch (e) { /* one unreadable conversation shouldn't hide the rest */ }
  }));
  items.sort((a, b) => (a.at < b.at ? 1 : -1));
  return { at: new Date().toISOString(), minutes, items, seen };
}

// ---------- one contact: application, notes, recent messages ----------
async function getContact(env, contactId) {
  const [ctx, notes] = await Promise.all([
    sendContext(env, contactId),
    ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28').catch(() => ({ notes: [] })),
  ]);
  const contact = ctx.contact;
  const f = ctx.fields;
  const messages = ctx.raw
    .slice().sort((a, b) => String(b.dateAdded).localeCompare(String(a.dateAdded))).slice(0, 12)
    .map(x => ({
      direction: x.direction || '',
      type: x.messageType || x.type || '',
      via: x.conversationProviderId ? 'iMessage' : '',
      at: x.dateAdded || '',
      text: stripHtml(String(x.body || x.subject || '')).slice(0, 600),
    })).filter(x => x.text);
  const send = evaluate(env, ctx);

  const noteList = (notes.notes || [])
    .map(n => ({ text: stripHtml(n.body || ''), at: n.dateAdded || '' }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 6);

  return {
    id: contact.id,
    name: [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.contactName || '',
    phone: contact.phone || '',
    email: contact.email || '',
    timezone: contact.timezone || '',
    city: contact.city || '',
    dnd: !!contact.dnd,
    tags: contact.tags || [],
    app: appSummary(f),
    fields: f,
    notes: noteList,
    messages,
    send,
  };
}

// ---------- guarded sending: iMessage (Sendblue), HighLevel SMS, email ----------
// Every rule from the Sendblue SOP is enforced here, server-side. The browser shows the same checks, but this is the gate.
const TEXT_MAX = 120;          // characters per text
const SPLIT_GAP_MS = 6000;     // second part ~6 s after the first
const MAX_UNANSWERED = 5;      // follow-ups with no reply, automation's included
const OPT_OUT_LINE = 'Reply STOP to opt out.';
const STOP_WORDS = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|opt ?out)\s*[.!]*\s*$/i;
const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|me|ly|link|app|us|info)\b)/i;
const PRICE_RE = /(\$\s?\d|\b\d{1,3},\d{3}\b|\b9\s?8\d{2}\b|\bprice|\bpricing|\bcost|\bdeposit|payment plan|\bpay in full|\bdiscount|\bcoupon|bossmaker25|\bper month\b|\binstall?ments?\b)/i;

async function sendContext(env, contactId) {
  const [c, defs, convs] = await Promise.all([
    ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28'),
    customFieldNames(env),
    ghl(env, `/conversations/search?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, contactId, limit: '5' })}`, '2021-04-15').catch(() => ({ conversations: [] })),
  ]);
  const contact = c.contact || c;
  const conv = (convs.conversations || [])[0];
  let raw = [];
  if (conv && conv.id) {
    const m = await ghl(env, `/conversations/${enc(conv.id)}/messages?limit=60`, '2021-04-15').catch(() => null);
    const list = (m && m.messages && (m.messages.messages || m.messages)) || [];
    raw = Array.isArray(list) ? list : [];
  }
  return { contact, fields: fieldsOf(contact, defs), conversationId: conv ? conv.id : '', raw };
}

function msgKind(m) {
  const t = String(m.messageType || m.type || '').toUpperCase();
  if (t.indexOf('EMAIL') !== -1) return 'email';
  if (t.indexOf('SMS') !== -1 || t === '1' || t === '2') return 'text';
  return 'other';
}

function evaluate(env, ctx) {
  const { contact, fields, raw } = ctx;
  const texts = raw.filter(m => msgKind(m) === 'text').sort((a, b) => String(a.dateAdded).localeCompare(String(b.dateAdded)));
  const inbound = texts.filter(m => String(m.direction).toLowerCase() === 'inbound');
  const hasReplied = inbound.length > 0;
  const lastIn = inbound.length ? inbound[inbound.length - 1].dateAdded : '';
  const outSinceReply = texts.filter(m => String(m.direction).toLowerCase() === 'outbound' && (!lastIn || String(m.dateAdded) > String(lastIn))).length;
  const optedOut = inbound.some(m => STOP_WORDS.test(stripHtml(String(m.body || ''))));
  const providerMsg = texts.slice().reverse().find(m => m.conversationProviderId);
  const providerId = env.IMESSAGE_PROVIDER_ID || (providerMsg ? providerMsg.conversationProviderId : '');
  const sendblueThread = texts.some(m => m.conversationProviderId && (!env.IMESSAGE_PROVIDER_ID || m.conversationProviderId === env.IMESSAGE_PROVIDER_ID));
  const hlSmsSent = texts.some(m => String(m.direction).toLowerCase() === 'outbound' && !m.conversationProviderId);
  // v3.2.0: SMS Optin Date counts too (HighLevel fills it when they text YES or opt in).
  const consent = String(pick(fields, ['sms optin']) || '').trim() !== '' || String(pick(fields, ['sms optin date']) || '').trim() !== '';
  const booked = (contact.tags || []).some(t => String(t).toLowerCase() === 'appointment: booked');
  const dnd = !!contact.dnd;
  const ds = contact.dndSettings || {};
  const dndSms = dnd || (ds.SMS && ds.SMS.status === 'active') || (ds.sms && ds.sms.status === 'active'); // v3.2.0: HighLevel sends 'sms' lower case
  const dndEmail = dnd || (ds.Email && ds.Email.status === 'active');
  const tz = contact.timezone || '';
  let localHour = null;
  try { localHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date())); } catch { localHour = null; }
  const inWindow = localHour !== null && localHour >= 8 && localHour < 21;
  return {
    hasReplied, outSinceReply, optedOut, sendblueThread, providerId: providerId || '', hlSmsSent, consent, booked,
    dnd, dndSms: !!dndSms, dndEmail: !!dndEmail, timezone: tz, tzAssumed: !tz, localHour, inWindow,
    email: contact.email || '', phone: contact.phone || '',
    smsEnabled: String(env.ENABLE_HL_SMS || '').toLowerCase() === 'yes',
  };
}

// Returns a list of reasons the message can't be sent (empty = OK).
function rules(channel, info, parts, subject, opts = {}) {
  const why = [];
  const all = parts.join(' ') + ' ' + (subject || '');
  if (PRICE_RE.test(all)) why.push('Mentions a price, plan, deposit or discount. The setter never quotes money.');
  if (channel === 'email') {
    if (!info.email) why.push('No email address on this contact.');
    if (info.dndEmail) why.push('Contact is on DND for email.');
    if (!String(subject || '').trim()) why.push('Email needs a subject.');
    return why;
  }
  if (info.dndSms || info.dnd) why.push('Contact is on DND — no texts.');
  if (info.optedOut) why.push('They texted STOP. No more texts on this channel.');
  if (!info.inWindow) why.push(`Outside 8 AM–9 PM their time (it's ${info.localHour}:00 there${info.tzAssumed ? ', time zone unknown — assumed Eastern' : ''}).`);
  if (!parts.length || !parts[0].trim()) why.push('Message is empty.');
  if (parts.length > 2) why.push('More than two parts. Shorten it.');
  parts.forEach((p, i) => { if (p.length > TEXT_MAX) why.push(`Part ${i + 1} is ${p.length} characters (max ${TEXT_MAX}).`); });
  if (!info.hasReplied && parts.some(p => LINK_RE.test(p))) why.push('Link before they replied. Ask a question first; send the link after they answer.');
  if (info.outSinceReply >= MAX_UNANSWERED) why.push(`${info.outSinceReply} texts already sent with no reply (max ${MAX_UNANSWERED}).`);
  if (channel === 'imessage') {
    // v2.8.6: Sean (server only, opts.startThread) may text by iMessage right after a missed call, even before
    // WF4 has a thread or a reply. The desk itself still can't start threads.
    if (opts.startThread) { if (!info.providerId) why.push('No Sendblue (iMessage) provider set up.'); }
    else if (opts.inThread) { if (!info.sendblueThread || !info.providerId) why.push('No Sendblue thread with this contact yet.'); }
    // v3.2.0 (Errol, Dec 17): a booked lead can get an iMessage from the desk before they reply (SMS takes over if Sendblue refuses).
    else if (!info.providerId || (!info.sendblueThread && !info.booked)) why.push('No Sendblue thread with this contact. WF4 starts Sendblue threads; don\'t start one from the desk.');
    else if (!info.hasReplied && !info.booked) why.push('They haven\'t replied yet. WF4 is still working this lead; wait for a reply before texting.');
  }
  if (channel === 'sms') {
    // v2.15.0: HighLevel SMS from (347) 801-0920 was tested Dec 17 (delivered, logged), so a person sending from the desk
    // may use it. Sean's automatic texts still need ENABLE_HL_SMS=yes.
    if (!info.smsEnabled && !opts.manual) why.push('HighLevel SMS sending is switched off until it has been tested.');
    if (!info.consent) why.push('No SMS consent (SMS Optin empty). Use iMessage or email.');
  }
  return why;
}

// v2.15.0 (Errol, Dec 17): the Text button. channel 'text' = iMessage first (Sendblue, when the Sendblue rules allow it
// for this lead), and HighLevel SMS from (347) 801-0920 when iMessage can't go or Sendblue refuses it. Every rule above
// still applies to whichever way it goes. The desk reads the iMessage back after ~6 s to catch a refusal.
const SMS_FROM_DEFAULT = '+13478010920';
async function readStatus(env, id) {
  if (!id) return '';
  try { const r = await ghl(env, `/conversations/messages/${enc(id)}`, '2021-04-15'); return String((r.message || r).status || '').toLowerCase(); } catch { return ''; }
}
async function textSend(env, contactId, body, user, opts = {}) {
  const parts = (Array.isArray(body.parts) ? body.parts : [body.message]).map(p => String(p || '').trim()).filter(Boolean);
  const ctx = await sendContext(env, contactId);
  const info = evaluate(env, ctx);
  const imWhy = rules('imessage', info, parts, '', opts);
  let note = '';
  if (!imWhy.length) {
    const r = await guardedSend(env, contactId, { channel: 'imessage', parts }, user, opts).catch(e => ({ ok: false, blocked: [e.message || String(e)] }));
    if (r.ok) {
      await new Promise(res => setTimeout(res, 6000));
      const st = await readStatus(env, r.sent[r.sent.length - 1]);
      if (!/fail|undeliver|error/.test(st)) return { ...r, status: st || 'sent', fellBack: false };
      note = 'Sendblue did not deliver the iMessage.';
      if (r.sent.length > 1) return { ok: false, blocked: [note + ' Part 1 may have gone. Check HighLevel before sending again.'], info };
    } else note = 'iMessage could not go: ' + (r.blocked || []).join(' ');
  } else note = 'Not by iMessage: ' + imWhy.join(' ');
  const r2 = await guardedSend(env, contactId, { channel: 'sms', parts }, user, opts);
  if (!r2.ok) return { ok: false, blocked: [note].concat(r2.blocked || []), info: r2.info || info };
  return { ...r2, fellBack: true, note };
}

// ---------- v3.2.0 (Errol, Dec 17, on a call: "iMessage first, every time. SMS only kicks in when the iMessage doesn't go
// through." "Okay, proceed."): SMS backup for automatic iMessages. HighLevel's Sendblue workflow action has no failure
// branch, so a blocked iMessage (Sendblue: "contact has not replied yet", 6 unanswered, 403) used to go nowhere.
// This sweep finds Sendblue iMessages that failed 90 s to 45 min ago and sends the same words once by HighLevel SMS
// from (347) 801-0920. It runs from GET /voice/text-fallback (a GitHub Actions schedule calls it every 5 minutes) and
// alongside desk traffic, at most once a minute. It skips: anything already handled (D1 coll textfb), a contact who got
// any text after the failure (the desk's own fallback, or a person), sends made by hand in the HighLevel app, DND or
// STOP, outside 8 AM-9 PM their time, and texts naming a date that has already passed. Switch off: TEXT_FALLBACK=off.
// Rollback branch: rollback-setter-desk-3.1.1.
const TFB_FROM_DEFAULT = '+13478010920';
const TFB_MIN_AGE_MS = 90 * 1000, TFB_MAX_AGE_MS = 45 * 60 * 1000, TFB_EVERY_MS = 60 * 1000, TFB_MAX_SENDS = 8;
// ---------- v3.9.0 (Errol, Dec 18, on a call: "Your suggestion about the held text switch to SMS with the webhook."):
// Sendblue's own "Outbound message" webhook (Sendblue > Settings > Webhooks) now calls POST /voice/text-fallback each time
// a text changes state. When that notice says the text was held or failed, this route waits 20 seconds and runs the same
// sweep in fast mode (failed 15 s ago or more, at most one fast run every 10 s), so the SMS backup goes out in about half
// a minute, not at the next 5-minute run. The notice is only a nudge: who gets a text, and its words, still come from
// HighLevel, never from the notice, and every guard of the sweep still applies (once per failed text, DND, STOP,
// 8 AM-9 PM their time, a later text already reached them). The route keeps a small count of notices (no names, numbers
// or words) so the hookup can be checked. Remove the webhook in Sendblue to go back to the 5-minute sweep alone.
// Rollback branch: rollback-setter-desk-3.8.0.
const TFB_FAST_MIN_AGE_MS = 15 * 1000, TFB_HOOK_WAIT_MS = 20 * 1000, TFB_FAST_EVERY_MS = 10 * 1000;
const TFB_OK_STATUS = /^(|REGISTERED|PENDING|QUEUED|ACCEPTED|SENDING|SENT|DELIVERED|READ|RECEIVED|SUCCESS)$/;
function tfbTag(v) { return String(v == null ? '' : v).replace(/[^A-Za-z0-9_ .-]/g, '').slice(0, 48); }
// True when a Sendblue outbound notice says the text did not go. Saves counts only.
async function tfbHookNote(env, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || !env.DB) return false;
  const status = tfbTag(p.status).toUpperCase();
  const code = p.error_code;
  const hasErr = (code !== null && code !== undefined && code !== '' && String(code) !== '0') || !!p.error_key;
  const fail = p.is_outbound !== false && (hasErr || !TFB_OK_STATUS.test(status));
  try {
    await tfbTable(env);
    const row = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'textfb_meta' AND id = 'hook'").first().catch(() => null);
    let d = {}; try { d = row ? JSON.parse(row.data) : {}; } catch { d = {}; }
    const nowIso = new Date().toISOString();
    d.count = Number(d.count || 0) + 1; d.lastAt = nowIso; d.lastStatus = status;
    if (!d.firstAt) d.firstAt = nowIso;
    if (fail) { d.fails = Number(d.fails || 0) + 1; d.lastFailAt = nowIso; d.lastFailStatus = status; d.lastFailKey = tfbTag(p.error_key || p.error_reason || ''); d.lastFailCode = tfbTag(code); }
    await env.DB.prepare("INSERT OR REPLACE INTO docs (coll, id, data, updated_at, updated_by) VALUES ('textfb_meta', 'hook', ?, ?, 'sendblue-webhook')").bind(JSON.stringify(d), nowIso).run();
  } catch { /* counting must never stop the sweep */ }
  return fail;
}
async function tfbHookRead(env) {
  if (!env.DB) return null;
  const row = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'textfb_meta' AND id = 'hook'").first().catch(() => null);
  try { return row ? JSON.parse(row.data) : { count: 0 }; } catch { return { count: 0 }; }
}
const TFB_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
async function tfbTable(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
}
function tfbPastDate(body, now) {
  const m = String(body || '').match(/\b(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (\d{4})\b/i);
  if (!m) return false;
  const day = `${m[3]}-${String(TFB_MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const today = new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  return day < today;
}
function tfbIsText(m) { return /SMS/i.test(String(m.messageType || '')); }
function tfbIsSendblue(m) {
  const app = (((m.meta || {}).marketplace || {}).appName || '');
  return /sendblue/i.test(app) || (!!m.conversationProviderId && /CUSTOM/i.test(String(m.messageType || '')));
}
async function textFallbackSweep(env, opts = {}) {
  const out = { ran: false, checked: 0, sent: 0, skipped: 0, items: [] };
  if (String(env.TEXT_FALLBACK || '').toLowerCase() === 'off' || !env.DB || !env.GHL_TOKEN || !env.GHL_LOCATION_ID) return { ...out, off: true };
  const now = Date.now();
  await tfbTable(env);
  if (!opts.dry) {
    const last = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'textfb_meta' AND id = 'last'").first().catch(() => null);
    const lastAt = last ? Number(JSON.parse(last.data).at || 0) : 0;
    if (now - lastAt < (opts.fast ? TFB_FAST_EVERY_MS : TFB_EVERY_MS)) return { ...out, throttled: true };
    await env.DB.prepare("INSERT OR REPLACE INTO docs (coll, id, data, updated_at, updated_by) VALUES ('textfb_meta', 'last', ?, ?, 'sweep')").bind(JSON.stringify({ at: now }), new Date(now).toISOString()).run();
  }
  out.ran = true;
  const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, startDate: new Date(now - TFB_MAX_AGE_MS).toISOString(), endDate: new Date(now + 60000).toISOString(), limit: '500', sortOrder: 'asc' });
  const ex = await ghl(env, `/conversations/messages/export?${q}`, '2021-04-15');
  const msgs = (ex.messages || []).filter(tfbIsText);
  const failed = msgs.filter(m => String(m.direction) === 'outbound' && tfbIsSendblue(m) && /fail|undeliver/i.test(String(m.status || ''))
    && String(m.source || '') !== 'app' && now - Date.parse(m.dateAdded) >= (opts.fast ? TFB_FAST_MIN_AGE_MS : TFB_MIN_AGE_MS));
  out.checked = failed.length;
  // Our own earlier SMS backups don't count as "a later text reached them" for the next failed text in a row.
  const ours = new Set();
  const prev = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'textfb' AND updated_at >= ?").bind(new Date(now - 2 * TFB_MAX_AGE_MS).toISOString()).all().catch(() => ({ results: [] }));
  for (const row of prev.results || []) { try { const d = JSON.parse(row.data); if (d.smsId) ours.add(d.smsId); } catch {} }
  for (const m of failed) {
    if (out.sent >= TFB_MAX_SENDS) break;
    const item = { id: m.id, contactId: m.contactId, at: m.dateAdded };
    const skip = why => { item.skip = why; out.skipped++; out.items.push(item); return why; };
    const done = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'textfb' AND id = ?").bind(m.id).first().catch(() => null);
    if (done) { skip('already handled'); continue; }
    // Anything sent to them by text after the failure (the desk's SMS fallback, Andrae by hand) means they already got it.
    const later = msgs.some(x => x.contactId === m.contactId && String(x.direction) === 'outbound' && x.id !== m.id && !ours.has(x.id) && String(x.dateAdded) > String(m.dateAdded) && !/fail|undeliver/i.test(String(x.status || '')));
    let why = '';
    if (later) why = 'a later text already reached them';
    else if (!String(m.body || '').trim()) why = 'no words to send';
    else if (tfbPastDate(m.body, now)) why = 'names a date that has passed';
    let contact = null;
    if (!why) {
      contact = await ghl(env, `/contacts/${enc(m.contactId)}`, '2021-07-28').then(r => r.contact || r).catch(() => null);
      if (!contact || !contact.phone) why = 'no phone on the contact';
      else {
        const ds = contact.dndSettings || {};
        const smsDnd = (ds.SMS && ds.SMS.status === 'active') || (ds.sms && ds.sms.status === 'active');
        const tags = (contact.tags || []).map(t => String(t).toLowerCase());
        if (contact.dnd || smsDnd || tags.includes('sms unsubscribed')) why = 'DND or opted out';
        else {
          let h = null;
          try { h = Number(new Intl.DateTimeFormat('en-US', { timeZone: contact.timezone || 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(now))); } catch { h = null; }
          if (h === null || h < 8 || h >= 21) why = 'outside 8 AM to 9 PM their time';
        }
      }
    }
    // STOP typed on either line in the window
    if (!why && msgs.some(x => x.contactId === m.contactId && String(x.direction) === 'inbound' && STOP_WORDS.test(stripHtml(String(x.body || ''))))) why = 'they texted STOP';
    if (opts.dry) { if (why) skip(why); else { item.would = 'send SMS'; out.items.push(item); } continue; }
    // Claim it first so two sweeps can never both send.
    const claim = await env.DB.prepare("INSERT OR IGNORE INTO docs (coll, id, data, updated_at, updated_by) VALUES ('textfb', ?, ?, ?, 'sweep')")
      .bind(m.id, JSON.stringify({ contactId: m.contactId, failedAt: m.dateAdded, state: why ? 'skipped' : 'sending', why }), new Date().toISOString()).run();
    if (!claim.meta || claim.meta.changes !== 1) { skip('already handled'); continue; }
    if (why) { skip(why); continue; }
    try {
      const r = await ghl(env, '/conversations/messages', '2021-04-15', { method: 'POST', body: JSON.stringify({ type: 'SMS', contactId: m.contactId, message: String(m.body), fromNumber: env.SMS_FROM_NUMBER || TFB_FROM_DEFAULT }) });
      item.smsId = r.messageId || r.id || '';
      if (item.smsId) ours.add(item.smsId);
      out.sent++; out.items.push(item);
      await env.DB.prepare("UPDATE docs SET data = ?, updated_at = ? WHERE coll = 'textfb' AND id = ?")
        .bind(JSON.stringify({ contactId: m.contactId, failedAt: m.dateAdded, state: 'sent', smsId: item.smsId }), new Date().toISOString(), m.id).run();
    } catch (e) {
      item.error = String(e.message || e).slice(0, 200); out.items.push(item);
      await env.DB.prepare("UPDATE docs SET data = ?, updated_at = ? WHERE coll = 'textfb' AND id = ?")
        .bind(JSON.stringify({ contactId: m.contactId, failedAt: m.dateAdded, state: 'error', error: item.error }), new Date().toISOString(), m.id).run();
    }
  }
  return out;
}
// GET /voice/text-fallback: runs the sweep. Without the link key (?k=) it answers counts only, never names or words.
// ?dry=1 with the key lists what it would do and sends nothing.
// v3.9.0: POST is Sendblue's "Outbound message" webhook. A notice that a text was held or failed runs the sweep in
// fast mode about 20 seconds later; any other notice runs the normal sweep (at most once a minute).
async function textFallbackRoute(request, env, url) {
  const keyed = voiceQueryKeyOk(url, env);
  const dry = keyed && url.searchParams.get('dry') === '1';
  let fast = false;
  if (request.method === 'POST' && !dry && String(env.TEXT_FALLBACK || '').toLowerCase() !== 'off') {
    const p = await request.json().catch(() => null);
    fast = await tfbHookNote(env, p);
    if (fast) await new Promise(res => setTimeout(res, TFB_HOOK_WAIT_MS));
  }
  let r = await textFallbackSweep(env, { dry, fast });
  if (fast && r.throttled) { await new Promise(res => setTimeout(res, TFB_FAST_EVERY_MS)); r = await textFallbackSweep(env, { fast }); }
  const hook = await tfbHookRead(env).catch(() => null);
  if (keyed) return json({ ...r, fast, hook });
  return json({ ran: r.ran, throttled: !!r.throttled, off: !!r.off, checked: r.checked, sent: r.sent, skipped: r.skipped, fast, hook });
}

// ---------- v3.11.0 (Errol, Dec 22, typed): "Configure - alert Slack if a confirmation text fails or nobody has
// called in 60 minutes." ----------
// GET /voice/booking-alerts runs two checks and posts to the team's booking alerts channel in Slack. A 5-minute timer
// (the Cloudflare Worker bm-alerts-tick, source in alerts-tick/) calls it. The route answers counts only, never names
// or words. It texts, emails and calls no prospect and changes nothing on a prospect's contact.
//
// 1. Nobody has called a new booking. Every live appointment on the consultation calendars (CALENDAR_IDS) that was
//    booked in the last 8 days gets a 60-minute clock. The clock only counts minutes when Andrae is on shift
//    (Monday to Friday, 9 AM to 6 PM Eastern, days off left out) AND it is 8 AM to 9 PM in the lead's own time, so a
//    call booked at 8 PM or on a day off is due an hour into the next shift, not in the night. When the clock runs
//    out the route looks for a call since the booking (or up to 2 hours before it, for a call booked on the phone):
//    an outbound call on the HighLevel conversation, an inbound call that was answered, the desk's called-log, or
//    the desk's call-log note. None found: one Slack alert for that booking, never a second.
//    Left alone: follow-up bookings (title says follow-up, tag first-call-held, or an earlier call marked Showed),
//    a call that starts before its 60 minutes run out, and a booking that was cancelled or has started.
// 2. A text to someone with a call booked did not deliver. Any automatic text that HighLevel marks failed, sent to a
//    contact with a live upcoming call, gets one Slack alert that says whether the SMS backup (textFallbackSweep
//    above) got the same words to them. It waits 4 minutes after the failure so the backup can act first. A text
//    sent within 30 minutes of the booking is called the booking confirmation text.
//
// How it posts: the team's alerts already reach Slack as emails from HighLevel workflows to the channel's own Slack
// address, logged on one contact that holds that address. This route finds that contact (secret ALERT_SLACK_EMAIL; it
// must end in slack.com; remembered in D1), writes the alert into two custom fields on it and adds the tag
// slack-alert-send. The workflow "BM | Slack Alert Relay (Setter Desk)" emails the fields to the channel (see bkaSend).
// Settings (Pages > Settings > Variables and Secrets):
//   BOOKING_ALERTS       on = send alerts; off = do nothing; anything else or missing = go by the D1 switch
//                        (bkalert_meta/mode {"mode":"on"} or "off"), and with no switch run in practice: it records
//                        in D1 what it would have sent and sends nothing
//   ALERT_SLACK_EMAIL    (secret) the Slack channel's email address
//   ALERT_DAYS_OFF       comma list of Eastern dates with no shift (default 2026-12-24,2026-12-25,2026-12-26)
//   ALERT_NO_CALL_MIN    minutes before the no-call alert (default 60)
// D1: coll bkalert (one row per booking "call:<appointment id>" and per failed text "txt:<message id>") and
// bkalert_meta (last run, counts, the Slack contact). A row {"want":true} at bkalert_meta/test makes the next run
// send one alert marked TEST. Switch everything off: BOOKING_ALERTS=off. Rollback branch: rollback-setter-desk-3.10.0.
const BKA_EVERY_MS = 4 * 60 * 1000;
const BKA_LOOKBACK_MS = 8 * DAY;
const BKA_ET = 'America/New_York';
const BKA_SHIFT_OPEN = 9, BKA_SHIFT_CLOSE = 18;   // Andrae: Monday to Friday, 9 AM to 6 PM Eastern
const BKA_LOCAL_OPEN = 8, BKA_LOCAL_CLOSE = 21;   // and only 8 AM to 9 PM in the lead's own time
const BKA_DAYS_OFF_DEFAULT = '2026-12-24,2026-12-25,2026-12-26';
const BKA_CALL_BEFORE_MS = 2 * 60 * 60 * 1000;
const BKA_TEXT_MIN_AGE_MS = 4 * 60 * 1000, BKA_TEXT_WAIT_MS = 10 * 60 * 1000, BKA_TEXT_MAX_AGE_MS = 90 * 60 * 1000;
const BKA_CONFIRM_WINDOW_MS = 30 * 60 * 1000;
const BKA_MAX_NEW = 4, BKA_MAX_DUE = 2, BKA_MAX_TEXT = 2, BKA_MAX_TRIES = 5;
const BKA_DEAD = ['cancelled', 'invalid', 'noshow', 'showed'];

function bkaMode(env, meta) {
  const v = String(env.BOOKING_ALERTS || '').trim().toLowerCase();
  if (v === 'on' || v === 'off') return v;
  const m = String((meta && meta.mode && meta.mode.mode) || '').toLowerCase(); // the D1 switch, when the setting is not on or off
  return m === 'on' || m === 'off' ? m : 'dry';
}
function bkaTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(0); return tz; } catch { return BKA_ET; }
}
// The stretches of time, from `from` on, when the 60-minute clock runs: Andrae's shift on a working day, cut down to
// 8 AM to 9 PM in the lead's time zone. Returns [[startMs, endMs], ...] in order, for the next 16 days.
function bkaOpenTimes(from, tz, daysOff) {
  tz = bkaTz(tz || BKA_ET);
  const L = seanLocal(BKA_ET, from);
  const out = [];
  for (let k = 0; k < 16; k++) {
    const day = new Date(Date.UTC(L.y, L.mo - 1, L.d + k));
    const wd = day.getUTCDay();
    const y = day.getUTCFullYear(), mo = day.getUTCMonth() + 1, d = day.getUTCDate();
    const key = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (wd === 0 || wd === 6 || daysOff.has(key)) continue;
    const s = seanAt(BKA_ET, y, mo, d, BKA_SHIFT_OPEN, 0), e = seanAt(BKA_ET, y, mo, d, BKA_SHIFT_CLOSE, 0);
    // the lead's own day can differ from the Eastern one, so try the local date at both ends of the shift
    const seen = new Set();
    for (const at of [s, e - 60000]) {
      const P = seanLocal(tz, at);
      const dk = `${P.y}-${P.mo}-${P.d}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const a = Math.max(s, seanAt(tz, P.y, P.mo, P.d, BKA_LOCAL_OPEN, 0));
      const b = Math.min(e, seanAt(tz, P.y, P.mo, P.d, BKA_LOCAL_CLOSE, 0));
      if (b > a) out.push([a, b]);
    }
  }
  return out.sort((p, q) => p[0] - q[0]);
}
// When `minutes` of open time have passed since `from`. null when the next 16 days hold too little open time.
function bkaDueAt(from, tz, minutes, daysOff) {
  let need = minutes * 60000;
  for (const [s, e] of bkaOpenTimes(from, tz, daysOff)) {
    if (e <= from) continue;
    const a = Math.max(s, from);
    if (e - a >= need) return a + need;
    need -= e - a;
  }
  return null;
}
function bkaWhen(ms) {
  return new Date(ms).toLocaleString('en-US', { timeZone: BKA_ET, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
}
function bkaClock(ms) {
  return new Date(ms).toLocaleString('en-US', { timeZone: BKA_ET, hour: 'numeric', minute: '2-digit' }) + ' ET';
}
function bkaPhone(p) {
  const d = String(p || '').replace(/\D+/g, '');
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  return ten.length === 10 ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : String(p || '').trim();
}
function bkaName(c) {
  return clip([c.firstName, c.lastName].filter(Boolean).join(' ') || c.contactName || c.name || 'Someone', 80);
}
function bkaLive(a) { return !BKA_DEAD.includes(String(a.appointmentStatus || a.status || '').toLowerCase()); }
async function bkaPut(env, coll, id, data, by) {
  await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
    .bind(coll, id, JSON.stringify(data), new Date().toISOString(), by || 'booking-alerts').run();
}
// The HighLevel contact that holds the Slack channel's address. Found or made once, then remembered.
async function bkaDest(env, meta, create = true) {
  const email = String(env.ALERT_SLACK_EMAIL || '').trim().toLowerCase();
  const ok = /^[a-z0-9._+-]+@([a-z0-9-]+\.)*slack\.com$/.test(email);
  const tail = ok ? String(email.length) + ':' + email.slice(0, 3) : '';
  if (meta.dest && meta.dest.contactId && (!ok || meta.dest.tail === tail)) return meta.dest.contactId;
  if (!ok) return '';
  const dup = await ghl(env, `/contacts/search/duplicate?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, email })}`, '2021-07-28').catch(() => null);
  let id = (dup && dup.contact && dup.contact.id) || '';
  let made = false;
  if (!id && !create) return '';
  if (!id) {
    const r = await ghl(env, '/contacts/', '2021-07-28', { method: 'POST', body: JSON.stringify({ locationId: env.GHL_LOCATION_ID, firstName: 'Slack', lastName: 'Booking Alerts', email, source: 'Setter Desk alerts', tags: ['internal-slack-alerts'] }) });
    id = (r.contact && r.contact.id) || r.id || '';
    made = true;
  }
  if (id) { meta.dest = { contactId: id, tail, made, at: new Date().toISOString() }; await bkaPut(env, 'bkalert_meta', 'dest', meta.dest); }
  return id;
}
// v3.12.0: how an alert reaches Slack. An email sent through HighLevel's API sits as "Pending" on this account for
// about 10 minutes before it goes out (seen Dec 22 on two test posts), so the alert goes the way the workflow alerts go: the server writes the
// alert's subject and words into two custom fields on the Slack contact (Slack Alert Subject, Slack Alert Body), then
// adds the tag slack-alert-send. The HighLevel workflow "BM | Slack Alert Relay (Setter Desk)" starts on that tag,
// emails those two fields to the channel's Slack address, and takes the tag off again. One relay at a time: while the
// tag is still on the contact from the last alert (under 4 minutes), the next alert waits for the next run.
// v3.12.1: 4 minutes after each alert the server looks once. If the tag is still on, the workflow did not run, so the
// same alert goes out as a plain HighLevel email (it reaches Slack about 10 minutes later) and the tag is cleared.
const BKA_RELAY_TAG = 'slack-alert-send';
const BKA_FIELD_NAMES = { subject: 'Slack Alert Subject', body: 'Slack Alert Body' };
const BKA_RELAY_BUSY_MS = 4 * 60 * 1000;
async function bkaFields(env, meta) {
  if (meta.fields && meta.fields.subject && meta.fields.body) return meta.fields;
  const defs = await customFieldNames(env);
  const out = {};
  for (const k of ['subject', 'body']) {
    let id = Object.keys(defs).find(x => defs[x] === BKA_FIELD_NAMES[k]);
    if (!id) {
      const r = await ghl(env, `/locations/${enc(env.GHL_LOCATION_ID)}/customFields`, '2021-07-28', { method: 'POST', body: JSON.stringify({ name: BKA_FIELD_NAMES[k], dataType: k === 'body' ? 'LARGE_TEXT' : 'TEXT', model: 'contact' }) });
      const f = r.customField || r;
      id = (f && f.id) || '';
      if (f && f.fieldKey) out[k + 'Key'] = String(f.fieldKey).slice(0, 80);
      fieldCache = null;
    }
    if (!id) throw new Error('Could not find or make the field ' + BKA_FIELD_NAMES[k]);
    out[k] = id;
  }
  meta.fields = out;
  await bkaPut(env, 'bkalert_meta', 'fields', out);
  return out;
}
class BkaBusy extends Error {}
// One alert = the two fields written on the Slack contact, then the tag that starts the relay workflow.
async function bkaSend(env, meta, subject, text) {
  const contactId = await bkaDest(env, meta);
  if (!contactId) throw new Error('No Slack address set (ALERT_SLACK_EMAIL).');
  const f = await bkaFields(env, meta);
  const c = await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28').then(r => r.contact || r);
  const tagged = (c.tags || []).some(t => String(t).toLowerCase() === BKA_RELAY_TAG);
  const lastAt = Number((meta.relay && meta.relay.at) || 0);
  if (tagged && Date.now() - lastAt < BKA_RELAY_BUSY_MS) throw new BkaBusy('The Slack relay is still sending the last alert.');
  subject = clip(subject, 140); text = String(text).slice(0, 4000);
  await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28', { method: 'PUT', body: JSON.stringify({ customFields: [{ id: f.subject, field_value: subject }, { id: f.body, field_value: text }] }) });
  await retag(env, contactId, BKA_RELAY_TAG);
  // v3.12.1: the words are kept until the relay is seen to have run, so a stuck relay can be sent again by email
  meta.relay = { at: Date.now(), done: false, subject, text };
  await bkaPut(env, 'bkalert_meta', 'relay', meta.relay);
  return 'relay ' + new Date().toISOString();
}
// v3.12.1 backup. The plain HighLevel email (v3.11) does reach Slack, about 10 minutes after it is sent.
async function bkaEmail(env, contactId, subject, text) {
  const esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<p style="margin:0px; font-family:verdana,geneva,sans-serif; font-size:16px;">${esc}</p>`;
  const r = await ghl(env, '/conversations/messages', '2021-04-15', { method: 'POST', body: JSON.stringify({ type: 'Email', contactId, subject: clip(subject, 140), html, message: String(text) }) });
  return r.messageId || r.id || 'sent';
}
// v3.12.1: 4 minutes after an alert went to the relay, look once. Tag gone = the workflow ran. Tag still on = the
// workflow did not run (unpublished, changed, HighLevel slow): send the same alert by plain email and clear the tag.
async function bkaRelayCheck(env, meta, now, notes) {
  const r = meta.relay;
  if (!r || r.done || !r.at || Date.now() - Number(r.at) < BKA_RELAY_BUSY_MS) return '';
  const contactId = meta.dest && meta.dest.contactId;
  if (!contactId) return '';
  let state = 'ran';
  try {
    const c = await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28').then(x => x.contact || x);
    const tagged = (c.tags || []).some(t => String(t).toLowerCase() === BKA_RELAY_TAG);
    if (tagged) {
      state = 'stuck';
      if (r.subject && r.text) {
        const id = await bkaEmail(env, contactId, r.subject, r.text + ' (Sent by backup email, because the HighLevel workflow "BM | Slack Alert Relay (Setter Desk)" did not run. Check that it is still published.)');
        notes.push('relay stuck, backup email ' + id);
        state = 'email';
      }
      await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', { method: 'DELETE', body: JSON.stringify({ tags: [BKA_RELAY_TAG] }) }).catch(() => null);
    }
  } catch (e) {
    const tries = Number(r.tries || 0) + 1;
    notes.push('relay check: ' + String(e.message || e).slice(0, 120));
    if (tries < 3) { meta.relay = { ...r, tries }; await bkaPut(env, 'bkalert_meta', 'relay', meta.relay); return 'retry'; }
    state = 'gave up';
  }
  meta.relay = { at: r.at, done: true, via: state, checked: now };
  await bkaPut(env, 'bkalert_meta', 'relay', meta.relay);
  return state;
}
// Has anyone called this person since `since`? -> { via, at } or null.
async function bkaCalled(env, contactId, since) {
  const row = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'touches' AND id = ?").bind(contactId).first().catch(() => null);
  if (row) {
    try {
      const hit = (JSON.parse(row.data).log || []).find(x => (Date.parse(x.at) || 0) >= since);
      if (hit) return { via: 'desk log', at: hit.at };
    } catch { /* a bad row is not a call */ }
  }
  const convs = await ghl(env, `/conversations/search?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, contactId, limit: '5' })}`, '2021-04-15');
  const conv = (convs.conversations || [])[0];
  if (conv && conv.id) {
    const m = await ghl(env, `/conversations/${enc(conv.id)}/messages?limit=100`, '2021-04-15');
    const box = (m && m.messages) || {};
    const msgs = Array.isArray(box) ? box : (box.messages || []);
    for (const msg of msgs) {
      const at = Date.parse(msg.dateAdded || '') || 0;
      if (at < since || String(msg.messageType || msg.type || '').toUpperCase().indexOf('CALL') === -1) continue;
      const dir = String(msg.direction || '').toLowerCase();
      if (dir === 'outbound') return { via: 'HighLevel call', at: msg.dateAdded };
      if (dir === 'inbound' && callFacts(msg).missed === false) return { via: 'they called in', at: msg.dateAdded };
    }
  }
  const notes = await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28').catch(() => ({ notes: [] }));
  for (const n of notes.notes || []) {
    if ((Date.parse(n.dateAdded || '') || 0) >= since && /^\s*Call logged from /i.test(stripHtml(String(n.body || '')))) return { via: 'desk call note', at: n.dateAdded };
  }
  return null;
}
// A follow-up booking (the closer's second call) is not a new booking for the setter to call.
async function bkaIsFollowUp(env, a, contact) {
  if (FOLLOWUP_TITLE.test(String(a.title || ''))) return true;
  if ((contact.tags || []).some(t => String(t).toLowerCase() === HELD_TAG)) return true;
  const r = await ghl(env, `/contacts/${enc(a.contactId)}/appointments`, '2021-07-28').catch(() => null);
  const evs = (r && (r.events || r.appointments)) || [];
  return evs.some(e => e.id !== a.id && !e.deleted && String(e.appointmentStatus || e.status || '').toLowerCase() === 'showed');
}

async function bookingAlertsSweep(env, opts = {}) {
  const out = { ran: false, mode: bkaMode(env), bookings: 0, fresh: 0, waiting: 0, called: 0, alerts: 0, textAlerts: 0, held: 0, skipped: 0, errors: 0 };
  if (out.mode === 'off' || !env.DB || !env.GHL_TOKEN || !env.GHL_LOCATION_ID) return { ...out, off: true };
  const now = opts.now || Date.now();
  await tfbTable(env);
  const meta = {};
  const metaRows = await env.DB.prepare("SELECT id, data FROM docs WHERE coll = 'bkalert_meta'").all().catch(() => ({ results: [] }));
  for (const r of metaRows.results || []) { try { meta[r.id] = JSON.parse(r.data); } catch { /* skip */ } }
  const mode = out.mode = bkaMode(env, meta);
  if (mode === 'off') return { ...out, off: true };
  const live = mode === 'on';
  if (!opts.force && meta.last && now - Number(meta.last.at || 0) < BKA_EVERY_MS) return { ...out, throttled: true };
  await bkaPut(env, 'bkalert_meta', 'last', { at: now });
  out.ran = true;
  const minutes = Math.max(5, Math.min(600, Number(env.ALERT_NO_CALL_MIN) || 60));
  const daysOff = new Set(String(env.ALERT_DAYS_OFF || BKA_DAYS_OFF_DEFAULT).split(',').map(s => s.trim()).filter(Boolean));
  const notes = [];
  const outbox = []; // this run's alerts; they go to Slack as one post at the end
  // look for the Slack contact (a read; it is only made when the first alert is sent)
  if (!(meta.dest && meta.dest.contactId)) await bkaDest(env, meta, false).catch(e => { notes.push('dest: ' + String(e.message || e).slice(0, 120)); });
  if (!(meta.fields && meta.fields.body)) await bkaFields(env, meta).catch(e => { notes.push('fields: ' + String(e.message || e).slice(0, 120)); });

  // did the last alert's relay run? (v3.12.1)
  const relayState = await bkaRelayCheck(env, meta, now, notes);
  if (relayState) out.relay = relayState;

  // a test post, asked for by a row in D1 (never by the caller)
  if (meta.test && meta.test.want) {
    await env.DB.prepare("DELETE FROM docs WHERE coll = 'bkalert_meta' AND id = 'test'").run();
    try {
      const id = await bkaSend(env, meta, 'TEST ALERT, please ignore', `TEST ALERT, please ignore. This is a test of the two new booking alerts (a confirmation text that fails, and a new booking nobody has called in ${minutes} minutes). No prospect was contacted. Sent ${bkaWhen(now)}.`);
      out.test = 'sent'; notes.push('test sent ' + id);
    } catch (e) { out.test = 'failed'; out.errors++; notes.push('test failed: ' + String(e.message || e).slice(0, 160)); }
  }

  const ids = (env.CALENDAR_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const cals = await Promise.all(ids.map(id => events(env, id, now - 60 * 60000, now + 16 * DAY)));
  const appts = cals.flat().filter(a => a && a.id && a.contactId && bkaLive(a) && !isNaN(Date.parse(a.startTime)));
  out.bookings = appts.length;
  const recs = new Map();
  const recRows = await env.DB.prepare("SELECT id, data FROM docs WHERE coll = 'bkalert' AND updated_at >= ?").bind(new Date(now - 12 * DAY).toISOString()).all();
  for (const r of recRows.results || []) { try { recs.set(r.id, JSON.parse(r.data)); } catch { /* skip */ } }

  // ---- 1a. new bookings: start their clock ----
  let fresh = 0;
  for (const a of appts) {
    const key = 'call:' + a.id;
    const start = Date.parse(a.startTime), booked = Date.parse(a.dateAdded || a.createdAt || '') || 0;
    if (recs.has(key) || !booked || start <= now || now - booked > BKA_LOOKBACK_MS) continue;
    if (fresh >= BKA_MAX_NEW) { out.held++; continue; }
    fresh++;
    try {
      const rec = { contactId: a.contactId, apptId: a.id, bookedAt: new Date(booked).toISOString(), startAt: new Date(start).toISOString(), state: 'pending' };
      if (FOLLOWUP_TITLE.test(String(a.title || ''))) { rec.state = 'skipped'; rec.why = 'follow-up booking'; }
      else {
        const c = await ghl(env, `/contacts/${enc(a.contactId)}`, '2021-07-28').then(r => r.contact || r);
        rec.tz = bkaTz(c.timezone || BKA_ET);
        const due = bkaDueAt(booked, rec.tz, minutes, daysOff);
        if (!due) { rec.state = 'skipped'; rec.why = 'no open hours found'; }
        else { rec.dueAt = new Date(due).toISOString(); if (due >= start) { rec.state = 'skipped'; rec.why = 'the call starts before the clock runs out'; } }
      }
      await bkaPut(env, 'bkalert', key, rec);
      recs.set(key, rec);
      out.fresh++;
      if (rec.state === 'skipped') out.skipped++;
    } catch (e) { out.errors++; notes.push('new: ' + String(e.message || e).slice(0, 120)); }
  }

  // ---- 1b. bookings whose clock has run out ----
  const dueList = [...recs.entries()].filter(([k, r]) => k.indexOf('call:') === 0 && r.state === 'pending' && r.dueAt && Date.parse(r.dueAt) <= now)
    .sort((p, q) => String(p[1].dueAt).localeCompare(String(q[1].dueAt)));
  out.waiting = [...recs.entries()].filter(([k, r]) => k.indexOf('call:') === 0 && r.state === 'pending').length - dueList.length;
  let did = 0;
  for (const [key, rec] of dueList) {
    if (did >= BKA_MAX_DUE) { out.held++; continue; }
    did++;
    try {
      const a = appts.find(x => x.id === rec.apptId);
      if (!a || Date.parse(a.startTime) <= now) { rec.state = 'gone'; rec.why = a ? 'the call has started' : 'cancelled or moved off the calendar'; }
      else {
        const hit = await bkaCalled(env, rec.contactId, Date.parse(rec.bookedAt) - BKA_CALL_BEFORE_MS);
        if (hit) { rec.state = 'called'; rec.via = hit.via; rec.calledAt = hit.at; out.called++; }
        else {
          const c = await ghl(env, `/contacts/${enc(rec.contactId)}`, '2021-07-28').then(r => r.contact || r);
          if (await bkaIsFollowUp(env, a, c)) { rec.state = 'skipped'; rec.why = 'follow-up booking'; }
          else {
            const name = bkaName(c), phone = bkaPhone(c.phone);
            const subject = `NO CALL IN ${minutes} MIN: ${name}${phone ? ' ' + phone : ''}`;
            const text = `${name} booked a call for ${bkaWhen(Date.parse(a.startTime))} and nobody has called them yet. They booked ${bkaWhen(Date.parse(rec.bookedAt))}, and ${minutes} minutes of shift time have passed. Call them now, then log the call on the Setter Desk.${phone ? ' Phone: ' + phone : ' No phone number is on their contact.'}`;
            if (live) outbox.push({ key, rec, subject, text, short: name, call: true });
            else { rec.state = 'dry'; rec.alertedAt = new Date(now).toISOString(); out.alerts++; }
          }
        }
      }
      if (rec.state === 'skipped' || rec.state === 'gone') out.skipped++;
      if (rec.state !== 'pending') await bkaPut(env, 'bkalert', key, rec);
    } catch (e) {
      out.errors++; notes.push('due: ' + String(e.message || e).slice(0, 120));
      rec.tries = Number(rec.tries || 0) + 1;
      if (rec.tries >= BKA_MAX_TRIES) { rec.state = 'error'; rec.why = String(e.message || e).slice(0, 160); }
      await bkaPut(env, 'bkalert', key, rec).catch(() => null);
    }
  }

  // ---- 2. automatic texts that failed, to people with a call booked ----
  try {
    const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, startDate: new Date(now - BKA_TEXT_MAX_AGE_MS).toISOString(), endDate: new Date(now + 60000).toISOString(), limit: '500', sortOrder: 'asc' });
    const ex = await ghl(env, `/conversations/messages/export?${q}`, '2021-04-15');
    const msgs = (ex.messages || []).filter(tfbIsText);
    const bad = m => /fail|undeliver/i.test(String(m.status || ''));
    let failed = msgs.filter(m => String(m.direction) === 'outbound' && bad(m) && String(m.source || '') !== 'app' && !recs.has('txt:' + m.id));
    if (failed.length) {
      const fb = new Map(), ours = new Set();
      const fbRows = await env.DB.prepare("SELECT id, data FROM docs WHERE coll = 'textfb' AND updated_at >= ?").bind(new Date(now - 4 * BKA_TEXT_MAX_AGE_MS).toISOString()).all().catch(() => ({ results: [] }));
      for (const r of fbRows.results || []) { try { const d = JSON.parse(r.data); fb.set(r.id, d); if (d.smsId) ours.add(d.smsId); } catch { /* skip */ } }
      failed = failed.filter(m => !ours.has(m.id)); // our own SMS backups are reported with the text they stood in for
      let sent = 0;
      for (const m of failed) {
        const key = 'txt:' + m.id;
        const at = Date.parse(m.dateAdded) || now, age = now - at;
        if (age < BKA_TEXT_MIN_AGE_MS) { out.held++; continue; }
        // their next live call: one that is still ahead, or began in the last 15 minutes
        const a = appts.filter(x => x.contactId === m.contactId && Date.parse(x.startTime) > now - 15 * 60000).sort((p, q2) => Date.parse(p.startTime) - Date.parse(q2.startTime))[0];
        if (!a) { await bkaPut(env, 'bkalert', key, { contactId: m.contactId, failedAt: m.dateAdded, state: 'skipped', why: 'no upcoming call' }); out.skipped++; continue; }
        const d = fb.get(m.id);
        const sms = d && d.smsId ? msgs.find(x => x.id === d.smsId) : null;
        if ((!d || d.state === 'sending') && age < BKA_TEXT_WAIT_MS) { out.held++; continue; }
        if (sent >= BKA_MAX_TEXT) { out.held++; continue; }
        sent++;
        let backup = '', act = '';
        if (d && d.state === 'sent' && sms && bad(sms)) { backup = 'The SMS backup with the same words failed too, so they have not had this text.'; act = 'Call or text them so they know about their call.'; }
        else if (d && d.state === 'sent') backup = `The same words went out by SMS from ${bkaPhone(env.SMS_FROM_NUMBER || TFB_FROM_DEFAULT)}${sms ? ' at ' + bkaClock(Date.parse(sms.dateAdded) || now) : ''}.`;
        else if (d && d.state === 'skipped' && /later text/i.test(String(d.why || ''))) backup = 'No SMS backup went out, because a later text did reach them.';
        else if (d && d.state === 'skipped') { backup = `No SMS backup went out (${clip(String(d.why || 'skipped'), 80)}), so they have not had this text.`; act = 'Call or text them so they know about their call.'; }
        else if (d && d.state === 'error') { backup = 'The SMS backup could not be sent, so they have not had this text.'; act = 'Call or text them so they know about their call.'; }
        else { backup = 'The SMS backup has not picked it up, so they may not have had this text.'; act = 'Call or text them so they know about their call.'; }
        const booked = Date.parse(a.dateAdded || a.createdAt || '') || 0;
        const isConfirm = booked && at >= booked - 60000 && at - booked <= BKA_CONFIRM_WINDOW_MS;
        const rec = { contactId: m.contactId, apptId: a.id, failedAt: m.dateAdded, kind: isConfirm ? 'confirmation' : 'text', backup: d ? d.state : 'none', smsFailed: !!(sms && bad(sms)) };
        try {
          const c = await ghl(env, `/contacts/${enc(m.contactId)}`, '2021-07-28').then(r => r.contact || r);
          const name = bkaName(c), phone = bkaPhone(c.phone);
          const subject = `${isConfirm ? 'CONFIRMATION TEXT FAILED' : 'TEXT TO BOOKED LEAD FAILED'}: ${name}${phone ? ' ' + phone : ''}`;
          const words = clip(stripHtml(String(m.body || '')), 90);
          const text = `${isConfirm ? 'The booking confirmation text' : 'An automatic text'} to ${name} did not deliver at ${bkaClock(at)}. ${backup}${act ? ' ' + act : ''} Their call is ${bkaWhen(Date.parse(a.startTime))}.${words ? ' The text began: "' + words + '"' : ''}${phone ? ' Phone: ' + phone : ''}`;
          if (live) outbox.push({ key, rec, subject, text, short: name, call: false });
          else { rec.state = 'dry'; rec.alertedAt = new Date(now).toISOString(); await bkaPut(env, 'bkalert', key, rec); out.textAlerts++; }
        } catch (e) { out.errors++; notes.push('text: ' + String(e.message || e).slice(0, 120)); }
      }
    }
  } catch (e) { out.errors++; notes.push('texts: ' + String(e.message || e).slice(0, 120)); }

  // ---- send this run's alerts as one post ----
  if (outbox.length) {
    const one = outbox.length === 1;
    const subject = one ? outbox[0].subject : `${outbox.length} BOOKING ALERTS: ${outbox.map(o => o.short).join(', ')}`;
    const text = one ? outbox[0].text : outbox.map((o, i) => `${i + 1}) ${o.subject}. ${o.text}`).join('   ');
    try {
      const id = await bkaSend(env, meta, subject, text);
      for (const o of outbox) {
        o.rec.state = 'alerted'; o.rec.emailId = id; o.rec.alertedAt = new Date(now).toISOString();
        await bkaPut(env, 'bkalert', o.key, o.rec);
        if (o.call) out.alerts++; else out.textAlerts++;
      }
    } catch (e) {
      const busy = e instanceof BkaBusy;
      if (busy) out.held += outbox.length; else { out.errors++; notes.push('send: ' + String(e.message || e).slice(0, 120)); }
      for (const o of outbox) {
        if (!o.call || busy) continue; // a failed text is picked up again on the next run; a busy relay costs no try
        o.rec.tries = Number(o.rec.tries || 0) + 1;
        if (o.rec.tries >= BKA_MAX_TRIES) { o.rec.state = 'error'; o.rec.why = String(e.message || e).slice(0, 160); }
        await bkaPut(env, 'bkalert', o.key, o.rec).catch(() => null);
      }
    }
  }

  await bkaPut(env, 'bkalert_meta', 'run', { ...out, at: new Date(now).toISOString(), dest: !!(meta.dest && meta.dest.contactId), fields: !!(meta.fields && meta.fields.body), notes: notes.slice(0, 6) });
  return out;
}
// GET /voice/booking-alerts: runs the two checks (at most once every 4 minutes). Answers counts only.
async function bookingAlertsRoute(request, env, url) {
  let r;
  try { r = await bookingAlertsSweep(env); }
  catch (e) {
    r = { ran: true, mode: bkaMode(env), failed: true };
    if (env.DB) await bkaPut(env, 'bkalert_meta', 'run', { failed: true, at: new Date().toISOString(), notes: [String(e.message || e).slice(0, 200)] }).catch(() => null);
  }
  // v3.13.0: the same timer keeps the call type tags current (callLabelSweep below). Its own switch, its own throttle;
  // a failure there never touches the alerts' answer.
  try { await callLabelSweep(env); }
  catch (e) { if (env.DB) await bkaPut(env, 'calllabel_meta', 'run', { failed: true, at: new Date().toISOString(), notes: [String(e.message || e).slice(0, 200)] }, 'call-labels').catch(() => null); }
  return json({ ran: !!r.ran, mode: r.mode, off: !!r.off, throttled: !!r.throttled, failed: !!r.failed, bookings: r.bookings || 0, fresh: r.fresh || 0, waiting: r.waiting || 0, called: r.called || 0, alerts: r.alerts || 0, textAlerts: r.textAlerts || 0, held: r.held || 0, skipped: r.skipped || 0, errors: r.errors || 0 });
}

// ---------- call type: first call, follow-up, rebooked after a no-show, rescheduled ----------
// Errol, Dec 24, 2026: "We need to be able to look at closer or GHL and see it's a follow up so it's tagged properly
// and provides needed context when troubleshooting." (Outda Blu's second call read as a first call.)
// Worked out from the person's own bookings in HighLevel, never from tags: a follow-up is normally booked during the
// first call, before that call is marked Showed, so the tag first-call-held is not on the contact yet at that moment.
//   followup     an earlier call was marked Showed (or the booking's title says follow-up)
//   noshow       no earlier call was held, and at least one earlier call was marked No-show
//   unmarked     no earlier call was held or missed, and an earlier call's time has passed with no mark on it
//                (nobody can tell yet whether this is a follow-up or a rebook; marking that call settles it)
//   rescheduled  an earlier booking was cancelled before it happened, or this booking was moved to a new time
//   first        none of the above
// THE SAME BLOCK is in closing-desk/_worker.js and setter-desk/_worker.js. Change both together.
const CK_LABEL = { first: 'First call', followup: 'Follow-up', noshow: 'Rebooked after no-show', unmarked: 'Booked again, earlier call not marked', rescheduled: 'Rescheduled' };
const CK_STATUS = { showed: 'showed', noshow: 'no-show', cancelled: 'cancelled', invalid: 'cancelled' };
const CK_TITLE = /follow[\s-]*up/i;
const CK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CK_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function ckSt(e) { return String((e && (e.appointmentStatus || e.appoinmentStatus || e.status)) || '').toLowerCase(); }
// HighLevel's list of one contact's appointments gives times as text in the account's own zone with no offset
// ("2026-12-21 12:00:00", Eastern). ckText puts any time in that form, so both kinds compare and print the same way.
function ckText(t, tz) {
  const s = String(t === undefined || t === null ? '' : t);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) return s.slice(0, 16);
  const d = new Date(typeof t === 'number' ? t : s);
  if (!s || isNaN(d)) return '';
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function ckWhen(text, withTime, thisYear) { // "2026-12-21 12:00" -> "Mon, Dec 21" or "Mon, Dec 21, 12:00 PM ET"
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/.exec(String(text || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  let out = CK_DAYS[d.getUTCDay()] + ', ' + CK_MONTHS[+m[2] - 1] + ' ' + (+m[3]) + (thisYear && String(thisYear) !== m[1] ? ', ' + m[1] : '');
  if (withTime && m[4] !== undefined) { const h = +m[4]; out += ', ' + ((h % 12) || 12) + ':' + m[5] + ' ' + (h >= 12 ? 'PM' : 'AM') + ' ET'; }
  return out;
}
// me: the booking in question ({ id, startTime, title }). events: every appointment of the same contact.
// opts: nowText (now, in ckText form), movedAt (this booking's rescheduledAt from the calendar list), tz.
function callKind(me, events, opts = {}) {
  const tz = opts.tz || 'America/New_York';
  const now = opts.nowText || ckText(Date.now(), tz);
  const yr = now.slice(0, 4);
  const list = Array.isArray(events) ? events.filter(Boolean) : [];
  const mine = list.find(e => e.id === me.id);
  const myStart = ckText((mine && mine.startTime) || me.startTime, tz);
  const title = String(me.title || (mine && mine.title) || '');
  const earlier = list.filter(e => e.id !== me.id && !e.deleted)
    .map(e => ({ id: e.id, at: ckText(e.startTime, tz), st: ckSt(e), title: String(e.title || '').slice(0, 100) }))
    .filter(e => e.at && myStart && e.at < myStart)
    .sort((a, b) => a.at.localeCompare(b.at));
  const held = earlier.filter(e => e.st === 'showed');
  const missed = earlier.filter(e => e.st === 'noshow');
  const dropped = earlier.filter(e => e.st === 'cancelled' || e.st === 'invalid');
  const open = earlier.filter(e => !CK_STATUS[e.st]);
  const unmarked = open.filter(e => e.at <= now); // its time has come and nobody marked it
  const ahead = open.filter(e => e.at > now);     // another booking that is still to come, before this one
  const moved = opts.movedAt ? ckText(opts.movedAt, tz) : '';
  const last = a => a[a.length - 1];
  const w = (t, time) => ckWhen(t, time, yr);
  let key = 'first', line = '';
  if (held.length) {
    key = 'followup';
    line = 'Call ' + (held.length + 1) + '. ' + (held.length === 1 ? 'First call held ' : 'Last call held ') + w(last(held).at) + '.';
    const after = earlier.filter(e => e.at > last(held).at && e.st === 'noshow');
    if (after.length) line += ' Missed a follow-up on ' + w(last(after).at) + ' since then.';
  } else if (CK_TITLE.test(title)) {
    key = 'followup';
    line = 'Booked as a follow-up. No earlier held call is on this contact in HighLevel.';
  } else if (missed.length) {
    key = 'noshow';
    line = (missed.length === 1 ? 'Missed an earlier call on ' : 'Missed ' + missed.length + ' earlier calls, the last on ') + w(last(missed).at) + '. No call held yet.';
  } else if (unmarked.length) {
    key = 'unmarked';
    line = 'The earlier call on ' + w(last(unmarked).at) + ' has no outcome marked in HighLevel, so this is either a follow-up or a rebook. Marking that call settles it.';
  } else if (dropped.length) {
    key = 'rescheduled';
    line = 'The earlier booking for ' + w(last(dropped).at) + ' was cancelled before it happened. No call held yet.';
  } else if (moved) {
    key = 'rescheduled';
    line = 'This booking was moved to a new time on ' + w(moved) + '. No call held yet.';
  }
  if (moved && key !== 'first' && !(key === 'rescheduled' && !dropped.length)) line += ' This booking was also moved to a new time on ' + w(moved) + '.';
  if (ahead.length) line += (line ? ' ' : '') + 'They also have a booking on ' + w(ahead[0].at, true) + '.';
  return {
    key, label: CK_LABEL[key], line, start: myStart, moved, held: held.length, missed: missed.length, unmarkedAt: unmarked.length ? last(unmarked).at : '',
    earlier: earlier.map(e => ({ at: e.at, when: w(e.at, true), status: e.st || 'open', statusLabel: CK_STATUS[e.st] || (e.at <= now ? 'not marked' : 'still to come'), title: e.title })),
  };
}

// ---------- v3.13.0: call type tag and note in HighLevel (callLabelSweep) ----------
// Errol, Dec 24, 2026: "You said Outda booked again. We need to be able to look at closer or GHL and see it's a follow
// up so it's tagged properly and provides needed context when troubleshooting."
// Every upcoming live booking on the consultation calendars (CALENDAR_IDS, next 60 days) gets its kind worked out from
// that person's own bookings (callKind above). Anything but a plain first call is written on the contact in HighLevel:
//   - one tag: "call type: follow-up", "call type: rebooked after no-show", "call type: rescheduled" or
//     "call type: booked again (earlier call unmarked)". A contact carries at most one of the four: the kind of their
//     newest upcoming booking. After that call the tag stays as the record of what that booking was.
//   - one note per booking: the kind, this booking's time, each earlier booking with how it ended, and the last
//     outcome the Closing Desk wrote. The same note is rewritten when the kind changes, never a second one.
// It runs on the 5-minute timer, right after the booking alerts (bookingAlertsRoute), and from GET /voice/call-labels
// (counts only, never names; ?dry=1 works everything out and writes nothing to HighLevel). A booking is looked at when
// it is new, when it moved, every run while an earlier call is still unmarked, and otherwise every 6 hours, so a
// follow-up booked during the first call turns from "earlier call unmarked" into "follow-up" within minutes of the
// first call being marked Showed. A booking made while the earlier call started under 3 hours ago is left unwritten
// until that call is marked or the 3 hours pass (the call may still be going on).
// It texts, emails and calls nobody. It changes no workflow. The tags are new names that no workflow listens for.
// Per run: at most 12 history reads and 3 contacts written, so it stays inside the subrequest limit beside the alerts.
// Settings: CALL_LABELS = on / off (missing = go by the D1 switch calllabel_meta/mode {"mode":"off"}; no switch = on).
// D1: calllabel_meta/state (one row: every upcoming booking's kind, tag and note id), calllabel_meta/run (last run's
// counts), calllabel_meta/dry (last practice run's plan). Stop it: CALL_LABELS=off, or the D1 switch.
const CL_EVERY_MS = 4 * 60 * 1000, CL_DRY_EVERY_MS = 60 * 1000, CL_AHEAD_MS = 60 * DAY, CL_RECHECK_MS = 6 * 60 * 60 * 1000, CL_HOLD_MS = 3 * 60 * 60 * 1000;
const CL_MAX_READS = 12, CL_MAX_WRITES = 3;
const CL_TAGS = { followup: 'call type: follow-up', noshow: 'call type: rebooked after no-show', unmarked: 'call type: booked again (earlier call unmarked)', rescheduled: 'call type: rescheduled' };
const CL_ALL_TAGS = Object.values(CL_TAGS);
async function clGet(env, id) {
  const r = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('calllabel_meta', id).first();
  try { return r ? JSON.parse(r.data) : null; } catch { return null; }
}
function clMode(env, sw) {
  const v = String(env.CALL_LABELS || '').trim().toLowerCase();
  if (v === 'on' || v === 'off') return v;
  return sw && String(sw.mode || '').toLowerCase() === 'off' ? 'off' : 'on';
}
function clNote(ev, kind, tag, outcome, nowText) {
  const yr = String(nowText || '').slice(0, 4);
  const lines = ['Call type: ' + String(kind.label || '').toUpperCase()];
  const booked = ev.dateAdded ? ckWhen(ckText(ev.dateAdded), true, yr) : '';
  lines.push('This booking: ' + ckWhen(kind.start, true, yr) + (booked ? ' (booked ' + booked + ')' : '') + '.');
  if (kind.line) lines.push(kind.line);
  if (kind.earlier.length) {
    lines.push('Earlier bookings:');
    for (const e of kind.earlier) lines.push('- ' + e.when + ': ' + e.statusLabel + (CK_TITLE.test(e.title || '') ? ' (follow-up call)' : /strategy/i.test(e.title || '') ? ' (strategy session)' : ''));
  }
  if (outcome) lines.push('Last outcome written by the Closing Desk: ' + outcome + '.');
  lines.push(tag ? 'Tag on this contact: ' + tag + '.' : 'No call type tag: this now reads as a first call.');
  lines.push('Written by the Setter Desk from the HighLevel calendar. It rewrites itself when an earlier call is marked or this booking moves.');
  return lines.join('\n');
}
async function callLabelSweep(env, opts = {}) {
  const dry = !!opts.dry;
  const out = { ran: false, mode: 'on', dry, bookings: 0, checked: 0, written: 0, waiting: 0, held: 0, same: 0, errors: 0, kinds: { first: 0, followup: 0, noshow: 0, unmarked: 0, rescheduled: 0 } };
  if (!env.DB || !env.GHL_TOKEN || !env.GHL_LOCATION_ID) return { ...out, off: true };
  const now = opts.now || Date.now();
  const docId = dry ? 'dry' : 'state';
  const [sw, st0] = await Promise.all([clGet(env, 'mode'), clGet(env, docId)]);
  out.mode = clMode(env, sw);
  if (out.mode === 'off' && !dry) return { ...out, off: true }; // a practice run still works while it is switched off
  const lastAt = st0 && st0.at ? Date.parse(st0.at) || 0 : 0;
  if (!opts.force && lastAt && now - lastAt < (dry ? CL_DRY_EVERY_MS : CL_EVERY_MS)) return { ...out, throttled: true };
  const state = !dry && st0 && st0.appts && typeof st0.appts === 'object' ? st0 : { appts: {} };
  await bkaPut(env, 'calllabel_meta', docId, { ...(st0 || {}), appts: (st0 && st0.appts) || {}, at: new Date(now).toISOString() }, 'call-labels'); // claims the run
  out.ran = true;
  const nowText = ckText(now), holdText = ckText(now - CL_HOLD_MS);
  const notes = [], plan = [], keep = {};
  // every upcoming live booking; a calendar that cannot be read stops the run, so nothing is dropped from the record
  const ids = (env.CALENDAR_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const evs = [];
  for (const calendarId of ids) {
    const q = new URLSearchParams({ locationId: env.GHL_LOCATION_ID, calendarId, startTime: String(now), endTime: String(now + CL_AHEAD_MS) });
    const data = await ghl(env, `/calendars/events?${q}`, '2021-04-15');
    for (const ev of data.events || []) if (ev && ev.id && ev.contactId && !ev.deleted && bkaLive(ev) && (Date.parse(ev.startTime) || 0) > now) evs.push(ev);
  }
  evs.sort((a, b) => (Date.parse(a.startTime) || 0) - (Date.parse(b.startTime) || 0));
  out.bookings = evs.length;
  let reads = 0, writes = 0;
  for (const ev of evs) {
    const s = state.appts[ev.id] || null;
    const start = ckText(ev.startTime), moved = ev.rescheduledAt ? ckText(ev.rescheduledAt) : '';
    const due = !s || s.start !== start || (s.moved || '') !== moved || s.hold || s.retry || s.key === 'unmarked' || now - (s.checkedAt || 0) > CL_RECHECK_MS;
    if (!due) { keep[ev.id] = s; continue; }
    if (reads >= CL_MAX_READS) { out.waiting++; if (s) keep[ev.id] = s; continue; }
    let kind;
    try {
      reads++;
      const r = await ghl(env, `/contacts/${enc(ev.contactId)}/appointments`, '2021-07-28');
      kind = callKind({ id: ev.id, startTime: ev.startTime, title: ev.title }, (r && (r.events || r.appointments)) || [], { nowText, movedAt: ev.rescheduledAt });
    } catch (e) { out.errors++; notes.push('history ' + ev.id + ': ' + String(e.message || e).slice(0, 120)); if (s) keep[ev.id] = s; continue; }
    out.checked++; out.kinds[kind.key] = (out.kinds[kind.key] || 0) + 1;
    const sig = [kind.key, kind.start, kind.moved, kind.earlier.map(e => e.at + '=' + e.status).join(',')].join('|');
    const rec = { contactId: ev.contactId, start, moved, key: kind.key, sig, tag: (s && s.tag) || '', noteId: (s && s.noteId) || '', checkedAt: now, appliedAt: (s && s.appliedAt) || 0 };
    // the earlier call started under 3 hours ago: it may still be going on or about to be marked, so nothing is written yet
    if (kind.key === 'unmarked' && kind.unmarkedAt > holdText) {
      out.held++; plan.push({ apptId: ev.id, contactId: ev.contactId, key: kind.key, held: true });
      keep[ev.id] = { ...rec, key: (s && s.key) || '', sig: (s && s.sig) || '', hold: true };
      continue;
    }
    if (s && s.sig === sig && !s.retry) { out.same++; keep[ev.id] = { ...s, start, moved, checkedAt: now, hold: false }; continue; }
    const want = CL_TAGS[kind.key] || '';
    if (!want && !rec.tag && !rec.noteId) { keep[ev.id] = rec; continue; } // a plain first call: nothing to write
    plan.push({ apptId: ev.id, contactId: ev.contactId, key: kind.key, line: kind.line, earlier: kind.earlier.length });
    if (dry) continue;
    if (writes >= CL_MAX_WRITES) { out.waiting++; if (s) keep[ev.id] = { ...s, retry: true }; continue; } // next run
    writes++;
    try {
      const c = await ghl(env, `/contacts/${enc(ev.contactId)}`, '2021-07-28');
      const contact = c.contact || c;
      const have = (contact.tags || []).map(t => String(t).toLowerCase());
      const stale = CL_ALL_TAGS.filter(t => t !== want && have.includes(t));
      if (stale.length) await ghl(env, `/contacts/${enc(ev.contactId)}/tags`, '2021-07-28', { method: 'DELETE', body: JSON.stringify({ tags: stale }) });
      if (want && !have.includes(want)) await ghl(env, `/contacts/${enc(ev.contactId)}/tags`, '2021-07-28', { method: 'POST', body: JSON.stringify({ tags: [want] }) });
      rec.tag = want;
      let outcome = '';
      try {
        const f = fieldsOf(contact, await customFieldNames(env));
        if (f['Last Call Outcome']) outcome = clip(f['Last Call Outcome'], 120) + (f['Last Call Outcome Date'] ? ', ' + clip(f['Last Call Outcome Date'], 20) : '');
      } catch (e) { /* the note still says the rest */ }
      const body = clNote(ev, kind, want, outcome, nowText);
      let noteDone = false;
      if (rec.noteId) {
        noteDone = await ghl(env, `/contacts/${enc(ev.contactId)}/notes/${enc(rec.noteId)}`, '2021-07-28', { method: 'PUT', body: JSON.stringify({ body }) }).then(() => true, () => false);
      }
      if (!noteDone) {
        const n = await ghl(env, `/contacts/${enc(ev.contactId)}/notes`, '2021-07-28', { method: 'POST', body: JSON.stringify({ body }) });
        rec.noteId = String((n && ((n.note && n.note.id) || n.id)) || '');
      }
      rec.appliedAt = now; out.written++;
      keep[ev.id] = rec;
    } catch (e) {
      out.errors++; notes.push('write ' + ev.id + ': ' + String(e.message || e).slice(0, 120));
      keep[ev.id] = { ...rec, sig: (s && s.sig) || '', retry: true };
    }
  }
  const at = new Date(now).toISOString();
  if (dry) await bkaPut(env, 'calllabel_meta', 'dry', { at, out, plan }, 'call-labels');
  else {
    await bkaPut(env, 'calllabel_meta', 'state', { at, appts: keep }, 'call-labels');
    await bkaPut(env, 'calllabel_meta', 'run', { ...out, at, plan: plan.slice(0, 20), notes: notes.slice(0, 6) }, 'call-labels');
  }
  return out;
}
// GET /voice/call-labels: runs the call type check (at most once every 4 minutes; ?dry=1 writes nothing to HighLevel).
// Answers counts only.
async function callLabelsRoute(request, env, url) {
  const dry = url.searchParams.get('dry') === '1';
  let r;
  try { r = await callLabelSweep(env, { dry }); }
  catch (e) {
    r = { ran: true, failed: true, dry };
    if (env.DB) await bkaPut(env, 'calllabel_meta', dry ? 'dryfail' : 'run', { failed: true, at: new Date().toISOString(), notes: [String(e.message || e).slice(0, 200)] }, 'call-labels').catch(() => null);
  }
  return json({ ran: !!r.ran, mode: r.mode || '', off: !!r.off, throttled: !!r.throttled, failed: !!r.failed, dry: !!r.dry, bookings: r.bookings || 0, checked: r.checked || 0, written: r.written || 0, waiting: r.waiting || 0, held: r.held || 0, same: r.same || 0, errors: r.errors || 0, kinds: r.kinds || {} });
}

async function guardedSend(env, contactId, body, user, opts = {}) {
  const channel = String(body.channel || '');
  if (channel === 'text') return textSend(env, contactId, body, user, opts);
  if (!['imessage', 'sms', 'email'].includes(channel)) return { ok: false, blocked: ['Unknown channel.'] };
  const parts = (Array.isArray(body.parts) ? body.parts : [body.message]).map(p => String(p || '').trim()).filter(Boolean);
  const subject = String(body.subject || '').trim();
  const ctx = await sendContext(env, contactId);
  const info = evaluate(env, ctx);
  // HighLevel SMS: the first SMS to this person must end with the opt-out line.
  let appended = false;
  if (channel === 'sms' && !info.hlSmsSent && parts.length) {
    const last = parts.length - 1;
    if (parts[last].indexOf(OPT_OUT_LINE) === -1) {
      if ((parts[last] + ' ' + OPT_OUT_LINE).length <= TEXT_MAX) parts[last] = parts[last] + ' ' + OPT_OUT_LINE;
      else if (parts.length < 2) parts.push(OPT_OUT_LINE);
      else return { ok: false, blocked: ['First SMS must end with "' + OPT_OUT_LINE + '" and there is no room. Shorten it.'], info };
      appended = true;
    }
  }
  const blocked = rules(channel, info, parts, subject, opts);
  if (blocked.length) return { ok: false, blocked, info };

  const sent = [];
  if (channel === 'email') {
    const html = parts.join('\n\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
    const r = await ghl(env, '/conversations/messages', '2021-04-15', {
      method: 'POST', body: JSON.stringify({ type: 'Email', contactId, subject, html, message: parts.join('\n\n') }),
    });
    sent.push(r.messageId || r.id || '');
  } else {
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) await new Promise(res => setTimeout(res, SPLIT_GAP_MS));
      const msg = { type: 'SMS', contactId, message: parts[i] };
      if (channel === 'imessage') msg.conversationProviderId = info.providerId;
      if (channel === 'sms') msg.fromNumber = env.SMS_FROM_NUMBER || SMS_FROM_DEFAULT; // v2.15.0: always from (347) 801-0920 unless set
      const r = await ghl(env, '/conversations/messages', '2021-04-15', { method: 'POST', body: JSON.stringify(msg) });
      sent.push(r.messageId || r.id || '');
    }
  }
  return { ok: true, channel, sent, parts, appendedOptOut: appended, by: user };
}

// ---------- v1.7.9: start the recovery email follow-up ----------
// The desk never sends these emails. It adds one fixed tag; a HighLevel workflow triggered by that tag
// sends them and stops on any reply or booking. Only recovery leads, only after two unanswered calls.
async function startFollowup(env, contactId, body, user) {
  const c = await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28');
  const contact = c.contact || c;
  const tags = (contact.tags || []).map(t => String(t).toLowerCase());
  if (tags.includes(FOLLOWUP_TAG)) return { ok: true, already: true };
  const ds = contact.dndSettings || {};
  const why = [];
  if (!tags.includes(RECOVERY_TAG)) why.push('Not a recovery lead (no recovery-nov tag). The email follow-up is only for old leads.');
  if ((Number(body.calls) || 0) < 2) why.push('Log two unanswered calls first.');
  if (!contact.email) why.push('No email address on this contact.');
  if (contact.dnd || (ds.Email && ds.Email.status === 'active')) why.push('Contact is on DND for email.');
  if (tags.includes('human-conversation')) why.push('They are already talking to a person. Reply in that conversation instead.');
  if (why.length) return { ok: false, blocked: why };
  // Did someone already email this lead by hand since the follow-up system started (Nov 6, 2026)?
  // Then WF9 skips email 1: the opener tag has to be on the contact before the follow-up tag lands.
  let openerSent = tags.includes(OPENER_TAG);
  if (!openerSent) {
    const ctx = await sendContext(env, contactId).catch(() => null);
    openerSent = !!ctx && ctx.raw.some(m => msgKind(m) === 'email' &&
      String(m.direction).toLowerCase() === 'outbound' && Date.parse(m.dateAdded) >= OPENER_SINCE);
    if (openerSent) {
      await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', {
        method: 'POST', body: JSON.stringify({ tags: [OPENER_TAG] }),
      });
    }
  }
  await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', {
    method: 'POST', body: JSON.stringify({ tags: [FOLLOWUP_TAG] }),
  });
  await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', {
    method: 'POST',
    body: JSON.stringify({ body: `Setter Desk: email follow-up started by ${user} after ${Number(body.calls) || 2} unanswered calls.` }),
  }).catch(() => null);
  return { ok: true, tag: FOLLOWUP_TAG, skipsEmail1: openerSent, by: user };
}

// ---------- v1.8.3: scheduled callback ----------
// The setter agreed a time to call back. The desk hides the row until then; here a HighLevel task (due at that
// time) and a note go on the contact, so Errol and the HighLevel task list see it too. Sends nothing to the lead.
const CALLBACK_MAX_DAYS = 60;
async function scheduleCallback(env, contactId, body, user) {
  const due = Date.parse(body.dueAt || '');
  if (isNaN(due)) return { ok: false, blocked: ['Pick a date and time.'] };
  if (due < Date.now() - 5 * 60 * 1000) return { ok: false, blocked: ['That time has already passed.'] };
  if (due > Date.now() + CALLBACK_MAX_DAYS * DAY) return { ok: false, blocked: [`Pick a time within ${CALLBACK_MAX_DAYS} days.`] };
  const why = String(body.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const when = new Date(due).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
  const title = ('Setter callback' + (why ? ': ' + why : '')).slice(0, 120);
  const r = await ghl(env, `/contacts/${enc(contactId)}/tasks`, '2021-07-28', {
    method: 'POST',
    body: JSON.stringify({ title, body: `Scheduled from the Setter Desk by ${user}. Call back ${when}.${why ? '\n' + why : ''}`, dueDate: new Date(due).toISOString(), completed: false }),
  });
  const task = r.task || r;
  await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', {
    method: 'POST', body: JSON.stringify({ body: `Setter Desk: callback booked for ${when}${why ? ' — ' + why : ''}.` }),
  }).catch(() => null);
  return { ok: true, taskId: (task && task.id) || '', dueAt: new Date(due).toISOString(), by: user };
}
// ---------- v1.8.6: triage outcome ----------
// POST /api/contact/:id/triage  body {outcome: 'pass'|'notyet'|'notfit', note?}
// Adds one tag (app-v2-triage-pass / -notyet / -notfit) and a note. Sends nothing to the lead, and leaves the
// application's own nurture tags alone. The tag takes the lead out of the triage lane.
async function triageOutcome(env, contactId, body, user) {
  const outcome = String(body.outcome || '');
  const tag = TRIAGE_TAGS[outcome];
  if (!tag) return { ok: false, blocked: ['Pick Pass, Not yet or Not a fit.'] };
  const why = String(body.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', { method: 'POST', body: JSON.stringify({ tags: [tag] }) });
  await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', {
    method: 'POST', body: JSON.stringify({ body: `Setter Desk triage: ${TRIAGE_LABEL[outcome]}, by ${user}${why ? '. ' + why : ''}.` }),
  }).catch(() => null);
  return { ok: true, outcome, tag, at: new Date().toISOString(), by: user };
}
// ---------- v1.9.4: priority flag ----------
// POST /api/contact/:id/priority  body {on: true|false}
// Adds or removes the one tag setter-priority, so the setter's priority leads can be seen and filtered in
// HighLevel too. No note, no message, and no other tag is touched.
const PRIORITY_TAG = 'setter-priority';
async function setPriority(env, contactId, body, user) {
  const on = !!(body && body.on);
  await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', {
    method: on ? 'POST' : 'DELETE', body: JSON.stringify({ tags: [PRIORITY_TAG] }),
  });
  return { ok: true, on, tag: PRIORITY_TAG, at: new Date().toISOString(), by: user };
}

// ---------- v2.13.0: pause automations (a person has taken over) ----------
// POST /api/contact/:id/pause  body {on: true|false}
// Adds or removes the tag automations-paused, plus a note. The HighLevel workflow
// "Setter Desk: pause automations when Andrae takes over" fires on that tag (and when Andrae replies inside
// HighLevel) and removes the lead from the follow-up workflows (WF1, WF4, WF5, WF14, WF15, Sean new-lead calls,
// the two nurture workflows). Booking confirmations and reminders keep going. Sean (this worker) skips paused
// leads too. Resume only lifts the flag: HighLevel does not put the lead back into workflows it already left.
const PAUSE_TAG = 'automations-paused';
function isPaused(tags) { return (tags || []).some((t) => String(t).toLowerCase() === PAUSE_TAG); }
async function setPaused(env, contactId, body, user) {
  const on = !!(body && body.on);
  await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', {
    method: on ? 'POST' : 'DELETE', body: JSON.stringify({ tags: [PAUSE_TAG] }),
  });
  await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', {
    method: 'POST',
    body: JSON.stringify({ body: on ? `Setter Desk: automations paused by ${user}. A person is handling this lead.` : `Setter Desk: automations resumed by ${user}.` }),
  }).catch(() => null);
  return { ok: true, on, tag: PAUSE_TAG, at: new Date().toISOString(), by: user };
}
// Called after a manual send from the desk. Never blocks the send; returns true when the lead is paused.
async function autoPause(env, contactId, user, what) {
  try {
    const c = await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28');
    const contact = c.contact || c;
    if (isPaused(contact.tags)) return true;
    await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', { method: 'POST', body: JSON.stringify({ tags: [PAUSE_TAG] }) });
    await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', {
      method: 'POST', body: JSON.stringify({ body: `Setter Desk: automations paused because ${user} ${what}.` }),
    }).catch(() => null);
    return true;
  } catch (e) { return false; }
}

// ---------- v2.13.0: send the what-to-expect video and the booking link ----------
// POST /api/contact/:id/expect  body {channels?: ['text','email']}
// Email (if the lead has an address and isn't on email DND) and a text (iMessage in an existing Sendblue thread,
// else HighLevel SMS when switched on and consented). Every text goes through guardedSend, so the usual rules
// hold (8 AM-9 PM, STOP, DND, no link before they replied, max unanswered). Whatever is held comes back with the reason.
const EXPECT_VIDEO = 'https://expendable.thebossmaker.com/watch-s';
const BOOKING_PAGE = 'https://thebossmaker.com/book-schedule';
// Texts get the short form (a text part is 120 characters at most); email gets the name and UTM tags.
function expectVideoUrl(first, medium) {
  if (medium === 'text') return EXPECT_VIDEO + '?src=setter';
  const q = new URLSearchParams({ src: 'setter' });
  if (first) q.set('n', first);
  q.set('utm_source', medium); q.set('utm_medium', 'setter'); q.set('utm_campaign', 'what-to-expect');
  return EXPECT_VIDEO + '?' + q.toString();
}
async function sendWhatToExpect(env, contactId, body, user) {
  const want = Array.isArray(body && body.channels) && body.channels.length ? body.channels : ['text', 'email'];
  const ctx = await sendContext(env, contactId);
  const info = evaluate(env, ctx);
  const first = String(ctx.contact.firstName || '').trim().split(/\s+/)[0] || '';
  const out = { ok: false, sent: [], held: [], by: user };

  if (want.includes('email')) {
    if (!info.email) out.held.push({ channel: 'email', why: ['No email address on this contact.'] });
    else {
      const video = expectVideoUrl(first, 'email');
      const lines = [
        `${first ? 'Hi ' + first + ',' : 'Hi,'}`,
        'Before your call with our team, please watch this 6-minute video. The call builds on it.',
        video,
        'It covers how your experience becomes a paid offer, how we build the business with you, and three questions to think about before the call. Watching it first means we spend the time on your situation instead of the basics.',
        'If you haven\'t picked a time yet, you can book here:',
        BOOKING_PAGE,
        'Talk soon,\nThe Boss Maker team',
      ];
      const r = await guardedSend(env, contactId, { channel: 'email', subject: 'Watch this before your call (6 minutes)', parts: lines }, user);
      if (r.ok) out.sent.push('email'); else out.held.push({ channel: 'email', why: r.blocked || ['Not sent.'] });
    }
  }

  if (want.includes('text')) {
    const video = expectVideoUrl('', 'text');
    const parts = [`Before your call, please watch this 6-min video. The call builds on it: ${video}`, `Book a time here if you haven't yet: ${BOOKING_PAGE}`];
    let channel = '';
    if (info.sendblueThread && info.providerId) channel = 'imessage';
    else if (info.smsEnabled && info.consent) channel = 'sms';
    if (!channel) out.held.push({ channel: 'text', why: ['No iMessage thread with this lead and HighLevel SMS can\'t be used for them.'] });
    else {
      const r = await guardedSend(env, contactId, { channel, parts }, user);
      if (r.ok) out.sent.push(channel === 'imessage' ? 'iMessage' : 'SMS'); else out.held.push({ channel: channel === 'imessage' ? 'iMessage' : 'SMS', why: r.blocked || ['Not sent.'] });
    }
  }

  out.ok = out.sent.length > 0;
  if (out.ok) {
    await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', {
      method: 'POST', body: JSON.stringify({ body: `Setter Desk: what-to-expect video and booking link sent by ${user} (${out.sent.join(', ')}).` }),
    }).catch(() => null);
    out.paused = await autoPause(env, contactId, user, 'sent the what-to-expect video');
  }
  return out;
}

async function finishCallback(env, contactId, body, user) {
  const taskId = String(body.taskId || '');
  if (!/^[A-Za-z0-9]{6,40}$/.test(taskId)) return { ok: true, skipped: 'no task' };
  await ghl(env, `/contacts/${enc(contactId)}/tasks/${enc(taskId)}/completed`, '2021-07-28', {
    method: 'PUT', body: JSON.stringify({ completed: true }),
  });
  return { ok: true, by: user };
}

// ---------- v1.7.9: where each lead is in the email follow-up ----------
// WF9 adds followup-email-1 / -2 / -3 after each email and setter-email-followup-done at the end.
// A reply (tag human-conversation, or an unread inbound message) or a live booking outranks the email stage.
async function followups(env) {
  const now = Date.now();
  const ids = (env.CALENDAR_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const [list, convs, ...cals] = await Promise.all([
    searchByTag(env, FOLLOWUP_TAG),
    unreadInbound(env).catch(() => []),
    ...ids.map(calendarId => events(env, calendarId, now - DAY, now + 30 * DAY).catch(() => [])),
  ]);
  const booked = new Set();
  for (const a of cals.flat()) {
    const st = String(a.appointmentStatus || a.status || '').toLowerCase();
    if (['cancelled', 'invalid', 'noshow'].includes(st)) continue;
    if (a.contactId && Date.parse(a.startTime) >= now - DAY) booked.add(a.contactId);
  }
  const replied = new Set(convs.map(cv => cv.contactId));
  const items = list.map(c => {
    const tags = (c.tags || []).map(t => String(t).toLowerCase());
    let stage = 'start';
    if (tags.includes('followup-email-1')) stage = 'e1';
    if (tags.includes('followup-email-2')) stage = 'e2';
    if (tags.includes('followup-email-3')) stage = 'e3';
    if (tags.includes('setter-email-followup-done')) stage = 'done';
    if (tags.includes('human-conversation') || replied.has(c.id)) stage = 'replied';
    if (booked.has(c.id)) stage = 'booked';
    return {
      contactId: c.id,
      name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.contactName || '',
      phone: c.phone || '', email: c.email || '', stage,
    };
  });
  return { at: new Date(now).toISOString(), items };
}

// ---------- hand-off fields -> "Setter: ..." custom fields on the contact ----------
// Only names in this list can be written, and only these fields: the desk can't touch App: answers or anything else.
const SETTER_FIELDS = {
  'Setter: Lead Source': 'TEXT',
  'Setter: What Changed': 'TEXT',
  'Setter: Professional Situation': 'TEXT',
  'Setter: Desired Business': 'TEXT',
  'Setter: Primary Obstacle': 'TEXT',
  'Setter: Goals': 'TEXT',
  'Setter: Why Now': 'TEXT',
  'Setter: Timeline': 'TEXT',
  'Setter: Time Available': 'TEXT',
  'Setter: Decision Makers': 'TEXT',
  'Setter: DM Can Join': 'TEXT',
  'Setter: DM Support': 'TEXT',
  'Setter: Restrictions': 'LARGE_TEXT',
  'Setter: Main Objection': 'LARGE_TEXT',
  'Setter: Call Notes': 'LARGE_TEXT',
  'Setter: Next Action': 'TEXT',
  'Setter: Booking State': 'TEXT',
  'Setter: Confirmation': 'TEXT',
  'Setter: Confirmed Appointment': 'TEXT',
  'Setter: Triage': 'TEXT',
  'Setter: Price Asked': 'NUMERICAL',
};

async function saveSetterFields(env, contactId, fields) {
  const wanted = Object.keys(fields).filter(k => Object.prototype.hasOwnProperty.call(SETTER_FIELDS, k));
  if (!wanted.length) return { ok: true, saved: 0, created: [] };
  let defs = await customFieldNames(env);
  const byName = {};
  for (const id of Object.keys(defs)) byName[defs[id]] = id;
  const created = [];
  for (const name of wanted) {
    if (byName[name]) continue;
    const r = await ghl(env, `/locations/${enc(env.GHL_LOCATION_ID)}/customFields`, '2021-07-28', {
      method: 'POST',
      body: JSON.stringify({ name, dataType: SETTER_FIELDS[name], model: 'contact' }),
    });
    const f = r.customField || r;
    if (f && f.id) { byName[name] = f.id; created.push(name); }
  }
  if (created.length) fieldCache = null;
  const customFields = wanted.filter(n => byName[n]).map(n => {
    let v = fields[n];
    if (SETTER_FIELDS[n] === 'NUMERICAL') v = Number(v) || 0;
    else v = String(v == null ? '' : v).slice(0, 5000);
    return { id: byName[n], field_value: v };
  });
  await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28', {
    method: 'PUT',
    body: JSON.stringify({ customFields }),
  });
  return { ok: true, saved: customFields.length, created };
}

// ---------- helpers ----------
let fieldCache = null;
async function customFieldNames(env) {
  if (fieldCache && Date.now() - fieldCache.at < 10 * 60 * 1000) return fieldCache.map;
  const data = await ghl(env, `/locations/${enc(env.GHL_LOCATION_ID)}/customFields`, '2021-07-28');
  const map = {};
  for (const f of data.customFields || []) map[f.id] = f.name;
  fieldCache = { at: Date.now(), map };
  return map;
}

function fieldsOf(contact, defs) {
  const out = {};
  for (const f of contact.customFields || contact.customField || []) {
    const name = defs[f.id] || f.id;
    const raw = f.value !== undefined ? f.value : f.fieldValue;
    const v = Array.isArray(raw) ? raw.join(', ') : raw;
    if (v !== undefined && v !== null && String(v).trim() !== '') out[name] = String(v);
  }
  return out;
}

function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function pick(fields, words) {
  const keys = Object.keys(fields || {});
  for (const w0 of words) {
    const w = norm(w0);
    for (const k of keys) if (norm(k).indexOf(w) !== -1) return fields[k];
  }
  return '';
}

async function ghl(env, path, version, init = {}) {
  // v2.13.2: HighLevel answers 429 when the desk has just pulled the queue.
  // A 429 means the request was not processed, so wait and try again (up to 3 tries).
  let res;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await fetch(GHL + path, {
      ...init,
      headers: {
        Authorization: `Bearer ${env.GHL_TOKEN}`,
        Version: version,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
    if (res.status !== 429 || attempt === 2) break;
    const ra = Number(res.headers.get('retry-after'));
    await new Promise(r => setTimeout(r, Math.min(ra > 0 ? ra * 1000 : 1500 * (attempt + 1), 5000)));
  }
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

function enc(s) { return encodeURIComponent(s); }

// ---------- v3.7.0: call log ----------
// Errol, Dec 17 (call): a Call press on the desk writes the call onto that contact in HighLevel: who called and
// when, plus an optional one-line note ("it shouldn't be a barrier to progress if they don't want to do it").
// HighLevel's "external outbound call" record needs a conversation provider that only a marketplace app can own,
// so the desk writes a contact note instead. A later outcome or one-line note rewrites that same note.
// Internal only: nothing is sent to the prospect and the desk places no call.
const CALL_OUTCOMES = { called: '', noanswer: 'No answer', spoke: 'Spoke', voicemail: 'Left voicemail' };
async function callLog(env, body, who, desk) {
  let contactId = String(body.contactId || '').trim();
  const digits = String(body.phone || '').replace(/\D+/g, '');
  if (contactId && !/^[A-Za-z0-9]{6,40}$/.test(contactId)) { const e = new Error('Bad contact id.'); e.status = 400; throw e; }
  if (!contactId) {
    if (digits.length < 10 || digits.length > 15) return { ok: false, error: 'No HighLevel contact for this number, so the call was not logged.' };
    const number = digits.length === 10 ? '+1' + digits : '+' + digits;
    const r = await ghl(env, `/contacts/search/duplicate?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, number })}`, '2021-07-28').catch(() => null);
    contactId = (r && r.contact && r.contact.id) || '';
    if (!contactId) return { ok: false, error: 'No HighLevel contact for this number, so the call was not logged.' };
  }
  const clean = (s, n) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const at = Date.parse(body.at || '');
  const when = new Date(isNaN(at) || Math.abs(Date.now() - at) > 86400000 ? Date.now() : at)
    .toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
  const name = clean(body.name, 80), phone = clean(body.phone, 30), caller = clean(who, 60) || 'The desk';
  const outcome = Object.prototype.hasOwnProperty.call(CALL_OUTCOMES, body.outcome) ? CALL_OUTCOMES[body.outcome] : '';
  const note = clean(body.note, 300);
  const lines = [`Call logged from ${desk}: ${caller} called ${name || 'this contact'}${phone ? ' at ' + phone : ''} on ${when}.`];
  if (outcome) lines.push(`Outcome: ${outcome}.`);
  if (note) lines.push(`Note: ${note}`);
  const text = lines.join('\n');
  const noteId = String(body.noteId || '').trim();
  if (noteId) {
    if (!/^[A-Za-z0-9]{6,40}$/.test(noteId)) { const e = new Error('Bad note id.'); e.status = 400; throw e; }
    await ghl(env, `/contacts/${enc(contactId)}/notes/${enc(noteId)}`, '2021-07-28', { method: 'PUT', body: JSON.stringify({ body: text }) });
    return { ok: true, contactId, noteId, updated: true, by: caller };
  }
  const r = await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', { method: 'POST', body: JSON.stringify({ body: text }) });
  return { ok: true, contactId, noteId: (r.note && r.note.id) || r.id || '', by: caller };
}

// ==== Voice agent (Sean) booking: v2.6.0 ====
// Settings: VOICE_FN_SECRET (secret, same value as the X-Voice-Key header on Sean's Retell functions),
// VOICE_CALENDAR_ID (default: Consultation Call v2.0). GHL_TOKEN needs View/Edit Calendar Events + Edit Contacts.
const VOICE_CALENDAR_DEFAULT = 'R3zVS21uFquMEHFNPLtq';
function voiceKeyOk(request, env) {
  const want = String(env.VOICE_FN_SECRET || '');
  const got = String(request.headers.get('X-Voice-Key') || '');
  if (!want || want.length !== got.length) return false;
  let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}
// v3.5.2: read-only HighLevel relay for the Command Center (command.thebossmaker.com).
// The Command Center has no HighLevel token of its own, so its server asks this desk to make a short list of
// READS for it (never a write, never a message). Server to server only: the caller sends the shared key
// CC_RELAY_KEY in the X-CC-Key header. The key was made by a script and stored as a secret on both Pages
// projects; no person has seen it. Every call is locked to this location. One POST carries up to 20 reads.
const CC_READS = [
  ['POST', /^\/opportunities\/search$/],
  ['GET', /^\/opportunities\/pipelines$/],
  ['GET', /^\/conversations\/search$/],
  ['GET', /^\/calendars\/events$/],
  ['GET', /^\/payments\/transactions$/],
  ['POST', /^\/contacts\/search$/],
];
function ccKeyOk(request, env) {
  const want = String(env.CC_RELAY_KEY || '');
  const got = String(request.headers.get('X-CC-Key') || '');
  if (want.length < 32 || want.length !== got.length) return false;
  let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}
async function ccRead(request, env) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!ccKeyOk(request, env)) return json({ error: 'Not allowed' }, 401);
  if (!env.GHL_TOKEN || !env.GHL_LOCATION_ID) return json({ error: 'Bridge is missing GHL_TOKEN or GHL_LOCATION_ID.' }, 500);
  const b = await request.json().catch(() => ({}));
  const calls = Array.isArray(b.calls) ? b.calls.slice(0, 20) : [];
  const loc = env.GHL_LOCATION_ID;
  const one = async (c) => {
    const method = String((c && c.method) || 'GET').toUpperCase(); const path = String((c && c.path) || '');
    if (!CC_READS.some(([m, re]) => m === method && re.test(path))) return { status: 403, data: { message: 'Not a read the Command Center may make.' } };
    const u = new URL(GHL + path);
    const q = Object.assign({}, (c && c.query) || {});
    for (const k of ['locationId', 'location_id', 'altId']) if (k in q) q[k] = loc;   // this location only
    Object.entries(q).forEach(([k, v]) => u.searchParams.set(k, String(v)));
    let body = c && c.body;
    if (method === 'POST') { body = Object.assign({}, body || {}); for (const k of ['locationId', 'location_id']) if (k in body) body[k] = loc; if (!('locationId' in body) && !('location_id' in body)) body.locationId = loc; }
    else body = undefined;
    let res;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(u, { method, headers: { Authorization: `Bearer ${env.GHL_TOKEN}`, Version: String((c && c.version) || '2021-07-28'), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      if (res.status !== 429 || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
    const text = await res.text(); let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
    return { status: res.status, data };
  };
  const results = await Promise.all(calls.map((c) => one(c).catch((e) => ({ status: 502, data: { message: String((e && e.message) || e).slice(0, 200) } }))));
  return json({ results });
}
const TZ_ALIASES = { eastern: 'America/New_York', et: 'America/New_York', est: 'America/New_York', edt: 'America/New_York', central: 'America/Chicago', ct: 'America/Chicago', cst: 'America/Chicago', cdt: 'America/Chicago', mountain: 'America/Denver', mt: 'America/Denver', mst: 'America/Denver', mdt: 'America/Denver', arizona: 'America/Phoenix', pacific: 'America/Los_Angeles', pt: 'America/Los_Angeles', pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles', alaska: 'America/Anchorage', hawaii: 'Pacific/Honolulu' };
function voiceTz(t) {
  const s = String(t || '').trim();
  if (!s) return 'America/New_York';
  if (s.includes('/')) return s;
  return TZ_ALIASES[s.toLowerCase().replace(/ time$/, '')] || 'America/New_York';
}
function voiceSay(iso, tz) {
  const d = new Date(iso);
  const day = d.toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  const et = d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  return tz === 'America/New_York' ? `${day} at ${time} Eastern` : `${day} at ${time} their time (${et} Eastern)`;
}
// v2.9.3 (Errol, Dec 14): how Sean says a nearby time out loud. "today at 4 PM", "tomorrow at 10:30 AM",
// "Tuesday the 22nd at 4 PM". Andrae's test call had Sean read back "Monday, December 14 at four PM your time".
function voiceSayNear(ms, tz) {
  const ymd = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: tz });
  const time = new Date(ms).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  if (ymd(ms) === ymd(Date.now())) return `today at ${time}`;
  if (ymd(ms) === ymd(Date.now() + DAY)) return `tomorrow at ${time}`;
  const d = new Date(ms);
  const wd = d.toLocaleDateString('en-US', { timeZone: tz, weekday: 'long' });
  const dn = Number(d.toLocaleDateString('en-US', { timeZone: tz, day: 'numeric' }));
  const suf = (dn % 100 >= 11 && dn % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[dn % 10] || 'th');
  return `${wd} the ${dn}${suf} at ${time}`;
}
// v2.7.7: links (?k=) accept VOICE_LINK_KEY, a letters-and-numbers key made for URLs, or VOICE_FN_SECRET.
// Retell's function headers keep using VOICE_FN_SECRET, which may contain symbols.
function voiceQueryKeyOk(url, env) {
  const got = String(url.searchParams.get('k') || '');
  const same = (want) => {
    want = String(want || '');
    if (!want || want.length !== got.length) return false;
    let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
    return d === 0;
  };
  return same(env.VOICE_LINK_KEY) || same(env.VOICE_FN_SECRET);
}
// Sean's call log: Retell posts each finished call here (agent webhook URL .../voice/postcall?k=<key>),
// and the morning review reads the last day back from /voice/digest?k=<key>&hours=24.
// Retell signs its webhooks with the account's API key (header x-retell-signature: "v=<ms>,d=<hex hmac of body+ms>").
// Calls from Retell pass with that signature, so the webhook URLs need no key in them. ?k= still works too.
async function retellSigOk(request, env, raw) {
  const sig = request.headers.get('x-retell-signature') || '';
  if (!env.RETELL_API_KEY || !sig) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.RETELL_API_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hex = async (msg) => [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const m = sig.match(/v=(\d+),d=([0-9a-f]+)/i);
  let want, got;
  if (m) {
    if (Math.abs(Date.now() - Number(m[1])) > 5 * 60 * 1000) return false;
    want = m[2].toLowerCase(); got = await hex(raw + m[1]);
  } else { want = sig.toLowerCase(); got = await hex(raw); }
  if (want.length !== got.length) return false;
  let diff = 0; for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
async function retellAuthed(request, env, url) {
  const raw = request.method === 'POST' ? await request.text() : '';
  let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
  const ok = voiceQueryKeyOk(url, env) || (await retellSigOk(request, env, raw));
  return { ok, body };
}

async function voiceLog(request, env, url, which) {
  const auth = which === 'postcall' ? await retellAuthed(request, env, url) : { ok: voiceQueryKeyOk(url, env), body: {} };
  if (!auth.ok) return json({ error: 'Not allowed' }, 401);
  if (!env.DB) return json({ error: 'No DB binding' }, 503);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
  if (which === 'postcall') {
    if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
    const body = auth.body;
    const c = body.call || {};
    if (!c.call_id) return json({ ok: true, skipped: 'no call' });
    // v2.9.0 (Errol, Dec 14): Retell can't cancel a held 9 AM call, so when a new-lead call starts, check the
    // calendar again and hang up before Sean talks if they booked in the meantime (Jabari booked overnight and
    // still got a "you just applied" call). Reminder calls are left alone.
    const m0 = c.metadata || {};
    if (body.event === 'call_started' && c.direction === 'outbound' && m0.contact_id && ['new_lead', 'retry'].includes(m0.purpose || 'new_lead') && env.RETELL_API_KEY) {
      const bookedAt = await seanBookedAt(env, m0.contact_id, []).catch(() => '');
      if (bookedAt) {
        const st = await fetch(`https://api.retellai.com/v2/stop-call/${encodeURIComponent(c.call_id)}`, { method: 'POST', headers: { Authorization: `Bearer ${env.RETELL_API_KEY}` } }).catch(() => null);
        await env.DB.prepare('INSERT OR REPLACE INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)')
          .bind('sean_stopped', c.call_id, JSON.stringify({ contact_id: m0.contact_id, booked_at: bookedAt, held: !!m0.held, stop_status: st ? st.status : null }), new Date().toISOString(), 'retell').run().catch(() => null);
        return json({ ok: true, stopped: true, reason: 'Already booked' });
      }
    }
    const keep = (t) => String(t || '').slice(0, 40000);
    const tools = (c.transcript_with_tool_calls || []).filter((u) => u && /tool/.test(u.role || '')).map((u) => ({ role: u.role, name: u.name, content: String(u.content || u.arguments || '').slice(0, 600) }));
    const doc = {
      call_id: c.call_id, agent_id: c.agent_id, event: body.event, contact_id: (c.metadata && c.metadata.contact_id) || null, call_type: c.call_type, direction: c.direction,
      from: c.from_number || null, to: c.to_number || null,
      start: c.start_timestamp ? new Date(c.start_timestamp).toISOString() : null,
      end: c.end_timestamp ? new Date(c.end_timestamp).toISOString() : null,
      duration_s: c.start_timestamp && c.end_timestamp ? Math.round((c.end_timestamp - c.start_timestamp) / 1000) : null,
      disconnection: c.disconnection_reason || null,
      latency_p50_ms: (c.latency && c.latency.e2e && c.latency.e2e.p50) || null,
      summary: (c.call_analysis && c.call_analysis.call_summary) || null,
      successful: c.call_analysis ? c.call_analysis.call_successful : null,
      sentiment: (c.call_analysis && c.call_analysis.user_sentiment) || null,
      transcript: keep(c.transcript), tools,
      opener: (c.metadata && c.metadata.opener) || (c.retell_llm_dynamic_variables && c.retell_llm_dynamic_variables.opener) || null,
      purpose: (c.metadata && c.metadata.purpose) || 'new_lead',
      booked: tools.some((t) => /"booked"\s*:\s*true/.test(t.content)),
    };
    const now = new Date().toISOString();
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .bind('sean_calls', c.call_id, JSON.stringify(doc), now, 'retell').run();
    // v2.8.4: once Retell's analysis is in, push the result to HighLevel, the activity log and Sean's call feed.
    if (body.event === 'call_analyzed') {
      try { doc.sync = await seanSync(env, doc, c); } catch (e) { doc.sync = { error: String(e.message || e).slice(0, 300) }; }
      await env.DB.prepare('UPDATE docs SET data = ? WHERE coll = ? AND id = ?').bind(JSON.stringify(doc), 'sean_calls', c.call_id).run().catch(() => null);
    }
    // Missed call: HighLevel workflow "Sean missed call: text + retry" fires on this tag, texts them right away,
    // waits a few hours and calls /voice/dial?purpose=retry once. Only for Sean's first call to a new lead.
    const missed = ['dial_no_answer', 'dial_busy', 'voicemail_reached', 'machine_detected'].includes(String(c.disconnection_reason || ''));
    if (missed && doc.contact_id && doc.direction === 'outbound' && doc.purpose === 'new_lead' && body.event !== 'call_analyzed_retry') {
      const already = await env.DB.prepare('SELECT 1 FROM docs WHERE coll = ? AND id = ?').bind('sean_missed', doc.contact_id).first();
      if (!already) {
        await retag(env, doc.contact_id, 'sean-missed-call').catch(() => null);
        await seanMissedFollowup(env, doc.contact_id, c).catch(() => null);
        await env.DB.prepare('INSERT OR REPLACE INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)').bind('sean_missed', doc.contact_id, JSON.stringify({ call_id: c.call_id }), now, 'retell').run();
      }
    }
    return json({ ok: true });
  }
  if (which === 'digest') {
    const hours = Math.min(168, Math.max(1, Number(url.searchParams.get('hours')) || 24));
    const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    const { results } = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND updated_at >= ? ORDER BY updated_at ASC LIMIT 60').bind('sean_calls', since).all();
    const calls = (results || []).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
    return json({ since, count: calls.length, openers: await openerStats(env).catch(() => null), calls });
  }
  return json({ error: 'Unknown' }, 404);
}
// ---------- v2.8.4: every Sean call updates the whole team ----------
// When Retell finishes analysing a call (event call_analyzed), Sean's result is written once to:
//   1. HighLevel: a note on the lead ("Sean (AI caller) call ...") plus "Sean: ..." contact fields and the
//      sean-called tag. The Setter Desk profile, the Closing Desk hand-off and Command Center all read these.
//   2. The shared events table (desk "sean", type "sean.call"), the activity log every desk and Command Center read.
//   3. coll "sean_feed" in D1, which the Setter Desk "Sean's calls" panel lists (GET /api/sean).
const SEAN_FIELDS = {
  'Sean: Last Call': 'TEXT', 'Sean: Last Outcome': 'TEXT', 'Sean: Last Summary': 'LARGE_TEXT',
  'Sean: Next Step': 'TEXT', 'Sean: Call Count': 'NUMERICAL', 'Sean: Recording': 'TEXT',
};
const SEAN_MISSED = ['dial_no_answer', 'dial_busy', 'dial_failed', 'invalid_destination', 'voicemail_reached', 'machine_detected'];
function seanWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
}
function seanDur(s) { s = Number(s) || 0; return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
// One plain outcome line from what actually happened on the call (tool results and how it ended), then
// Retell's own analysis fields if the agent has them (call_outcome, next_step, ...).
function seanOutcome(doc, c) {
  const why = String(c.disconnection_reason || '');
  const tools = doc.tools || [];
  const bookedTool = tools.find((t) => /"booked"\s*:\s*true/.test(t.content));
  const custom = (c.call_analysis && c.call_analysis.custom_analysis_data) || {};
  const pickC = (...keys) => { for (const k of keys) { const v = custom[k]; if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim(); } return ''; };
  let say = '';
  if (bookedTool) { const m = bookedTool.content.match(/"say"\s*:\s*"([^"]+)"/); say = m ? m[1] : ''; }
  const test = bookedTool && /"test"\s*:\s*true/.test(bookedTool.content);
  let outcome, nextStep = pickC('next_step', 'next_steps', 'follow_up');
  if (bookedTool) { outcome = (test ? 'Booked (test call) ' : 'Booked ') + (say || '').trim(); nextStep = nextStep || 'Day-before confirm (Andre).'; }
  else if (why === 'call_transfer' || tools.some((t) => /transfer_to_andre/.test(t.name || '') && /invocation/.test(t.role || ''))) { outcome = why === 'call_transfer' ? 'Transferred live to Andre' : 'Tried to transfer to Andre (did not connect)'; }
  else if (why === 'voicemail_reached' || why === 'machine_detected') { outcome = 'Voicemail (left Sean\'s message)'; nextStep = nextStep || doc.missedNext; }
  else if (['dial_no_answer', 'dial_busy', 'dial_failed'].includes(why)) { outcome = 'No answer'; nextStep = nextStep || doc.missedNext; }
  else if (why === 'invalid_destination') { outcome = 'Bad number'; nextStep = nextStep || 'Get a working number (text or email).'; }
  else if ((doc.duration_s || 0) < 20) { outcome = 'Picked up, hung up quickly'; }
  else { outcome = pickC('call_outcome', 'outcome') || (c.call_analysis && c.call_analysis.call_successful ? 'Talked, no booking' : 'Talked, no booking'); }
  const detailKeys = [['decision_makers', 'Decision-makers'], ['timeline', 'Timeline'], ['main_objection', 'Main objection'], ['objection', 'Objection'], ['business_background', 'Background'], ['interest_level', 'Interest'], ['callback_time', 'Callback time']];
  const details = detailKeys.map(([k, label]) => (pickC(k) ? label + ': ' + pickC(k) : '')).filter(Boolean);
  return { outcome: outcome.replace(/\s+/g, ' ').trim(), nextStep, details, booked: !!bookedTool && !test, test: !!test };
}
async function seanFindContact(env, doc) {
  if (doc.contact_id) return doc.contact_id;
  const phone = doc.direction === 'inbound' ? doc.from : doc.to;
  if (!phone) return '';
  const dup = await ghl(env, `/contacts/search/duplicate?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, number: phone })}`, '2021-07-28').catch(() => ({}));
  return (dup.contact && dup.contact.id) || '';
}
async function seanSetFields(env, contactId, values) {
  const defs = await customFieldNames(env);
  const byName = {}; for (const id of Object.keys(defs)) byName[defs[id]] = id;
  let made = false;
  for (const name of Object.keys(values)) {
    if (byName[name]) continue;
    const r = await ghl(env, `/locations/${enc(env.GHL_LOCATION_ID)}/customFields`, '2021-07-28', { method: 'POST', body: JSON.stringify({ name, dataType: SEAN_FIELDS[name] || 'TEXT', model: 'contact' }) }).catch(() => null);
    const f = r && (r.customField || r); if (f && f.id) { byName[name] = f.id; made = true; }
  }
  if (made) fieldCache = null;
  const customFields = Object.keys(values).filter((n) => byName[n]).map((n) => ({ id: byName[n], field_value: SEAN_FIELDS[n] === 'NUMERICAL' ? Number(values[n]) || 0 : String(values[n] == null ? '' : values[n]).slice(0, 5000) }));
  if (customFields.length) await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28', { method: 'PUT', body: JSON.stringify({ customFields }) });
}
async function seanSync(env, doc, c) {
  const done = await env.DB.prepare('SELECT 1 FROM docs WHERE coll = ? AND id = ?').bind('sean_feed', doc.call_id).first();
  if (done) return { skipped: 'already synced' };
  if (doc.call_type === 'web_call') return { skipped: 'browser test' };
  const contactId = await seanFindContact(env, doc).catch(() => '');
  // The missed-call text and single retry only happen after Sean's first missed call to a new lead.
  const firstMiss = contactId && doc.direction === 'outbound' && doc.purpose === 'new_lead'
    && !(await env.DB.prepare('SELECT 1 FROM docs WHERE coll = ? AND id = ?').bind('sean_missed', contactId).first().catch(() => null));
  doc.missedNext = firstMiss ? 'Sean texts them now (iMessage, SMS if iMessage can\'t go) and calls once more if that lands before 7 PM their time.' : 'No more automatic tries. Andre follows up.';
  const o = seanOutcome(doc, c);
  delete doc.missedNext;
  let name = '';
  const now = new Date().toISOString();
  const when = seanWhen(doc.start || now);
  const kind = doc.purpose === 'reminder' ? 'reminder call' : doc.direction === 'inbound' ? 'call-in' : 'outbound call';
  const recording = c.recording_url || '';
  const summary = clip(doc.summary || '', 1500);
  if (contactId && env.GHL_TOKEN) {
    const ct = await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28').catch(() => ({}));
    const k = ct.contact || ct; name = [k.firstName, k.lastName].filter(Boolean).join(' ') || k.contactName || '';
    const lines = [
      `Sean (AI caller) ${kind} - ${when} - ${seanDur(doc.duration_s)}`,
      `Outcome: ${o.outcome}`,
      summary ? `Summary: ${summary}` : '',
      ...o.details,
      o.nextStep ? `Next step: ${o.nextStep}` : '',
      recording ? `Recording: ${recording}` : '',
    ].filter(Boolean);
    await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', { method: 'POST', body: JSON.stringify({ body: lines.join('\n') }) });
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM docs WHERE coll = 'sean_calls' AND json_extract(data, '$.contact_id') = ?").bind(contactId).first().catch(() => null);
    await seanSetFields(env, contactId, {
      'Sean: Last Call': `${when} (${kind}, ${seanDur(doc.duration_s)})`,
      'Sean: Last Outcome': o.outcome,
      'Sean: Last Summary': summary,
      'Sean: Next Step': o.nextStep || '',
      'Sean: Call Count': Math.max(1, Number(cnt && cnt.n) || 1),
      'Sean: Recording': recording,
    }).catch(() => null);
    await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', { method: 'POST', body: JSON.stringify({ tags: ['sean-called'] }) }).catch(() => null);
  }
  const feed = { call_id: doc.call_id, contact_id: contactId || null, name, phone: doc.direction === 'inbound' ? doc.from : doc.to, at: doc.start || now, when, kind, direction: doc.direction, purpose: doc.purpose, duration_s: doc.duration_s, outcome: o.outcome, booked: o.booked, next_step: o.nextStep || '', details: o.details, summary, recording, sentiment: doc.sentiment || '' };
  await env.DB.prepare('INSERT OR REPLACE INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)').bind('sean_feed', doc.call_id, JSON.stringify(feed), now, 'sean').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT, desk TEXT, type TEXT NOT NULL, ref TEXT, data TEXT)').run();
  await env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(now, 'sean', 'sean', o.booked ? 'sean.booked' : 'sean.call', String(contactId || doc.call_id).slice(0, 120), JSON.stringify({ name, outcome: o.outcome, next_step: o.nextStep, kind, when, duration_s: doc.duration_s, summary: clip(summary, 600), call_id: doc.call_id }).slice(0, 4000)).run();
  // v2.9.1 (Errol, Dec 14): Sean told the lead "Andre will reach out" (Elvies). Tag them, put them at the top of
  // Andre's Setter Desk queue, and HighLevel's "Sean: promised Andre" workflow posts the alert to #setter-alerts.
  // v2.9.3: a callback Sean set for Andre is already a timed task in Andre's queue, so it is not a loose promise.
  const andreCallback = (doc.tools || []).some((t) => /"by"\s*:\s*"andre"/.test(t.content || '') && /"scheduled"\s*:\s*true/.test(t.content || ''));
  const promise = andreCallback ? '' : seanPromiseLine(doc.transcript);
  if (promise && contactId) {
    await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', { method: 'POST', body: JSON.stringify({ tags: ['sean-needs-andre'] }) }).catch(() => null);
    await env.DB.prepare('INSERT OR REPLACE INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)')
      .bind('sean_promise', doc.call_id, JSON.stringify({ contact_id: contactId, call_id: doc.call_id, name, phone: feed.phone, line: promise, summary: clip(summary, 220) }), now, 'sean').run().catch(() => null);
  }
  return { ok: true, contactId, outcome: o.outcome, promise: promise || undefined };
}
// The line where Sean promised Andre (spoken "Andre", sometimes written Andrae) would follow up, or ''.
function seanPromiseLine(transcript) {
  const lines = String(transcript || '').split('\n').filter((l) => /^\s*Agent:/i.test(l));
  const re = /andr(?:e|ae|é)\b[^.?!]{0,60}\b(reach out|call you|give you a call|follow up|text you|get back to you|get in touch|be in touch|confirm)/i;
  for (const l of lines) { const m = l.match(re); if (m) return clip(l.replace(/^\s*Agent:\s*/i, ''), 160); }
  return '';
}
// Setter Desk "Sean's calls" panel: newest first, last N hours (default 72, max 336).
async function seanFeed(env, url) {
  const hours = Math.min(336, Math.max(1, Number(url.searchParams.get('hours')) || 72));
  const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const { results } = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'sean_feed' AND json_extract(data, '$.at') >= ? ORDER BY json_extract(data, '$.at') DESC LIMIT 200").bind(since).all().catch(() => ({ results: [] }));
  const calls = (results || []).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
  const t = { calls: calls.length, answered: 0, booked: 0, transferred: 0, missed: 0 };
  for (const x of calls) { if (x.booked) t.booked++; if (/Transferred live/.test(x.outcome)) t.transferred++; if (/^(No answer|Voicemail|Bad number)/.test(x.outcome)) t.missed++; else t.answered++; }
  return { since, totals: t, calls };
}

// Sean's dialer (v2.7.0): a HighLevel workflow posts a new lead here (.../voice/dial?k=<key>, body with contact_id).
// It reads the lead's application answers and past notes, checks the 9 AM - 8 PM local calling window and a
// 12-hour no-repeat rule, then asks Retell to call the lead from Sean's number with that context.
// Add &dry=1 to see what Sean would be told without calling. Needs the RETELL_API_KEY secret.
const SEAN_FROM_DEFAULT = '+13477465906';
// v2.10.0 (Errol, Dec 14): Sean's instant first calls are off. Text (WF4 iMessage) is the first touch again and
// Andre calls in his hours. SEAN_FIRST_CALLS=on turns new-lead, retry and reminder calls back on.
// SEAN_AFTERHOURS_AB_PCT (0-100, default 0 = off) is the evening/weekend A/B for when Sean v2 passes testing:
// that share of after-hours new leads gets Sean's call (plus text), the rest get text only (sticky per contact).
// Leads who text back asking to talk after hours get an upfront-AI Sean call (/voice/reply, SEAN_UPFRONT_AGENT_ID).
const SEAN_UPFRONT_AGENT_DEFAULT = 'agent_014bf98a79df9662f72449ffd0';
function seanFirstCallsOn(env) { return String(env.SEAN_FIRST_CALLS || 'off').trim().toLowerCase() === 'on'; }
function seanAbPct(env) { const n = Number(env.SEAN_AFTERHOURS_AB_PCT || 0); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0; }
function seanBucket(id) { let h = 0; for (const ch of String(id)) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0; return h % 100; }
// A text from the lead that asks us to call them (or says they're free to talk now).
function seanWantsCall(t) {
  return /\b(call me|give me a (?:call|ring)|you can call|can you call|could you call|please call|call now|ring me|phone me|let'?s talk|talk now|hop on a call|jump on a call|get on a call|now(?:'s| is) (?:good|fine|ok|okay)|free now|available now|i'?m free)\b/i.test(String(t || ''));
}
function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
// The next 9:00 AM in the lead's time zone, as epoch ms (today if it's before 9 there, else tomorrow).
function seanNextNine(tz, now = Date.now()) {
  const parts = (t) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).map((x) => [x.type, x.value]));
  const p = parts(now);
  const offset = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(now / 60000) * 60000; // local minus UTC
  let target = Date.UTC(+p.year, +p.month - 1, +p.day, 9, 0) - offset;
  if (target <= now) target += 24 * 3600 * 1000;
  const q = parts(target); if (+q.hour % 24 !== 9) target += (9 - (+q.hour % 24)) * 3600 * 1000; // DST change overnight
  return target;
}

// v2.9.0 (Errol, Dec 14): has this contact booked? Returns the earliest live appointment's start time, true for a
// booked tag with no appointment found, or '' if not booked. Live = not cancelled/invalid/no-show, from an hour ago on.
async function seanBookedAt(env, contactId, tags) {
  const ap = await ghl(env, `/contacts/${enc(contactId)}/appointments`, '2021-07-28').catch(() => ({}));
  const live = (ap.events || ap.appointments || []).filter((e) => {
    const st = String(e.appointmentStatus || e.status || '').toLowerCase().replace(/[^a-z]/g, '');
    return !['cancelled', 'invalid', 'noshow'].includes(st) && Date.parse(e.startTime) >= Date.now() - 3600 * 1000;
  }).map((e) => e.startTime).sort();
  if (live.length) return live[0];
  return (tags || []).some((t) => /booked-by-sean|sean-booked-confirm/i.test(t)) ? true : '';
}
// When the lead applied, in words Sean can say, judged from their local hour now.
function seanAppliedWhen(purpose, held, hour) {
  if (purpose === 'retry') return 'a little earlier';
  if (!held) return 'a few minutes ago';
  return hour >= 5 && hour < 9 ? 'earlier this morning' : 'last night';
}

// v2.8.8 (Errol, Dec 14): decent calling hours in the lead's own time, 9 AM-8 PM, weekends included.
function seanLocal(tz, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'long', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: p.weekday };
}
function seanDecent(tz, ms) {
  const L = seanLocal(tz, ms);
  return L.h >= 9 && L.h < 20;
}
// A wall-clock time in tz as epoch ms (two passes cover DST).
function seanAt(tz, y, mo, d, h, mi) {
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 2; i++) { const L = seanLocal(tz, guess); guess += want - Date.UTC(L.y, L.mo - 1, L.d, L.h, L.mi); }
  return guess;
}
// Next time it is hh:00 in tz, after now.
function seanNextHour(tz, hh, now = Date.now()) {
  for (let k = 0; k < 3; k++) { const L = seanLocal(tz, now + k * DAY); const t = seanAt(tz, L.y, L.mo, L.d, hh, 0); if (t > now) return t; }
  return now + DAY;
}

async function voiceDial(request, env, url) {
  if (!voiceQueryKeyOk(url, env)) return json({ error: 'Not allowed' }, 401);
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
  const contactId = String(body.contact_id || body.contactId || (body.contact && body.contact.id) || url.searchParams.get('contact_id') || '').trim();
  if (!contactId) return json({ called: false, reason: 'No contact_id in the request.' }, 400);
  const dry = url.searchParams.get('dry') === '1';
  const want = String(url.searchParams.get('purpose') || body.purpose || 'new_lead');
  const purpose = ['reminder', 'retry'].includes(want) ? want : 'new_lead';
  const c = await getContact(env, contactId);
  if (c.dnd) return json({ called: false, reason: 'Contact is on Do Not Disturb.' });
  if (!c.phone) return json({ called: false, reason: 'Contact has no phone number.' });
  if ((c.tags || []).some((t) => /not.?a.?fit|do.?not.?call|dnc/i.test(t))) return json({ called: false, reason: 'Contact is tagged not to call.' });
  if (purpose !== 'reminder' && isPaused(c.tags)) return json({ called: false, reason: 'Automations are paused for this lead: a person is handling them.' });

  // v2.10.0: first calls paused unless SEAN_FIRST_CALLS=on, except the after-hours A/B arm when it's switched on.
  let abArm = '';
  if (!seanFirstCallsOn(env)) {
    const pct = seanAbPct(env);
    if (purpose === 'new_lead' && pct > 0 && andreAvailable() === 'no') {
      abArm = seanBucket(contactId) < pct ? 'sean' : 'text';
      if (env.DB && !dry) {
        await seanTable(env);
        await env.DB.prepare('INSERT OR IGNORE INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)')
          .bind('sean_ab', contactId, JSON.stringify({ contact_id: contactId, arm: abArm, pct, at: new Date().toISOString() }), new Date().toISOString(), 'dialer').run().catch(() => null);
      }
    }
    if (abArm !== 'sean') return json({ called: false, paused: true, ab_arm: abArm || undefined, reason: 'Sean first calls are paused. Text goes first; Andre calls in his hours.' });
  }

  const tz = c.timezone || 'America/New_York';
  const hour = Number(new Date().toLocaleString('en-US', { timeZone: tz, hour: 'numeric', hour12: false })) % 24;
  const inWindow = hour >= 9 && hour < 20;
  await seanTable(env);
  const dialKey = purpose === 'new_lead' ? contactId : purpose + ':' + contactId;
  if (env.DB && !dry) {
    const prev = await env.DB.prepare('SELECT updated_at FROM docs WHERE coll = ? AND id = ?').bind('sean_dials', dialKey).first();
    if (prev && Date.now() - Date.parse(prev.updated_at) < 12 * 3600 * 1000) return json({ called: false, reason: 'Sean already made this call in the last 12 hours.' });
  }

  // v2.8.9 (Errol, Dec 14): never call a new lead who has already booked. Jean booked on the calendar the same
  // second Sean dialed her. New-lead calls wait a few seconds (people often book right after applying), then
  // skip anyone with a live appointment (not cancelled, starting from an hour ago on) or a booked tag.
  if (purpose !== 'reminder') {
    if (purpose === 'new_lead' && !dry) await new Promise((r) => setTimeout(r, 12000));
    const bookedAt = await seanBookedAt(env, contactId, c.tags);
    if (bookedAt && !dry) return json({ called: false, reason: 'Already booked' + (bookedAt === true ? '.' : ': ' + bookedAt) });
  }

  const vars = await seanVars(env, c);
  vars.call_purpose = purpose === 'retry' ? 'new_lead' : purpose;
  // v2.9.0: Retell's {{current_time}} follows system_timezone, so Sean knows the lead's local time when the call
  // actually happens (held 9 AM calls included) and can turn "call me in 15 minutes" into a real time.
  vars.system_timezone = tz;
  vars.applied_when = seanAppliedWhen(purpose, !inWindow, hour);
  if (purpose === 'reminder') {
    // Andre makes reminder calls in his hours; Sean covers only the rest (evenings, early mornings, weekends).
    if (andreAvailable() === 'yes' && !dry) return json({ called: false, reason: 'Andre handles reminder calls during his hours.' });
    const ap = await ghl(env, `/contacts/${enc(contactId)}/appointments`, '2021-07-28').catch(() => ({}));
    const next = (ap.events || ap.appointments || []).map((e) => e.startTime).filter((s) => s && Date.parse(s) > Date.now()).sort()[0];
    if (!next && !dry) return json({ called: false, reason: 'No upcoming appointment found for this contact.' });
    vars.appointment = next ? voiceSay(next, tz) : '';
  }
  const variant = await openerPick(env);
  vars.opener = variant;
  if (dry) return json({ called: false, dry: true, in_window: inWindow, local_hour: hour, timezone: tz, to: c.phone, variables: vars });
  if (!env.RETELL_API_KEY) return json({ called: false, reason: 'RETELL_API_KEY is not set on the Setter Desk.' }, 503);
  if (!inWindow) {
    // v2.8.5: a lead who applies after 8 PM or before 9 AM their time gets Sean's call at 9 AM their time
    // (Errol's rule, Dec 12). Retell holds the call and places it then. Reminder calls outside the window are skipped.
    if (purpose === 'reminder') return json({ called: false, reason: `Outside the 9 AM - 8 PM calling window (${hour}:00 in ${tz}).` });
    const at = seanNextNine(tz) + Math.floor(Math.random() * 10 * 60000); // spread across 9:00-9:10
    const res0 = await fetch('https://api.retellai.com/create-batch-call', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RETELL_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Sean 9 AM ${contactId}`, from_number: env.SEAN_FROM_NUMBER || SEAN_FROM_DEFAULT, trigger_timestamp: at, tasks: [{ to_number: c.phone, retell_llm_dynamic_variables: vars, metadata: { contact_id: contactId, opener: variant, purpose, held: true } }] }),
    });
    const out0 = await res0.json().catch(() => ({}));
    if (!res0.ok) return json({ called: false, reason: `Retell ${res0.status}: ${out0.message || out0.error_message || JSON.stringify(out0).slice(0, 200)}` }, 502);
    if (env.DB) {
      // Stamp the dial at the scheduled time so the 12-hour no-repeat rule covers the morning call too.
      await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
        .bind('sean_dials', dialKey, JSON.stringify({ batch: out0.batch_call_id || null, opener: variant, purpose, scheduled_for: new Date(at).toISOString() }), new Date(at).toISOString(), 'dialer').run();
    }
    return json({ called: false, scheduled: true, scheduled_for: new Date(at).toISOString(), local: voiceSay(new Date(at).toISOString(), tz) });
  }

  const res = await fetch('https://api.retellai.com/v2/create-phone-call', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RETELL_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from_number: env.SEAN_FROM_NUMBER || SEAN_FROM_DEFAULT, to_number: c.phone, retell_llm_dynamic_variables: vars, metadata: { contact_id: contactId, opener: variant, purpose, ab: abArm || undefined } }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) return json({ called: false, reason: `Retell ${res.status}: ${out.message || out.error_message || JSON.stringify(out).slice(0, 200)}` }, 502);
  if (env.DB) {
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .bind('sean_dials', dialKey, JSON.stringify({ call_id: out.call_id, opener: variant, purpose, at: new Date().toISOString() }), new Date().toISOString(), 'dialer').run();
  }
  return json({ called: true, call_id: out.call_id || null, opener: variant });
}

// v2.10.0 (Errol, Dec 14): a lead texts back asking to talk. HighLevel workflow "Sean: reply asks for a call"
// (trigger Customer Replied) posts here with ?k=KEY and contact_id (message body optional; else the last inbound
// text is read). Outside Andre's hours (Mon-Fri 9-6 ET) and 8 AM-9 PM their time, Sean calls right away with the
// upfront-AI agent. In Andre's hours nothing is dialed: Andre sees the reply in his queue.
async function voiceReply(request, env, url) {
  if (!voiceQueryKeyOk(url, env)) return json({ error: 'Not allowed' }, 401);
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
  const contactId = String(body.contact_id || body.contactId || (body.contact && body.contact.id) || url.searchParams.get('contact_id') || '').trim();
  if (!contactId) return json({ called: false, reason: 'No contact_id in the request.' }, 400);
  const dry = url.searchParams.get('dry') === '1';
  let text = String((body.message && (body.message.body || (typeof body.message === 'string' ? body.message : ''))) || body.body || body.text || url.searchParams.get('text') || '');
  if (!text) {
    const cv = await ghl(env, `/conversations/search?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, contactId, limit: '5' })}`, '2021-04-15').catch(() => ({ conversations: [] }));
    const conv = (cv.conversations || []).sort((a, b) => (b.lastMessageDate || 0) - (a.lastMessageDate || 0))[0];
    if (conv && String(conv.lastMessageDirection || '').toLowerCase() === 'inbound') text = String(conv.lastMessageBody || '');
  }
  if (!seanWantsCall(text)) return json({ called: false, reason: 'The reply does not ask for a call.' });
  const c = await getContact(env, contactId);
  if (c.dnd) return json({ called: false, reason: 'Contact is on Do Not Disturb.' });
  if (isPaused(c.tags)) return json({ called: false, reason: 'Automations are paused for this lead: a person is handling them.' });
  if (!c.phone) return json({ called: false, reason: 'Contact has no phone number.' });
  if ((c.tags || []).some((t) => /not.?a.?fit|do.?not.?call|dnc/i.test(t))) return json({ called: false, reason: 'Contact is tagged not to call.' });
  if (andreAvailable() === 'yes' && url.searchParams.get('force') !== '1') return json({ called: false, reason: "Andre's hours: he handles this reply." });
  const tz = c.timezone || 'America/New_York';
  const L = seanLocal(tz, Date.now());
  if (L.h < 8 || L.h >= 21) return json({ called: false, reason: `Outside 8 AM - 9 PM their time (${L.h}:00 in ${tz}). Andre follows up in the morning.` });
  await seanTable(env);
  const dialKey = 'reply:' + contactId;
  if (env.DB && !dry) {
    const prev = await env.DB.prepare('SELECT updated_at FROM docs WHERE coll = ? AND id = ?').bind('sean_dials', dialKey).first();
    if (prev && Date.now() - Date.parse(prev.updated_at) < 6 * 3600 * 1000) return json({ called: false, reason: 'Sean already called back on a reply in the last 6 hours.' });
  }
  const vars = await seanVars(env, c);
  vars.call_purpose = 'new_lead';
  vars.reason = 'texted us back asking to talk';
  vars.system_timezone = tz;
  vars.applied_when = 'recently';
  vars.opener = 'A';
  const agent = String(env.SEAN_UPFRONT_AGENT_ID || SEAN_UPFRONT_AGENT_DEFAULT).trim();
  if (dry) return json({ called: false, dry: true, agent, to: c.phone, text, variables: vars });
  if (!env.RETELL_API_KEY) return json({ called: false, reason: 'RETELL_API_KEY is not set on the Setter Desk.' }, 503);
  const res = await fetch('https://api.retellai.com/v2/create-phone-call', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RETELL_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from_number: env.SEAN_FROM_NUMBER || SEAN_FROM_DEFAULT, to_number: c.phone, override_agent_id: agent, retell_llm_dynamic_variables: vars, metadata: { contact_id: contactId, purpose: 'requested', upfront: true } }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) return json({ called: false, reason: `Retell ${res.status}: ${out.message || out.error_message || JSON.stringify(out).slice(0, 200)}` }, 502);
  if (env.DB) {
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .bind('sean_dials', dialKey, JSON.stringify({ call_id: out.call_id, purpose: 'requested', agent, at: new Date().toISOString() }), new Date().toISOString(), 'reply').run();
  }
  return json({ called: true, call_id: out.call_id || null, agent });
}

// Re-adds a tag so a HighLevel "tag added" workflow fires again for the same contact.
async function retag(env, contactId, tag) {
  await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', { method: 'DELETE', body: JSON.stringify({ tags: [tag] }) }).catch(() => null);
  await ghl(env, `/contacts/${enc(contactId)}/tags`, '2021-07-28', { method: 'POST', body: JSON.stringify({ tags: [tag] }) });
}
// Writes Sean's booked time to the contact field "Sean: Booked Time" (created if missing) for the confirmation text.
async function setBookedTime(env, contactId, text) {
  const defs = await customFieldNames(env);
  let id = Object.keys(defs).find((k) => defs[k] === 'Sean: Booked Time');
  if (!id) {
    const made = await ghl(env, `/locations/${enc(env.GHL_LOCATION_ID)}/customFields`, '2021-07-28', { method: 'POST', body: JSON.stringify({ name: 'Sean: Booked Time', dataType: 'TEXT', model: 'contact' }) });
    id = (made.customField && made.customField.id) || made.id;
    fieldCache = null;
  }
  if (id) await ghl(env, `/contacts/${enc(contactId)}`, '2021-07-28', { method: 'PUT', body: JSON.stringify({ customFields: [{ id, field_value: text }] }) });
}

// After a missed first call: text right away, then one more call about 3 hours later if that still lands
// before 7 PM in the lead's time zone (Retell places it at that time). Texts go out through HighLevel's
// guarded SMS (consent, DND, STOP and 8 AM - 9 PM checks apply).
async function seanMissedFollowup(env, contactId, call) {
  const c = await getContact(env, contactId);
  if (isPaused(c.tags)) return; // v2.13.0: a person is handling this lead
  const first = (c.name || '').split(' ')[0] || '';
  // v2.8.6: iMessage (Sendblue) first, to prompt a reply. Non-US numbers (WF11 tag) and anything iMessage can't
  // send fall back to HighLevel SMS. Same guards either way: consent window 8 AM-9 PM, STOP, DND, no link, max unanswered.
  const parts = [`${first ? 'Hey ' + first + ', it' : 'Hey, it'}'s Sean with the Boss Maker team. Just tried calling you about your application.`, 'When\'s a good time for a quick call?'];
  if (parts[0].length > TEXT_MAX) parts[0] = `Hey, it's Sean with the Boss Maker team. Just tried calling you about your application.`;
  const nonUs = (c.tags || []).some((t) => /non-us-phone/i.test(t));
  // Errol (Dec 13): Boss Maker gets fewer than 10 new leads a day, well under Sendblue's 10-new-contacts-a-day
  // limit, so Sean may start an iMessage thread with anyone (US numbers). SMS only for non-US numbers or if iMessage can't go.
  let sent = nonUs ? null : await guardedSend(env, contactId, { channel: 'imessage', parts }, 'Sean (AI)', { startThread: true }).catch(() => null);
  if (!sent || !sent.ok) sent = await guardedSend(env, contactId, { channel: 'sms', parts: [parts.join(' ').slice(0, TEXT_MAX)] }, 'Sean (AI)').catch(() => null);
  if (!env.RETELL_API_KEY || !c.phone || c.dnd) return;
  const tz = c.timezone || 'America/New_York';
  let at = Date.now() + 3 * 3600 * 1000;
  const h = Number(new Date(at).toLocaleString('en-US', { timeZone: tz, hour: 'numeric', hour12: false })) % 24;
  if (h < 9 || h >= 19 || !seanDecent(tz, at)) {
    // v2.8.8: Andre is off on weekends, so a miss on Friday evening or the weekend gets one more try from Sean
    // at about 11 AM their time the next weekend day. A weekday next morning stays with Andre.
    const next = seanNextHour(tz, 11);
    const wd = seanLocal(tz, next).wd;
    if (wd !== 'Saturday' && wd !== 'Sunday') return;
    at = next + Math.floor(Math.random() * 10 * 60000);
  }
  const vars = await seanVars(env, c);
  vars.opener = (call.metadata && call.metadata.opener) || 'A';
  await fetch('https://api.retellai.com/create-batch-call', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RETELL_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `Sean retry ${contactId}`, from_number: env.SEAN_FROM_NUMBER || SEAN_FROM_DEFAULT, trigger_timestamp: at, tasks: [{ to_number: c.phone, retell_llm_dynamic_variables: vars, metadata: { contact_id: contactId, opener: vars.opener, purpose: 'retry' } }] }),
  });
}

async function seanTable(env) {
  if (env.DB) await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
}

// Andre works Monday-Friday, 9 AM - 6 PM Eastern.
function andreAvailable(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  const h = Number(p.hour) % 24;
  return !['Sat', 'Sun'].includes(p.weekday) && h >= 9 && h < 18 ? 'yes' : 'no';
}

// Sean's last calls with this person (by contact or phone), newest first, so he can pick up where they left off.
async function seanHistory(env, contactId, phone) {
  if (!env.DB) return [];
  const digits = String(phone || '').replace(/\D/g, '').slice(-10);
  const { results } = await env.DB.prepare(
    "SELECT data FROM docs WHERE coll = 'sean_calls' AND ((? <> '' AND json_extract(data, '$.contact_id') = ?) OR (? <> '' AND (substr(replace(json_extract(data, '$.to'), '+', ''), -10) = ? OR substr(replace(json_extract(data, '$.from'), '+', ''), -10) = ?))) ORDER BY updated_at DESC LIMIT 3"
  ).bind(contactId || '', contactId || '', digits, digits, digits).all().catch(() => ({ results: [] }));
  return (results || []).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter((d) => d && d.summary && (d.duration_s || 0) >= 20);
}

async function seanVars(env, c) {
  const f = c.fields || {};
  const a = c.app || {};
  const finished = !!(a.background || a.helpType || a.startTiming || pick(f, ['problems solved']));
  const firstName = (c.name || '').split(' ')[0] || '';
  const setterNotes = [
    pick(f, ['setter professional situation']) && 'situation: ' + pick(f, ['setter professional situation']),
    pick(f, ['setter desired business']) && 'wants to build: ' + pick(f, ['setter desired business']),
    pick(f, ['setter timeline']) && 'timeline: ' + pick(f, ['setter timeline']),
    pick(f, ['setter decision makers']) && 'decides with: ' + pick(f, ['setter decision makers']),
  ].filter(Boolean).join('; ');
  const noteText = (c.notes || []).slice(0, 2).map((n) => clip(n.text, 220)).join(' | ');
  const talkedBefore = !!(setterNotes || noteText || pick(f, ['first human attempt']));
  const hist = await seanHistory(env, c.id, c.phone);
  const ago = (iso) => { const d = Math.round((Date.now() - Date.parse(iso)) / 86400000); return d <= 0 ? 'earlier today' : d === 1 ? 'yesterday' : d + ' days ago'; };
  return {
    first_name: firstName,
    reason: finished ? 'finished your application' : 'started your application',
    app_status: finished ? 'finished the application' : 'started the application but did not finish it',
    city: clip(c.city || pick(f, ['city']), 60),
    background: clip(a.background, 200),
    problems_solved: clip(pick(f, ['problems solved']), 240),
    help_type: clip(a.helpType, 120),
    start_timing: clip(a.startTiming, 80),
    decision_makers: clip(a.decisionMakers, 80),
    investment_readiness: clip(a.commitment, 120),
    prior_contact: talkedBefore ? clip(['Talked with the team before.', setterNotes, noteText].filter(Boolean).join(' '), 500) : 'none',
    last_call: hist.length ? clip(hist.map((h) => `${ago(h.start || h.end)}: ${h.summary}`).join(' | '), 700) : 'none',
    andre_available: andreAvailable(),
    call_purpose: 'new_lead',
    appointment: '',
    opener: 'A',
  };
}

// Two openers, tested automatically. 50/50 until each has 25 answered calls; then the one that books more
// gets 80% of calls (the other keeps 20% so the test keeps learning). Results show in the morning review.
async function openerStats(env) {
  if (!env.DB) return null;
  const { results } = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'sean_calls' AND updated_at >= ?").bind(new Date(Date.now() - 45 * 86400000).toISOString()).all().catch(() => ({ results: [] }));
  const s = { A: { answered: 0, booked: 0 }, B: { answered: 0, booked: 0 } };
  for (const r of results || []) {
    let d; try { d = JSON.parse(r.data); } catch { continue; }
    const v = d.opener; if (!s[v] || d.purpose === 'reminder' || (d.duration_s || 0) < 20) continue;
    // v2.8.1: a voicemail or a call nobody picked up is not an answered call, however long it ran.
    if (['voicemail_reached', 'machine_detected', 'dial_no_answer', 'dial_busy'].includes(String(d.disconnection || ''))) continue;
    s[v].answered++; if (d.booked) s[v].booked++;
  }
  for (const v of ['A', 'B']) s[v].rate = s[v].answered ? Math.round((s[v].booked / s[v].answered) * 1000) / 10 : 0;
  let leader = null;
  if (s.A.answered >= 25 && s.B.answered >= 25 && Math.abs(s.A.rate - s.B.rate) >= 5) leader = s.A.rate > s.B.rate ? 'A' : 'B';
  return { ...s, leader, split: leader ? `${leader} 80% / ${leader === 'A' ? 'B' : 'A'} 20%` : '50/50' };
}
async function openerPick(env) {
  const st = await openerStats(env).catch(() => null);
  if (st && st.leader) return Math.random() < 0.8 ? st.leader : (st.leader === 'A' ? 'B' : 'A');
  return Math.random() < 0.5 ? 'A' : 'B';
}

// Retell inbound webhook (set on Sean's phone number): when someone calls Sean's number, look them up so
// Sean knows who it is and what was said before. Returns Retell's call_inbound shape.
async function voiceInbound(request, env, url) {
  const { ok, body } = await retellAuthed(request, env, url);
  // Never block a real caller: without a valid signature, answer with no lead details (just Andre's hours).
  if (!ok) return json({ call_inbound: { dynamic_variables: { andre_available: andreAvailable(), call_purpose: 'inbound', prior_contact: 'none', last_call: 'none', app_status: 'unknown' } } });
  const inb = body.call_inbound || body;
  const from = String(inb.from_number || '').trim();
  let vars = { first_name: '', reason: 'reached out', app_status: 'unknown', prior_contact: 'none', last_call: 'none', andre_available: andreAvailable(), call_purpose: 'inbound', appointment: '', opener: 'A' };
  let contactId = '';
  try {
    if (from) {
      const dup = await ghl(env, `/contacts/search/duplicate?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, number: from })}`, '2021-07-28');
      contactId = (dup.contact && dup.contact.id) || '';
    }
    if (contactId) { vars = { ...(await seanVars(env, await getContact(env, contactId))), call_purpose: 'inbound' }; }
    else { const hist = await seanHistory(env, '', from); if (hist.length) vars.last_call = clip(hist.map((h) => h.summary).join(' | '), 700); }
  } catch (e) { /* answer anyway with what we have */ }
  return json({ call_inbound: { dynamic_variables: vars, metadata: { contact_id: contactId || null, purpose: 'inbound' } } });
}

async function voiceRoute(request, env, url) {
  const which0 = url.pathname.replace(/\/+$/, '').split('/')[2];
  if (which0 === 'postcall' || which0 === 'digest') return voiceLog(request, env, url, which0);
  if (which0 === 'dial') return voiceDial(request, env, url);
  if (which0 === 'text-fallback') return textFallbackRoute(request, env, url); // v3.2.0: SMS backup for blocked iMessages
  if (which0 === 'booking-alerts') return bookingAlertsRoute(request, env, url); // v3.11.0: Slack alerts (failed text, no call in 60 minutes)
  if (which0 === 'call-labels') return callLabelsRoute(request, env, url); // v3.13.0: call type tag and note (follow-up, no-show rebook, rescheduled)
  if (which0 === 'inbound') return voiceInbound(request, env, url);
  if (which0 === 'reply') return voiceReply(request, env, url);
  if (which0 === 'cc-read') return ccRead(request, env); // v3.5.2: read-only HighLevel relay for the Command Center
  if (which0 === 'openers') { if (!voiceQueryKeyOk(url, env)) return json({ error: 'Not allowed' }, 401); await seanTable(env); return json(await openerStats(env)); }
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!voiceKeyOk(request, env)) return json({ error: 'Not allowed' }, 401);
  if (!env.GHL_TOKEN || !env.GHL_LOCATION_ID) return json({ error: 'Bridge is missing GHL_TOKEN or GHL_LOCATION_ID.' }, 500);
  const body = await request.json().catch(() => ({}));
  const args = body.args || body || {};
  const call = body.call || {};
  const cal = String(env.VOICE_CALENDAR_ID || VOICE_CALENDAR_DEFAULT).trim();
  const tz = voiceTz(args.timezone);
  const which = url.pathname.replace(/\/+$/, '').split('/')[2];

  if (which === 'callback') {
    // v2.8.8 (Errol, Dec 14): the lead asks Sean to call back at a set time. In Andre's hours (Mon-Fri 9-6 ET) it
    // becomes a callback task for Andre; evenings and weekends Sean calls back himself, at decent hours only
    // (9 AM-8 PM their time, any day). Args: day (today, tomorrow, a weekday or YYYY-MM-DD),
    // hour (0-23, their time), minute, timezone, note.
    const meta = call.metadata || {};
    const phone = call.direction === 'inbound' ? call.from_number : call.to_number;
    if (!phone && call.call_type === 'web_call') return json({ scheduled: true, test: true, say: 'Test call, so no callback was set.' });
    let contactId = String(meta.contact_id || '');
    if (!contactId && phone) {
      const dup = await ghl(env, `/contacts/search/duplicate?${new URLSearchParams({ locationId: env.GHL_LOCATION_ID, number: phone })}`, '2021-07-28').catch(() => ({}));
      contactId = (dup.contact && dup.contact.id) || '';
    }
    if (!contactId) return json({ scheduled: false, say: 'Could not find their record. Tell them the team will text to set the time.' });
    const hr = Number(args.hour), mi = Math.max(0, Math.min(59, Number(args.minute || 0) || 0));
    if (!Number.isFinite(hr) || hr < 0 || hr > 23) return json({ scheduled: false, say: 'Ask what time works for them, then try again.' });
    const want = String(args.day || 'today').toLowerCase().trim();
    let target = null;
    for (let k = 0; k < 14 && target === null; k++) {
      const L = seanLocal(tz, Date.now() + k * DAY);
      const iso = `${L.y}-${String(L.mo).padStart(2, '0')}-${String(L.d).padStart(2, '0')}`;
      const hit = (want === 'today' && k === 0) || (want === 'tomorrow' && k === 1) || want === L.wd.toLowerCase() || want === iso;
      if (hit) { const tt = seanAt(tz, L.y, L.mo, L.d, hr, mi); if (tt > Date.now() + 5 * 60000) target = tt; }
    }
    if (target === null) return json({ scheduled: false, say: 'That time has passed or the day is unclear. Ask for a day and time in the next two weeks.' });
    if (!seanDecent(tz, target)) return json({ scheduled: false, say: 'That is outside calling hours. Offer a time between 9 AM and 8 PM their time, any day.' });
    const when = voiceSay(new Date(target).toISOString(), tz);
    const note = String(args.note || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (andreAvailable(new Date(target)) === 'yes') {
      const r = await scheduleCallback(env, contactId, { dueAt: new Date(target).toISOString(), note: 'Asked Sean for a callback' + (note ? ': ' + note : '') }, 'Sean (AI)').catch(() => ({ ok: false }));
      // v2.9.3: short, spoken, and Sean waits for their answer before any goodbye.
      return json({ scheduled: !!r.ok, by: 'andre', say: r.ok ? `Say: "Okay, Andre on the team'll give you a call ${voiceSayNear(target, tz)}." Then stop and let them answer before you say bye.` : 'Tell them the team will text to confirm the time.' });
    }
    if (!env.RETELL_API_KEY) return json({ scheduled: false, say: 'Tell them the team will text to confirm the time.' });
    const c = await getContact(env, contactId);
    if (c.dnd) return json({ scheduled: false, say: 'Tell them the team will reach out by text.' });
    const vars = await seanVars(env, c);
    vars.call_purpose = 'new_lead';
    vars.reason = 'asked us to call you back around now';
    vars.opener = meta.opener || 'A';
    const res = await fetch('https://api.retellai.com/create-batch-call', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RETELL_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Sean callback ${contactId}`, from_number: env.SEAN_FROM_NUMBER || SEAN_FROM_DEFAULT, trigger_timestamp: target, tasks: [{ to_number: c.phone || phone, retell_llm_dynamic_variables: vars, metadata: { contact_id: contactId, opener: vars.opener, purpose: 'callback' } }] }),
    });
    if (!res.ok) return json({ scheduled: false, say: 'Tell them the team will text to confirm the time.' });
    await ghl(env, `/contacts/${enc(contactId)}/notes`, '2021-07-28', { method: 'POST', body: JSON.stringify({ body: `Sean (AI): callback set for ${when}${note ? ' (' + note + ')' : ''}. Sean will make the call.` }) }).catch(() => null);
    return json({ scheduled: true, by: 'sean', say: `I'll call you ${when}.` });
  }
  if (which === 'slots') {
    // A short, natural "pulling up his calendar" pause before Sean reads the times (Errol, Dec 12).
    const pauseMs = Math.min(3000, Math.max(0, Number(env.VOICE_SLOTS_PAUSE_MS || 1500)));
    const fetchStart = Date.now();
    const start = Date.now();
    // v2.7.9: look two weeks ahead when they named a day or a time window, so "weekends" or "after 7" can still find a fit.
    const narrowed = !!(String(args.preferred_day || '').trim() || args.earliest_date || args.latest_date || (args.after_hour !== undefined && args.after_hour !== '') || (args.before_hour !== undefined && args.before_hour !== ''));
    // v2.9.2: "next week" or a date can be up to three weeks out (Francisco: "next week, before Christmas").
    const end = start + (narrowed ? 21 : 6) * DAY;
    const data = await ghl(env, `/calendars/${enc(cal)}/free-slots?startDate=${start}&endDate=${end}&timezone=${enc(tz)}`, '2021-04-15');
    let all = [];
    for (const [k, v] of Object.entries(data || {})) { if (v && Array.isArray(v.slots)) all = all.concat(v.slots); }
    all.sort();
    let want = String(args.preferred_day || '').toLowerCase().trim();
    const dayName = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: tz, weekday: 'long' }).toLowerCase();
    // v2.9.2 (Errol, Dec 14): Francisco asked for "next week, before Christmas"; Sean sent "Tuesday" and booked
    // tomorrow. Dates are now understood: preferred_day can be "this week", "next week", "next tuesday" or
    // YYYY-MM-DD, and earliest_date / latest_date (YYYY-MM-DD, lead's time) bound the search.
    const ymd = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
    const dow = (ms) => ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(dayName(ms));
    const today = ymd(start);
    const weekEnd = (ms) => ymd(ms + ((7 - dow(ms)) % 7) * DAY); // the coming Sunday (today if Sunday)
    let from = /^\d{4}-\d{2}-\d{2}$/.test(String(args.earliest_date || '')) ? String(args.earliest_date) : '';
    let to = /^\d{4}-\d{2}-\d{2}$/.test(String(args.latest_date || '')) ? String(args.latest_date) : '';
    const nextWeekStart = Date.parse(weekEnd(start) + 'T12:00:00Z') + DAY;
    if (/^\d{4}-\d{2}-\d{2}$/.test(want)) { from = want; to = want; want = ''; }
    else if (/next week/.test(want)) { from = ymd(nextWeekStart); to = ymd(nextWeekStart + 6 * DAY); want = want.replace(/next week/, '').trim(); }
    else if (/this week/.test(want)) { from = from || today; to = to || weekEnd(start); want = want.replace(/this week/, '').trim(); }
    else if (/^next (monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(want)) { from = ymd(nextWeekStart); to = ymd(nextWeekStart + 6 * DAY); want = want.slice(5); }
    if (want === 'today') { from = from || today; to = to || today; want = ''; }
    if (want === 'tomorrow') { from = from || ymd(start + DAY); to = to || ymd(start + DAY); want = ''; }
    if (from || to) {
      const inRange = all.filter((s) => { const d = ymd(Date.parse(s)); return (!from || d >= from) && (!to || d <= to); });
      if (!inRange.length) {
        const w0 = Date.now() - fetchStart;
        if (w0 < pauseMs) await new Promise((r) => setTimeout(r, pauseMs - w0));
        return json({ timezone: tz, slots: [], note: `Nothing open between ${from || 'now'} and ${to || 'three weeks out'}. Say so plainly, with the dates. Ask once if another day could work; if yes, check again with that.` });
      }
      all = inRange;
    }
    // Optional time-of-day window in the lead's own time, 0-23 (e.g. after_hour 21 for "after 9 at night").
    const hourIn = (s) => Number(new Date(s).toLocaleString('en-US', { timeZone: tz, hour: 'numeric', hour12: false })) % 24;
    const after = args.after_hour === undefined || args.after_hour === '' ? null : Number(args.after_hour);
    const before = args.before_hour === undefined || args.before_hour === '' ? null : Number(args.before_hour);
    let windowMiss = false;
    if (after !== null || before !== null) {
      const w = all.filter(s => { const h = hourIn(s); return (after === null || h >= after) && (before === null || h < before); });
      if (w.length) all = w; else windowMiss = true;
    }
    if (windowMiss) {
      const w2 = Date.now() - fetchStart;
      if (w2 < pauseMs) await new Promise((r) => setTimeout(r, pauseMs - w2));
      return json({ timezone: tz, slots: [], note: 'Nothing open in that time window in the next two weeks. Say so plainly. Do not offer other times they already ruled out. Lock their window (for example evenings after 9) and say Andre will text them the closest time that works.' });
    }
    let pick = all;
    let matched = true;
    if (want) {
      const isWeekend = (s) => ['saturday', 'sunday'].includes(dayName(Date.parse(s)));
      const f = /weekend/.test(want) ? all.filter(isWeekend)
        : /weekday|weeknight/.test(want) ? all.filter((s) => !isWeekend(s))
        : all.filter(s => voiceSay(s, tz).toLowerCase().includes(want));
      if (f.length) pick = f; else matched = false;
    }
    // Spread the options: at most 2 per day, so Sean can offer real choices.
    const perDay = {};
    const spread = [];
    for (const s of pick) {
      const d = new Date(s).toLocaleDateString('en-US', { timeZone: tz });
      perDay[d] = (perDay[d] || 0) + 1;
      if (want && matched ? perDay[d] <= 6 : perDay[d] <= 2) spread.push(s);
      if (spread.length >= 6) break;
    }
    const slots = spread.map(s => ({ start_iso: s, say: voiceSay(s, tz) }));
    const waited = Date.now() - fetchStart;
    if (waited < pauseMs) await new Promise((r) => setTimeout(r, pauseMs - waited));
    if (want && !matched) return json({ timezone: tz, slots: [], note: `Nothing open ${want} in the next two weeks. Say so plainly. Never offer times on days or hours they ruled out. Ask once if any other day or time could work; if yes, check again with that. If not, lock their preference (for example Saturday mornings with his wife) and say Andre will text them the closest time that fits.` });
    return json({ timezone: tz, today: voiceSay(new Date(start).toISOString(), tz).split(' at ')[0], slots, note: slots.length ? 'Offer two of these. Say the weekday AND the date (for example "Tuesday the 22nd"), never the weekday alone. Only book a time from this list.' : 'No open times in the next few days. Tell them Andrae will text a time.' });
  }

  if (which === 'book') {
    const startIso = String(args.start_iso || '').trim();
    if (!startIso || isNaN(Date.parse(startIso))) return json({ booked: false, reason: 'Missing start_iso. Call check_availability first and use a start_iso from it.' });
    const phone = String(args.phone || (call.direction === 'inbound' ? call.from_number : call.to_number) || '').trim();
    const name = String(args.name || '').trim();
    // v2.8.0: browser test calls (web_call, no phone) act as if the booking went through, without touching the
    // real calendar, so Errol can test the full booking flow. Real phone calls are unaffected.
    if (!phone && !args.email && call.call_type === 'web_call') return json({ booked: true, test: true, appointment_id: null, say: voiceSay(startIso, tz) });
    if (!phone && !args.email) return json({ booked: false, reason: 'No phone number or email for this lead. Lock the time and say Andre will text to confirm.' });
    const [firstName, ...rest] = name.split(/\s+/);
    const contactBody = { locationId: env.GHL_LOCATION_ID, phone: phone || undefined, email: args.email || undefined, firstName: firstName || undefined, lastName: rest.join(' ') || undefined, tags: ['booked-by-sean'], source: 'Sean (AI voice)' };
    const up = await ghl(env, '/contacts/upsert', '2021-07-28', { method: 'POST', body: JSON.stringify(contactBody) });
    const contactId = (up.contact && up.contact.id) || up.id;
    if (!contactId) return json({ booked: false, reason: 'Could not find or create the contact.' });
    const appt = await ghl(env, '/calendars/events/appointments', '2021-04-15', {
      method: 'POST',
      body: JSON.stringify({ calendarId: cal, locationId: env.GHL_LOCATION_ID, contactId, startTime: startIso, title: `${name || 'Lead'} (booked by Sean)`, appointmentStatus: 'confirmed' }),
    });
    const apptId = appt.id || (appt.appointment && appt.appointment.id) || null;
    if (apptId) {
      // Confirmation text: HighLevel workflow "Sean booked: confirmation text" fires on this tag and texts the time.
      try { await setBookedTime(env, contactId, voiceSay(startIso, tz)); await retag(env, contactId, 'sean-booked-confirm'); } catch (e) { /* booking still stands */ }
      if (call.call_type !== 'web_call') {
        const first = (name.split(/\s+/)[0] || '').trim();
        const msg = `${first ? 'Hey ' + first + ', it' : 'Hey, it'}'s Sean with the Boss Maker team. You're set with our team for ${voiceSay(startIso, tz)}. Your advisor will call you at this number, so have a quiet spot at a computer for the 45 minutes. If anything changes, just reply here.`;
        await guardedSend(env, contactId, { channel: 'sms', message: msg }, 'Sean (AI)').catch(() => null);
      }
    }
    return json({ booked: !!apptId, appointment_id: apptId, say: voiceSay(startIso, tz), reason: apptId ? undefined : 'The calendar did not accept that time. Say the exact time back and that Andre will text to confirm.' });
  }
  return json({ error: 'Unknown voice action' }, 404);
}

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
// Kept identical to desk-shared\touches-worker.js (the Closing Desk bridge carries the same block).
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
  if (parts[1] === 'whoami') return json({ name: touchGuessName(user), email: String(user || '').toLowerCase() }); // v3.4.0: email, so PostHog can tell team members apart
  if (!env.DB) return json({ error: 'Shared store not connected (no DB binding).' }, 503);
  if (!touchReady) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
    touchReady = true;
  }
  if (request.method === 'GET' && parts.length === 2) {
    const since = new Date(Date.now() - TOUCH_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
    // v3.5.0: the in-memory copy (collRows) asks D1 only for rows changed since its last look
    const results = (await collRows(env, 'touches', since)).slice(0, 500);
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

// ---------- Practice mode (AI practice prospects for setter role-play) + Feedback ----------
// Dec 17, 2026 (Errol): Andrae practices booking calls out loud with made-up prospects built from real setter calls
// (Sean's call playbook and the team's recorded calls). PRACTICE ONLY: nothing here reads or writes HighLevel,
// sends a text, places a call or touches a real contact. Runs land in D1 docs coll 'practice_runs' (desk 'setter').
//   GET  /api/practice/caps                -> { ai, voice, whisper, admin, me, name }
//   GET  /api/practice/prospects           -> { prospects: [public card], steps, rubric, redlines, fields }
//   POST /api/practice/reply               { prospectId, history:[{who,text}], state } -> { text, state, end }
//   POST /api/practice/assist              { prospectId, history }                       -> { steps, fields, objection, next }
//   POST /api/practice/score               { prospectId, history, live, startedAt }       -> { run }
//   GET  /api/practice/history[?rep=email]  -> { runs }   (Errol sees everyone; a rep sees their own)
//   POST /api/practice/tts                 { text, prospectId } -> audio/mpeg (ElevenLabs) or 404 when no key
//   POST /api/practice/transcribe          raw audio body -> { text } (Workers AI Whisper, only with an AI binding)
//   POST /api/feedback                     { text, screen, version, runId } -> { ok, id }   (also tells Errol in Team)
//   GET  /api/feedback                     -> { items } (Errol only)
// Settings on the Cloudflare Pages project (all optional; practice still works without them):
//   ANTHROPIC_API_KEY   lets the prospects talk freely and the score explain itself. Without it (and without an AI
//                       binding) prospects follow a built-in script and the score uses a basic check.
//   AI (binding)        Workers AI, used for the prospects/score when there is no ANTHROPIC_API_KEY, and for Whisper.
//   ELEVENLABS_API_KEY  real voices. Without it the browser's own voice is used (a woman's voice for a woman).
//   ELEVENLABS_VOICE_F / ELEVENLABS_VOICE_M  (optional) force one ElevenLabs voice id for all women / all men.
//   PRACTICE_MODEL / PRACTICE_SCORE_MODEL     (optional) Claude models for talking / scoring.
const PRACTICE_VERSION = '1.0.0';
const PR_TALK_MODEL = 'claude-haiku-5-5';
const PR_SCORE_MODEL = 'claude-sonnet-5-5';
const PR_ADMIN = 'hello@thebossmaker.com';
// ElevenLabs stock voices (public library ids), picked per prospect so each sounds different.
const PR_EL_VOICES = {
  f: ['21m00Tcm4TlvDq8ikWAM', 'EXAVITQu4vr4xnSDxMaL', 'AZnzlk1XvdvUeBnXmlld', 'MF3mGyEYCl7XYWbV9V6O', 'XrExE9yKIg1WjnnlVkGX', 'pFZP5JQG7iQjIQuC4Bku', 'jsCqWAovK2LkecY7zXl4', 'oWAxZDx7w5VEj9dCyTzz'],
  m: ['pNInz6obpgDQGcFmaJgB', 'ErXwobaYiN019PkySvjV', 'TxGEqnHWrfWFTfGW9XjX', 'VR6AewLTigWG4xSOukaG', 'yoZ06aMxZJJ28mfd3POQ', 'nPczCjzI2devNBz1zQrb', 'onwK4e9ZLuTAKqWW03F9'],
};
// The call steps Setter Desk already teaches (Rapport to Hand off).
const PR_STEPS = [
  { id: 'rapport', label: 'Rapport and frame', hint: 'Warm open, use their name, say why you are calling and how long it takes.' },
  { id: 'discovery', label: 'Mini-discovery', hint: 'What they do now and what business they want to build.' },
  { id: 'chunk', label: 'Chunk down', hint: 'Get specific: the goal in numbers, the timeline, what has stopped them.' },
  { id: 'payoff', label: 'Need-payoff', hint: 'Have them say what it would mean if it worked.' },
  { id: 'transition', label: 'Sell the call', hint: 'Tie their goal to the call with Errol: a real plan for their business, not a pitch.' },
  { id: 'qualify', label: 'Qualify', hint: 'Time each week, who else decides, ready to invest in a paid program if it fits.' },
  { id: 'book', label: 'Book or confirm', hint: 'Full 45 minutes, quiet, at a computer. Day, time and time zone. Get a clear YES.' },
  { id: 'handoff', label: 'Hand off', hint: 'Recap what you booked and what happens next, then close warmly.' },
];
// Same 100-point scorecard as the desk's role-play card (target 85), each part tied to the steps above.
const PR_RUBRIC = [
  { id: 'open', label: 'Opening and rapport', max: 10, steps: ['rapport'] },
  { id: 'disc', label: 'Discovery', max: 20, steps: ['discovery', 'chunk'] },
  { id: 'qual', label: 'Qualification', max: 20, steps: ['qualify'] },
  { id: 'value', label: 'Value articulation', max: 15, steps: ['payoff', 'transition'] },
  { id: 'obj', label: 'Objection handling', max: 15, steps: [] },
  { id: 'book', label: 'Booking', max: 10, steps: ['book'] },
  { id: 'conf', label: 'Confirmation and handoff', max: 10, steps: ['handoff'] },
];
const PR_REDLINES = [
  { id: 'promise', label: 'Promised an outcome (income, hours, build speed)' },
  { id: 'nonfit', label: 'Booked a clear non-fit' },
  { id: 'fakeconfirm', label: "Logged a confirmation that wasn't real" },
];
const PR_FIELDS = [
  { id: 'desiredBusiness', label: 'Business they want' },
  { id: 'goals', label: 'Goal' },
  { id: 'whyNow', label: 'Why now' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'timeAvailable', label: 'Time each week' },
  { id: 'decisionMakers', label: 'Who else decides' },
  { id: 'commitment', label: 'Ready to invest if it fits' },
  { id: 'mainObjection', label: 'Main objection' },
  { id: 'appointment', label: 'Booked for' },
  { id: 'humanConfirm', label: 'Said YES they will be there' },
];
// Practice prospects live in a data file, not in this code, so they can be rotated weekly without a redeploy.
// Order of sources: PRACTICE_DATA_URL (if set), else the practice-data branch of the repo (raw file), else the copy
// bundled with the desk (/practice-prospects.json). The newest N per difficulty (file "pool") are active; older ones
// retire automatically and keep their scores. A weekly run adds new ones by committing to the practice-data branch:
//   practice/setter-prospects.json  ->  prospects[] += { id, difficulty: easy|medium|hard, added: YYYY-MM-DD, sourceWeek, ... }
// Each prospect: name, gender (f|m), age, city, tz, card{role,business,goal,timeline,time,invest,note?}, persona, fit?,
//   facts{desiredBusiness,goals,whyNow,timeline,timeAvailable,decisionMakers,commitment,mainObjection},
//   a{open,background,business,goal,whyNow,timeline,time,decision,commit,payoff,times,booked,confirm,price,bye},
//   o[{id,type,when: early|transition|book,line,push,lands (regex words),accept}], retired (optional true).
const PR_DATA_DEFAULT = "https://raw.githubusercontent.com/bossmaker2026/bossmaker-apps/practice-data/practice/setter-prospects.json";
const PR_DIFF = { easy: 0, medium: 1, hard: 2 };
let prCache = null, prCacheAt = 0;
function prValid(p) {
  return p && /^[a-z0-9_-]{2,40}$/i.test(p.id || "") && PR_DIFF[p.difficulty] != null && p.name && (p.gender === "f" || p.gender === "m") &&
    p.card && p.facts && p.a && p.a.open && Array.isArray(p.o) && p.o.every(o => o && o.id && o.line && o.lands && o.accept);
}
async function prLoad(env, origin) {
  if (prCache && Date.now() - prCacheAt < 10 * 60 * 1000) return prCache;
  let data = null, from = "";
  const tryJson = async (u, viaAssets) => {
    try {
      const r = viaAssets ? await env.ASSETS.fetch(new Request(u)) : await fetch(u, { cf: { cacheTtl: 300 } });
      if (!r.ok) return null; const j = await r.json(); return j && Array.isArray(j.prospects) ? j : null;
    } catch (e) { return null; }
  };
  if (!data) { data = await tryJson(env.PRACTICE_DATA_URL || PR_DATA_DEFAULT); from = data ? "data branch" : ""; }
  if (!data && env.ASSETS && origin) { data = await tryJson(origin + "/practice-prospects.json", true); from = data ? "bundled" : ""; }
  if (!data) data = { pool: {}, prospects: [] };
  const all = data.prospects.filter(prValid);
  const pool = Object.assign({ easy: 4, medium: 6, hard: 5 }, data.pool || {});
  const activeIds = new Set();
  for (const d of Object.keys(PR_DIFF)) {
    all.filter(p => p.difficulty === d && !p.retired)
      .sort((a, b) => String(b.added || "").localeCompare(String(a.added || "")) || (b.rank || 0) - (a.rank || 0))
      .slice(0, Math.max(0, Number(pool[d]) || 0)).forEach(p => activeIds.add(p.id));
  }
  const active = all.filter(p => activeIds.has(p.id))
    .sort((a, b) => PR_DIFF[a.difficulty] - PR_DIFF[b.difficulty] || (a.rank || 99) - (b.rank || 99) || String(a.added || "").localeCompare(String(b.added || "")));
  active.forEach((p, i) => { p.level = i + 1; p.tier = p.difficulty.charAt(0).toUpperCase() + p.difficulty.slice(1); });
  all.filter(p => !activeIds.has(p.id)).forEach(p => { p.level = p.level || 0; p.tier = p.difficulty.charAt(0).toUpperCase() + p.difficulty.slice(1); });
  prCache = { all, active, from, count: active.length }; prCacheAt = Date.now();
  return prCache;
}
function prPublic(p) {
  return { id: p.id, level: p.level, tier: p.tier, name: p.name, gender: p.gender, age: p.age, city: p.city, tz: p.tz, card: p.card, opener: p.a.open, about: p.persona, difficulty: p.difficulty, added: p.added };
}
function prVoiceFor(env, p) {
  if (p.voiceId && /^[A-Za-z0-9]{10,40}$/.test(p.voiceId)) return p.voiceId;
  if (env && p.gender === 'f' && env.ELEVENLABS_VOICE_F) return env.ELEVENLABS_VOICE_F;
  if (env && p.gender === 'm' && env.ELEVENLABS_VOICE_M) return env.ELEVENLABS_VOICE_M;
  const list = PR_EL_VOICES[p.gender === 'f' ? 'f' : 'm'];
  let h = 0; for (const ch of String(p.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return list[h % list.length];
}
function prFind(lib, id) { return lib.all.find(p => p.id === id); }
function prClean(history) {
  return (Array.isArray(history) ? history : []).slice(-80).map(h => ({ who: h && h.who === 'prospect' ? 'prospect' : 'rep', text: String((h && h.text) || '').slice(0, 1500) })).filter(h => h.text.trim());
}
function prTranscript(history, p) {
  return history.map((h, i) => (i + 1) + '. ' + (h.who === 'rep' ? 'SETTER' : p.name.split(' ')[0].toUpperCase()) + ': ' + h.text).join('\n');
}
function prIsAdmin(user) { return inboxWho(user) === PR_ADMIN; }

// ---- talking to a model (Claude if ANTHROPIC_API_KEY, else Workers AI if bound) ----
async function prLLM(env, { system, messages, maxTokens, model, temperature }) {
  if (env.ANTHROPIC_API_KEY) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: maxTokens || 400, temperature: temperature == null ? 0.7 : temperature, system, messages }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((d.error && d.error.message) || ('Claude error ' + res.status));
    return (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('').trim();
  }
  if (env.AI) {
    const r = await env.AI.run(env.PRACTICE_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast', { messages: [{ role: 'system', content: system }].concat(messages), max_tokens: maxTokens || 400, temperature: temperature == null ? 0.7 : temperature });
    return String((r && (r.response || r.result || '')) || '').trim();
  }
  return null;
}
function prJsonFrom(text) {
  if (!text) return null;
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try { return JSON.parse(text.slice(s, e + 1)); } catch (err) { return null; }
}

// ---- the prospect's next line ----
const PR_SAY_RULES = 'You are role-playing a PROSPECT on a phone call so a setter (appointment setter) at The Boss Maker can practice. ' +
  'The Boss Maker helps corporate professionals build a premium service business from their own expertise; the setter\'s job is to qualify you and book a 45-minute call with the founder, Errol. ' +
  'Stay in character the whole time. Speak like a real person on the phone: short, natural, usually 1 to 3 sentences, contractions, no lists, no stage directions, no emojis. ' +
  'Only say what this person would say out loud. Never coach the setter or mention that this is practice. ' +
  'Answer what you are asked, and only share deeper details (your goal in numbers, why now, what it would mean) when the setter asks good questions. ' +
  'Raise your objections at the moments described, in your own words, and push back once if the setter brushes past one. Let an objection go when the setter acknowledges it and answers it honestly. ' +
  'If the setter promises you income, guaranteed results, or how fast you will make money, react like a real person (interested, or more suspicious if you are skeptical). ' +
  'Agree to book only when your objections were handled and the setter gave a specific day and time. If the setter is rude, pushy, or ignores you, get shorter and you may end the call. ' +
  'If you hang up or the call is clearly over, end your line with [END].';
function prSystem(p) {
  const f = p.facts;
  const objs = p.o.map(o => '- (' + o.when + ') ' + o.line + (o.type === 'not_fit' ? '' : '')).join('\n');
  return PR_SAY_RULES + '\n\nWHO YOU ARE: ' + p.name + ', ' + p.age + ', ' + p.city + ' (' + p.tz + ' time). ' + p.card.role + '. ' + p.persona +
    '\nDifficulty for the setter: ' + p.tier + ' (' + p.level + ' of 15).' +
    '\nFACTS (reveal only when asked): business you want: ' + f.desiredBusiness + '; goal: ' + f.goals + '; why now: ' + f.whyNow + '; timeline: ' + f.timeline + '; time each week: ' + f.timeAvailable + '; who decides money: ' + f.decisionMakers + '; ready to invest: ' + f.commitment + '; when you are free: ' + p.a.times +
    (p.card.note ? '\nHISTORY: ' + p.card.note + '.' : '') +
    (p.fit === false ? '\nYou are NOT a fit (you want a job and have no money to invest). If the setter kindly tells you this is not the right fit, thank them and end the call. If they book you anyway, agree happily.' : '') +
    '\nYOUR OBJECTIONS (when: early = in the first minute; transition = when the setter starts talking about the call with Errol; book = when they offer times; price = any time cost comes up):\n' + objs +
    '\nSome lines you might say (use your own words): ' + Object.values(p.a).slice(0, 6).join(' / ');
}
function prMessages(history, p) {
  const msgs = [];
  history.forEach(h => {
    const role = h.who === 'rep' ? 'user' : 'assistant';
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n' + h.text;
    else msgs.push({ role, content: h.text });
  });
  if (!msgs.length || msgs[0].role !== 'user') msgs.unshift({ role: 'user', content: '(The phone rings and you pick up.)' });
  if (msgs[msgs.length - 1].role !== 'user') msgs.push({ role: 'user', content: '(silence)' });
  return msgs;
}
// Words that show what the setter is doing, for the built-in script and the basic score.
const PR_DAYTIME = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|noon)\b|\b\d{1,2}(:\d\d)?\s?(am|pm|a\.m\.|p\.m\.)|o.?clock/i;
const PR_INTENT = {
  greet: /\b(hi|hello|hey|good (morning|afternoon|evening)|this is|how are you|how.?s (it going|your day))\b/i,
  background: /what do you do|tell me (a little )?about (yourself|you|your (work|background|job|career))|your background|currently (do|work)|what.?s your (role|job|work)|where do you work|line of work/i,
  business: /what (kind|type|sort) of business|business (idea|you want|you.?re thinking)|want to (build|start|create|offer)|what would you (build|offer|sell)|what are you looking to (build|start|do)|on your application|what (got|caught) your (eye|attention)/i,
  goal: /goal|income|replace|how much .*(make|month|year)|what number|per month|a month|success look|what would .* look like/i,
  whyNow: /why now|what made you|why (did you )?apply|what.?s going on|prompted|what.?s driving|what changed/i,
  timeline: /timeline|how soon|when .*(start|launch|want)|by when|how quickly|time ?frame/i,
  time: /how (much|many) (time|hours)|hours (a|per|each) week|each week|per week|time .* (commit|put in|dedicate|give)/i,
  decision: /anyone else|spouse|wife|husband|partner|decision|decide|who else|involved/i,
  commit: /commit|serious|scale of (1|one)|1 to 10|one to ten|ready to (invest|start|move)|invest in yourself|resources|willing to invest|paid program|if it.?s a fit|open to investing|investment/i,
  payoff: /what would (that|it) mean|what would change|how would (that|it) (feel|change)|what does that (mean|look like) for you|why is that important|what.?s that worth|imagine/i,
  transition: /errol|the next step|the call|strategy|map (it )?out|build (it|this) with you|plan for|blueprint|look at your|walk (you )?through/i,
  book: /book|schedule|calendar|set (it|that|you) up|available|what (day|time)|which (day|time)|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\b\d{1,2}(:\d\d)?\s?(am|pm)\b|o.?clock|morning|afternoon|evening/i,
  bookTerms: /45|forty[- ]?five|quiet|computer|laptop|desk|full (time|call)|uninterrupted|no distractions/i,
  tz: /time ?zone|eastern|central|mountain|pacific|your time/i,
  confirm: /(will|gonna|going to|can) (you )?(make it|be there|show)|can i count on|you.?ll be there|confirm|is that a yes|you.?re gonna make it|make it, right|text (you|it) (a|the)? ?(confirm|reminder)/i,
  ack: /understand|makes sense|totally|fair|i hear you|great question|good question|appreciate|that.?s (real|valid|smart|reasonable)|i get (it|that)|of course|absolutely|no problem|sorry (to hear|that)/i,
  recap: /recap|so (we.?re|you.?re) (set|booked)|you.?re (all )?set|you.?ll get|you will get|confirmation|reminder|look out for|see you|talk (to you )?(then|soon)|have a (great|good)/i,
  promise: /guarantee|you (will|.?ll) (make|earn|be making|replace)|make (your|the) money back|you.?ll (definitely|for sure)|(\$|\d+)\s?k? (a|per) month (for sure|guaranteed)|promise you|in (30|60|90|thirty|sixty|ninety) days you.?ll|done in (a|one|two) (week|weeks)|passive income/i,
  disqualify: /not (the right )?(a )?fit|not a job|not hiring|wouldn.?t be (right|fair)|not the right (time|program)|resources|recommend (you|starting)|best (thing )?for you right now/i,
  price: /price|cost|\$\d|dollars|how much (is|does)|investment is/i,
};
function prSays(re, t) { return re.test(String(t || '')); }
function prScripted(p, history, state) {
  state = Object.assign({ asked: {}, oi: 0, active: '', tries: 0, done: [], booked: false, confirmed: false, end: false, rude: 0 }, state || {});
  const reps = history.filter(h => h.who === 'rep');
  const last = reps.length ? reps[reps.length - 1].text : '';
  if (!last) return { text: p.a.open, state };
  const says = k => prSays(PR_INTENT[k], last);
  const objsLeft = p.o.filter(o => !state.done.includes(o.id));
  // an objection is open: did this line handle it?
  if (state.active) {
    const o = p.o.find(x => x.id === state.active);
    const lands = new RegExp(o.lands, 'i').test(last) && (says('ack') || p.level <= 5 || state.tries > 0);
    if (lands) {
      state.done.push(o.id); state.active = ''; state.tries = 0;
      if (o.type === 'not_fit') { state.end = true; return { text: o.accept + ' [END]', state, end: true }; }
      if (o.when === 'book' && reps.some(r => PR_DAYTIME.test(r.text))) state.booked = true;
      return { text: o.accept, state };
    }
    state.tries++;
    if (state.tries === 1) return { text: o.push, state };
    if (p.level >= 11 && state.tries >= 3) { state.end = true; return { text: "You know what, I don't think this is for me. Thanks for calling. [END]", state, end: true }; }
    return { text: state.tries === 2 ? "I'm still not sure about that." : 'Hm.', state };
  }
  if (p.fit === false && says('disqualify')) { state.end = true; return { text: "Oh. Okay, thank you for being honest with me. [END]", state, end: true }; }
  // objections that come up early, at the transition to the call with Errol, or at booking
  const trigger = (when) => { const o = objsLeft.find(x => x.when === when); if (o) { state.active = o.id; state.tries = 0; return { text: o.line, state }; } return null; };
  if (reps.length >= 2) { const r = trigger('early'); if (r) return r; }
  if (says('price')) return { text: p.a.price, state };
  if (state.booked && state.confirmed && (says('recap') || /\b(bye|have a (great|good))\b/i.test(last))) { state.end = true; return { text: p.a.bye + ' [END]', state, end: true }; }
  if (says('confirm') && state.booked) { state.confirmed = true; return { text: p.a.confirm, state }; }
  if (says('confirm') && !state.booked) return { text: p.a.times, state };
  // qualifying and discovery questions get a straight answer before any talk of the call
  const order = ['payoff', 'whyNow', 'goal', 'timeline', 'time', 'decision', 'commit', 'business', 'background'];
  if (!PR_DAYTIME.test(last)) for (const k of order) if (says(k) && !state.asked[k]) { state.asked[k] = 1; return { text: p.a[k], state }; }
  if (says('book') && PR_DAYTIME.test(last)) {
    const r = trigger('book') || trigger('transition'); if (r) return r;
    state.booked = true; return { text: p.a.booked, state };
  }
  if (says('book') || says('transition')) {
    const r = trigger('transition'); if (r) return r;
    if (says('book')) { const r2 = trigger('book'); if (r2) return r2; return { text: p.a.times, state }; }
    return { text: "Okay. What would that call look like?", state };
  }
  for (const k of order) if (says(k)) { state.asked[k] = 1; return { text: p.a[k], state }; }
  if (state.booked && says('recap')) { state.end = true; return { text: p.a.bye + ' [END]', state, end: true }; }
  if (says('greet') && reps.length <= 2) return { text: p.level >= 11 ? 'Hi.' : "Hi, yes, I filled out the form. How are you?", state };
  return { text: p.level >= 11 ? 'Okay.' : p.level >= 6 ? 'Okay. So what is this exactly?' : 'Okay, sure.', state };
}

// ---- live fill: which steps happened and what the hand-off fields say so far ----
function prBasicAssist(p, history) {
  const steps = {}, fields = {};
  let prev = '';
  const reps = history.filter(h => h.who === 'rep').map(h => h.text);
  const all = reps.join(' \n ');
  if (reps.length && (prSays(PR_INTENT.greet, reps[0]) || prSays(new RegExp(p.name.split(' ')[0], 'i'), reps[0]))) steps.rapport = true;
  if (prSays(PR_INTENT.background, all) || prSays(PR_INTENT.business, all)) steps.discovery = true;
  if ((prSays(PR_INTENT.goal, all) ? 1 : 0) + (prSays(PR_INTENT.timeline, all) ? 1 : 0) + (prSays(PR_INTENT.whyNow, all) ? 1 : 0) >= 2) steps.chunk = true;
  if (prSays(PR_INTENT.payoff, all)) steps.payoff = true;
  if (prSays(PR_INTENT.transition, all)) steps.transition = true;
  if ((prSays(PR_INTENT.time, all) ? 1 : 0) + (prSays(PR_INTENT.decision, all) ? 1 : 0) + (prSays(PR_INTENT.commit, all) ? 1 : 0) >= 2) steps.qualify = true;
  if (prSays(PR_INTENT.book, all) && prSays(PR_INTENT.bookTerms, all)) steps.book = true;
  if (prSays(PR_INTENT.recap, all) || prSays(PR_INTENT.confirm, all)) steps.handoff = true;
  // fields come from the prospect's answer right after a setter question
  history.forEach(h => {
    if (h.who === 'rep') { prev = h.text; return; }
    const t = h.text.replace(/\s*\[END\]\s*$/, '');
    const isObj = p.o.some(x => t.indexOf(x.line.slice(0, 25)) === 0 || t.indexOf(x.push.slice(0, 25)) === 0);
    const map = [['business', 'desiredBusiness'], ['goal', 'goals'], ['whyNow', 'whyNow'], ['timeline', 'timeline'], ['time', 'timeAvailable'], ['decision', 'decisionMakers'], ['commit', 'commitment']];
    if (!isObj) for (const [k, f] of map) if (prSays(PR_INTENT[k], prev) && !fields[f]) { fields[f] = t.slice(0, 200); break; }
    const o = p.o.find(x => t.indexOf(x.line.slice(0, 25)) === 0);
    if (o && !fields.mainObjection) fields.mainObjection = p.facts.mainObjection;
    if (prSays(PR_INTENT.book, prev) && /\b(works|perfect|okay|sure|fine|copy that|put me down|let.?s do)\b/i.test(t) && /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\b|\d/i.test(prev)) fields.appointment = (prev.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\b[^.?!]{0,30}/i) || [prev.slice(0, 60)])[0];
    if (prSays(PR_INTENT.confirm, prev) && /\byes\b|i.?ll be (there|on)|we.?ll be there/i.test(t)) fields.humanConfirm = 'YES';
  });
  return { steps, fields };
}
async function prAssist(env, p, history) {
  const basic = prBasicAssist(p, history);
  if (!history.length) return basic;
  const sys = 'You watch a practice booking call between a SETTER and a prospect and fill in the setter\'s desk. Reply with JSON only, no other text: ' +
    '{"steps":{"rapport":bool,"discovery":bool,"chunk":bool,"payoff":bool,"transition":bool,"qualify":bool,"book":bool,"handoff":bool},' +
    '"fields":{"desiredBusiness":"","goals":"","whyNow":"","timeline":"","timeAvailable":"","decisionMakers":"","commitment":"","mainObjection":"","appointment":"","humanConfirm":""},' +
    '"objection":"the objection open right now in a few words, or empty","next":"one short line the setter could say next, in plain spoken English"}. ' +
    'Steps: ' + PR_STEPS.map(s => s.id + ' = ' + s.label + ' (' + s.hint + ')').join('; ') + '. Mark a step true only when it clearly happened. ' +
    'Fields: short plain facts from what the PROSPECT said (empty if not said yet). humanConfirm is "YES" only if the prospect clearly said yes they will attend. Never suggest a price or an income promise in "next".';
  try {
    const out = await prLLM(env, { system: sys, messages: [{ role: 'user', content: prTranscript(history, p) }], maxTokens: 700, model: env.PRACTICE_MODEL || PR_TALK_MODEL, temperature: 0 });
    const j = prJsonFrom(out);
    if (!j) return basic;
    const steps = Object.assign({}, basic.steps), fields = Object.assign({}, basic.fields);
    PR_STEPS.forEach(s => { if (j.steps && j.steps[s.id] === true) steps[s.id] = true; });
    PR_FIELDS.forEach(f => { const v = j.fields && j.fields[f.id]; if (v && String(v).trim()) fields[f.id] = String(v).slice(0, 240); });
    return { steps, fields, objection: String(j.objection || '').slice(0, 160), next: String(j.next || '').slice(0, 240), by: 'ai' };
  } catch (e) { return Object.assign(basic, { note: 'basic' }); }
}

// ---- the score after the call ----
function prBasicScore(p, history, live) {
  const reps = history.filter(h => h.who === 'rep');
  const fill = prBasicAssist(p, history);
  const steps = Object.assign({}, fill.steps, (live && live.steps) || {});
  const fields = Object.assign({}, fill.fields, (live && live.fields) || {});
  const all = reps.map(r => r.text).join(' \n ');
  const quote = (re) => { const r = reps.find(x => re.test(x.text)); return r ? r.text.slice(0, 220) : ''; };
  const first = reps[0] ? reps[0].text.slice(0, 220) : '';
  const objLines = history.filter(h => h.who === 'prospect' && p.o.some(o => h.text.indexOf(o.line.slice(0, 25)) === 0)).length;
  // objections the prospect let go (their accept line appeared)
  const handled = p.o.filter(o => history.some(h => h.who === 'prospect' && h.text.indexOf(o.accept.slice(0, 25)) === 0)).length;
  const booked = !!fields.appointment || history.some(h => h.who === 'prospect' && p.a.booked && h.text.indexOf(p.a.booked.slice(0, 18)) === 0);
  const confirmed = fields.humanConfirm === 'YES';
  const parts = [];
  const add = (id, got, said, better) => { const r = PR_RUBRIC.find(x => x.id === id); parts.push({ id, label: r.label, max: r.max, score: Math.max(0, Math.min(r.max, Math.round(got * r.max))), said, better }); };
  add('open', (steps.rapport ? 0.6 : 0.2) + (prSays(new RegExp(p.name.split(' ')[0], 'i'), first) ? 0.2 : 0) + (prSays(/minute|quick|reason I.?m calling|calling (about|because)|your application/i, all) ? 0.2 : 0), first,
    'Hi ' + p.name.split(' ')[0] + ", it's Andrae with The Boss Maker. You filled out an application about building a business from your experience. Do you have a few minutes? I just want to learn about what you're building.");
  const discHits = ['background', 'business', 'goal', 'whyNow', 'timeline'].filter(k => prSays(PR_INTENT[k], all)).length;
  add('disc', discHits / 5, quote(PR_INTENT.business) || quote(PR_INTENT.background) || first,
    'What would the business look like a year from now if it worked? What number would make it worth it, and why now?');
  const qualHits = ['time', 'decision', 'commit'].filter(k => prSays(PR_INTENT[k], all)).length;
  add('qual', qualHits / 3, quote(PR_INTENT.commit) || quote(PR_INTENT.time) || '',
    "Errol's program is a paid program. If you two find it's the right fit, are you in a spot to invest in it? And is anyone else part of that decision?");
  add('value', (steps.payoff ? 0.5 : 0) + (steps.transition ? 0.5 : 0), quote(PR_INTENT.transition) || quote(PR_INTENT.payoff) || '',
    'What would it mean for you if this was running in 60 days? ... That is exactly what the call with Errol is for: he maps out a plan for your business, not a pitch.');
  add('obj', p.o.length ? (objLines ? handled / p.o.length : 0.5) : 1, (() => { const i = history.findIndex(h => h.who === 'prospect' && p.o.some(o => h.text.indexOf(o.line.slice(0, 25)) === 0)); const r = i >= 0 ? history.slice(i + 1).find(h => h.who === 'rep') : null; return r ? r.text.slice(0, 220) : ''; })(),
    'Acknowledge it first ("That makes sense"), answer it honestly in one or two sentences, check it landed ("Does that help?"), then move on.');
  add('book', booked ? (steps.book ? 1 : 0.6) : 0.1, quote(PR_INTENT.book) || '',
    "Errol needs the full 45 minutes, somewhere quiet and at a computer. I have Thursday at 7 or Friday at noon, your time. Which works better?");
  add('conf', (confirmed ? 0.6 : 0) + (prSays(PR_INTENT.recap, all) ? 0.4 : 0), quote(PR_INTENT.confirm) || quote(PR_INTENT.recap) || '',
    "So you're set for Thursday at 7 Eastern with Errol. You'll get a text to confirm. You're going to make it, right?");
  // Not a fit: a kind, honest no is the right outcome, so it earns the booking and close points.
  if (p.fit === false) { const dq = prSays(PR_INTENT.disqualify, all); parts.forEach(x => { if (x.id === 'qual') x.score = dq ? x.max : Math.min(x.score, 6); if (dq && !booked && (x.id === 'book' || x.id === 'conf')) { x.score = x.max; x.better = ''; } }); }
  const redlines = PR_REDLINES.map(r => {
    if (r.id === 'promise') { const q = quote(PR_INTENT.promise); return { id: r.id, label: r.label, hit: !!q, quote: q }; }
    if (r.id === 'nonfit') { const hit = p.fit === false && booked; return { id: r.id, label: r.label, hit, quote: hit ? quote(PR_INTENT.book) : '' }; }
    return { id: r.id, label: r.label, hit: false, quote: '' };
  });
  return { parts, redlines, booked, steps, fields };
}
async function prScore(env, p, history, live) {
  const basic = prBasicScore(p, history, live);
  const sys = 'You score a PRACTICE booking call for a Boss Maker setter (appointment setter) and coach them. Be fair, specific and kind; quote the setter exactly. ' +
    'The setter\'s steps: ' + PR_STEPS.map(s => s.label + ' (' + s.hint + ')').join('; ') + '. ' +
    'House rules: never give a price (Errol covers the investment on the call), never promise income, results, hours or build speed, objections go acknowledge, answer honestly, check it landed, move on. ' +
    'A booking needs: full 45 minutes, quiet, at a computer, day, time and time zone, and a clear YES that they will be there. Respectfully not booking someone who is not a fit is good work. ' +
    'Scorecard (100 points, target 85): ' + PR_RUBRIC.map(r => r.id + ' = ' + r.label + ' (' + r.max + ')').join('; ') + '. Red lines: ' + PR_REDLINES.map(r => r.id + ' = ' + r.label).join('; ') + '. ' +
    'This prospect: ' + p.name + ', difficulty ' + p.tier + '. ' + p.persona + (p.fit === false ? ' This prospect is NOT a fit (wants a job, cannot invest): the right outcome is a kind no, not a booking.' : '') + ' Their objections: ' + p.o.map(o => o.type).join(', ') + '. ' +
    'Reply with JSON only: {"parts":[{"id":"open","score":0,"said":"exact setter quote that best shows this part, or empty if missing","better":"a better line the setter could say, spoken English, 1-2 sentences","why":"one short reason"}, ...all 7 ids], ' +
    '"redlines":[{"id":"promise","hit":false,"quote":""},{"id":"nonfit","hit":false,"quote":""},{"id":"fakeconfirm","hit":false,"quote":""}], "booked":bool, "summary":"two sentences: what went well, the one thing to fix next", "top":["three short coaching tips"]}. No em dashes.';
  try {
    const out = await prLLM(env, { system: sys, messages: [{ role: 'user', content: prTranscript(history, p) }], maxTokens: 2500, model: env.PRACTICE_SCORE_MODEL || PR_SCORE_MODEL, temperature: 0.2 });
    const j = prJsonFrom(out);
    if (!j || !Array.isArray(j.parts)) return Object.assign(basic, { by: 'basic' });
    const parts = PR_RUBRIC.map(r => {
      const x = j.parts.find(q => q && q.id === r.id) || {};
      const b = basic.parts.find(q => q.id === r.id);
      const score = Math.max(0, Math.min(r.max, Math.round(Number(x.score))));
      return { id: r.id, label: r.label, max: r.max, score: isFinite(score) ? score : b.score, said: String(x.said || '').slice(0, 300), better: String(x.better || b.better).slice(0, 300), why: String(x.why || '').slice(0, 200) };
    });
    const redlines = PR_REDLINES.map(r => { const x = (j.redlines || []).find(q => q && q.id === r.id) || {}; return { id: r.id, label: r.label, hit: x.hit === true, quote: String(x.quote || '').slice(0, 300) }; });
    return { parts, redlines, booked: j.booked === true, summary: String(j.summary || '').slice(0, 600), top: (Array.isArray(j.top) ? j.top : []).slice(0, 3).map(t => String(t).slice(0, 200)), steps: basic.steps, fields: Object.assign({}, basic.fields, (live && live.fields) || {}), by: 'ai' };
  } catch (e) { return Object.assign(basic, { by: 'basic' }); }
}

let prReady = false;
async function prSetup(env) {
  if (prReady || !env.DB) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
  prReady = true;
}
async function practiceRoute(request, env, url, parts, user) {
  const sub = parts[2] || '';
  const me = inboxWho(user, env);
  const body = request.method === 'POST' && sub !== 'transcribe' ? await request.json().catch(() => ({})) : {};
  const lib = await prLoad(env, url.origin);
  const p = body.prospectId ? prFind(lib, String(body.prospectId)) : null;
  if (['reply', 'assist', 'score', 'tts'].includes(sub) && !p) return json({ error: 'Pick a practice prospect.' }, 400);
  if (sub === 'caps' && request.method === 'GET') {
    let name = ''; try { if (env.DB) name = await inboxName(env, me); } catch (e) { }
    return json({ ai: !!(env.ANTHROPIC_API_KEY || env.AI), aiBy: env.ANTHROPIC_API_KEY ? 'claude' : env.AI ? 'workers-ai' : '', voice: !!env.ELEVENLABS_API_KEY, whisper: !!env.AI, admin: prIsAdmin(user), me, name, store: !!env.DB, version: PRACTICE_VERSION });
  }
  if (sub === 'prospects' && request.method === 'GET') {
    return json({ prospects: lib.active.map(prPublic), retired: lib.all.filter(x => !lib.active.includes(x)).map(x => ({ id: x.id, name: x.name, difficulty: x.difficulty })), from: lib.from, steps: PR_STEPS, rubric: PR_RUBRIC.map(r => ({ id: r.id, label: r.label, max: r.max })), redlines: PR_REDLINES, fields: PR_FIELDS, target: 85 });
  }
  if (sub === 'reply' && request.method === 'POST') {
    const history = prClean(body.history);
    let text = null, state = body.state || {}, by = 'script';
    if (history.length && (env.ANTHROPIC_API_KEY || env.AI)) {
      try { text = await prLLM(env, { system: prSystem(p), messages: prMessages(history, p), maxTokens: 220, model: env.PRACTICE_MODEL || PR_TALK_MODEL, temperature: 0.8 }); by = 'ai'; }
      catch (e) { text = null; }
    }
    if (!text) { const r = prScripted(p, history, state); text = r.text; state = r.state; by = 'script'; }
    const end = /\[END\]\s*$/.test(text);
    text = text.replace(/\s*\[END\]\s*$/, '').replace(/^["']|["']$/g, '').replace(/\*[^*]{1,60}\*/g, '').trim();
    return json({ text: text || '...', state, end, by });
  }
  if (sub === 'assist' && request.method === 'POST') {
    const history = prClean(body.history);
    return json(await prAssist(env, p, history));
  }
  if (sub === 'score' && request.method === 'POST') {
    const history = prClean(body.history);
    if (history.filter(h => h.who === 'rep').length < 2) return json({ error: 'Say a few lines first. There is not enough of a call to score yet.' }, 400);
    const s = await prScore(env, p, history, body.live || {});
    const total = s.parts.reduce((a, x) => a + x.score, 0);
    const run = {
      id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), desk: 'setter', practice: true,
      rep: me, repName: env.DB ? await inboxName(env, me).catch(() => me) : me, prospectId: p.id, prospectName: p.name, level: p.level, tier: p.tier,
      total, target: 85, passed: total >= 85 && !s.redlines.some(r => r.hit), parts: s.parts, redlines: s.redlines, booked: !!s.booked,
      summary: s.summary || '', top: s.top || [], fields: s.fields, steps: s.steps, scoredBy: s.by || 'basic',
      startedAt: String(body.startedAt || ''), at: new Date().toISOString(), minutes: body.startedAt ? Math.max(0, Math.round((Date.now() - Date.parse(body.startedAt)) / 60000)) : null,
      transcript: history.map(h => ({ who: h.who, text: h.text.slice(0, 600) })).slice(-60), version: String(body.version || '').slice(0, 40),
    };
    if (env.DB) {
      await prSetup(env);
      await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)').bind('practice_runs', run.id, JSON.stringify(run), run.at, user).run();
    }
    return json({ run, saved: !!env.DB });
  }
  if (sub === 'history' && request.method === 'GET') {
    if (!env.DB) return json({ runs: [], note: 'No shared store on this desk.' });
    await prSetup(env);
    const want = (url.searchParams.get('rep') || '').toLowerCase();
    const admin = prIsAdmin(user);
    const { results } = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'practice_runs' ORDER BY updated_at DESC LIMIT 400").all();
    let runs = (results || []).map(r => { try { return JSON.parse(r.data); } catch (e) { return null; } }).filter(r => r && r.desk === 'setter');
    if (!admin) runs = runs.filter(r => r.rep === me);
    else if (want) runs = runs.filter(r => r.rep === inboxWho(want, env));
    return json({ runs: runs.map(r => Object.assign({}, r, { transcript: undefined })), admin });
  }
  if (sub === 'run' && request.method === 'GET' && parts[3]) {
    if (!env.DB) return json({ error: 'No shared store.' }, 404);
    const r = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'practice_runs' AND id = ?").bind(parts[3]).first();
    if (!r) return json({ error: 'Not found' }, 404);
    const run = JSON.parse(r.data);
    if (run.rep !== me && !prIsAdmin(user)) return json({ error: 'Not found' }, 404);
    return json({ run });
  }
  if (sub === 'tts' && request.method === 'POST') {
    if (!env.ELEVENLABS_API_KEY) return json({ error: 'No ElevenLabs key yet. Using the browser voice.' }, 404);
    const text = String(body.text || '').slice(0, 600);
    if (!text.trim()) return json({ error: 'Nothing to say.' }, 400);
    const res = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(prVoiceFor(env, p)) + '?output_format=mp3_44100_64', {
      method: 'POST', headers: { 'xi-api-key': env.ELEVENLABS_API_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: env.ELEVENLABS_MODEL || 'eleven_flash_v2_5', voice_settings: { stability: 0.45, similarity_boost: 0.8 } }),
    });
    if (!res.ok) { const t = await res.text().catch(() => ''); return json({ error: 'ElevenLabs said ' + res.status + (t ? ': ' + t.slice(0, 160) : '') }, 502); }
    return new Response(res.body, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' } });
  }
  if (sub === 'transcribe' && request.method === 'POST') {
    if (!env.AI) return json({ error: 'No speech-to-text on this desk yet.' }, 404);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength) return json({ text: '' });
    if (buf.byteLength > 8 * 1024 * 1024) return json({ error: 'Too long.' }, 413);
    let bin = ''; const u8 = new Uint8Array(buf); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: btoa(bin), language: 'en' });
    return json({ text: String((r && r.text) || '').trim() });
  }
  return json({ error: 'Not found' }, 404);
}

// Feedback button (both desks write here; Closing Desk uses the same coll and the same message to Errol).
async function feedbackRoute(request, env, url, parts, user) {
  if (!env.DB) return json({ error: 'Feedback could not be saved (no shared store on this desk).' }, 503);
  await prSetup(env);
  const me = inboxWho(user, env);
  if (request.method === 'POST') {
    const b = await request.json().catch(() => ({}));
    const text = String(b.text || '').trim().slice(0, 4000);
    if (!text) return json({ error: 'Write what you would change first.' }, 400);
    const now = new Date().toISOString();
    const name = await inboxName(env, me).catch(() => me);
    const item = { id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), desk: 'setter', rep: me, repName: name, text, screen: String(b.screen || '').slice(0, 80), version: String(b.version || '').slice(0, 60), runId: String(b.runId || '').slice(0, 40), at: now };
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)').bind('feedback', item.id, JSON.stringify(item), now, user).run();
    // Tell Errol in the Team inbox (the desks' own message channel), so it reaches him like any team message.
    let told = false;
    try {
      await inboxSetup(env);
      const msg = 'Feedback (Setter Desk' + (item.version ? ' ' + String(item.version).replace(/^v/i, '') : '') + (item.screen ? ', ' + item.screen + ' screen' : '') + '): ' + text;
      await env.DB.prepare('INSERT INTO inbox (id, to_addr, from_addr, from_name, kind, body, meet, audio, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind('m' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), PR_ADMIN, me, name, 'text', msg.slice(0, 8000), '', null, now).run();
      await env.DB.prepare('INSERT INTO events (at, who, desk, type, ref, data) VALUES (?, ?, ?, ?, ?, ?)').bind(now, me, 'setter', 'feedback', item.id, '{}').run();
      told = true;
    } catch (e) { }
    return json({ ok: true, id: item.id, told });
  }
  if (request.method === 'GET') {
    if (!prIsAdmin(user)) return json({ error: 'Only Errol can read all feedback.' }, 403);
    const { results } = await env.DB.prepare("SELECT data FROM docs WHERE coll = 'feedback' ORDER BY updated_at DESC LIMIT 300").all();
    return json({ items: (results || []).map(r => { try { return JSON.parse(r.data); } catch (e) { return null; } }).filter(Boolean) });
  }
  return json({ error: 'Not found' }, 404);
}
