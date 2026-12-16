// Study Desk 3.0.0. Serves the page only to people signed in through Cloudflare Access whose email is on the list.
// Fails closed: with no settings, or outside Access, nobody gets the page.
//   ACCESS_TEAM_DOMAIN  e.g. yourteam.cloudflareaccess.com
//   ACCESS_AUD          optional: this Access application's AUD tag
//   ALLOWED_EMAILS      comma list of emails that may open the app
let KEYS = { at: 0, keys: [] };
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
async function keys(team) { if (Date.now() - KEYS.at < 3600e3 && KEYS.keys.length) return KEYS.keys; const r = await fetch('https://' + team + '/cdn-cgi/access/certs'); const d = await r.json(); KEYS = { at: Date.now(), keys: d.keys || [] }; return KEYS.keys; }
async function who(env, req) {
  const team = env.ACCESS_TEAM_DOMAIN; if (!team) return null;
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  const token = req.headers.get('Cf-Access-Jwt-Assertion') || (m && m[1]); if (!token) return null;
  const [h, p, sig] = token.split('.'); if (!h || !p || !sig) return null;
  try {
    const dec = (x) => JSON.parse(new TextDecoder().decode(b64u(x))); const head = dec(h), pay = dec(p);
    if (head.alg !== 'RS256') return null;
    const jwk = (await keys(team)).find((k) => k.kid === head.kid); if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(sig), new TextEncoder().encode(h + '.' + p)))) return null;
    if (!pay.exp || pay.exp * 1000 < Date.now()) return null;
    if (pay.iss && pay.iss !== 'https://' + team) return null;
    if (env.ACCESS_AUD) { const aud = Array.isArray(pay.aud) ? pay.aud : [pay.aud]; if (!aud.includes(env.ACCESS_AUD)) return null; }
    const email = String(pay.email || '').toLowerCase();
    const ok = String(env.ALLOWED_EMAILS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
    return email && ok.includes(email) ? email : null;
  } catch { return null; }
}
export default {
  async fetch(req, env) {
    const head = { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow, noarchive', 'cache-control': 'no-store' };
    if (!(await who(env, req))) return new Response('Sign-in required. This page opens only through its Cloudflare sign-in, for approved emails.', { status: 403, headers: head });
    const r = await env.ASSETS.fetch(req); const out = new Response(r.body, r);
    out.headers.set('x-robots-tag', 'noindex, nofollow, noarchive'); out.headers.set('cache-control', 'no-cache'); out.headers.set('referrer-policy', 'no-referrer');
    return out;
  },
};
