'use strict';
/** Port of android Sessions.java: all Double Ratchet sessions of this device.
 *  - up to MAX_PER_PEER sessions per peer (both sides may start one at the same moment; the most recently used one sends)
 *  - the sender of an incoming message is not visible on the wire: it is tried against the known sessions
 *  - a state change is committed only after the message decrypted AND its identity signature was verified (`auth`)
 *  - used handshakes are remembered so a replayed first message cannot reset a session
 *  kv = { get(k): string|null, put(k, v: string) }   env = { myId(), spks(): [{pub,priv}], dhPub(), dhPriv(), peerSpk(peer): Buffer|null } */
const C = require('./crypto');
const { Ratchet } = require('./ratchet');

const MAX_PER_PEER = 4, USED_MAX = 512;

class Sessions {
  constructor(kv, env) { this.kv = kv; this.env = env; }
  index() { const s = this.kv.get('ssn_idx'); return s ? s.split(',').filter(Boolean) : []; }
  addIndex(peer) { const l = this.index(); if (!l.includes(peer)) { l.push(peer); this.kv.put('ssn_idx', l.join(',')); } }
  load(peer) {
    const s = this.kv.get('ssn_' + peer); if (!s) return [];
    try { return JSON.parse(s).map((o) => Ratchet.fromJSON(o)); } catch (e) { return []; }
  }
  save(peer, l) {
    while (l.length > MAX_PER_PEER) l.pop();
    this.kv.put('ssn_' + peer, JSON.stringify(l.map((r) => r.toJSON()))); this.addIndex(peer);
  }
  wasUsed(id) { const s = this.kv.get('ssn_used'); return !!s && s.split(',').includes(C.hex(id, id.length)); }
  markUsed(id) {
    const s = this.kv.get('ssn_used'); const l = s ? s.split(',').filter(Boolean) : [];
    l.push(C.hex(id, id.length)); while (l.length > USED_MAX) l.shift(); this.kv.put('ssn_used', l.join(','));
  }
  has(peer) { return this.load(peer).some((r) => r.canSend()); }

  /** -> Buffer (the wire message). Throws 'nokey' when the peer's DH key is unknown. */
  encrypt(peer, plain) {
    const l = this.load(peer); let r = null;
    if (l.length && l[0].canSend()) r = l[0]; else for (const x of l) if (x.canSend()) { r = x; break; }
    if (!r) {
      const spk = this.env.peerSpk(peer); if (!spk) throw new Error('nokey');
      r = Ratchet.initiate(this.env.dhPub(), this.env.dhPriv(), spk); l.unshift(r);
    }
    const w = r.encrypt(C.u8(peer), plain);
    const i = l.indexOf(r); if (i > 0) { l.splice(i, 1); l.unshift(r); }
    this.save(peer, l);
    return w;
  }

  /** auth(plain, opened) -> the authenticated sender id (throws when the signature is wrong). Returns { plain, peer, fresh, initDh }. */
  receive(w, auth) {
    const h = Ratchet.parse(w); const me = C.u8(this.env.myId());
    for (const peer of this.index()) {
      const l = this.load(peer);
      for (let i = 0; i < l.length; i++) {
        const orig = l[i], c = orig.copy(); let plain;
        try { plain = c.decrypt(h, w, me); } catch (e) { continue; }
        const o = { plain, peer, fresh: false, initDh: null };
        const who = auth(plain, o);
        if (peer !== who) throw new Error('peer');
        l.splice(i, 1); l.unshift(c); this.save(peer, l); return o;
      }
    }
    if (!h.init) throw new Error('nosession');
    const id = Ratchet.hid(h.ek);
    if (this.wasUsed(id)) throw new Error('replay');
    let spk = null;
    for (const k of this.env.spks()) if (Buffer.compare(C.tagOf(k.pub), h.tag) === 0) { spk = k; break; }
    if (!spk) throw new Error('nokey');
    const c = Ratchet.accept(spk.pub, spk.priv, h.ek, h.dh);
    const plain = c.decrypt(h, w, me);
    const o = { plain, peer: null, fresh: true, initDh: h.dh };
    const who = auth(plain, o); o.peer = who;
    const l = this.load(who); l.unshift(c); this.save(who, l); this.markUsed(id);
    return o;
  }
  forgetAll() { for (const p of this.index()) this.kv.put('ssn_' + p, ''); this.kv.put('ssn_idx', ''); }
}
module.exports = { Sessions };
