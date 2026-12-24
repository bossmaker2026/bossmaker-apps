// Practice run for Setter Desk 3.13.0 call type labels (callLabelSweep). In-memory database, fake HighLevel.
// Nothing real is contacted. Run from an empty folder:
//   cp setter-desk/_worker.js w.mjs; echo 'export { callLabelSweep, callKind };' >> w.mjs;
//   cp tools/call-labels-test.mjs .; node call-labels-test.mjs   (node 22 or later)
import { DatabaseSync } from 'node:sqlite';
import { callLabelSweep, callKind } from './w.mjs';

const mkDB = () => { const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE docs (coll TEXT, id TEXT, data TEXT, updated_at TEXT, updated_by TEXT, PRIMARY KEY (coll, id))');
  return { raw: db, prepare(sql) { let args = []; const st = { bind(...a) { args = a; return st; },
  async first() { return db.prepare(sql).get(...args) || null; },
  async all() { return { results: db.prepare(sql).all(...args) }; },
  async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; } }; return st; } }; };
let DB = mkDB();
const env = () => ({ DB, GHL_TOKEN: 't', GHL_LOCATION_ID: 'loc', CALENDAR_IDS: 'calA,calB' });
let world, calls;
const reset = () => { world = { events: { calA: [], calB: [] }, hist: {}, tags: {}, notes: {}, fields: {}, failTags: false }; calls = []; DB = mkDB(); };
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
let noteSeq = 0;
globalThis.fetch = async (u, init = {}) => {
  const url = new URL(String(u)); const p = url.pathname; const method = init.method || 'GET';
  calls.push(method + ' ' + p);
  let m;
  if (p === '/calendars/events') return J({ events: world.events[url.searchParams.get('calendarId')] || [] });
  if (p === '/locations/loc/customFields') return J({ customFields: [{ id: 'f1', name: 'Last Call Outcome' }, { id: 'f2', name: 'Last Call Outcome Date' }] });
  if ((m = /^\/contacts\/([^/]+)\/appointments$/.exec(p))) return J({ events: world.hist[m[1]] || [] });
  if ((m = /^\/contacts\/([^/]+)\/tags$/.exec(p))) {
    if (world.failTags) return J({ message: 'boom' }, 500);
    const b = JSON.parse(init.body); const cur = world.tags[m[1]] || (world.tags[m[1]] = []);
    if (method === 'POST') for (const t of b.tags) if (!cur.includes(t)) cur.push(t);
    if (method === 'DELETE') world.tags[m[1]] = cur.filter(t => !b.tags.includes(t));
    return J({});
  }
  if ((m = /^\/contacts\/([^/]+)\/notes$/.exec(p)) && method === 'POST') { const id = 'n' + (++noteSeq); (world.notes[m[1]] || (world.notes[m[1]] = {}))[id] = JSON.parse(init.body).body; return J({ note: { id } }); }
  if ((m = /^\/contacts\/([^/]+)\/notes\/([^/]+)$/.exec(p)) && method === 'PUT') { if (!world.notes[m[1]] || !(m[2] in world.notes[m[1]])) return J({ message: 'no note' }, 404); world.notes[m[1]][m[2]] = JSON.parse(init.body).body; return J({}); }
  if ((m = /^\/contacts\/([^/]+)$/.exec(p)) && method === 'GET') return J({ contact: { id: m[1], tags: (world.tags[m[1]] || []).slice(), customFields: world.fields[m[1]] || [] } });
  return J({ message: 'UNEXPECTED ' + method + ' ' + p }, 500);
};
let fail = 0;
const ok = (cond, msg, extra) => { if (!cond) { fail++; console.log('FAIL', msg, extra === undefined ? '' : JSON.stringify(extra)); } else console.log('ok  ', msg); };
const NOW = Date.parse('2026-12-24T18:00:00Z'); // Thu Dec 24, 1:00 PM ET
const cal = (id, contactId, startIso, title, extra = {}) => ({ id, contactId, calendarId: 'calA', startTime: startIso, title, appointmentStatus: 'confirmed', dateAdded: '2026-12-21T17:32:22.000Z', deleted: false, ...extra });
const h = (id, start, status, title = '') => ({ id, startTime: start, appointmentStatus: status, title });
const writesOf = () => calls.filter(c => !c.startsWith('GET '));

// 1. Outda: held first call, second booking with a plain title -> follow-up tag and one note
reset();
world.events.calA = [cal('b2', 'outda', '2026-12-28T12:00:00-05:00', 'Outda Blu'), cal('s1', 'scott', '2027-01-04T13:30:00-05:00', 'Scott Buzbee')];
world.hist.outda = [h('b1', '2026-12-21 12:00:00', 'showed', 'Outda Blu'), h('b2', '2026-12-28 12:00:00', 'confirmed', 'Outda Blu')];
world.hist.scott = [h('s1', '2027-01-04 13:30:00', 'confirmed', 'Scott Buzbee')];
world.tags.outda = ['first-call-held', 'appointment: booked'];
world.fields.outda = [{ id: 'f1', value: 'Follow-up required' }, { id: 'f2', value: '2026-12-21' }];
let r = await callLabelSweep(env(), { now: NOW });
ok(r.ran && r.bookings === 2 && r.checked === 2 && r.written === 1, 'run 1 counts', r);
ok(r.kinds.followup === 1 && r.kinds.first === 1, 'run 1 kinds', r.kinds);
ok(world.tags.outda.includes('call type: follow-up') && world.tags.outda.includes('first-call-held'), 'Outda tagged, other tags kept', world.tags.outda);
ok(!world.tags.scott && !world.notes.scott, 'Scott (first call) untouched');
const note1 = Object.values(world.notes.outda || {})[0] || '';
console.log('--- note ---\n' + note1 + '\n------------');
ok(/^Call type: FOLLOW-UP\n/.test(note1) && note1.includes('This booking: Mon, Dec 28, 12:00 PM ET (booked Mon, Dec 21, 12:32 PM ET).') && note1.includes('Call 2. First call held Mon, Dec 21.') && note1.includes('- Mon, Dec 21, 12:00 PM ET: showed') && note1.includes('Last outcome written by the Closing Desk: Follow-up required, 2026-12-21.'), 'note text');
ok(!/[\u2014\u2013]/.test(note1), 'no dashes in the note');

// 2. second run 5 minutes later: nothing to read again (checked under 6 hours ago), nothing written
calls = [];
r = await callLabelSweep(env(), { now: NOW + 5 * 60000 });
ok(r.ran && r.checked === 0 && r.written === 0 && writesOf().length === 0, 'run 2 writes nothing', { r, calls });
ok(calls.filter(c => c.includes('/appointments')).length === 0, 'run 2 reads no history');
// throttle
r = await callLabelSweep(env(), { now: NOW + 6 * 60000 });
ok(r.throttled === true, 'throttled inside 4 minutes');

// 3. 7 hours later: re-check, same kind, still nothing written
calls = [];
r = await callLabelSweep(env(), { now: NOW + 7 * 3600000 });
ok(r.checked === 2 && r.same === 2 && r.written === 0 && writesOf().length === 0, 're-check, no change', r);

// 4. booked during the first call: held for 3 hours, then written as unmarked, then follow-up once marked Showed
reset();
const T = Date.parse('2026-12-28T17:35:00Z'); // Mon Dec 28, 12:35 PM ET, call 1 started 12:00
world.events.calA = [cal('y2', 'yo', '2027-01-04T10:00:00-05:00', 'Yo Lin', { dateAdded: '2026-12-28T17:32:00.000Z' })];
world.hist.yo = [h('y1', '2026-12-28 12:00:00', 'confirmed'), h('y2', '2027-01-04 10:00:00', 'confirmed')];
r = await callLabelSweep(env(), { now: T });
ok(r.held === 1 && r.written === 0 && !world.tags.yo, 'held while the first call may still be going on', r);
world.hist.yo[0].appointmentStatus = 'showed';
r = await callLabelSweep(env(), { now: T + 5 * 60000 });
ok(r.written === 1 && (world.tags.yo || []).join() === 'call type: follow-up', 'follow-up as soon as call 1 is marked Showed', world.tags.yo);

// 5. never marked: after 3 hours it is written as "booked again (earlier call unmarked)"; a later No-show mark swaps it
reset();
world.events.calA = [cal('r2', 'reg', '2027-01-04T18:00:00-05:00', 'Reg W')];
world.hist.reg = [h('r1', '2026-12-28 12:00:00', 'confirmed'), h('r2', '2027-01-04 18:00:00', 'confirmed')];
r = await callLabelSweep(env(), { now: T });
ok(r.held === 1 && r.written === 0, 'held first');
r = await callLabelSweep(env(), { now: T + 4 * 3600000 });
ok(r.written === 1 && world.tags.reg.join() === 'call type: booked again (earlier call unmarked)', 'unmarked tag after the hold', world.tags.reg);
const nid = Object.keys(world.notes.reg)[0];
world.hist.reg[0].appointmentStatus = 'noshow';
r = await callLabelSweep(env(), { now: T + 4 * 3600000 + 5 * 60000 });
ok(r.written === 1 && world.tags.reg.join() === 'call type: rebooked after no-show', 'swapped to rebooked after no-show', world.tags.reg);
ok(Object.keys(world.notes.reg).length === 1 && Object.keys(world.notes.reg)[0] === nid && /REBOOKED AFTER NO-SHOW/.test(world.notes.reg[nid]), 'same note rewritten, not a second one');

// 6. moved in place, and cancelled-then-rebooked -> rescheduled; a title that says follow-up with no history -> follow-up
reset();
world.events.calA = [cal('m1', 'mel', '2026-12-29T13:00:00-05:00', 'Mel M', { rescheduledAt: '2026-12-24T16:47:54.000Z' }), cal('c2', 'jab', '2026-12-30T11:15:00-05:00', 'Jab R')];
world.events.calB = [cal('k3', 'kar', '2027-01-07T10:00:00-05:00', 'Follow-up with The Boss Maker: Kar W', { calendarId: 'calB' })];
world.hist.mel = [h('m1', '2026-12-29 13:00:00', 'confirmed')];
world.hist.jab = [h('c1', '2026-12-15 11:15:00', 'cancelled'), h('c2', '2026-12-30 11:15:00', 'confirmed')];
world.hist.kar = [h('k3', '2027-01-07 10:00:00', 'confirmed')];
r = await callLabelSweep(env(), { now: NOW });
ok(r.kinds.rescheduled === 2 && r.kinds.followup === 1 && r.written === 3, 'moved, cancelled and title cases', r);
ok(world.tags.mel.join() === 'call type: rescheduled' && world.tags.jab.join() === 'call type: rescheduled' && world.tags.kar.join() === 'call type: follow-up', 'tags for the three');

// 7. write cap: 5 follow-ups, 3 written per run, the rest on the next run
reset();
for (let i = 1; i <= 5; i++) { world.events.calA.push(cal('a' + i, 'p' + i, '2026-12-2' + (i + 4) + 'T10:00:00-05:00', 'P' + i)); world.hist['p' + i] = [h('z' + i, '2026-12-10 10:00:00', 'showed'), h('a' + i, '2026-12-2' + (i + 4) + ' 10:00:00', 'confirmed')]; }
r = await callLabelSweep(env(), { now: NOW });
ok(r.written === 3 && r.waiting === 2, 'three written, two waiting', r);
r = await callLabelSweep(env(), { now: NOW + 5 * 60000 });
ok(r.written === 2 && Object.keys(world.tags).length === 5, 'the other two on the next run', r);

// 8. dry run writes nothing to HighLevel and does not touch the real record
reset();
world.events.calA = [cal('b2', 'outda', '2026-12-28T12:00:00-05:00', 'Outda Blu')];
world.hist.outda = [h('b1', '2026-12-21 12:00:00', 'showed'), h('b2', '2026-12-28 12:00:00', 'confirmed')];
r = await callLabelSweep(env(), { now: NOW, dry: true });
ok(r.dry && r.kinds.followup === 1 && r.written === 0 && writesOf().length === 0, 'dry run writes nothing', r);
ok(!DB.raw.prepare("SELECT 1 FROM docs WHERE coll='calllabel_meta' AND id='state'").get(), 'dry run leaves the real record alone');
r = await callLabelSweep(env(), { now: NOW + 1000 });
ok(r.written === 1, 'a real run right after a dry run still writes');

// 9. a failed write is tried again; the switch turns it off; a contact with an old call type tag gets it replaced
reset();
world.events.calA = [cal('b2', 'outda', '2026-12-28T12:00:00-05:00', 'Outda Blu')];
world.hist.outda = [h('b1', '2026-12-21 12:00:00', 'showed'), h('b2', '2026-12-28 12:00:00', 'confirmed')];
world.tags.outda = ['call type: rescheduled'];
world.failTags = true;
r = await callLabelSweep(env(), { now: NOW });
ok(r.errors === 1 && r.written === 0, 'failed write counted', r);
world.failTags = false;
r = await callLabelSweep(env(), { now: NOW + 5 * 60000 });
ok(r.written === 1 && world.tags.outda.join() === 'call type: follow-up', 'retried, old call type tag replaced', world.tags.outda);
r = await callLabelSweep({ ...env(), CALL_LABELS: 'off' }, { now: NOW + 20 * 60000 });
ok(r.off === true, 'CALL_LABELS=off stops it');
DB.raw.prepare("INSERT INTO docs (coll,id,data,updated_at,updated_by) VALUES ('calllabel_meta','mode','{\"mode\":\"off\"}','x','x')").run();
r = await callLabelSweep(env(), { now: NOW + 20 * 60000 });
ok(r.off === true, 'D1 switch stops it');
calls = []; r = await callLabelSweep(env(), { now: NOW + 30 * 60000, dry: true });
ok(r.ran && r.dry && !r.off && writesOf().length === 0, 'a practice run still works while switched off, and writes nothing', r);

// 10. a calendar that cannot be read stops the run and keeps the record
reset();
world.events.calA = [cal('b2', 'outda', '2026-12-28T12:00:00-05:00', 'Outda Blu')];
world.hist.outda = [h('b1', '2026-12-21 12:00:00', 'showed'), h('b2', '2026-12-28 12:00:00', 'confirmed')];
await callLabelSweep(env(), { now: NOW });
const before = DB.raw.prepare("SELECT data FROM docs WHERE coll='calllabel_meta' AND id='state'").get().data;
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, init) => new URL(String(u)).pathname === '/calendars/events' ? J({ message: 'down' }, 500) : realFetch(u, init);
let threw = false; try { await callLabelSweep(env(), { now: NOW + 10 * 60000 }); } catch (e) { threw = true; }
globalThis.fetch = realFetch;
const after = JSON.parse(DB.raw.prepare("SELECT data FROM docs WHERE coll='calllabel_meta' AND id='state'").get().data);
ok(threw && after.appts.b2 && after.appts.b2.tag === 'call type: follow-up' && JSON.parse(before).appts.b2.noteId === after.appts.b2.noteId, 'calendar down: run stops, record kept');

console.log(fail ? fail + ' FAILED' : 'all passed'); process.exit(fail ? 1 : 0);
