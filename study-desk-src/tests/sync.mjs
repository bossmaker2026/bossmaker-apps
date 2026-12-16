// Runs the real worker (sign-in check + saved progress) behind a fake https address, with two separate browsers.
import { createRequire } from 'module'; import fs from 'fs'; import { webcrypto as wc } from 'crypto';
const require = createRequire(import.meta.url); const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const worker = (await import(process.argv[2])).default; const html = fs.readFileSync(process.argv[3]);
const TEAM = 't.cloudflareaccess.com'; const b64 = (b) => Buffer.from(b).toString('base64url');
const kp = await wc.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await wc.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
const realFetch = globalThis.fetch; globalThis.fetch = async (u, o) => String(u).includes('/cdn-cgi/access/certs') ? new Response(JSON.stringify({ keys: [jwk] })) : realFetch(u, o);
const jwt = async (email, exp = Date.now() / 1000 + 3600, aud = 'AUD') => { const h = b64(JSON.stringify({ alg: 'RS256', kid: 'k1' })), p = b64(JSON.stringify({ email, exp, aud: [aud], iss: 'https://' + TEAM })); return h + '.' + p + '.' + b64(await wc.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(h + '.' + p))); };
const kv = new Map(); const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: 'AUD', ALLOWED_EMAILS: 'kid@x.com, parent@x.com', ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html' } }) }, STUDY: { get: async (k, t) => kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null, put: async (k, v) => { kv.set(k, v); } } };
const out = []; let fail = 0; const ok = (n, c, d = '') => { out.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); if (!c) fail++; };
const call = async (tok, path = '/', init = {}) => worker.fetch(new Request('https://desk.test' + path, { ...init, headers: { ...(init.headers || {}), ...(tok ? { 'Cf-Access-Jwt-Assertion': tok } : {}) } }), env);
ok('no token is refused', (await call(null)).status === 403);
ok('signed-in allowed email gets the page', (await call(await jwt('kid@x.com'))).status === 200);
ok('signed-in email NOT on the list is refused', (await call(await jwt('stranger@x.com'))).status === 403);
ok('expired token is refused', (await call(await jwt('kid@x.com', Date.now() / 1000 - 10))).status === 403);
ok('token for another app is refused', (await call(await jwt('kid@x.com', undefined, 'OTHER'))).status === 403);
ok('saved progress is refused without sign-in', (await call(null, '/api/state')).status === 403);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const open = async (email) => { const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); const tok = await jwt(email);
  await p.route(/.*/, async (r) => { const q = r.request(); if (!q.url().startsWith('https://desk.test')) return r.abort(); const res = await call(tok, new URL(q.url()).pathname, { method: q.method(), body: q.postData() || undefined, headers: { 'content-type': 'application/json' } }); r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) }); });
  await p.clock.install({ time: new Date('2026-12-16T19:00:00') }); await p.goto('https://desk.test/'); await p.waitForTimeout(400); if (await p.$eval('#modal', (e) => e.classList.contains('show'))) await p.click('#modalAction'); return { p, errs }; };
const kid = await open('kid@x.com'); await kid.p.waitForTimeout(300);
ok('first device seeds the account', kv.has('state') && JSON.parse(kv.get('state')).v === 1, String(kv.has('state')));
// the student ticks homework and answers a question
await kid.p.click('#workList input[type=checkbox]'); await kid.p.click('#modalBody [data-ev="0"]'); await kid.p.clock.runFor(7000); await kid.p.waitForTimeout(300);
const v2 = JSON.parse(kv.get('state')); ok('a change on his device reaches the account within seconds', v2.v === 2 && /Handed to the teacher/.test(v2.body) && v2.by === 'kid@x.com', 'v' + v2.v);
const par = await open('parent@x.com'); await par.p.waitForTimeout(600);
const seen = await par.p.evaluate(() => window.__esd.S.work.some((w) => w.evidence === 'Handed to the teacher'));
ok("a parent's separate device shows his progress", seen); ok('opening on the second device does not overwrite the account', JSON.parse(kv.get('state')).v === 2, 'v' + JSON.parse(kv.get('state')).v);
// parent verifies in the Parent tab; student's device picks it up on next open
await par.p.click('.tab[data-view="parent"]'); await par.p.fill('#pinInput', '0000'); await par.p.click('#pinBtn'); await par.p.waitForTimeout(100); await par.p.click('#workAdmin [data-verify]'); await par.p.clock.runFor(7000); await par.p.waitForTimeout(300);
ok("the parent's change is saved", JSON.parse(kv.get('state')).v === 3);
await kid.p.reload(); await kid.p.waitForTimeout(900); const got = await kid.p.evaluate(() => window.__esd.S.work.filter((w) => w.status === 'verified').length);
ok("his device picks up the parent's change", got >= 1, String(got));
// stale device: parent saves again without reloading while the student has moved on -> parent gets the newer copy, not an overwrite
await kid.p.click('#nightBtn'); await kid.p.click('#modalBody [data-n="0"]'); await kid.p.click('#modalAction'); await kid.p.clock.runFor(7000); await kid.p.waitForTimeout(300); const v4 = JSON.parse(kv.get('state')).v;
await par.p.evaluate(() => { window.__esd.S.qPerBlock = 12; window.__esd.persist(); }); await par.p.clock.runFor(7000); await par.p.waitForTimeout(1200);
const after = JSON.parse(kv.get('state')); ok('a stale device cannot overwrite newer progress', after.v === v4 && /"nightly":\{"2026-12-16"/.test(after.body), 'v' + after.v + ' vs ' + v4);
ok('no page errors', !kid.errs.length && !par.errs.length, [...kid.errs, ...par.errs].slice(0, 3).join(' ;; '));
ok('a daily backup key exists only after a day change (none yet)', ![...kv.keys()].some((k) => k.startsWith('backup:')));
console.log(out.join('\n')); console.log(fail ? fail + ' FAILED' : 'ALL PASSED'); await b.close(); process.exit(fail ? 1 : 0);
