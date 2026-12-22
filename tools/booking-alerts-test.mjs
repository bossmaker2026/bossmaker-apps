// Practice run for Setter Desk 3.11.0 booking alerts. In-memory database, fake HighLevel. Nothing real is contacted.
// Run from an empty folder: cp setter-desk/_worker.js w.mjs; echo 'export { bookingAlertsSweep, bkaDueAt, bkaOpenTimes };' >> w.mjs;
// cp tools/booking-alerts-test.mjs .; node booking-alerts-test.mjs   (node 22 or later)
import { DatabaseSync } from 'node:sqlite';
import worker, { bookingAlertsSweep, bkaDueAt } from './w.mjs';

const mkDB = () => { const db = new DatabaseSync(':memory:'); return { raw: db, prepare(sql) { let args = []; const st = { bind(...a) { args = a; return st; },
  async first() { return db.prepare(sql).get(...args) || null; },
  async all() { return { results: db.prepare(sql).all(...args) }; },
  async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; } }; return st; } }; };
let DB = mkDB();
const SLACK = 'booking-test-abc123@example-team.slack.com';
const baseEnv = () => ({ DB, GHL_TOKEN: 't', GHL_LOCATION_ID: 'loc', CALENDAR_IDS: 'calA,calB', BOOKING_ALERTS: 'on', ALERT_SLACK_EMAIL: SLACK, SMS_FROM_NUMBER: '+13478010920' });
let world, posts, calls;
const reset = () => { world = { events: { calA: [], calB: [] }, contacts: {}, notes: {}, history: {}, msgs: {}, exportMsgs: [], slackContact: null, fields: [], slackTags: [], slackFields: {}, relayStuck: false }; posts = []; calls = []; };
reset();
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (u, init = {}) => {
  u = String(u); const method = init.method || 'GET'; const url = new URL(u); const p = url.pathname;
  calls.push(method + ' ' + p);
  if (p === '/calendars/events') return J({ events: world.events[url.searchParams.get('calendarId')] || [] });
  if (p === '/contacts/search/duplicate') return J({ contact: world.slackContact && url.searchParams.get('email') === SLACK ? { id: world.slackContact } : null });
  if (p === '/contacts/' && method === 'POST') { const b = JSON.parse(init.body); posts.push({ kind: 'contact', b }); world.slackContact = 'slackC'; return J({ contact: { id: 'slackC' } }); }
  if (p === '/conversations/messages/export') return J({ messages: world.exportMsgs });
  if (p === '/conversations/messages' && method === 'POST') { const b = JSON.parse(init.body); posts.push(b.type === 'Email' && b.contactId === 'slackC' ? { kind: 'backup', b } : { kind: 'UNEXPECTED', method, p }); return J({ messageId: 'x' }); }
  // custom fields, and the Slack contact with its relay tag (the fake workflow posts the two fields and takes the tag off)
  if (p === '/locations/loc/customFields' && method === 'GET') return J({ customFields: world.fields });
  if (p === '/locations/loc/customFields' && method === 'POST') { const b = JSON.parse(init.body); const f = { id: 'fld' + (world.fields.length + 1), name: b.name, dataType: b.dataType, fieldKey: 'contact.' + b.name.toLowerCase().replace(/ /g, '_') }; world.fields.push(f); posts.push({ kind: 'field', b }); return J({ customField: f }); }
  if (p === '/contacts/slackC' && method === 'GET') return J({ contact: { id: 'slackC', tags: world.slackTags.slice() } });
  if (p === '/contacts/slackC' && method === 'PUT') { const b = JSON.parse(init.body); for (const cf of b.customFields || []) { const f = world.fields.find(x => x.id === cf.id); world.slackFields[f ? f.name : cf.id] = cf.field_value; } return J({}); }
  if (p === '/contacts/slackC/tags' && method === 'DELETE') { const b = JSON.parse(init.body); world.slackTags = world.slackTags.filter(t => !b.tags.includes(t)); return J({}); }
  if (p === '/contacts/slackC/tags' && method === 'POST') {
    const b = JSON.parse(init.body);
    if (b.tags.length !== 1 || b.tags[0] !== 'slack-alert-send') { posts.push({ kind: 'UNEXPECTED', method, p }); return J({}); }
    posts.push({ kind: 'message', b: { type: 'Relay', contactId: 'slackC', subject: world.slackFields['Slack Alert Subject'], message: world.slackFields['Slack Alert Body'] } });
    if (world.relayStuck) world.slackTags.push('slack-alert-send');
    return J({});
  }
  if (p === '/conversations/search') { const id = url.searchParams.get('contactId'); return J({ conversations: [{ id: 'cv-' + id }] }); }
  let m;
  if ((m = p.match(/^\/conversations\/cv-([^/]+)\/messages$/))) return J({ messages: { messages: world.msgs[m[1]] || [] } });
  if ((m = p.match(/^\/contacts\/([^/]+)\/notes$/))) return J({ notes: world.notes[m[1]] || [] });
  if ((m = p.match(/^\/contacts\/([^/]+)\/appointments$/))) return J({ events: world.history[m[1]] || [] });
  if ((m = p.match(/^\/contacts\/([^/]+)$/)) && method === 'GET') { const c = world.contacts[m[1]]; return c ? J({ contact: c }) : J({ message: 'not found' }, 404); }
  posts.push({ kind: 'UNEXPECTED', method, p });
  return J({});
};
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name, cond ? '' : extra); };
const et = (s) => Date.parse(s + '-05:00'); // December: Eastern is UTC-5
const fmt = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const OFF = new Set(['2026-12-24', '2026-12-25', '2026-12-26']);

// ---- T1: the 60-minute clock ----
const due = (from, tz) => { const d = bkaDueAt(et(from), tz, 60, OFF); return d ? fmt(d) : null; };
ok('T1a booked Tue 2:00 PM -> due 3:00 PM', due('2026-12-22T14:00:00', 'America/New_York') === 'Tue, Dec 22, 3:00 PM', due('2026-12-22T14:00:00', 'America/New_York'));
ok('T1b booked Tue 5:30 PM -> due Wed 9:30 AM', due('2026-12-22T17:30:00', 'America/New_York') === 'Wed, Dec 23, 9:30 AM', due('2026-12-22T17:30:00', 'America/New_York'));
ok('T1c booked Wed Dec 23 5:30 PM -> skips Dec 24-26 and Sunday -> Mon Dec 28 9:30 AM', due('2026-12-23T17:30:00', 'America/New_York') === 'Mon, Dec 28, 9:30 AM', due('2026-12-23T17:30:00', 'America/New_York'));
ok('T1d booked Sat 11 AM -> Mon 10:00 AM', due('2026-12-19T11:00:00', 'America/New_York') === 'Mon, Dec 21, 10:00 AM', due('2026-12-19T11:00:00', 'America/New_York'));
ok('T1e booked Tue 8 PM -> Wed 10:00 AM', due('2026-12-22T20:00:00', 'America/New_York') === 'Wed, Dec 23, 10:00 AM', due('2026-12-22T20:00:00', 'America/New_York'));
ok('T1f Pacific lead booked 9 AM ET (6 AM their time) -> clock starts 11 AM ET -> due 12:00 PM', due('2026-12-22T09:00:00', 'America/Los_Angeles') === 'Tue, Dec 22, 12:00 PM', due('2026-12-22T09:00:00', 'America/Los_Angeles'));
ok('T1g Hawaii lead booked 9 AM ET -> 8 AM their time is 1 PM ET -> due 2:00 PM', due('2026-12-22T09:00:00', 'Pacific/Honolulu') === 'Tue, Dec 22, 2:00 PM', due('2026-12-22T09:00:00', 'Pacific/Honolulu'));
ok('T1h bad time zone falls back to Eastern', due('2026-12-22T14:00:00', 'Not/AZone') === 'Tue, Dec 22, 3:00 PM');
ok('T1i booked Thu Dec 24 (day off) noon -> Mon Dec 28 10:00 AM', due('2026-12-24T12:00:00', 'America/New_York') === 'Mon, Dec 28, 10:00 AM', due('2026-12-24T12:00:00', 'America/New_York'));
ok('T1j London lead booked Tue 5:00 PM ET (10 PM their time) -> Wed 10:00 AM ET', due('2026-12-22T17:00:00', 'Europe/London') === 'Wed, Dec 23, 10:00 AM', due('2026-12-22T17:00:00', 'Europe/London'));
// summer check (EDT): Tue Jul 7 2026 5:30 PM EDT -> Wed 9:30 AM
{ const d = bkaDueAt(Date.parse('2026-07-07T17:30:00-04:00'), 'America/New_York', 60, OFF); ok('T1k summer time: Tue 5:30 PM -> Wed 9:30 AM', fmt(d) === 'Wed, Jul 8, 9:30 AM', fmt(d)); }

// ---- world for the sweep: "now" is Tue Dec 22 2026, 3:00 PM ET ----
const NOW = et('2026-12-22T15:00:00');
const iso = (ms) => new Date(ms).toISOString();
const min = 60000;
const appt = (id, c, bookedAgoMin, startInMin, extra = {}) => ({ id, contactId: c, calendarId: 'calA', title: 'Consultation Call', appointmentStatus: 'confirmed', dateAdded: iso(NOW - bookedAgoMin * min), startTime: iso(NOW + startInMin * min), ...extra });
const person = (id, first, extra = {}) => { world.contacts[id] = { id, firstName: first, lastName: 'Practice', phone: '+1555010' + String(1000 + Object.keys(world.contacts).length), timezone: 'America/New_York', tags: [], ...extra }; };
const run = (env, now = NOW) => bookingAlertsSweep(env, { now, force: true });
const rec = (id) => { const r = DB.raw.prepare("SELECT data FROM docs WHERE coll='bkalert' AND id=?").get(id); return r ? JSON.parse(r.data) : null; };
const emails = () => posts.filter(x => x.kind === 'message');

// ---- T2: practice mode records and sends nothing ----
reset(); DB = mkDB();
person('cA', 'Avery'); world.events.calA = [appt('a1', 'cA', 90, 24 * 60)];
let env = { ...baseEnv(), BOOKING_ALERTS: '' };
let r = await run(env);
ok('T2 practice mode: would alert, sends nothing', r.mode === 'dry' && r.alerts === 1 && emails().length === 0 && rec('call:a1').state === 'dry', JSON.stringify(r));
env = baseEnv(); r = await run(env);
ok('T2b switching to on does not send the old one', emails().length === 0 && r.alerts === 0, JSON.stringify(r));

// ---- T3: the no-call alert ----
reset(); DB = mkDB(); env = baseEnv();
person('cA', 'Avery'); person('cB', 'Blair'); person('cC', 'Casey'); person('cD', 'Devon'); person('cE', 'Emery'); person('cF', 'Finley'); person('cG', 'Gray'); person('cI', 'Indy'); person('cJ', 'Jules'); person('cK', 'Kai');
world.events.calA = [
  appt('a1', 'cA', 90, 24 * 60),                                  // nobody called -> alert
  appt('b1', 'cB', 90, 24 * 60),                                  // outbound HighLevel call 30 min ago
  appt('c1', 'cC', 90, 24 * 60),                                  // desk called-log
  appt('d1', 'cD', 90, 24 * 60),                                  // desk call-log note
  appt('e1', 'cE', 20, 24 * 60),                                  // booked 20 min ago: not due
  appt('f1', 'cF', 90, 24 * 60, { title: 'Follow-up call with Finley' }),
  appt('g1', 'cG', 90, 24 * 60),                                  // earlier call marked Showed
  appt('i1', 'cI', 30, 20),                                       // call starts before the clock runs out
  appt('j1', 'cJ', 90, 24 * 60),                                  // they called in and it was answered
  appt('k1', 'cK', 90, 24 * 60),                                  // they called in, missed -> alert
];
world.events.calB = [appt('x1', 'cA', 3 * 24 * 60, 24 * 60, { appointmentStatus: 'cancelled' })];
world.msgs.cB = [{ id: 'm1', messageType: 'TYPE_CALL', direction: 'outbound', dateAdded: iso(NOW - 30 * min) }];
await DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
await DB.prepare("INSERT INTO docs VALUES ('touches','cC',?,?, 'x')").bind(JSON.stringify({ contactId: 'cC', log: [{ at: iso(NOW - 40 * min), who: 'Andrae', desk: 'setter', outcome: 'noanswer' }] }), iso(NOW)).run();
world.notes.cD = [{ body: '<p>Call logged from Setter Desk: Andrae called Devon Practice on Tue, Dec 22, 2:10 PM ET.</p>', dateAdded: iso(NOW - 50 * min) }];
world.history.cG = [{ id: 'g0', appointmentStatus: 'showed', startTime: '2026-12-15 14:00:00' }, { id: 'g1', appointmentStatus: 'confirmed' }];
world.msgs.cJ = [{ id: 'm2', messageType: 'TYPE_CALL', direction: 'inbound', dateAdded: iso(NOW - 10 * min), meta: { call: { status: 'completed', duration: 140 } } }];
world.msgs.cK = [{ id: 'm3', messageType: 'TYPE_CALL', direction: 'inbound', dateAdded: iso(NOW - 10 * min), meta: { call: { status: 'no-answer', duration: 0 } } }, { id: 'm4', messageType: 'TYPE_CALL', direction: 'outbound', dateAdded: iso(NOW - 5 * 60 * min) }];
for (let i = 0; i < 6; i++) r = await run(env, NOW + i * 1000);
const st = (id) => (rec('call:' + id) || {}).state + ((rec('call:' + id) || {}).why ? ' (' + rec('call:' + id).why + ')' : '');
ok('T3a nobody called -> alerted', st('a1') === 'alerted', st('a1'));
ok('T3b outbound HighLevel call counts', st('b1') === 'called' && rec('call:b1').via === 'HighLevel call', st('b1'));
ok('T3c desk called-log counts', st('c1') === 'called' && rec('call:c1').via === 'desk log', st('c1'));
ok('T3d desk call-log note counts', st('d1') === 'called' && rec('call:d1').via === 'desk call note', st('d1'));
ok('T3e booked 20 minutes ago -> still waiting', st('e1') === 'pending', st('e1'));
ok('T3f follow-up title -> left alone', st('f1') === 'skipped (follow-up booking)', st('f1'));
ok('T3g earlier Showed call -> left alone', st('g1') === 'skipped (follow-up booking)', st('g1'));
ok('T3i call starts before the clock runs out -> left alone', /^skipped \(the call starts/.test(st('i1')), st('i1'));
ok('T3j answered inbound call counts', st('j1') === 'called' && rec('call:j1').via === 'they called in', st('j1'));
ok('T3k missed inbound call and an old outbound call do not count -> alerted', st('k1') === 'alerted', st('k1'));
ok('T3l cancelled appointment never gets a clock', rec('call:x1') === null);
const em = emails();
ok('T3m exactly two alert emails, both to the Slack contact only', em.length === 2 && em.every(x => x.b.type === 'Relay' && x.b.contactId === 'slackC'), JSON.stringify(em.map(x => x.b.contactId)));
ok('T3n subject and words', em[0].b.subject.startsWith('NO CALL IN 60 MIN: Avery Practice (555) 010-1000') && /nobody has called them yet/.test(em[0].b.message) && /Wed, Dec 23, 3:00 PM ET/.test(em[0].b.message) && !/[\u2014\u2013]/.test(em[0].b.message + em[0].b.subject), em[0].b.subject + ' | ' + em[0].b.message);
ok('T3n2 the two custom fields were made once', posts.filter(x => x.kind === 'field').length === 2 && world.fields.map(f => f.name).join('|') === 'Slack Alert Subject|Slack Alert Body' && world.fields[1].dataType === 'LARGE_TEXT');
ok('T3o Slack contact made once', posts.filter(x => x.kind === 'contact').length === 1 && posts.find(x => x.kind === 'contact').b.email === SLACK);
const before = emails().length;
for (let i = 0; i < 3; i++) await run(env, NOW + 10 * min + i * 1000);
ok('T3p later runs send nothing more', emails().length === before);
// e1 becomes due 40 minutes later, still not called -> third alert; then cancelled case
world.events.calA = world.events.calA.filter(a => a.id !== 'a1');
r = await run(env, NOW + 45 * min);
ok('T3q e1 alerts once its 60 minutes are up', st('e1') === 'alerted' && emails().length === before + 1, st('e1'));
// h: booked, then cancelled before the clock runs out
reset(); DB = mkDB(); env = baseEnv(); world.slackContact = 'slackC';
person('cH', 'Harper'); world.events.calA = [appt('h1', 'cH', 20, 24 * 60)];
await run(env); world.events.calA = [];
await run(env, NOW + 50 * min);
ok('T3r cancelled before the clock runs out -> no alert', rec('call:h1').state === 'gone' && emails().length === 0, JSON.stringify(rec('call:h1')));
ok('T3s an existing Slack contact is reused, none made', posts.filter(x => x.kind === 'contact').length === 0);
// off-shift booking: booked Mon Dec 21 8 PM, now Tue 9:30 AM -> waiting; Tue 10:01 AM -> alert
reset(); DB = mkDB(); env = baseEnv(); world.slackContact = 'slackC';
person('cN', 'Nico'); const T930 = et('2026-12-22T09:30:00');
world.events.calA = [{ id: 'n1', contactId: 'cN', title: 'Consultation Call', appointmentStatus: 'confirmed', dateAdded: iso(et('2026-12-21T20:00:00')), startTime: iso(et('2026-12-22T16:00:00')) }];
await run(env, T930);
ok('T3t booked 8 PM: at 9:30 AM next day still waiting', rec('call:n1').state === 'pending' && fmt(Date.parse(rec('call:n1').dueAt)) === 'Tue, Dec 22, 10:00 AM' && emails().length === 0, JSON.stringify(rec('call:n1')));
await run(env, et('2026-12-22T10:01:00'));
ok('T3u ... and alerts at 10:01 AM', rec('call:n1').state === 'alerted' && emails().length === 1);

// ---- T4: failed texts ----
reset(); DB = mkDB(); env = baseEnv(); world.slackContact = 'slackC';
await DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
person('cP', 'Parker'); person('cQ', 'Quinn'); person('cR', 'Riley'); person('cS', 'Sage'); person('cT', 'Tatum'); person('cU', 'Uma'); person('cV', 'Val');
// calls are far ahead and already called, so only text alerts show here
const far = (id, c, bookedAgoMin) => appt(id, c, bookedAgoMin, 26 * 60);
world.events.calA = [far('p1', 'cP', 10), far('q1', 'cQ', 600), far('s1', 'cS', 600), far('t1', 'cT', 600), far('u1', 'cU', 600), far('v1', 'cV', 600)];
const sb = (id, c, ageMin, extra = {}) => ({ id, contactId: c, direction: 'outbound', messageType: 'TYPE_CUSTOM_SMS', conversationProviderId: 'p', meta: { marketplace: { appName: 'Sendblue' } }, status: 'failed', source: 'workflow', dateAdded: iso(NOW - ageMin * min), body: 'Hi there, you are booked for tomorrow. Quick question for you?', ...extra });
const fbPut = (id, d) => DB.prepare("INSERT OR REPLACE INTO docs VALUES ('textfb', ?, ?, ?, 'sweep')").bind(id, JSON.stringify(d), iso(NOW)).run();
world.exportMsgs = [
  sb('tp', 'cP', 6),                                    // confirmation (booked 10 min ago), backup sent + delivered
  { id: 'smsP', contactId: 'cP', direction: 'outbound', messageType: 'TYPE_SMS', status: 'delivered', source: 'api', dateAdded: iso(NOW - 5 * min), body: 'x' },
  sb('tq', 'cQ', 7),                                    // reminder, backup skipped: outside hours
  sb('tr', 'cR', 7),                                    // no upcoming call -> nothing
  sb('ts', 'cS', 2),                                    // too fresh -> held
  sb('tt', 'cT', 6),                                    // backup has not run, under 10 min -> held
  sb('tu', 'cU', 7, { source: 'app' }),                 // sent by hand in the app -> ignored
  sb('tv', 'cV', 8),                                    // backup SMS failed too
  { id: 'smsV', contactId: 'cV', direction: 'outbound', messageType: 'TYPE_SMS', status: 'failed', source: 'api', dateAdded: iso(NOW - 7 * min), body: 'x' },
];
await fbPut('tp', { contactId: 'cP', state: 'sent', smsId: 'smsP' });
await fbPut('tq', { contactId: 'cQ', state: 'skipped', why: 'outside 8 AM to 9 PM their time' });
await fbPut('tv', { contactId: 'cV', state: 'sent', smsId: 'smsV' });
// mark the bookings as already handled so only texts are in play
for (const a of world.events.calA) await DB.prepare("INSERT OR REPLACE INTO docs VALUES ('bkalert', ?, ?, ?, 't')").bind('call:' + a.id, JSON.stringify({ state: 'called' }), iso(NOW)).run();
for (let i = 0; i < 3; i++) r = await run(env, NOW + i * 1000);
const te = emails();
const bySub = (s) => te.find(x => x.b.subject.indexOf(s) === 0 && true);
const all = () => emails().map(x => x.b.subject + ' || ' + x.b.message).join(' ## ');
ok('T4a three text alerts in two posts (two found in the same run share one post), all to Slack only', te.length === 2 && te.every(x => x.b.contactId === 'slackC' && x.b.type === 'Relay') && ['tp', 'tq', 'tv'].every(k => rec('txt:' + k).state === 'alerted'), JSON.stringify(te.map(x => x.b.subject)));
ok('T4a2 the shared post names both people in its subject and numbers the alerts', te[0].b.subject === '2 BOOKING ALERTS: Parker Practice, Quinn Practice' && /^1\) CONFIRMATION TEXT FAILED: Parker Practice .*   2\) TEXT TO BOOKED LEAD FAILED: Quinn Practice /.test(te[0].b.message), te[0].b.subject + ' | ' + te[0].b.message);
ok('T4b text right after booking is called the confirmation; says SMS went out', /The booking confirmation text to Parker Practice did not deliver at 2:54 PM ET\. The same words went out by SMS from \(347\) 801-0920 at 2:55 PM ET/.test(all()), all());
ok('T4c later text, backup skipped -> tells the team to reach them', /An automatic text to Quinn Practice did not deliver.*No SMS backup went out \(outside 8 AM to 9 PM their time\).*Call or text them/.test(te[0].b.message), te[0].b.message);
ok('T4d SMS backup failed too -> says so', te[1].b.subject.startsWith('TEXT TO BOOKED LEAD FAILED: Val Practice') && /SMS backup with the same words failed too/.test(te[1].b.message), te[1].b.message);
ok('T4e no upcoming call -> recorded, no alert', rec('txt:tr').state === 'skipped' && !/Riley/.test(all()));
ok('T4f too fresh, waiting on the backup, and hand sends: nothing yet', rec('txt:ts') === null && rec('txt:tt') === null && rec('txt:tu') === null);
ok('T4g our own failed SMS backup is not alerted on its own', rec('txt:smsV') === null && rec('txt:smsP') === null);
ok('T4h no long dashes in any alert', !te.some(x => /[\u2014\u2013]/.test(x.b.subject + x.b.message)));
r = await run(env, NOW + 5 * min);
ok('T4i five minutes later: the one with no backup alerts (11 min old); the fresh one still waits for the backup', emails().length === 3 && /has not picked it up/.test(emails().find(x => /Tatum/.test(x.b.subject)).b.message), JSON.stringify(emails().map(x => x.b.subject)));
r = await run(env, NOW + 10 * min);
ok('T4j ten minutes later the fresh one alerts as well', emails().length === 4 && emails().some(x => /Sage/.test(x.b.subject)));
r = await run(env, NOW + 15 * min);
ok('T4k nothing is alerted twice', emails().length === 4);

// ---- T5: where alerts may go ----
reset(); DB = mkDB(); person('cA', 'Avery'); world.events.calA = [appt('a1', 'cA', 90, 24 * 60)];
env = { ...baseEnv(), ALERT_SLACK_EMAIL: '' };
r = await run(env);
ok('T5a no Slack address: nothing sent, booking stays waiting to retry', emails().length === 0 && rec('call:a1').state === 'pending' && rec('call:a1').tries === 1 && r.errors === 1, JSON.stringify(rec('call:a1')));
env = { ...baseEnv(), ALERT_SLACK_EMAIL: 'someone@gmail.com' };
r = await run(env);
ok('T5b an address that is not a Slack address is refused', emails().length === 0 && posts.filter(x => x.kind === 'contact').length === 0);
env = baseEnv(); r = await run(env);
ok('T5c with the Slack address it goes', emails().length === 1 && rec('call:a1').state === 'alerted');

// ---- T6: the test post ----
reset(); DB = mkDB(); env = { ...baseEnv(), BOOKING_ALERTS: '' }; world.slackContact = 'slackC';
await DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
await DB.prepare("INSERT INTO docs VALUES ('bkalert_meta','test','{\"want\":true}',?, 't')").bind(iso(NOW)).run();
r = await run(env); await run(env, NOW + 1000);
ok('T6 test row sends one TEST post, once, even in practice mode', emails().length === 1 && emails()[0].b.subject === 'TEST ALERT, please ignore' && /No prospect was contacted/.test(emails()[0].b.message) && emails()[0].b.contactId === 'slackC', JSON.stringify(emails()));

// ---- T7: the route answers counts only, throttles, and can be switched off ----
reset(); DB = mkDB(); env = baseEnv(); world.slackContact = 'slackC';
person('cA', 'Avery'); world.events.calA = [appt('a1', 'cA', 90, 24 * 60, { dateAdded: iso(Date.now() - 3 * 24 * 60 * min), startTime: iso(Date.now() + 24 * 60 * min) })];
const hit = async (e) => { const x = await worker.fetch(new Request('https://setter.example/voice/booking-alerts'), e, { waitUntil() {} }); return { status: x.status, text: await x.text() }; };
let h1 = await hit(env), h2 = await hit(env);
ok('T7a route answers 200 with counts only (no names, numbers or ids)', h1.status === 200 && JSON.parse(h1.text).ran === true && !/Avery|555|cA|a1/.test(h1.text), h1.text);
ok('T7b second call inside 4 minutes is throttled', JSON.parse(h2.text).throttled === true, h2.text);
let h3 = await hit({ ...env, BOOKING_ALERTS: 'off' });
ok('T7c BOOKING_ALERTS=off does nothing', JSON.parse(h3.text).off === true);

// ---- T9: the D1 switch turns practice mode into live sending, and the setting still wins ----
reset(); DB = mkDB(); world.slackContact = 'slackC'; person('cA', 'Avery'); person('cB', 'Blair');
world.events.calA = [appt('a1', 'cA', 90, 24 * 60)];
env = { ...baseEnv(), BOOKING_ALERTS: '' };
await DB.prepare('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))').run();
await DB.prepare("INSERT INTO docs VALUES ('bkalert_meta','mode','{\"mode\":\"on\"}',?, 't')").bind(iso(NOW)).run();
r = await run(env);
ok('T9a D1 switch on: sends', r.mode === 'on' && emails().length === 1, JSON.stringify(r));
world.events.calA.push(appt('b1', 'cB', 90, 24 * 60));
r = await run({ ...env, BOOKING_ALERTS: 'off' }, NOW + 1000);
ok('T9b the setting off beats the D1 switch', r.off === true && emails().length === 1 && rec('call:b1') === null, JSON.stringify(r));

// ---- T10: one relay at a time ----
reset(); DB = mkDB(); env = baseEnv(); world.slackContact = 'slackC'; world.relayStuck = true; // the fake workflow leaves the tag on
person('cA', 'Avery'); person('cB', 'Blair');
world.events.calA = [appt('a1', 'cA', 90, 24 * 60)];
r = await run(env);
ok('T10a first alert goes', emails().length === 1 && rec('call:a1').state === 'alerted');
world.events.calA.push(appt('b1', 'cB', 90, 24 * 60));
r = await run(env, NOW + 1000);
ok('T10b while the tag is still on the Slack contact the next alert waits, and it costs no try', emails().length === 1 && rec('call:b1').state === 'pending' && !rec('call:b1').tries && r.held === 1 && r.errors === 0, JSON.stringify(r) + JSON.stringify(rec('call:b1')));
const relayRow = () => JSON.parse(DB.raw.prepare("SELECT data FROM docs WHERE coll='bkalert_meta' AND id='relay'").get().data);
const ageRelay = async () => { const x = relayRow(); x.at = Date.now() - 5 * min; await DB.prepare("UPDATE docs SET data = ? WHERE coll = 'bkalert_meta' AND id = 'relay'").bind(JSON.stringify(x)).run(); };
const backups = () => posts.filter(x => x.kind === 'backup');
ok('T10b2 the alert words are kept until the relay is seen to have run', relayRow().done === false && /Avery/.test(relayRow().subject));
await ageRelay();
r = await run(env, NOW + 2000);
ok('T10c after 4 minutes with the tag still on, the first alert goes again by backup email and says why', backups().length === 1 && /Avery/.test(backups()[0].b.subject) && /did not run/.test(backups()[0].b.message) && r.relay === 'email', JSON.stringify(r));
ok('T10d the tag is cleared, so the waiting alert goes to the relay in the same run', emails().length === 2 && rec('call:b1').state === 'alerted' && /Blair/.test(relayRow().subject));
world.relayStuck = false; world.slackTags = []; // the workflow works again
await ageRelay();
r = await run(env, NOW + 3000);
ok('T10e tag gone after 4 minutes: marked as run, no backup email, words dropped', r.relay === 'ran' && backups().length === 1 && relayRow().done === true && !relayRow().text, JSON.stringify(r) + JSON.stringify(relayRow()));
r = await run(env, NOW + 4000);
ok('T10f a finished relay is not checked again', !r.relay && backups().length === 1);

// ---- T8: nothing in any run touched a prospect ----
ok('T8 every write to HighLevel in all runs was on the Slack contact (its two fields, its relay tag, a backup email to it) or making that contact or the two fields', !posts.some(x => x.kind === 'UNEXPECTED') && posts.every(x => x.kind === 'contact' || x.kind === 'field' || (x.kind === 'backup' && x.b.contactId === 'slackC') || (x.kind === 'message' && x.b.type === 'Relay' && x.b.contactId === 'slackC')));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
