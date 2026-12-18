// ==== FACETIME server (from shared/facetime-server.js; run tools/sync-shared.py after editing) ====
// v1.0.0 (Errol, Dec 18, 2026: "I just need them to hit call and it does facetime dial"; "This needs to be on Setter as well.")
// A rented cloud Mac signed in to one Apple account places FaceTime Audio calls. A desk's Call link asks this
// server for the line; a small helper on the Mac (facetime-bridge/agent.mjs) polls here, dials, and links the
// call's sound to the caller's browser (WebRTC, one offer and one answer passed through here).
//
// One Mac, one Apple account, so ONE call at a time across both desks. A second caller gets { fallback: true }
// and the desk dials the normal way (tel: link) instead.
//
// Off unless switched on: Closing Desk needs the secret FACETIME_BRIDGE_TOKEN (the Mac helper proves itself with
// it), Setter Desk needs the plain variable FACETIME=on. Even then a Call only goes to FaceTime while the Mac
// helper has checked in during the last 45 seconds. Both desks need the DB binding (D1 bm-setter-store).
//
// Storage: table docs, collection "facetime" (not reachable through /api/store):
//   bridge      { seen, ready, info }            heartbeat, written only by the Mac helper
//   line        { active, day, count, at }       who holds the line; claimed with a compare-and-set
//   call:<id>   { id, by, desk, number, name, contactId, offer, answer, state, error, code, createdAt, ... }
//               written by the desk once (creation), then only by the Mac helper
//   seen:<id>   { at, hangup }                   written only by the caller's browser (still there / hung up)
// States: new, claimed, dialing, ringing, connected, ended, failed.
//
// Signed-in people:
//   GET  /api/facetime/status              -> { on, busy, ice }
//   POST /api/facetime/call   { number, name, contactId, offer: { type: 'offer', sdp } }
//                                          -> { id }  or  { fallback: true, reason: off | offline | busy | cap }
//   GET  /api/facetime/call/:id[?beat=1]   -> { state, answer, error, code }   (only the person who started it)
//   POST /api/facetime/call/:id/hangup     -> { ok: true }                      (no body needed; works with sendBeacon)
// The Mac helper only (header x-facetime-bridge; Closing Desk only):
//   POST /api/facetime/bridge/poll   { beat, ready, info, active } -> { job } | { hangup, why } | { active, state } | { idle: true }
//   POST /api/facetime/bridge/call/:id  { state, answer, error, code } -> { ok: true }
// Optional variables: FACETIME_DAILY_CAP (calls a day, default no cap), FACETIME_ICE (JSON list of ICE servers),
// FACETIME_USERS (comma list of sign-in emails; when set, only they get FaceTime and everyone else keeps the normal dial).
const FT_COLL = 'facetime';
const FT_BRIDGE_FRESH = 45 * 1000;      // the Mac helper checks in about every 15 seconds
const FT_SEEN_STALE = 25 * 1000;        // the caller's browser checks in every 5 seconds while a call is up
const FT_MAX_CALL = 2 * 60 * 60 * 1000; // a call older than this is hung up
const FT_KEEP_DAYS = 30;                // call records older than this are deleted
const FT_STATES = new Set(['dialing', 'ringing', 'connected', 'ended', 'failed']);
const FT_OVER = new Set(['ended', 'failed']);
const FT_DEFAULT_ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const FT_UPSERT = 'INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by';
let ftReady = false;

function ftJson(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
function ftEnabled(env) {
  return !!env.DB && (!!env.FACETIME_BRIDGE_TOKEN || String(env.FACETIME || '').toLowerCase() === 'on');
}
// A test can be limited to named people: with FACETIME_USERS set, only those sign-ins get FaceTime.
function ftAllowed(env, user) {
  const list = String(env.FACETIME_USERS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return !list.length || list.includes(String(user || '').toLowerCase());
}
async function ftEnsure(env) {
  if (ftReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
  ftReady = true;
}
async function ftRaw(env, id) {
  const row = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind(FT_COLL, id).first();
  return row ? row.data : null;
}
function ftParse(raw) { try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; } }
async function ftGet(env, id) { return ftParse(await ftRaw(env, id)); }
async function ftPut(env, id, obj, who) {
  await env.DB.prepare(FT_UPSERT).bind(FT_COLL, id, JSON.stringify(obj), new Date().toISOString(), who || '').run();
}
// Compare-and-set: write only if the doc still holds exactly what we read (or still does not exist).
async function ftCas(env, id, oldRaw, obj, who) {
  const data = JSON.stringify(obj), at = new Date().toISOString();
  const r = oldRaw === null
    ? await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO NOTHING').bind(FT_COLL, id, data, at, who || '').run()
    : await env.DB.prepare('UPDATE docs SET data = ?, updated_at = ?, updated_by = ? WHERE coll = ? AND id = ? AND data = ?').bind(data, at, who || '', FT_COLL, id, oldRaw).run();
  return !!(r && r.meta && r.meta.changes === 1);
}
function ftDay(env) {
  try { return new Date().toLocaleDateString('en-CA', { timeZone: env.TIME_ZONE || 'America/New_York' }); } catch (e) { return new Date().toISOString().slice(0, 10); }
}
// A phone number FaceTime can dial: +1 and ten digits for US and Canada, or any + number of 8 to 15 digits.
function ftNumber(n) {
  const s = String(n || '').trim(), d = s.replace(/\D/g, '');
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d[0] === '1') return '+' + d;
  if (s[0] === '+' && d.length >= 8 && d.length <= 15) return '+' + d;
  return '';
}
function ftIce(env) {
  try { const v = JSON.parse(env.FACETIME_ICE || ''); if (Array.isArray(v) && v.length) return v; } catch (e) { /* default */ }
  return FT_DEFAULT_ICE;
}
function ftCallOpen(call, now) {
  return !!call && !FT_OVER.has(call.state) && now - (call.createdAt || 0) < FT_MAX_CALL + 60000;
}
// Free the line if this call still holds it (two tries: the desk may be writing it at the same moment).
async function ftFreeLine(env, id, who) {
  for (let i = 0; i < 2; i++) {
    const raw = await ftRaw(env, 'line'), line = ftParse(raw);
    if (!line || line.active !== id) return;
    if (await ftCas(env, 'line', raw, Object.assign({}, line, { active: '' }), who)) return;
  }
}
async function ftEndCall(env, call, state, error, code, who) {
  call.state = state; call.endedAt = Date.now();
  if (error) call.error = String(error).slice(0, 200);
  if (code) call.code = String(code).slice(0, 40);
  delete call.offer; delete call.answer; // the sound-link details hold network addresses; drop them once the call is over
  await ftPut(env, 'call:' + call.id, call, who);
  await ftFreeLine(env, call.id, who);
}

async function facetime(request, env, parts, user, desk) {
  const m = request.method, a = parts[2] || '', b = parts[3] || '', c = parts[4] || '';
  const isBridge = user === 'facetime-bridge';
  if (a === 'bridge') {
    if (!isBridge || m !== 'POST' || !ftEnabled(env)) return ftJson({ error: 'Not found' }, 404);
    await ftEnsure(env);
    const body = await request.json().catch(() => ({}));
    if (b === 'poll' && !c) return ftJson(await ftBridgePoll(env, body));
    if (b === 'call' && c && parts.length === 5) return ftBridgeCall(env, c, body);
    return ftJson({ error: 'Not found' }, 404);
  }
  if (isBridge) return ftJson({ error: 'Not found' }, 404);
  const now = Date.now();

  if (a === 'status' && m === 'GET' && parts.length === 3) {
    if (!ftEnabled(env) || !ftAllowed(env, user)) return ftJson({ on: false });
    await ftEnsure(env);
    const bridge = await ftGet(env, 'bridge');
    if (!bridge || !bridge.ready || now - (bridge.seen || 0) > FT_BRIDGE_FRESH) return ftJson({ on: false });
    const line = await ftGet(env, 'line');
    return ftJson({ on: true, busy: !!(line && line.active && now - (line.at || 0) < FT_MAX_CALL + 60000), ice: ftIce(env) });
  }

  if (a === 'call' && m === 'POST' && parts.length === 3) {
    const body = await request.json().catch(() => ({}));
    const number = ftNumber(body.number), sdp = body.offer && body.offer.type === 'offer' ? String(body.offer.sdp || '') : '';
    if (!number) return ftJson({ error: 'That phone number cannot be dialed on FaceTime.' }, 400);
    if (sdp.length < 50 || sdp.length > 20000) return ftJson({ error: 'Bad sound-link offer.' }, 400);
    if (!ftEnabled(env) || !ftAllowed(env, user)) return ftJson({ fallback: true, reason: 'off' });
    await ftEnsure(env);
    const bridge = await ftGet(env, 'bridge');
    if (!bridge || !bridge.ready || now - (bridge.seen || 0) > FT_BRIDGE_FRESH) return ftJson({ fallback: true, reason: 'offline' });
    const raw = await ftRaw(env, 'line'), line = ftParse(raw) || {};
    if (line.active && ftCallOpen(await ftGet(env, 'call:' + line.active), now)) return ftJson({ fallback: true, reason: 'busy' });
    const day = ftDay(env), count = line.day === day ? (line.count || 0) : 0, cap = parseInt(env.FACETIME_DAILY_CAP || '0', 10) || 0;
    if (cap && count >= cap) return ftJson({ fallback: true, reason: 'cap' });
    const id = crypto.randomUUID().replace(/-/g, '');
    if (!(await ftCas(env, 'line', raw, { active: id, day, count: count + 1, at: now }, user))) return ftJson({ fallback: true, reason: 'busy' });
    await ftPut(env, 'seen:' + id, { at: now, hangup: false }, user);
    await ftPut(env, 'call:' + id, {
      id, by: user, desk: desk || '', number, name: String(body.name || '').slice(0, 80), contactId: String(body.contactId || '').slice(0, 40),
      offer: sdp, state: 'new', createdAt: now,
    }, user);
    // Old call records go once a month's worth has passed (cheap: one indexed delete).
    try { await env.DB.prepare("DELETE FROM docs WHERE coll = ? AND updated_at < ? AND (id LIKE 'call:%' OR id LIKE 'seen:%')").bind(FT_COLL, new Date(now - FT_KEEP_DAYS * 86400000).toISOString()).run(); } catch (e) { /* not worth failing a call over */ }
    return ftJson({ id });
  }

  if (a === 'call' && /^[a-f0-9]{32}$/.test(b)) {
    if (!env.DB) return ftJson({ error: 'Not found' }, 404);
    await ftEnsure(env);
    const call = await ftGet(env, 'call:' + b);
    if (!call || call.by !== user) return ftJson({ error: 'Not found' }, 404);
    if (m === 'GET' && !c) {
      // ?beat=1 (every few seconds) says the caller's browser is still there. It never un-does a hang-up.
      if (new URL(request.url).searchParams.get('beat') === '1' && !FT_OVER.has(call.state)) {
        await env.DB.prepare("UPDATE docs SET data = ?, updated_at = ? WHERE coll = ? AND id = ? AND data NOT LIKE '%\"hangup\":true%'")
          .bind(JSON.stringify({ at: now, hangup: false }), new Date(now).toISOString(), FT_COLL, 'seen:' + b).run();
      }
      return ftJson({ state: call.state, answer: call.answer ? { type: 'answer', sdp: call.answer } : null, error: call.error || '', code: call.code || '' });
    }
    if (m === 'POST' && c === 'hangup' && parts.length === 5) {
      await ftPut(env, 'seen:' + b, { at: now, hangup: true }, user);
      return ftJson({ ok: true });
    }
  }
  return ftJson({ error: 'Not found' }, 404);
}

async function ftBridgePoll(env, body) {
  const now = Date.now(), who = 'facetime-bridge';
  if (body.beat) await ftPut(env, 'bridge', { seen: now, ready: !!body.ready, info: String(body.info || '').slice(0, 300) }, who);
  const line = await ftGet(env, 'line');
  if (!line || !line.active) return { idle: true };
  const id = line.active, call = await ftGet(env, 'call:' + id);
  if (!call || FT_OVER.has(call.state)) { await ftFreeLine(env, id, who); return { idle: true }; }
  const seen = (await ftGet(env, 'seen:' + id)) || { at: call.createdAt };
  const why = seen.hangup ? 'user' : now - (seen.at || 0) > FT_SEEN_STALE ? 'gone' : now - call.createdAt > FT_MAX_CALL ? 'long' : '';
  if (call.state === 'new') {
    if (why) { await ftEndCall(env, call, 'ended', 'Stopped before it was dialed.', 'cancelled', who); return { idle: true }; }
    call.state = 'claimed'; call.claimedAt = now;
    await ftPut(env, 'call:' + id, call, who);
    return { job: { id, number: call.number, name: call.name || '', offer: { type: 'offer', sdp: call.offer }, ice: ftIce(env) } };
  }
  // The helper restarted in the middle of a call and no longer knows it: close the call so the line frees up.
  if (String(body.active || '') !== id) { await ftEndCall(env, call, 'failed', 'The Mac helper restarted during the call.', 'restart', who); return { idle: true }; }
  if (why) return { hangup: id, why };
  return { active: id, state: call.state };
}

async function ftBridgeCall(env, id, body) {
  const who = 'facetime-bridge';
  if (!/^[a-f0-9]{32}$/.test(id)) return ftJson({ error: 'Not found' }, 404);
  const call = await ftGet(env, 'call:' + id);
  if (!call) return ftJson({ error: 'Not found' }, 404);
  if (FT_OVER.has(call.state)) return ftJson({ ok: true, over: true });
  const state = FT_STATES.has(body.state) ? body.state : call.state;
  if (FT_OVER.has(state)) { await ftEndCall(env, call, state, body.error, body.code, who); return ftJson({ ok: true }); }
  if (body.answer && body.answer.type === 'answer' && typeof body.answer.sdp === 'string' && body.answer.sdp.length < 20000) call.answer = body.answer.sdp;
  if (state === 'connected' && call.state !== 'connected') call.connectedAt = Date.now();
  call.state = state;
  await ftPut(env, 'call:' + id, call, who);
  return ftJson({ ok: true });
}
// ==== END FACETIME server ====
