#!/usr/bin/env node
// Tests for the FaceTime Call work that need no Mac, no FaceTime and no Apple account (Node 22.5 or later).
//   node facetime-bridge/test/run-tests.mjs
// Part 1 runs the real Closing Desk worker code against an in-memory database and walks every call path.
// Part 2 starts the real Mac helper (agent.mjs) in dry mode against that worker over HTTP and places a whole call.
// Nothing here touches the live desk, HighLevel, Cloudflare or FaceTime.
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-test-'));
const DESK = process.argv[2] || 'closing-desk';
fs.copyFileSync(path.join(ROOT, DESK, '_worker.js'), path.join(TMP, 'worker.mjs'));
const worker = (await import(pathToFileURL(path.join(TMP, 'worker.mjs')).href)).default;

let passed = 0, failed = 0;
function ok(cond, what) { if (cond) { passed++; } else { failed++; console.log('  FAIL  ' + what); } }
function eq(a, b, what) { ok(JSON.stringify(a) === JSON.stringify(b), what + '  (got ' + JSON.stringify(a) + ', wanted ' + JSON.stringify(b) + ')'); }

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  // The live database already has this table (the desks made it long ago); the worker only creates it once per start.
  db.exec('CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (coll, id))');
  return {
    prepare(sql) {
      let args = [];
      const st = {
        bind(...a) { args = a; return st; },
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
      };
      return st;
    },
  };
}
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const TOKEN = 'test-bridge-token-0123456789abcdef';
const OFFER = { type: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' };
const SETTER = DESK === 'setter-desk';
function mkEnv(extra) {
  return Object.assign({ DB: fakeD1(), ASSETS: { fetch: () => new Response('asset') } }, SETTER ? { FACETIME: 'on' } : { FACETIME_BRIDGE_TOKEN: TOKEN }, extra || {});
}
async function call(env, user, method, p, body, headers) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, headers || {});
  if (user) h['Cf-Access-Authenticated-User-Email'] = user;
  const r = await worker.fetch(new Request('https://desk.test' + p, { method, headers: h, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) }), env);
  let j = null; try { j = await r.json(); } catch (e) { /* not JSON */ }
  return { status: r.status, j };
}
// The Mac helper's half lives on the Closing Desk only. For the Setter Desk test, the same shared database is
// served by a Closing Desk worker, exactly as it would be live.
const closingWorker = SETTER ? (fs.copyFileSync(path.join(ROOT, 'closing-desk', '_worker.js'), path.join(TMP, 'closing.mjs')), (await import(pathToFileURL(path.join(TMP, 'closing.mjs')).href)).default) : worker;
async function bridge(env, p, body, token) {
  const benv = SETTER ? Object.assign({}, env, { FACETIME_BRIDGE_TOKEN: TOKEN }) : env;
  const r = await closingWorker.fetch(new Request('https://desk.test/api/facetime/bridge/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-facetime-bridge': token === undefined ? TOKEN : token }, body: JSON.stringify(body || {}) }), benv);
  let j = null; try { j = await r.json(); } catch (e) { /* not JSON */ }
  return { status: r.status, j };
}
const A = 'errol@example.test', B = 'closer@example.test';

console.log('Part 1: the desk server (' + DESK + ')');
{ // switched off
  const env = mkEnv(SETTER ? { FACETIME: '' } : { FACETIME_BRIDGE_TOKEN: '' });
  eq((await call(env, A, 'GET', '/api/facetime/status')).j, { on: false }, 'off: status says off');
  eq((await call(env, A, 'POST', '/api/facetime/call', { number: '(212) 555-0100', offer: OFFER })).j, { fallback: true, reason: 'off' }, 'off: a call falls back to the phone');
  if (!SETTER) eq((await bridge(env, 'poll', { beat: true, ready: true })).status, 401, 'off: the Mac helper is turned away');
}
{ // switched on, the full path
  const env = mkEnv();
  eq((await call(env, '', 'GET', '/api/facetime/status')).status, 401, 'not signed in: 401');
  eq((await call(env, A, 'GET', '/api/facetime/status')).j, { on: false }, 'on, Mac not checked in: status says off');
  eq((await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j, { fallback: true, reason: 'offline' }, 'Mac not checked in: falls back');
  eq((await bridge(env, 'poll', { beat: true, ready: true }, 'wrong-token-wrong-token-wrong-token')).status, 401, 'wrong bridge token: 401');
  eq((await bridge(env, 'poll', { beat: true, ready: false, info: 'starting' })).j, { idle: true }, 'Mac checks in, not ready');
  eq((await call(env, A, 'GET', '/api/facetime/status')).j, { on: false }, 'Mac not ready: status says off');
  eq((await bridge(env, 'poll', { beat: true, ready: true, info: 'test' })).j, { idle: true }, 'Mac checks in, ready');
  let s = (await call(env, A, 'GET', '/api/facetime/status')).j;
  ok(s.on === true && s.busy === false && Array.isArray(s.ice), 'status: on, free, with ICE servers');
  eq((await call(env, A, 'POST', '/api/facetime/call', { number: '12345', offer: OFFER })).status, 400, 'a number FaceTime cannot dial: 400');
  eq((await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: { type: 'offer', sdp: 'x' } })).status, 400, 'a broken sound offer: 400');
  const made = (await call(env, A, 'POST', '/api/facetime/call', { number: '(212) 555-0100', name: 'Test Person', contactId: 'abc', offer: OFFER })).j;
  ok(/^[a-f0-9]{32}$/.test(made.id || ''), 'call created with an id');
  const id = made.id;
  eq((await call(env, A, 'GET', '/api/facetime/status')).j.busy, true, 'status: busy while a call is up');
  eq((await call(env, B, 'POST', '/api/facetime/call', { number: '2125550111', offer: OFFER })).j, { fallback: true, reason: 'busy' }, 'second caller: falls back, line busy');
  eq((await call(env, B, 'GET', '/api/facetime/call/' + id)).status, 404, 'another person cannot read the call');
  eq((await call(env, A, 'GET', '/api/facetime/call/' + id)).j.state, 'new', 'caller sees state new');
  const job = (await bridge(env, 'poll', { active: '' })).j.job;
  ok(job && job.id === id && job.number === '+12125550100' && job.offer.sdp === OFFER.sdp && Array.isArray(job.ice), 'Mac gets the job with a +1 number and the offer');
  eq((await bridge(env, 'poll', { active: id })).j, { active: id, state: 'claimed' }, 'Mac polls again: call is claimed');
  eq((await bridge(env, 'call/' + id, { state: 'dialing', answer: { type: 'answer', sdp: 'v=0 answer' } })).j, { ok: true }, 'Mac reports dialing with the answer');
  let g = (await call(env, A, 'GET', '/api/facetime/call/' + id + '?beat=1')).j;
  ok(g.state === 'dialing' && g.answer && g.answer.sdp === 'v=0 answer', 'caller receives the answer');
  await bridge(env, 'call/' + id, { state: 'ringing' });
  await bridge(env, 'call/' + id, { state: 'connected' });
  eq((await call(env, A, 'GET', '/api/facetime/call/' + id)).j.state, 'connected', 'caller sees connected');
  eq((await call(env, B, 'POST', '/api/facetime/call/' + id + '/hangup')).status, 404, 'another person cannot hang it up');
  eq((await call(env, A, 'POST', '/api/facetime/call/' + id + '/hangup')).j, { ok: true }, 'caller hangs up');
  await call(env, A, 'GET', '/api/facetime/call/' + id + '?beat=1'); // a late beat must not undo the hang-up
  eq((await bridge(env, 'poll', { active: id })).j, { hangup: id, why: 'user' }, 'Mac is told to hang up');
  eq((await bridge(env, 'call/' + id, { state: 'ended' })).j, { ok: true }, 'Mac reports ended');
  g = (await call(env, A, 'GET', '/api/facetime/call/' + id)).j;
  ok(g.state === 'ended' && g.answer === null, 'call ended and the sound-link details are gone');
  eq((await call(env, A, 'GET', '/api/facetime/status')).j.busy, false, 'line is free again');
  eq((await bridge(env, 'poll', { active: '' })).j, { idle: true }, 'Mac is idle');
  eq((await bridge(env, 'call/' + id, { state: 'connected' })).j, { ok: true, over: true }, 'a late report cannot reopen a finished call');

  // caller's browser disappears mid-call
  const id2 = (await call(env, B, 'POST', '/api/facetime/call', { number: '+442071234567', offer: OFFER })).j.id;
  ok((await bridge(env, 'poll', { active: '' })).j.job.number === '+442071234567', 'second call: Mac gets an international number as given');
  await bridge(env, 'call/' + id2, { state: 'connected' });
  skew += 15000; await call(env, B, 'GET', '/api/facetime/call/' + id2 + '?beat=1');
  skew += 15000; eq((await bridge(env, 'poll', { beat: true, ready: true, active: id2 })).j, { active: id2, state: 'connected' }, 'browser still checking in: call stays up');
  skew += 30000; eq((await bridge(env, 'poll', { beat: true, ready: true, active: id2 })).j, { hangup: id2, why: 'gone' }, 'browser gone 30 seconds: Mac is told to hang up');
  await bridge(env, 'call/' + id2, { state: 'ended' });

  // Mac helper restarts mid-call
  const id3 = (await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j.id;
  await bridge(env, 'poll', { active: '' });
  eq((await bridge(env, 'poll', { active: '' })).j, { idle: true }, 'Mac restarted and forgot the call');
  g = (await call(env, A, 'GET', '/api/facetime/call/' + id3)).j;
  ok(g.state === 'failed' && g.code === 'restart', 'that call is marked failed so the desk can offer the phone');
  eq((await call(env, A, 'GET', '/api/facetime/status')).j.busy, false, 'and the line is free');

  // hang up before the Mac picked it up
  const id4 = (await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j.id;
  await call(env, A, 'POST', '/api/facetime/call/' + id4 + '/hangup');
  eq((await bridge(env, 'poll', { active: '' })).j, { idle: true }, 'cancelled before dialing: Mac never gets it');
  eq((await call(env, A, 'GET', '/api/facetime/call/' + id4)).j.code, 'cancelled', 'and it is marked cancelled');

  // a failed dial frees the line
  const id5 = (await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j.id;
  await bridge(env, 'poll', { active: '' });
  await bridge(env, 'call/' + id5, { state: 'failed', error: 'This number is not on FaceTime.', code: 'nofacetime' });
  g = (await call(env, A, 'GET', '/api/facetime/call/' + id5)).j;
  ok(g.state === 'failed' && g.code === 'nofacetime' && /not on FaceTime/.test(g.error), 'not on FaceTime: caller is told');
  eq((await call(env, A, 'GET', '/api/facetime/status')).j.busy, false, 'line free after a failed dial');

  // Mac helper goes quiet
  skew += 50000;
  eq((await call(env, A, 'GET', '/api/facetime/status')).j, { on: false }, 'Mac quiet for 50 seconds: status says off');
  eq((await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j, { fallback: true, reason: 'offline' }, 'and a call falls back');
  if (!SETTER) {
    eq((await call(env, '', 'GET', '/api/whoami', undefined, { 'x-facetime-bridge': TOKEN })).status, 401, 'the bridge token opens nothing outside its own routes');
    eq((await call(env, '', 'GET', '/api/facetime/status', undefined, { 'x-facetime-bridge': TOKEN })).status, 401, 'nor the signed-in half of FaceTime');
  }
}
{ // daily cap and test-users list
  const env = mkEnv({ FACETIME_DAILY_CAP: '1' });
  await bridge(env, 'poll', { beat: true, ready: true });
  const id = (await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j.id;
  await bridge(env, 'poll', { active: '' }); await bridge(env, 'call/' + id, { state: 'ended' });
  eq((await call(env, A, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j, { fallback: true, reason: 'cap' }, 'daily cap of 1: second call falls back');
  const env2 = mkEnv({ FACETIME_USERS: 'Errol@Example.test' });
  await bridge(env2, 'poll', { beat: true, ready: true });
  eq((await call(env2, A, 'GET', '/api/facetime/status')).j.on, true, 'test list: the listed person gets FaceTime');
  eq((await call(env2, B, 'GET', '/api/facetime/status')).j, { on: false }, 'test list: everyone else keeps the phone');
  eq((await call(env2, B, 'POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).j, { fallback: true, reason: 'off' }, 'test list: and cannot place one');
}
console.log('  ' + passed + ' passed, ' + failed + ' failed');

if (!SETTER && process.argv[3] !== 'server-only') {
  console.log('Part 2: the Mac helper in dry mode, over HTTP');
  skew = 0;
  const before = passed + failed;
  const env = mkEnv();
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', d => { b += d; }); req.on('end', async () => {
      const r = await worker.fetch(new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : b }), env);
      res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(await r.text());
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const cfgPath = path.join(TMP, 'config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ desk: base, token: TOKEN }));
  const agent = spawn(process.execPath, [path.join(ROOT, 'facetime-bridge', 'agent.mjs')], { env: Object.assign({}, process.env, { FT_DRY: '1', FT_FAKE_PAGE: '1', FT_CONFIG: cfgPath }), stdio: ['ignore', 'pipe', 'pipe'] });
  let agentLog = ''; agent.stdout.on('data', d => { agentLog += d; }); agent.stderr.on('data', d => { agentLog += d; });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const user = (method, p, body) => fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'Cf-Access-Authenticated-User-Email': A }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
  async function until(fn, ms) { const end = realNow() + ms; for (;;) { const v = await fn(); if (v) return v; if (realNow() > end) return null; await sleep(200); } }
  try {
    ok(await until(async () => (await user('GET', '/api/facetime/status')).on, 8000), 'helper checks in and the desk shows FaceTime on');
    const id = (await user('POST', '/api/facetime/call', { number: '2125550100', offer: OFFER })).id;
    ok(!!id, 'a call is created');
    const seen = [];
    const done = await until(async () => { const g = await user('GET', '/api/facetime/call/' + id + '?beat=1'); if (!seen.includes(g.state)) seen.push(g.state); return g.state === 'connected' && g; }, 10000);
    ok(done && done.answer && /test answer/.test(done.answer.sdp), 'helper answers the sound offer and the call reaches connected (saw: ' + seen.join(', ') + ')');
    await user('POST', '/api/facetime/call/' + id + '/hangup');
    ok(await until(async () => (await user('GET', '/api/facetime/call/' + id)).state === 'ended', 6000), 'hang up in the desk ends the call on the helper');
    ok(await until(async () => (await user('GET', '/api/facetime/status')).busy === false, 3000), 'line is free again');
    const id2 = (await user('POST', '/api/facetime/call', { number: '2125550111', offer: OFFER })).id;
    ok(await until(async () => (await user('GET', '/api/facetime/call/' + id2 + '?beat=1')).state === 'connected', 10000), 'a second call right after also connects');
    await user('POST', '/api/facetime/call/' + id2 + '/hangup');
    await until(async () => (await user('GET', '/api/facetime/call/' + id2)).state === 'ended', 6000);
  } finally {
    agent.kill(); srv.close();
  }
  if (passed + failed - before !== 6 || failed) console.log('--- helper log ---\n' + agentLog);
  console.log('  ' + passed + ' passed, ' + failed + ' failed (both parts)');
}
fs.rmSync(TMP, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
