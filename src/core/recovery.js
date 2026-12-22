'use strict';
/** Recovery phrase core (same format as Android Recovery.java): BIP-39 12/24 words -> HKDF lookup/enc/drive, LQX1 account export, server signatures. */
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
const C = require('./crypto');

const WORDLIST_SHA256 = '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda';
const MAX_BLOB = 1048576;
const INFO_LOOKUP = 'nx-recovery-v1|lookup';
const INFO_ENC = 'nx-recovery-v1|enc';
const INFO_DRIVE = 'nx-recovery-v1|drive';
const MAGIC = Buffer.from('LQX1');

let WORDS = null, INDEX = null;
function words() {
  if (WORDS) return WORDS;
  const raw = fs.readFileSync(path.join(__dirname, 'bip39_english.txt'));
  if (C.sha256(raw).toString('hex') !== WORDLIST_SHA256) throw new Error('wordlist');
  const w = raw.toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/);
  if (w.length !== 2048) throw new Error('wordlist');
  INDEX = new Map(w.map((x, i) => [x, i]));
  WORDS = w;
  return w;
}
function normalize(m) {
  if (m == null) return '';
  return String(m).normalize('NFKD').toLowerCase().replace(/[\s\u00a0\u3000]+/g, ' ').trim();
}
function bit(a, i) { return (a[i >> 3] >> (7 - (i & 7))) & 1; }
function fromEntropy(ent) {
  ent = Buffer.from(ent);
  const len = ent.length;
  if (![16, 20, 24, 28, 32].includes(len)) throw new Error('entropy');
  const w = words();
  const entBits = len * 8, cs = entBits / 32, total = entBits + cs;
  const all = Buffer.alloc((total + 7) >> 3);
  ent.copy(all, 0);
  const h = C.sha256(ent);
  for (let j = 0; j < cs; j++) if (bit(h, j)) all[(entBits + j) >> 3] |= 0x80 >> ((entBits + j) & 7);
  const out = [];
  for (let i = 0; i < total / 11; i++) {
    let v = 0;
    for (let b = 0; b < 11; b++) v = (v << 1) | bit(all, i * 11 + b);
    out.push(w[v]);
  }
  return out.join(' ');
}
function generate(count = 12) {
  if (count !== 12 && count !== 24) throw new Error('words');
  return fromEntropy(C.rnd(count === 12 ? 16 : 32));
}
function parse(m, strict = true) {
  const w = words();
  const n = normalize(m);
  if (!n) return false;
  const p = n.split(' ');
  const c = p.length;
  const okCount = strict ? (c === 12 || c === 24) : [12, 15, 18, 21, 24].includes(c);
  if (!okCount) return false;
  const total = c * 11, cs = total / 33, entBits = total - cs;
  const all = Buffer.alloc((total + 7) >> 3);
  for (let i = 0; i < c; i++) {
    const v = INDEX.get(p[i]);
    if (v === undefined) return false;
    for (let b = 0; b < 11; b++) if ((v >> (10 - b)) & 1) all[(i * 11 + b) >> 3] |= 0x80 >> ((i * 11 + b) & 7);
  }
  const ent = all.subarray(0, entBits / 8);
  const h = C.sha256(ent);
  for (let j = 0; j < cs; j++) if (bit(h, j) !== bit(all, entBits + j)) return false;
  return true;
}
function validate(m) { return parse(m, true); }
function pbkdf2Sha512(pw, salt, iter, bytes) {
  return nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt), iter, bytes, 'sha512');
}
function seed(mnemonic, passphrase = '') {
  const pw = Buffer.from(normalize(mnemonic), 'utf8');
  const salt = Buffer.from('mnemonic' + String(passphrase).normalize('NFKD'), 'utf8');
  return pbkdf2Sha512(pw, salt, 2048, 64);
}
function derive(mnemonic) {
  const n = normalize(mnemonic);
  if (!parse(n, true)) { const e = new Error('mnemonic'); e.code = 'mnemonic'; throw e; }
  const s = seed(n, '');
  try {
    return {
      lookupHex: C.hkdf(s, Buffer.alloc(0), C.u8(INFO_LOOKUP), 32).toString('hex'),
      encKey: C.hkdf(s, Buffer.alloc(0), C.u8(INFO_ENC), 32),
      driveKey: C.hkdf(s, Buffer.alloc(0), C.u8(INFO_DRIVE), 32),
    };
  } finally { s.fill(0); }
}

function seal(plain, key, salt) {
  salt = salt || C.rnd(16);
  return Buffer.concat([MAGIC, salt, C.gcmEnc(key, plain, MAGIC)]);
}
function open(blob, key) {
  blob = Buffer.from(blob);
  if (blob.length < 4 + 16 + 12 + 16 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error('format');
  return C.gcmDec(key, blob.subarray(20), MAGIC);
}
function prefString(prefs, name) {
  const a = prefs && prefs[name];
  return Array.isArray(a) && a.length > 1 && a[0] === 's' && typeof a[1] === 'string' ? a[1] : '';
}
/** Builds an Android-compatible prefs envelope plus the desktop store fields (encrypted under the phrase's enc key). */
function exportBlob(d, encKey) {
  const a = d.account, dv = d.device;
  if (!a || !dv || !dv.sp || !dv.dh) throw new Error('noaccount');
  const dhTs = dv.dt || Date.now();
  const prefs = {
    id: ['s', a.id],
    sk: ['s', dv.sp.priv],
    sp: ['s', dv.sp.pub],
    dhk: ['s', JSON.stringify([{ pub: dv.dh.pub, priv: dv.dh.priv, ts: dhTs }])],
    name: ['s', a.name || ''],
  };
  const nx = {
    contacts: d.contacts || {}, groups: d.groups || {}, chats: d.chats || {}, secretChats: d.secretChats || {},
    stories: d.stories || {}, dir: d.dir || {}, people: d.people || {}, kv: d.kv || {}, settings: d.settings || {},
    deviceName: dv.name || '',
  };
  const mk = (obj) => Buffer.from(JSON.stringify({ prefs, files: {}, nxdesk: obj }), 'utf8');
  let plain = mk(nx);
  if (plain.length > MAX_BLOB - 256) {
    delete nx.chats; delete nx.secretChats; delete nx.stories; delete nx.dir; delete nx.people; delete nx.kv; delete nx.settings;
    plain = mk(nx);
  }
  if (plain.length > MAX_BLOB - 256) plain = Buffer.from(JSON.stringify({ prefs, files: {} }), 'utf8');
  if (plain.length > MAX_BLOB - 256) throw new Error('big');
  if (!encKey || encKey.length !== 32) throw new Error('key');
  return seal(plain, encKey, null);
}
function readBlob(blob, keysOrDecKey) {
  const key = Buffer.isBuffer(keysOrDecKey) ? keysOrDecKey : keysOrDecKey.encKey;
  const root = JSON.parse(open(blob, key).toString('utf8'));
  const prefs = root.prefs || {};
  const id = prefString(prefs, 'id'), sk = prefString(prefs, 'sk'), sp = prefString(prefs, 'sp'), name = prefString(prefs, 'name');
  if (!id || !sk || !sp) throw new Error('format');
  const spRaw = C.unb64(sp), skRaw = C.unb64(sk);
  if (C.idOf(spRaw) !== id) throw new Error('format');
  if (!C.pubOf(skRaw).equals(spRaw)) throw new Error('format');
  let dhPub = '', dhPriv = '', dt = Date.now();
  try {
    const arr = JSON.parse(prefString(prefs, 'dhk') || '[]');
    const last = arr[arr.length - 1];
    if (last && last.pub && last.priv) { dhPub = last.pub; dhPriv = last.priv; if (last.ts) dt = last.ts; }
  } catch (e) { /* */ }
  if (!dhPub) {
    const nx = root.nxdesk || {};
    const k = C.genEc();
    dhPub = C.b64(k.pub); dhPriv = C.b64(k.priv);
  }
  return { id, name, spPub: sp, spPriv: sk, dhPub, dhPriv, dt, nxdesk: root.nxdesk || null };
}
function blobFor(d, keys) { return exportBlob(d, keys.encKey); }
function putRequest(spPriv, id, keys, blob, version, ts, regenCodes) {
  const blobB64 = Buffer.from(blob).toString('base64');
  const msg = `nx-rec-put|${id}|${version}|${keys.lookupHex}|${C.sha256(blob).toString('hex')}|${ts}`;
  const sig = C.b64(C.sign(C.unb64(spPriv), C.u8(msg)));
  const r = { op: 'rec_put', lookup: keys.lookupHex, blob: blobB64, version, ts, sig };
  if (regenCodes) r.regen_codes = true;
  return r;
}
function finishSig(spPriv, id, nonce) { return C.b64(C.sign(C.unb64(spPriv), C.u8(`nx-rec|${id}|${nonce}`))); }
function delSig(spPriv, id, nonce) { return C.b64(C.sign(C.unb64(spPriv), C.u8(`nx-rec-del|${id}|${nonce}`))); }

module.exports = { words, normalize, generate, validate, parse, seed, derive, seal, open, exportBlob, blobFor, readBlob, putRequest, finishSig, delSig, prefString, MAX_BLOB };
