'use strict';
/** Port of android Ratchet.java: Signal-style Double Ratchet with an X3DH-like first handshake (P-256, HKDF, HMAC chain, AES-GCM).
 *  Wire: VER(1) | flags(1) | [flags&1: EK(65) TAG(4) DH_a(65)] | ratchetPub(65) | PN(4) | N(4) | IV(12) | AES-GCM(ct+tag) */
const C = require('./crypto');

const MAX_SKIP = 1000, MAX_KEEP = 2000, VER = 3, Z32 = Buffer.alloc(32);
const i32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };

class Ratchet {
  constructor() {
    this.dhsPub = null; this.dhsPriv = null; this.dhr = null; this.rk = null; this.cks = null; this.ckr = null;
    this.ns = 0; this.nr = 0; this.pn = 0; this.skipped = [];
    this.iEk = null; this.iTag = null; this.iDh = null;                 // initiator only: handshake header, sent until the first reply arrives
    this.hid = null; this.made = Date.now(); this.used = this.made;
  }
  // ---- KDFs ----
  static kdfRk(rk, dhOut) { const o = C.hkdf(dhOut, rk, C.u8('lockq3-rk'), 64); return [o.subarray(0, 32), o.subarray(32, 64)]; }
  static kdfCk(ck) { return [C.hmac(ck, Buffer.from([2])), C.hmac(ck, Buffer.from([1]))]; }   // [next chain key, message key]
  static msgKey(mk) { return C.hkdf(mk, Z32, C.u8('lockq3-mk'), 32); }
  static hid(ek) { return C.sha256(ek).subarray(0, 8); }
  static sk(dh1, dh2, ek, senderDh, tag) { return C.hkdf(C.cat(dh1, dh2), Z32, C.cat(C.u8('lockq3-x3dh|'), ek, senderDh, tag), 32); }

  // ---- session start ----
  static initiate(myDhPub, myDhPriv, peerSpk) {
    const ek = C.genEc();
    const sk = Ratchet.sk(C.ecdh(ek.priv, peerSpk), C.ecdh(myDhPriv, peerSpk), ek.pub, myDhPub, C.tagOf(peerSpk));
    const r = new Ratchet(); const k = C.genEc();
    r.dhsPub = k.pub; r.dhsPriv = k.priv; r.dhr = Buffer.from(peerSpk);
    const x = Ratchet.kdfRk(sk, C.ecdh(r.dhsPriv, r.dhr)); r.rk = x[0]; r.cks = x[1];
    r.iEk = ek.pub; r.iTag = C.tagOf(peerSpk); r.iDh = Buffer.from(myDhPub); r.hid = Ratchet.hid(ek.pub);
    return r;
  }
  static accept(spkPub, spkPriv, ek, senderDh) {
    const sk = Ratchet.sk(C.ecdh(spkPriv, ek), C.ecdh(spkPriv, senderDh), ek, senderDh, C.tagOf(spkPub));
    const r = new Ratchet(); r.dhsPub = Buffer.from(spkPub); r.dhsPriv = Buffer.from(spkPriv); r.rk = sk; r.hid = Ratchet.hid(ek);
    return r;
  }

  // ---- encrypt / decrypt ----
  canSend() { return this.cks != null; }
  encrypt(rcpt, plain) {
    if (!this.cks) throw new Error('nosend');
    const x = Ratchet.kdfCk(this.cks); this.cks = x[0];
    const parts = [Buffer.from([VER, this.iEk ? 1 : 0])];
    if (this.iEk) parts.push(this.iEk, this.iTag, this.iDh);
    parts.push(this.dhsPub, i32(this.pn), i32(this.ns)); this.ns++;
    const hd = Buffer.concat(parts);
    this.used = Date.now();
    return C.cat(hd, C.gcmEnc(Ratchet.msgKey(x[1]), plain, C.cat(hd, rcpt)));
  }
  static parse(w) {
    if (w.length < 2 + 65 + 8 + 12 + 16 || w[0] !== VER || (w[1] !== 0 && w[1] !== 1)) throw new Error('fmt');
    const h = { init: w[1] === 1 }; let o = 2;
    if (h.init) {
      if (w.length < 2 + 65 + 4 + 65 + 65 + 8 + 12 + 16) throw new Error('fmt');
      h.ek = w.subarray(o, o + 65); o += 65; h.tag = w.subarray(o, o + 4); o += 4; h.dh = w.subarray(o, o + 65); o += 65;
    }
    h.rpub = w.subarray(o, o + 65); o += 65; h.pn = w.readInt32BE(o); o += 4; h.n = w.readInt32BE(o); o += 4; h.len = o;
    if (h.pn < 0 || h.n < 0) throw new Error('fmt');
    return h;
  }
  /** Mutates this object even when it fails: call it on a copy() and keep the copy only on success. */
  decrypt(h, w, rcpt) {
    const aad = C.cat(w.subarray(0, h.len), rcpt), body = w.subarray(h.len);
    for (let i = 0; i < this.skipped.length; i++) {
      const s = this.skipped[i];
      if (s.n === h.n && Buffer.compare(s.pub, h.rpub) === 0) { const p = C.gcmDec(Ratchet.msgKey(s.mk), body, aad); this.skipped.splice(i, 1); return p; }
    }
    if (!this.dhr || Buffer.compare(this.dhr, h.rpub) !== 0) { this.skip(h.pn); this.dhStep(h.rpub); }
    else if (h.n < this.nr) throw new Error('dup');
    this.skip(h.n);
    const x = Ratchet.kdfCk(this.ckr); this.ckr = x[0]; this.nr++;
    const p = C.gcmDec(Ratchet.msgKey(x[1]), body, aad);
    this.iEk = null; this.iTag = null; this.iDh = null;                  // the other side answered: handshake finished
    return p;
  }
  skip(until) {
    if (!this.ckr) return;
    if (until - this.nr > MAX_SKIP) throw new Error('skip');
    while (this.nr < until) {
      const x = Ratchet.kdfCk(this.ckr); this.ckr = x[0];
      this.skipped.push({ pub: this.dhr, n: this.nr, mk: x[1] }); if (this.skipped.length > MAX_KEEP) this.skipped.shift();
      this.nr++;
    }
  }
  dhStep(pub) {
    this.pn = this.ns; this.ns = 0; this.nr = 0; this.dhr = Buffer.from(pub);
    const a = Ratchet.kdfRk(this.rk, C.ecdh(this.dhsPriv, this.dhr)); this.rk = a[0]; this.ckr = a[1];
    const k = C.genEc(); this.dhsPub = k.pub; this.dhsPriv = k.priv;
    const b = Ratchet.kdfRk(this.rk, C.ecdh(this.dhsPriv, this.dhr)); this.rk = b[0]; this.cks = b[1];
  }

  // ---- (de)serialisation: the app stores it encrypted ----
  toJSON() {
    const e = (b) => (b ? Buffer.from(b).toString('base64') : null);
    return { v: 1, dhsPub: e(this.dhsPub), dhsPriv: e(this.dhsPriv), dhr: e(this.dhr), rk: e(this.rk), cks: e(this.cks), ckr: e(this.ckr),
      ns: this.ns, nr: this.nr, pn: this.pn, iEk: e(this.iEk), iTag: e(this.iTag), iDh: e(this.iDh), hid: e(this.hid), made: this.made, used: this.used,
      skipped: this.skipped.map((s) => ({ pub: e(s.pub), n: s.n, mk: e(s.mk) })) };
  }
  static fromJSON(o) {
    if (!o || o.v !== 1) throw new Error('ver');
    const d = (s) => (s ? Buffer.from(s, 'base64') : null);
    const r = new Ratchet();
    r.dhsPub = d(o.dhsPub); r.dhsPriv = d(o.dhsPriv); r.dhr = d(o.dhr); r.rk = d(o.rk); r.cks = d(o.cks); r.ckr = d(o.ckr);
    r.ns = o.ns | 0; r.nr = o.nr | 0; r.pn = o.pn | 0; r.iEk = d(o.iEk); r.iTag = d(o.iTag); r.iDh = d(o.iDh); r.hid = d(o.hid);
    r.made = o.made; r.used = o.used;
    if (!Array.isArray(o.skipped) || o.skipped.length > MAX_KEEP) throw new Error('n');
    r.skipped = o.skipped.map((s) => ({ pub: d(s.pub), n: s.n | 0, mk: d(s.mk) }));
    return r;
  }
  copy() { return Ratchet.fromJSON(JSON.parse(JSON.stringify(this.toJSON()))); }
}
module.exports = { Ratchet, MAX_KEEP };
