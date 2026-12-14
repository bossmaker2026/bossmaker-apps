// Makes a password hash for the USERS setting.
// Usage:  node tools/hash-password.mjs "the password"
import { webcrypto as crypto } from 'node:crypto';
const pw = process.argv[2];
if (!pw || pw.length < 10) { console.error('Give a password of at least 10 characters.'); process.exit(1); }
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const salt = crypto.getRandomValues(new Uint8Array(16)); const iterations = 100000;
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
console.log(`pbkdf2$${iterations}$${b64u(salt)}$${b64u(bits)}`);
