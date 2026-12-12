// ==== TEAM INBOX server (from shared/inbox-server.js; run tools/sync-shared.py after editing) ====
// Team messages, voice notes, video-call rings and Errol's daily agenda, shared by every desk through the
// one D1 database (bm-setter-store). Routes, all behind Cloudflare Access (the caller is the Access email):
//   GET  /api/inbox?desk=setter          -> { me, team, messages, room, ring }   (also marks me as online)
//   POST /api/inbox                      { to, kind: text|voice|ring|agenda|missed, body, audio?, meet? } -> { ok, id }
//   DELETE /api/inbox/:id                delete a message (its sender, or Errol for any message he is in)
//   POST /api/inbox/read                 { with }       mark messages from that person to me as read
//   POST /api/inbox/answer               { id, answer: joined|declined }
//   GET  /api/inbox/audio/:id            the voice note (only for its sender or receiver)
//   POST /api/inbox/room                 { url }        the team's standing Google Meet room (Errol; optional now)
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
    const { results: msgs } = await env.DB.prepare("SELECT id, to_addr, from_addr, from_name, kind, body, meet, CASE WHEN audio IS NULL THEN 0 ELSE 1 END AS has_audio, created_at, read_at, answer FROM inbox WHERE (to_addr = ? OR from_addr = ? OR to_addr = 'team') AND created_at >= ? ORDER BY created_at DESC LIMIT 300").bind(me, me, since).all();
    const room = await env.DB.prepare('SELECT data FROM docs WHERE coll = ? AND id = ?').bind('teamconfig', 'meet').first();
    const ringCut = new Date(Date.now() - 90 * 1000).toISOString();
    const ring = (msgs || []).find(m => m.kind === 'ring' && m.to_addr === me && !m.answer && m.created_at >= ringCut) || null;
    const view = t => { const online = !!t.last_seen && t.last_seen >= new Date(Date.now() - 70 * 1000).toISOString(); return { email: t.email, name: t.name, desk: t.desk, last_seen: t.last_seen, online, busy: inboxBusy(t, now), busy_until: t.status === 'busy' ? (t.status_until || '') : '' }; };
    const mine = (team || []).find(t => t.email === me);
    return inboxJson({ me: { email: me, name: myName, busy: mine ? inboxBusy(mine, now) : '', busy_until: mine && mine.status === 'busy' ? (mine.status_until || '') : '' }, team: (team || []).map(view), messages: msgs || [], room: room ? JSON.parse(room.data).url : '', ring, now });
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
  if (request.method === 'POST' && sub === 'room') {
    const b = await request.json().catch(() => ({}));
    const u = String(b.url || '').trim();
    if (!/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(u)) return inboxJson({ error: 'Paste a Google Meet link like https://meet.google.com/abc-defg-hij' }, 400);
    await env.DB.prepare('INSERT INTO docs (coll, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind('teamconfig', 'meet', JSON.stringify({ url: u }), now, me).run();
    return inboxJson({ ok: true, room: u });
  }
  return inboxJson({ error: 'Not found' }, 404);
}
// ==== END TEAM INBOX server ====
