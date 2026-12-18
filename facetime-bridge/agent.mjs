#!/usr/bin/env node
// FaceTime bridge helper for the cloud Mac (v1.0.0, Dec 18, 2026). No packages needed, only Node 18 or later.
//
// What it does, in order:
//   1. Checks in with the Closing Desk every 2 seconds (every second during a call).
//   2. When a desk asks for a call, it hands the sound-link offer to bridge.html (a small Chrome window on this
//      Mac), sends the answer back, then dials FaceTime Audio and presses FaceTime's Call button.
//   3. Watches FaceTime's window to see the call connect and end, and hangs up when the desk says so.
//
// Sound path: FaceTime's speaker = "BlackHole 2ch" (captured by bridge.html and sent to the caller's browser);
// FaceTime's microphone = "BlackHole 16ch" (bridge.html plays the caller's voice into it).
//
// Ways to run it:
//   node agent.mjs            normal: serve the desk
//   node agent.mjs check      list what is ready and what is missing, then stop
//   node agent.mjs soundtest  test the two sound devices on this Mac alone (no desk, no FaceTime, no Apple account)
//   node agent.mjs probe      print FaceTime's buttons and texts as this Mac names them, then stop
//   node agent.mjs dial +1…   place one FaceTime Audio call by hand (no desk involved), hang up with Ctrl+C
// Settings: ~/.facetime-bridge/config.json (written by setup.sh). Secrets live only in that file, on this Mac.
//   { "desk": "https://<closing desk address>", "token": "<FACETIME_BRIDGE_TOKEN>",
//     "accessId": "<Cloudflare Access service token id>", "accessSecret": "<its secret>",
//     "soundcheck": false, "port": 47800 }
// soundcheck: true = no FaceTime and no Apple account needed. A call from the desk hears this Mac's voice counting,
// plus the caller's own voice a second later, which proves both sound devices and the link to the browser.
// FT_DRY=1 = no FaceTime, no sound (used by the tests; also what happens on anything that is not a Mac).

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const HOME_DIR = path.join(os.homedir(), '.facetime-bridge');
const CFG_PATH = process.env.FT_CONFIG || path.join(HOME_DIR, 'config.json');
const MODE = process.argv[2] || 'run';
const IS_MAC = process.platform === 'darwin';
const DRY = process.env.FT_DRY === '1' || !IS_MAC;
const FAKE_PAGE = process.env.FT_FAKE_PAGE === '1'; // tests only: no Chrome, a made-up answer
const CHROME = process.env.FT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const UI_SCRIPT = path.join(DIR, 'ui.applescript');

// What FaceTime calls its buttons. Unproven on macOS 26 until `probe` has been run on the real Mac; edit here if they differ.
const LABELS = {
  call: ['Call', 'FaceTime Audio', 'Call Back'],
  end: ['End', 'End Call', 'Leave', 'Leave Call', 'Hang Up', 'Decline'],
  unavailable: /not available|unavailable|not registered|could not be completed|call failed/i,
  clock: /^\d{1,2}:\d{2}(:\d{2})?$/,
};

function readCfg() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')); } catch (e) { /* no file yet */ }
  return Object.assign({ desk: '', token: '', accessId: '', accessSecret: '', soundcheck: false, port: 47800 }, c);
}
const cfg = readCfg();
const PORT = Number(process.env.FT_PORT || cfg.port) || 47800;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
function sh(cmd, args, ms = 8000) {
  return new Promise(res => execFile(cmd, args, { timeout: ms }, (err, out, errOut) => res({ ok: !err, out: String(out || '').trim(), err: String(errOut || (err && err.message) || '').trim() })));
}

// ---------- FaceTime's window (System Events; needs Accessibility permission for the app that runs this) ----------
async function uiList() {
  if (DRY) return [];
  const r = await sh('osascript', [UI_SCRIPT, 'list'], 10000);
  return r.out.split('\n').map(l => { const [proc, role, name, desc, value] = l.split('\t'); return { proc, role, name: name || '', desc: desc || '', value: value || '' }; }).filter(e => e.role);
}
async function uiClick(labels) {
  if (DRY) return false;
  const r = await sh('osascript', [UI_SCRIPT, 'click', ...labels], 10000);
  return /^clicked/.test(r.out);
}
async function axAllowed() {
  if (DRY) return true;
  const r = await sh('osascript', ['-e', 'tell application "System Events" to get UI elements enabled']);
  return r.ok && r.out === 'true';
}
function readUi(els) {
  const texts = els.map(e => [e.name, e.desc, e.value].filter(Boolean).join(' ')).filter(Boolean);
  const has = list => els.some(e => /button/i.test(e.role) && list.some(l => [e.name, e.desc].some(t => t.toLowerCase() === l.toLowerCase())));
  return {
    hasEnd: has(LABELS.end), hasCall: has(LABELS.call),
    unavailable: texts.some(t => LABELS.unavailable.test(t)),
    clock: els.some(e => LABELS.clock.test(e.name) || LABELS.clock.test(e.value)),
  };
}
async function dial(number) {
  const o = await sh('open', ['facetime-audio://' + number]);
  if (!o.ok) return { ok: false, error: 'FaceTime would not open on the Mac.', code: 'dial' };
  for (let i = 0; i < 16; i++) {           // up to 8 seconds for the Call confirmation
    await sleep(500);
    if (await uiClick(LABELS.call)) return { ok: true };
    if (i % 4 === 3 && readUi(await uiList()).hasEnd) return { ok: true }; // already calling, no confirmation shown
  }
  const els = await uiList();
  log('dial: no Call button found. What FaceTime shows:', JSON.stringify(els.slice(0, 40)));
  return { ok: false, error: 'FaceTime did not place the call on the Mac.', code: 'dial' };
}
async function hangUpFaceTime() {
  if (DRY) return;
  if (await uiClick(LABELS.end)) return;
  await sh('osascript', ['-e', 'tell application "FaceTime" to quit']); // quitting FaceTime ends any call
}

// ---------- the little Chrome window that carries the sound (bridge.html) ----------
const page = { seen: 0, ready: false, error: '', devices: '', cmds: [], answers: new Map(), selftest: null };
let chrome = null, chromeStarted = 0;
function pageOk() { return FAKE_PAGE || (page.ready && Date.now() - page.seen < 6000); }
function pageCmd(cmd) {
  if (FAKE_PAGE) { if (cmd.type === 'offer') setTimeout(() => { const w = page.answers.get(cmd.id); if (w) w('v=0\r\n(test answer)'); }, 50); return; }
  page.cmds.push(cmd);
}
function waitAnswer(id, ms) {
  return new Promise(res => {
    const t = setTimeout(() => { page.answers.delete(id); res(''); }, ms);
    page.answers.set(id, sdp => { clearTimeout(t); page.answers.delete(id); res(sdp); });
  });
}
function startChrome(query = '') {
  if (FAKE_PAGE || !IS_MAC || !fs.existsSync(CHROME)) return;
  chromeStarted = Date.now();
  const args = [
    '--user-data-dir=' + path.join(HOME_DIR, 'chrome'), '--app=http://127.0.0.1:' + PORT + '/' + query, '--window-size=460,320',
    '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ];
  chrome = spawn(CHROME, args, { stdio: 'ignore' });
  chrome.on('exit', () => { chrome = null; });
  log('started the sound window (Chrome)');
}
function body(req) {
  return new Promise(res => { let s = ''; req.on('data', d => { s += d; if (s.length > 200000) req.destroy(); }); req.on('end', () => { try { res(JSON.parse(s || '{}')); } catch (e) { res({}); } }); });
}
function serve() {
  const srv = http.createServer(async (req, res) => {
    const send = (code, obj, type) => { res.writeHead(code, { 'Content-Type': type || 'application/json', 'Cache-Control': 'no-store' }); res.end(type ? obj : JSON.stringify(obj)); };
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && u.pathname === '/') return send(200, fs.readFileSync(path.join(DIR, 'bridge.html')), 'text/html; charset=utf-8');
    if (req.method === 'GET' && u.pathname === '/health') return send(200, { ready: isReady(), page: pageOk(), pageError: page.error, devices: page.devices, call: cur ? { id: cur.id, phase: cur.phase } : null, dry: DRY, soundcheck: !!cfg.soundcheck });
    if (req.method === 'POST' && u.pathname === '/page') {           // bridge.html checks in twice a second
      const b = await body(req); page.seen = Date.now(); page.ready = !!b.ready; page.error = String(b.error || ''); page.devices = String(b.devices || '');
      if (b.link && cur) cur.link = b.link;
      return send(200, { cmd: page.cmds.shift() || null });
    }
    if (req.method === 'POST' && u.pathname === '/answer') { const b = await body(req), w = page.answers.get(b.id); if (w) w(String(b.sdp || '')); return send(200, { ok: true }); }
    if (req.method === 'POST' && u.pathname === '/selftest') { page.selftest = await body(req); return send(200, { ok: true }); }
    send(404, { error: 'Not found' });
  });
  srv.listen(PORT, '127.0.0.1', () => log('sound window address: http://127.0.0.1:' + PORT + '/'));
}

// ---------- talking to the desk ----------
async function desk(pathname, payload) {
  const headers = { 'Content-Type': 'application/json', 'x-facetime-bridge': cfg.token };
  if (cfg.accessId) { headers['CF-Access-Client-Id'] = cfg.accessId; headers['CF-Access-Client-Secret'] = cfg.accessSecret; }
  const r = await fetch(cfg.desk.replace(/\/+$/, '') + pathname, { method: 'POST', headers, body: JSON.stringify(payload), redirect: 'manual', signal: AbortSignal.timeout(10000) });
  if (r.status !== 200) throw new Error('the desk answered ' + r.status + (r.status === 302 || r.status === 403 ? ' (Cloudflare Access did not accept the service token)' : r.status === 401 || r.status === 404 ? ' (the bridge token was not accepted, or FaceTime is not switched on there)' : ''));
  return r.json();
}
const report = (id, payload) => desk('/api/facetime/bridge/call/' + id, payload).catch(e => log('report failed:', e.message));

// ---------- one call ----------
let cur = null, ax = true, axAt = 0, sayProc = null;
function isReady() { return pageOk() && (DRY || cfg.soundcheck || ax); }
function info() { return [os.hostname(), DRY ? 'dry' : cfg.soundcheck ? 'soundcheck' : 'facetime', ax ? '' : 'no accessibility permission', page.error].filter(Boolean).join('; '); }

async function endJob(job, state, error, code, local) {
  if (cur !== job) return;
  cur = null;
  if (sayProc) { sayProc.kill(); sayProc = null; }
  pageCmd({ type: 'close', id: job.id });
  if (job.dialed) await hangUpFaceTime();
  if (!local) await report(job.id, { state, error, code });
  else await report(job.id, { state: 'ended' });
  log('call', job.id.slice(0, 6), state, error || '');
}
async function startJob(j) {
  const job = cur = { id: j.id, number: j.number, startedAt: Date.now(), phase: 'link', dialed: false, sawUi: false, gone: 0 };
  log('call', job.id.slice(0, 6), 'asked for', j.number.replace(/\d(?=\d{4})/g, '•'));
  pageCmd({ type: 'offer', id: job.id, sdp: j.offer.sdp, ice: j.ice || null, soundcheck: !!cfg.soundcheck });
  const answer = await waitAnswer(job.id, 10000);
  if (cur !== job) return;
  if (!answer) return endJob(job, 'failed', 'The Mac could not start the sound link.', 'link');
  await report(job.id, { state: 'dialing', answer: { type: 'answer', sdp: answer } });
  if (cur !== job) return;
  if (cfg.soundcheck || DRY) {
    job.phase = 'ringing'; await report(job.id, { state: 'ringing' });
    await sleep(DRY ? 300 : 2000); if (cur !== job) return;
    job.phase = 'connected'; await report(job.id, { state: 'connected' });
    if (cfg.soundcheck && !DRY) {
      const words = 'This is the sound check from the cloud Mac. If you can hear me, the Mac to browser sound works. Now say something. You should hear yourself a second later.';
      const loop = () => { if (cur !== job) return; sayProc = spawn('say', [words], { stdio: 'ignore' }); sayProc.on('exit', () => setTimeout(loop, 6000)); };
      loop();
    }
    return;
  }
  const d = await dial(job.number);
  if (cur !== job) { if (d.ok) await hangUpFaceTime(); return; }
  if (!d.ok) return endJob(job, 'failed', d.error, d.code);
  job.dialed = true; job.dialedAt = Date.now(); job.phase = 'ringing';
  await report(job.id, { state: 'ringing' });
  watch(job);
}
// Follow FaceTime's window until the call is over. If this Mac's FaceTime shows nothing we recognise, the call
// simply stays up until the caller hangs up in the desk (or the desk's two-hour limit).
async function watch(job) {
  while (cur === job) {
    await sleep(1500);
    if (cur !== job) return;
    const ui = readUi(await uiList());
    if (cur !== job) return;
    if (ui.hasEnd) { job.sawUi = true; job.gone = 0; }
    if (ui.unavailable && job.phase !== 'connected') {
      const early = Date.now() - job.dialedAt < 8000; // straight away = not a FaceTime user; later = nobody picked up
      return endJob(job, early ? 'failed' : 'ended', early ? 'This number is not on FaceTime.' : 'No answer.', early ? 'nofacetime' : 'noanswer');
    }
    if (ui.clock && job.phase !== 'connected') { job.phase = 'connected'; await report(job.id, { state: 'connected' }); }
    if (job.sawUi && !ui.hasEnd && ++job.gone >= 2) return endJob(job, 'ended', '', job.phase === 'connected' ? '' : 'noanswer');
  }
}

async function loop() {
  let lastBeat = 0, lastReady = null, fails = 0;
  for (;;) {
    try {
      if (!DRY && Date.now() - axAt > 60000) { ax = await axAllowed(); axAt = Date.now(); }
      if (!FAKE_PAGE && IS_MAC && !chrome && Date.now() - chromeStarted > 15000) startChrome();
      const ready = isReady(), beat = Date.now() - lastBeat > 15000 || ready !== lastReady;
      const r = await desk('/api/facetime/bridge/poll', { beat, ready, info: info(), active: cur ? cur.id : '' });
      if (beat) { lastBeat = Date.now(); if (ready !== lastReady) log(ready ? 'ready for calls' : 'not ready: ' + info()); lastReady = ready; }
      if (fails) { log('back in touch with the desk'); fails = 0; }
      if (r.job && !cur) startJob(r.job).catch(e => { log('call error:', e.message); if (cur) endJob(cur, 'failed', 'The Mac helper hit an error.', 'agent'); });
      else if (r.hangup && cur && r.hangup === cur.id) endJob(cur, 'ended', '', '', true);
      else if (r.idle && cur && Date.now() - cur.startedAt > 5000) endJob(cur, 'ended', '', '', true);
    } catch (e) {
      if (!(fails++ % 30)) log('cannot reach the desk:', e.message);
    }
    await sleep(cur ? 1000 : 2000);
  }
}

// ---------- by-hand modes ----------
async function check() {
  const line = (ok, what, fix) => console.log((ok ? '  ok   ' : '  MISSING ') + what + (ok || !fix ? '' : '  ->  ' + fix));
  console.log('FaceTime bridge check on ' + os.hostname());
  line(Number(process.versions.node.split('.')[0]) >= 18, 'Node ' + process.versions.node, 'install Node 18 or later');
  line(IS_MAC, 'this is a Mac');
  if (IS_MAC) {
    const dev = await sh('SwitchAudioSource', ['-a']);
    line(/BlackHole 2ch/.test(dev.out), 'sound device BlackHole 2ch', 'brew install blackhole-2ch, then restart the Mac');
    line(/BlackHole 16ch/.test(dev.out), 'sound device BlackHole 16ch', 'brew install blackhole-16ch, then restart the Mac');
    const o = await sh('SwitchAudioSource', ['-c', '-t', 'output']), i = await sh('SwitchAudioSource', ['-c', '-t', 'input']);
    line(o.out === 'BlackHole 2ch', 'Mac sound output is BlackHole 2ch (now: ' + (o.out || 'unknown') + ')', 'SwitchAudioSource -t output -s "BlackHole 2ch"');
    line(i.out === 'BlackHole 16ch', 'Mac sound input is BlackHole 16ch (now: ' + (i.out || 'unknown') + ')', 'SwitchAudioSource -t input -s "BlackHole 16ch"');
    line(fs.existsSync(CHROME), 'Google Chrome', 'brew install --cask google-chrome');
    line(await axAllowed(), 'permission to press FaceTime\'s buttons (Accessibility)', 'System Settings > Privacy & Security > Accessibility: allow Terminal (or node)');
    line(fs.existsSync('/System/Applications/FaceTime.app'), 'FaceTime app');
  }
  line(!!cfg.desk, 'desk address in ' + CFG_PATH, 'set "desk"');
  line(cfg.soundcheck || cfg.token.length >= 24, cfg.soundcheck ? 'sound check mode (no bridge token needed yet)' : 'bridge token', 'set "token" to the FACETIME_BRIDGE_TOKEN secret');
  if (cfg.desk && cfg.token) { try { await desk('/api/facetime/bridge/poll', { beat: false, active: '' }); line(true, 'the desk accepts this Mac'); } catch (e) { line(false, 'the desk accepts this Mac', e.message); } }
}
// Sound test on this Mac alone. The Mac speaks; the sound window must hear it through BlackHole 2ch (that is the
// path FaceTime's speaker takes). Then the sound window plays a tone into BlackHole 16ch and listens for it there
// (that is the path to FaceTime's microphone). Needs: both devices installed and the Mac's output set to BlackHole 2ch.
async function soundtest() {
  if (!IS_MAC) return console.log('The sound test only runs on the Mac.');
  fs.mkdirSync(HOME_DIR, { recursive: true });
  serve(); startChrome('?selftest=1');
  const end = Date.now() + 45000; let talking = null;
  while (!page.selftest && Date.now() < end) {
    if (page.ready && !talking) talking = spawn('say', ['Testing the sound from the Mac. One, two, three, four, five, six, seven, eight, nine, ten.'], { stdio: 'ignore' });
    await sleep(300);
  }
  if (talking) talking.kill(); if (chrome) chrome.kill();
  const r = page.selftest;
  if (!r) { console.log('SOUND TEST: no result. ' + (page.error ? 'The sound window says: ' + page.error : 'The sound window never became ready (is Chrome installed, and is its microphone permission allowed?).')); process.exit(1); }
  const a = r.fromMac > 0.003, b = r.toFaceTime > 0.003;
  console.log((a ? '  ok   ' : '  FAIL ') + 'Mac sound reaches the browser through BlackHole 2ch (level ' + Number(r.fromMac).toFixed(4) + ')');
  console.log((b ? '  ok   ' : '  FAIL ') + 'Browser sound reaches BlackHole 16ch, FaceTime\'s microphone (level ' + Number(r.toFaceTime).toFixed(4) + ')');
  if (r.error) console.log('  note: ' + r.error);
  process.exit(a && b ? 0 : 1);
}
async function main() {
  if (MODE === 'check') return check();
  if (MODE === 'soundtest') return soundtest();
  if (MODE === 'probe') { const els = await uiList(); console.log(els.length ? els.map(e => [e.proc, e.role, e.name, e.desc, e.value].join(' | ')).join('\n') : 'Nothing found. Is FaceTime open, and is Accessibility allowed for this app?'); return; }
  if (MODE === 'dial') {
    const n = process.argv[3] || ''; if (!/^\+\d{8,15}$/.test(n)) return console.log('Use: node agent.mjs dial +15551234567');
    process.on('SIGINT', async () => { await hangUpFaceTime(); process.exit(0); });
    console.log(JSON.stringify(await dial(n)));
    for (;;) { await sleep(2000); console.log(JSON.stringify(readUi(await uiList()))); }
  }
  if (!cfg.desk || (!cfg.token && !DRY)) { console.log('Not set up yet: ' + CFG_PATH + ' needs "desk" and "token". Run: node agent.mjs check'); process.exit(1); }
  fs.mkdirSync(HOME_DIR, { recursive: true });
  log('FaceTime bridge helper starting', DRY ? '(dry run)' : cfg.soundcheck ? '(sound check mode)' : '');
  if (!FAKE_PAGE) serve();
  loop();
}
main();
