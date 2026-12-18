'use strict';
/** Port of android Crypto.java / Kdf.java (P-256 ECDH, ECDSA SHA-256 DER, AES-256-GCM, HKDF-SHA256). Wire-compatible with the phone. */
const nodeCrypto = require('crypto');

const u8 = (s) => Buffer.from(s, 'utf8');
const b64 = (b) => Buffer.from(b).toString('base64url');            // URL-safe, no padding (= Crypto.b64)
const unb64 = (s) => Buffer.from(s, 'base64url');
const rnd = (n) => nodeCrypto.randomBytes(n);
const cat = (...p) => Buffer.concat(p.map((x) => Buffer.from(x)));
const sha256 = (d) => nodeCrypto.createHash('sha256').update(d).digest();
const hex = (b, n) => Buffer.from(b).subarray(0, n).toString('hex');
const idOf = (signPub) => hex(sha256(signPub), 12);                  // 24 hex chars

const pad32 = (b) => (b.length === 32 ? b : cat(Buffer.alloc(32 - b.length), b));

/** { pub: 65-byte uncompressed point, priv: 32 bytes } */
function genEc() {
  const e = nodeCrypto.createECDH('prime256v1');
  e.generateKeys();
  return { pub: e.getPublicKey(), priv: pad32(e.getPrivateKey()) };
}
function pubOf(priv) {
  const e = nodeCrypto.createECDH('prime256v1');
  e.setPrivateKey(Buffer.from(priv));
  return e.getPublicKey();
}
function checkPub(raw) {
  raw = Buffer.from(raw);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('pub');
  return raw;
}
function ecdh(priv, pub) {
  const e = nodeCrypto.createECDH('prime256v1');
  e.setPrivateKey(Buffer.from(priv));
  return e.computeSecret(checkPub(pub));                             // throws on a point that is not on the curve
}

function hmac(key, data) {
  key = Buffer.from(key);
  return nodeCrypto.createHmac('sha256', key.length === 0 ? Buffer.alloc(32) : key).update(data).digest();
}
function hkdf(ikm, salt, info, len) {
  const prk = hmac(salt, ikm);
  let out = Buffer.alloc(0), t = Buffer.alloc(0), c = 1;
  while (out.length < len) { t = hmac(prk, cat(t, info, Buffer.from([c]))); out = cat(out, t); c++; }
  return out.subarray(0, len);
}
function pbkdf2(secret, salt, iter, bytes) {                         // = Kdf.pbkdf2 (UTF-8 secret)
  return nodeCrypto.pbkdf2Sync(Buffer.from(secret, 'utf8'), Buffer.from(salt), iter, bytes, 'sha256');
}

function privKeyObject(priv) {
  const pub = pubOf(priv);
  return nodeCrypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64(priv), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)) }, format: 'jwk' });
}
function pubKeyObject(pub) {
  pub = checkPub(pub);
  return nodeCrypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)) }, format: 'jwk' });
}
/** ECDSA / SHA-256, DER encoded (like Java's SHA256withECDSA) */
function sign(priv, data) { return nodeCrypto.sign('sha256', Buffer.from(data), privKeyObject(priv)); }
function verify(pub, data, sig) {
  try { return nodeCrypto.verify('sha256', Buffer.from(data), pubKeyObject(pub), Buffer.from(sig)); } catch (e) { return false; }
}

/** iv(12) | ciphertext | tag(16) */
function gcmEnc(key, data, aad) {
  const iv = rnd(12);
  const c = nodeCrypto.createCipheriv('aes-256-gcm', Buffer.from(key), iv);
  if (aad) c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return cat(iv, ct, c.getAuthTag());
}
function gcmDec(key, inp, aad) {
  inp = Buffer.from(inp);
  if (inp.length < 12 + 16) throw new Error('short');
  const d = nodeCrypto.createDecipheriv('aes-256-gcm', Buffer.from(key), inp.subarray(0, 12));
  if (aad) d.setAAD(Buffer.from(aad));
  d.setAuthTag(inp.subarray(inp.length - 16));
  return Buffer.concat([d.update(inp.subarray(12, inp.length - 16)), d.final()]);
}

// media: a random key per file, sent inside the encrypted message
const newKey = () => b64(rnd(32));
const encB = (key, d) => gcmEnc(unb64(key), d, null);
const decB = (key, o) => gcmDec(unb64(key), o, null);

const tagOf = (dhPub) => sha256(dhPub).subarray(0, 4);

function safety(signPubA, signPubB) {
  let lo = Buffer.from(signPubA), hi = Buffer.from(signPubB);
  for (let i = 0; i < lo.length && i < hi.length; i++) {
    const c = (lo[i] & 255) - (hi[i] & 255);
    if (c > 0) { lo = Buffer.from(signPubB); hi = Buffer.from(signPubA); break; }
    if (c < 0) break;
  }
  let h = cat(u8('lockq-safety-v1|'), lo, hi);
  for (let i = 0; i < 5200; i++) h = sha256(cat(h, lo, hi));
  const d = hkdf(h, Buffer.alloc(32), u8('lockq-safety-digits'), 60);
  const parts = [];
  for (let g = 0; g < 12; g++) {
    let v = 0n;
    for (let k = 0; k < 5; k++) v = (v << 8n) | BigInt(d[g * 5 + k] & 255);
    parts.push(String(Number(v % 100000n)).padStart(5, '0'));
  }
  const rows = [];
  for (let r = 0; r < 3; r++) rows.push(parts.slice(r * 4, r * 4 + 4).join('  '));
  return rows.join('\n');
}

module.exports = { u8, b64, unb64, rnd, cat, sha256, hex, idOf, genEc, pubOf, checkPub, ecdh, hmac, hkdf, pbkdf2, sign, verify, gcmEnc, gcmDec, newKey, encB, decB, tagOf, safety };
