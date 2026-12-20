// Boss Maker Command Center — server (Cloudflare Pages advanced mode).
// Holds every API key; the browser never sees them. Version is shown in the page.
//
// Environment (Cloudflare Pages > Settings > Variables and secrets):
//   SESSION_SECRET      long random string (secret)
//   USERS               JSON list of users, see README (secret)
//   GHL_TOKEN           HighLevel Private Integration Token for The Boss Maker sub-account (secret). Optional since
//                       v1.4.0: without it, HighLevel is read through the Setter Desk's read-only relay.
//   CC_RELAY_KEY        shared key for that relay (secret, made by a script, never typed; same value on bm-setter-desk)
//   GHL_RELAY_URL       optional, default https://setter.thebossmaker.com/voice/cc-read
//   GHL_LOCATION_ID     WvkHlM6U3y7H35pOKYLg
//   GHL_CLOSER_USER_ID  KovStUJUyA20Wy8BacBk  (whose calendar counts as sales calls)
//   GHL_CLOSER_USER_IDS optional, v1.6.0: comma list of HighLevel user ids. When set, each listed person's calendar is
//                       read. When not set, the calendar above is read as before, plus every appointment on
//                       Consultation Call v2.0 whoever owns it, so a new closer counts without a settings change.
//   WHOP_API_KEY        Whop Account API key, read-only permissions (secret)
//   WHOP_ACCOUNT_ID     biz_5OaXG4PcFPu5xA
//   FATHOM_API_KEY      optional (secret)
//   META_ACCESS_TOKEN   optional, Meta system-user token with ads_read (secret)
//   META_AD_ACCOUNT_ID  optional, e.g. act_1234567890
//   META_API_VERSION    optional, default v23.0
//   TZ_NAME             optional, default America/New_York
// Binding: KV namespace bound as PAYROLL (stores the payroll list).
// Binding (optional, v1.5.0): D1 database bm-setter-store bound as DESK_DB. The Closing Desk live feed reads it
//   (SELECT only). Without the binding the feed stays hidden.

const VERSION = '1.6.0';

// ---------- Cloudflare Access sign-in (v1.2.0) ----------
// Behind Cloudflare Access, every request carries a signed token (Cf-Access-Jwt-Assertion). It is checked against the
// team's public keys, so a copied header alone never signs anyone in. Who gets what:
//   ACCESS_TEAM_DOMAIN  e.g. thebossmaker.cloudflareaccess.com (required for Access sign-in)
//   ACCESS_AUD          optional: the Access application's AUD tag, to accept only tokens issued for this app
//   OWNER_EMAILS        comma list: see everything
//   SALES_EMAILS        comma list: Overview, Leads and Sales calls only
// The password sign-in (USERS) still works as a fallback.
let ACCESS_KEYS = { at: 0, keys: [] };
async function accessKeys(team) {
  if (Date.now() - ACCESS_KEYS.at < 3600e3 && ACCESS_KEYS.keys.length) return ACCESS_KEYS.keys;
  const r = await fetch('https://' + team + '/cdn-cgi/access/certs'); const d = await r.json();
  ACCESS_KEYS = { at: Date.now(), keys: d.keys || [] }; return ACCESS_KEYS.keys;
}
const emailList = (s) => String(s || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
async function accessUser(env, req) {
  const team = env.ACCESS_TEAM_DOMAIN; if (!team) return null;
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  const token = req.headers.get('Cf-Access-Jwt-Assertion') || (m && m[1]); if (!token) return null;
  const [h, p, sig] = token.split('.'); if (!h || !p || !sig) return null;
  try {
    const head = JSON.parse(new TextDecoder().decode(b64uDecode(h))); const pay = JSON.parse(new TextDecoder().decode(b64uDecode(p)));
    if (head.alg !== 'RS256') return null;
    const jwk = (await accessKeys(team)).find((k) => k.kid === head.kid); if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uDecode(sig), enc.encode(h + '.' + p)); if (!ok) return null;
    if (!pay.exp || pay.exp * 1000 < Date.now()) return null;
    if (pay.iss && pay.iss !== 'https://' + team) return null;
    if (env.ACCESS_AUD) { const aud = Array.isArray(pay.aud) ? pay.aud : [pay.aud]; if (!aud.includes(env.ACCESS_AUD)) return null; }
    const email = String(pay.email || '').toLowerCase(); if (!email) return null;
    const role = emailList(env.OWNER_EMAILS).includes(email) ? 'owner' : emailList(env.SALES_EMAILS).includes(email) ? 'sales' : null;
    if (!role) return null;
    return { email, name: email.split('@')[0], role, via: 'access' };
  } catch { return null; }
}
const GHL = 'https://services.leadconnectorhq.com';
const WHOP = 'https://api.whop.com/api/v1';
const FATHOM = 'https://api.fathom.ai/external/v1';
const INSTANTLY = 'https://api.instantly.ai/api/v2';
const SALES_PIPELINE = 'tdBpLHl7X6ejYbSLihsb';
const DEAL_PIPELINES = ['bFXHti2GcN3TSLYbeZsc', 'QCJUMmsS3xDuSxycFX3E', 'oosMogPqwj49WvkLwmMZ', 'tK04xBQ1lBEEyexVC8J5'];
const CACHE_SECONDS = 60;
const SESSION_HOURS = 12;
const OWNER_ONLY_SOURCES = ['txns', 'whopPay', 'whopMem', 'deals', 'ads', 'email', 'disputes', 'fulfill'];

// ---------- small helpers ----------
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uDecode = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const timingSafeEqual = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

// Password hashes look like: pbkdf2$<iterations>$<salt b64url>$<hash b64url> (made with tools/hash-password.mjs)
async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = parseInt(parts[1], 10); const salt = b64uDecode(parts[2]);
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return timingSafeEqual(b64u(bits), parts[3]);
}

function users(env) { try { return JSON.parse(env.USERS || '[]'); } catch { return []; } }

async function makeSession(env, user) {
  const body = b64u(enc.encode(JSON.stringify({ e: user.email, n: user.name, r: user.role, x: Date.now() + SESSION_HOURS * 3600e3 })));
  return body + '.' + (await hmac(env.SESSION_SECRET, body));
}

async function readSession(env, req) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)bmcc=([^;]+)/);
  if (!m || !env.SESSION_SECRET) return null;
  const [body, sig] = m[1].split('.');
  if (!body || !sig || !timingSafeEqual(sig, await hmac(env.SESSION_SECRET, body))) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(b64uDecode(body)));
    if (!s.x || s.x < Date.now()) return null;
    const u = users(env).find((x) => String(x.email).toLowerCase() === String(s.e).toLowerCase());
    if (!u) return null; // removed users lose access at once
    return { email: u.email, name: u.name || u.email, role: u.role === 'owner' ? 'owner' : 'sales' };
  } catch { return null; }
}

const cookie = (value, maxAge) => `bmcc=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// ---------- time windows in the business time zone ----------
function zonedParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month - 1, d: +p.day, h: +p.hour % 24 };
}
// UTC ms of local midnight for a calendar day in tz (handles daylight saving).
function zonedMidnight(y, m, d, tz) {
  for (const off of [4, 5, 3, 6, 7, 8, 9, 10, 0, 1, 2, 11, 12]) {
    const t = Date.UTC(y, m, d, off); const p = zonedParts(t, tz);
    const want = new Date(Date.UTC(y, m, d)); if (p.h === 0 && p.y === want.getUTCFullYear() && p.m === want.getUTCMonth() && p.d === want.getUTCDate()) return t;
  }
  return Date.UTC(y, m, d, 5);
}
function windows(tz) {
  const now = zonedParts(Date.now(), tz);
  const day = (offset) => { const x = new Date(Date.UTC(now.y, now.m, now.d + offset)); return zonedMidnight(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate(), tz); };
  const monthStart = zonedMidnight(now.y, now.m, 1, tz);
  return { monthStart, callsEnd: day(16), weekEnd: day(1), weekStart: day(-6), tenDaysAgo: day(-9), today: day(0) };
}

// ---------- upstream calls ----------
// v1.4.0: with no GHL_TOKEN here, HighLevel reads go through the Setter Desk's read-only relay (/voice/cc-read),
// which holds the HighLevel token. Reads asked for in the same moment travel as one request (up to 20 each).
const RELAY_URL_DEFAULT = 'https://setter.thebossmaker.com/voice/cc-read';
let relayQueue = null;
function relayCall(env, spec) {
  return new Promise((resolve, reject) => {
    if (!relayQueue) { const q = relayQueue = []; Promise.resolve().then(() => { relayQueue = null; relayFlush(env, q); }); }
    relayQueue.push({ spec, resolve, reject });
  });
}
async function relayFlush(env, q) {
  try {
    for (let i = 0; i < q.length; i += 20) {
      const part = q.slice(i, i + 20);
      const r = await fetch(env.GHL_RELAY_URL || RELAY_URL_DEFAULT, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CC-Key': env.CC_RELAY_KEY }, body: JSON.stringify({ calls: part.map((x) => x.spec) }) });
      const text = await r.text(); let d = null; try { d = JSON.parse(text); } catch { /* not JSON */ }
      if (!r.ok || !d || !Array.isArray(d.results)) throw new Error('HighLevel link through the Setter Desk answered ' + r.status + ((d && d.error) ? ': ' + d.error : ''));
      part.forEach((x, k) => x.resolve(d.results[k] || { status: 502, data: { message: 'No answer.' } }));
    }
  } catch (e) { q.forEach((x) => x.reject(e)); }
}
async function ghl(env, path, { method = 'GET', query = {}, body, version = '2021-07-28' } = {}) {
  let status; let data;
  if (env.GHL_TOKEN) {
    const url = new URL(GHL + path); Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, String(v)));
    const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + env.GHL_TOKEN, Version: version, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
    status = r.status;
  } else if (env.CC_RELAY_KEY) {
    const a = await relayCall(env, { method, path, query, body, version }); status = a.status; data = a.data;
  } else throw new Error('HighLevel is not connected (GHL_TOKEN is missing).');
  if (status < 200 || status > 299) { const m = data && (data.message || data.error || data.raw); throw new Error('HighLevel ' + status + ': ' + String(Array.isArray(m) ? m.join('; ') : (m || 'no details')).slice(0, 200)); }
  return { success: true, data }; // same shape the dashboard's loaders read
}
// v1.4.0: live DM chats. Instagram and Messenger conversations, newest message first. Read-only, kept 10 seconds,
// no database involved. startedAt is when the chat was first created in HighLevel.
const DM_CACHE_SECONDS = 10;
const DM_TYPES = { TYPE_INSTAGRAM: 'Instagram', TYPE_FACEBOOK: 'Messenger' };
async function dmFeed(env, ctx) {
  const cache = caches.default; const key = new Request('https://cache.internal/bmcc-dm-v' + VERSION);
  const hit = await cache.match(key); if (hit) return hit.json();
  const loc = env.GHL_LOCATION_ID || 'WvkHlM6U3y7H35pOKYLg'; const errors = [];
  const lists = await Promise.all(Object.keys(DM_TYPES).map((t) => ghl(env, '/conversations/search', { query: { locationId: loc, limit: 40, sort: 'desc', sortBy: 'last_message_date', lastMessageType: t }, version: '2021-04-15' })
    .then((a) => (a.data && a.data.conversations) || [])
    .catch((e) => { errors.push(DM_TYPES[t] + ': ' + String((e && e.message) || e).slice(0, 160)); return []; })));
  const chats = [].concat(...lists).map((c) => ({
    id: String(c.id || ''), contactId: String(c.contactId || ''), name: clean(c.fullName || c.contactName || 'No name yet', 80),
    channel: DM_TYPES[c.lastMessageType] || 'DM', last: clean(c.lastMessageBody, 280), dir: c.lastMessageDirection === 'inbound' ? 'in' : 'out',
    lastAt: Number(c.lastMessageDate) || 0, startedAt: Number(c.dateAdded) || 0, unread: Number(c.unreadCount) || 0
  })).filter((c) => c.id).sort((a, b) => b.lastAt - a.lastAt).slice(0, 60);
  const payload = { at: new Date().toISOString(), now: Date.now(), loc, chats, error: errors.join(' · ') };
  if (!errors.length) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=' + DM_CACHE_SECONDS } })));
  return payload;
}
// ---------- Closing Desk live feed (v1.5.0) ----------
// Errol, Dec 17: "I can get a direct feed from closing desk too... what they're doing, length of calls... insight into
// what's going on real time." Reads the desks' shared database (bm-setter-store, bound as DESK_DB): who is on a desk right
// now (team table) and the Closing Desk's own call records (docs, coll closercalls): status, step, timer, outcome.
// SELECT only, two small queries, cached 20 seconds. Practice calls and Private mode calls are never saved, so never shown.
const DESK_CACHE_SECONDS = 20;
async function deskFeed(env, ctx) {
  if (!env.DESK_DB) return { connected: false };
  const cache = caches.default; const key = new Request('https://cache.internal/bmcc-desk-v' + VERSION);
  const hit = await cache.match(key); if (hit) return hit.json();
  const now = Date.now(); let team = []; let calls = []; let error = '';
  try {
    const res = await env.DESK_DB.batch([
      env.DESK_DB.prepare('SELECT name, desk, last_seen, oncall FROM team'),
      env.DESK_DB.prepare("SELECT id, updated_at, json_extract(data,'$.status') status, json_extract(data,'$.stage') stage, json_extract(data,'$.type') type, json_extract(data,'$.closer') closer, json_extract(data,'$.outcome') outcome, json_extract(data,'$.timer.base') base, json_extract(data,'$.timer.running') running, json_extract(data,'$.timer.since') since, json_extract(data,'$.createdAt') created, json_extract(data,'$.endedAt') ended, json_extract(data,'$.prospect.name') prospect FROM docs WHERE coll = 'closercalls' ORDER BY updated_at DESC LIMIT 30"),
    ]);
    const ms = (v) => { const t = Date.parse(String(v || '')); return isNaN(t) ? 0 : t; };
    team = ((res[0] && res[0].results) || []).map((t) => { const seen = ms(t.last_seen); return { name: clean(String(t.name || '').split(' ')[0], 40), desk: clean(t.desk, 20), online: seen > now - 70000, onCall: !!t.oncall && seen > now - 70000, lastSeen: seen }; })
      .filter((t) => t.name && t.lastSeen).sort((a, b) => b.lastSeen - a.lastSeen);
    calls = ((res[1] && res[1].results) || []).map((c) => ({ id: String(c.id || ''), closer: clean(c.closer, 60), prospect: clean(c.prospect, 80), type: clean(c.type, 20), status: clean(c.status, 12),
      stage: clean(c.stage, 30), outcome: clean(c.outcome, 60), base: Math.max(0, Number(c.base) || 0), running: !!c.running, since: Number(c.since) || 0,
      createdAt: ms(c.created), updatedAt: ms(c.updated_at), endedAt: ms(c.ended) })).filter((c) => c.id);
  } catch (e) { error = String((e && e.message) || e).slice(0, 200); }
  const payload = { connected: true, at: new Date(now).toISOString(), now, team, calls, error };
  if (!error) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=' + DESK_CACHE_SECONDS } })));
  return payload;
}
async function whop(env, path, query = {}) {
  if (!env.WHOP_API_KEY) throw new Error('Whop is not connected (WHOP_API_KEY is missing).');
  const url = new URL(WHOP + path);
  Object.entries(query).forEach(([k, v]) => (Array.isArray(v) ? v.forEach((x) => url.searchParams.append(k, x)) : url.searchParams.set(k, String(v))));
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + env.WHOP_API_KEY, Accept: 'application/json' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Whop ' + r.status + ': ' + ((data && data.error && (data.error.message || data.error)) || r.statusText));
  return data;
}
async function fathom(env) {
  if (!env.FATHOM_API_KEY) throw new Error('Fathom is not connected (FATHOM_API_KEY is missing).');
  const items = []; let cursor = '';
  for (let page = 0; page < 2; page++) {
    const url = new URL(FATHOM + '/meetings'); if (cursor) url.searchParams.set('cursor', cursor);
    const r = await fetch(url, { headers: { 'X-Api-Key': env.FATHOM_API_KEY } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Fathom ' + r.status);
    items.push(...(data.items || [])); cursor = data.next_cursor; if (!cursor) break;
  }
  return { items };
}

// Instantly (cold email). Read-only: campaign totals, last 14 days by day, and sending inboxes.
async function instantly(env, path, query = {}) {
  const url = new URL(INSTANTLY + path); Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, String(v)));
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + env.INSTANTLY_API_KEY, Accept: 'application/json' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Instantly ' + r.status + ': ' + ((data && (data.message || data.error)) || r.statusText));
  return data;
}
async function emailSource(env, tz) {
  if (!env.INSTANTLY_API_KEY) return { connected: false };
  const w = windows(tz); const fmt = (ms) => { const p = zonedParts(ms, tz); return p.y + '-' + String(p.m + 1).padStart(2, '0') + '-' + String(p.d).padStart(2, '0'); };
  const start = fmt(w.today - 13 * 864e5); const end = fmt(w.today);
  const [campaigns, daily, accounts] = await Promise.all([
    instantly(env, '/campaigns/analytics'),
    instantly(env, '/campaigns/analytics/daily', { start_date: start, end_date: end }).catch(() => []),
    instantly(env, '/accounts', { limit: 100 }).catch(() => ({ items: [] }))
  ]);
  return { connected: true, start, end, campaigns: Array.isArray(campaigns) ? campaigns : (campaigns.items || []), daily: Array.isArray(daily) ? daily : (daily.items || []), accounts: (accounts && (accounts.items || accounts)) || [] };
}
// Fulfillment Desk clients, read straight from its D1 database (bind it as FULFILL_DB). Optional.
async function fulfillSource(env) {
  if (!env.FULFILL_DB) return { connected: false };
  const c = await env.FULFILL_DB.prepare("SELECT id, data, updated_at FROM docs WHERE coll = 'fd_clients' ORDER BY updated_at DESC LIMIT 200").all();
  const a = await env.FULFILL_DB.prepare("SELECT data FROM docs WHERE coll = 'fd_approvals' LIMIT 500").all();
  const clients = (c.results || []).map((r) => { try { return Object.assign(JSON.parse(r.data), { updatedAt: r.updated_at }); } catch { return null; } }).filter(Boolean);
  const approvals = (a.results || []).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter((x) => x && x.state === 'open');
  return { connected: true, clients, openApprovals: approvals.map((x) => ({ clientId: x.clientId || '', what: x.what || x.title || '' })) };
}

// Ad platforms. Each adapter returns rows of one shape, so more platforms can be added later:
// {platform, campaign, adset, ad, adId, spend, impressions, clicks, platformLeads}
const AD_PLATFORMS = {
  async meta(env, since, until) {
    if (!env.META_ACCESS_TOKEN || !env.META_AD_ACCOUNT_ID) return null; // not configured
    const v = env.META_API_VERSION || 'v23.0';
    const acct = String(env.META_AD_ACCOUNT_ID).startsWith('act_') ? env.META_AD_ACCOUNT_ID : 'act_' + env.META_AD_ACCOUNT_ID;
    let url = new URL(`https://graph.facebook.com/${v}/${acct}/insights`);
    url.searchParams.set('level', 'ad');
    url.searchParams.set('fields', 'campaign_name,adset_name,ad_name,ad_id,spend,impressions,clicks,actions');
    url.searchParams.set('time_range', JSON.stringify({ since, until }));
    url.searchParams.set('limit', '200');
    url.searchParams.set('access_token', env.META_ACCESS_TOKEN);
    const rows = [];
    for (let page = 0; page < 5 && url; page++) {
      const r = await fetch(url); const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) throw new Error('Meta ' + r.status + ': ' + ((data.error && data.error.message) || r.statusText));
      (data.data || []).forEach((x) => {
        const leads = (x.actions || []).filter((a) => /lead|complete_registration|submit_application/i.test(a.action_type)).reduce((m, a) => Math.max(m, Number(a.value) || 0), 0);
        rows.push({ platform: 'Meta', campaign: x.campaign_name || '', adset: x.adset_name || '', ad: x.ad_name || '', adId: x.ad_id || '', spend: Number(x.spend) || 0, impressions: Number(x.impressions) || 0, clicks: Number(x.clicks) || 0, platformLeads: leads });
      });
      url = data.paging && data.paging.next ? new URL(data.paging.next) : null;
    }
    return rows;
  }
  // Add google(env, since, until) and linkedin(env, since, until) here with the same row shape.
};

async function adsSource(env, tz) {
  const w = windows(tz); const fmt = (ms) => { const p = zonedParts(ms, tz); return p.y + '-' + String(p.m + 1).padStart(2, '0') + '-' + String(p.d).padStart(2, '0'); };
  const since = fmt(w.tenDaysAgo); const until = fmt(w.today);
  const out = { since, until, platforms: [], rows: [] };
  for (const [name, fn] of Object.entries(AD_PLATFORMS)) {
    const rows = await fn(env, since, until);
    if (rows) { out.platforms.push(name); out.rows.push(...rows); }
  }
  return out;
}

// v1.6.0: sales calls for every closer, not one. GHL_CLOSER_USER_IDS (comma list) reads each listed person's calendar.
// Without it: the one calendar user as before (GHL_CLOSER_USER_ID), plus every appointment on Consultation Call v2.0
// whoever it is assigned to. An appointment that comes back twice is counted once. Reads only, same relay as before.
const SALES_CALENDAR_ID = 'R3zVS21uFquMEHFNPLtq'; // Consultation Call v2.0
async function callsSource(env, loc, w) {
  const ids = String(env.GHL_CLOSER_USER_IDS || '').split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9]{10,40}$/.test(s));
  const asks = ids.length ? ids.map((userId) => ({ userId })) : [{ userId: env.GHL_CLOSER_USER_ID || 'KovStUJUyA20Wy8BacBk' }, { calendarId: SALES_CALENDAR_ID }];
  const answers = await Promise.all(asks.map((q) => ghl(env, '/calendars/events', { query: Object.assign({ locationId: loc, startTime: w.monthStart, endTime: w.callsEnd }, q), version: '2021-04-15' })));
  const seen = new Set(); const events = [];
  for (const a of answers) for (const e of ((a && a.data && a.data.events) || [])) { if (!e || !e.id || seen.has(e.id)) continue; seen.add(e.id); events.push(e); }
  return { success: true, data: { events } }; // same shape one read gave, so the dashboard's loader is unchanged
}

function sourceJobs(env) {
  const loc = env.GHL_LOCATION_ID || 'WvkHlM6U3y7H35pOKYLg'; const tz = env.TZ_NAME || 'America/New_York'; const w = windows(tz);
  const salesFilter = { field: 'pipeline_id', operator: 'eq', value: SALES_PIPELINE };
  const oppSearch = (body) => ghl(env, '/opportunities/search', { method: 'POST', body: Object.assign({ locationId: loc }, body) });
  return {
    leads: () => oppSearch({ limit: 100, filters: [salesFilter], sort: [{ field: 'date_added', direction: 'desc' }] }),
    stages: () => oppSearch({ limit: 1, filters: [salesFilter] }),
    weekly: async () => {
      const weeks = [];
      for (let k = 7; k >= 0; k--) {
        const gte = new Date(w.weekStart - k * 7 * 864e5).toISOString(); const lte = new Date(w.weekEnd - k * 7 * 864e5).toISOString();
        weeks.push({ weekStart: gte, answer: oppSearch({ limit: 1, filters: [salesFilter, { field: 'date_added', operator: 'range', value: { gte, lte } }] }) });
      }
      return Promise.all(weeks.map(async (x) => ({ weekStart: x.weekStart, answer: await x.answer })));
    },
    convos: () => ghl(env, '/conversations/search', { query: { locationId: loc, limit: 100, sort: 'desc', sortBy: 'last_message_date' }, version: '2021-04-15' }),
    calls: () => callsSource(env, loc, w),
    txns: () => ghl(env, '/payments/transactions', { query: { altId: loc, altType: 'location', limit: 100, paymentMode: 'live' } }),
    deals: () => oppSearch({ limit: 50, filters: [{ group: 'OR', filters: DEAL_PIPELINES.map((p) => ({ field: 'pipeline_id', operator: 'eq', value: p })) }], sort: [{ field: 'date_added', direction: 'desc' }] }),
    whopPay: () => whop(env, '/payments', { account_id: env.WHOP_ACCOUNT_ID || 'biz_5OaXG4PcFPu5xA', first: 100 }),
    whopMem: () => whop(env, '/memberships', { account_id: env.WHOP_ACCOUNT_ID || 'biz_5OaXG4PcFPu5xA', first: 100, statuses: ['active', 'trialing', 'past_due'] }),
    fathom: () => fathom(env),
    ads: () => adsSource(env, tz),
    email: () => emailSource(env, tz),
    // Disputes need the key's payment:dispute:read permission; without it the page says so instead of failing.
    disputes: () => whop(env, '/disputes', { account_id: env.WHOP_ACCOUNT_ID || 'biz_5OaXG4PcFPu5xA', first: 50 }).catch((e) => ({ data: [], note: String(e.message || e).slice(0, 200) })),
    fulfill: () => fulfillSource(env)
  };
}

async function allData(env, role, ctx, force) {
  const cache = caches.default; const key = new Request('https://cache.internal/bmcc-data-' + role + '-v' + VERSION);
  if (!force) { const hit = await cache.match(key); if (hit) return hit.json(); }
  const jobs = sourceJobs(env); const names = Object.keys(jobs).filter((n) => role === 'owner' || OWNER_ONLY_SOURCES.indexOf(n) < 0);
  const sources = {}; const errors = {};
  await Promise.all(names.map(async (n) => { try { sources[n] = await jobs[n](); } catch (e) { errors[n] = String((e && e.message) || e).slice(0, 300); } }));
  const payload = { at: new Date().toISOString(), role, sources, errors };
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=' + CACHE_SECONDS } })));
  return payload;
}

// ---------- payroll (owner only, kept in KV) ----------
const PAYROLL_SEED = [
  { id: 'andrae', name: 'Andrae Solomon', role: 'Setter (Enrollment Specialist)', amount: 1250, method: 'ACH to Payoneer (USD)', notes: '$2,500/month base; plus $500 per enrollment on cash collected, show-rate kicker and 10% of kit/Workspace sales he touched' },
  { id: 'jane', name: 'Jane (Rhojane Amora)', role: 'Tech VA (HighLevel workflows, funnels)', amount: 600, method: '', notes: "From the $1,200/month you gave for Jane and tech. Confirm her amount and how she's paid" }
];
async function payrollList(env) {
  if (!env.PAYROLL) throw new Error('Payroll storage is not set up (bind a KV namespace as PAYROLL).');
  let raw = await env.PAYROLL.get('list');
  if (raw == null) { await env.PAYROLL.put('list', JSON.stringify(PAYROLL_SEED)); raw = JSON.stringify(PAYROLL_SEED); }
  return JSON.parse(raw);
}
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

// ---------- router ----------
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url); const path = url.pathname;
    try {
      if (path === '/api/login' && req.method === 'POST') {
        const { email, password } = await req.json().catch(() => ({}));
        const u = users(env).find((x) => String(x.email).toLowerCase() === String(email || '').trim().toLowerCase());
        const ok = u && (await verifyPassword(String(password || ''), u.hash));
        if (!ok) { await new Promise((r) => setTimeout(r, 800)); return json({ error: 'Wrong email or password.' }, 401); }
        if (!env.SESSION_SECRET) return json({ error: 'Server is missing SESSION_SECRET.' }, 500);
        return json({ ok: true }, 200, { 'set-cookie': cookie(await makeSession(env, u), SESSION_HOURS * 3600) });
      }
      if (path === '/api/logout') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });

      if (path.startsWith('/api/')) {
        const me = (await accessUser(env, req)) || (await readSession(env, req));
        if (!me) return json({ error: 'Please sign in.' }, 401);
        if (path === '/api/me') return json({ ...me, version: VERSION });
        if (path === '/api/data') return json(await allData(env, me.role, ctx, url.searchParams.get('fresh') === '1'));
        if (path === '/api/dm') return json(await dmFeed(env, ctx)); // live DM chats: owner and sales
        if (path === '/api/desk') { // Closing Desk live feed: owner only
          if (me.role !== 'owner') return json({ error: 'Only the owner can see the desk feed.' }, 403);
          return json(await deskFeed(env, ctx));
        }
        if (path === '/api/payroll') {
          if (me.role !== 'owner') return json({ error: 'Only the owner can see payroll.' }, 403);
          let list = await payrollList(env);
          if (req.method === 'GET') return json({ rows: list });
          if (req.method === 'POST') {
            const b = await req.json().catch(() => ({}));
            const row = { id: clean(b.id, 40) || crypto.randomUUID().slice(0, 12), name: clean(b.name, 80), role: clean(b.role, 80), amount: Math.max(0, Math.round(Number(b.amount) || 0)), method: clean(b.method, 80), notes: clean(b.notes, 200) };
            if (!row.name) return json({ error: 'Name is required.' }, 400);
            list = list.filter((r) => r.id !== row.id).concat([row]);
            await env.PAYROLL.put('list', JSON.stringify(list)); return json({ rows: list });
          }
          if (req.method === 'DELETE') {
            const id = url.searchParams.get('id'); list = list.filter((r) => r.id !== id);
            await env.PAYROLL.put('list', JSON.stringify(list)); return json({ rows: list });
          }
          return json({ error: 'Method not allowed' }, 405);
        }
        if (path === '/api/settings') {
          if (me.role !== 'owner') return json({ error: 'Only the owner can change settings.' }, 403);
          if (!env.PAYROLL) return json({ error: 'Storage is not set up (bind a KV namespace as PAYROLL).' }, 500);
          if (req.method === 'POST') {
            const b = await req.json().catch(() => ({}));
            const st = { cashOnHand: Math.max(0, Math.round(Number(b.cashOnHand) || 0)), cashAsOf: new Date().toISOString().slice(0, 10), setterTarget: Math.max(1, Math.min(500, Math.round(Number(b.setterTarget) || 40))) };
            await env.PAYROLL.put('settings', JSON.stringify(st)); return json({ settings: st });
          }
          const raw = await env.PAYROLL.get('settings');
          return json({ settings: raw ? JSON.parse(raw) : { cashOnHand: null, cashAsOf: '', setterTarget: 40 } });
        }
        return json({ error: 'Not found' }, 404);
      }
      // Everything else is the page itself (it holds no data until sign-in).
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: String((e && e.message) || e).slice(0, 300) }, 500);
    }
  }
};
