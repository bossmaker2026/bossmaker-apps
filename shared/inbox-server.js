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
