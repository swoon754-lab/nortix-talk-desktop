'use strict';
/** Port of android Conn.java: ONE persistent TLS connection to the Nortix server.
 *  Frames: 4-byte big-endian length + UTF-8 JSON. The server certificate is pinned (SHA-256 of its SubjectPublicKeyInfo, base64),
 *  so a self-signed certificate is enough and no CA / domain name is trusted. */
const tls = require('tls');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const MAXF = 26 * 1024 * 1024;

function pinOk(socket, pin) {
  try {
    const c = socket.getPeerCertificate(true);
    if (!c || !c.raw) return false;
    const spki = new crypto.X509Certificate(c.raw).publicKey.export({ type: 'spki', format: 'der' });
    const d = crypto.createHash('sha256').update(spki).digest();
    const want = Buffer.from(pin, 'base64');
    return want.length === d.length && crypto.timingSafeEqual(want, d);
  } catch (e) { return false; }
}

/** Splits the byte stream into JSON frames. */
class FrameReader {
  constructor(onFrame, onError) { this.buf = Buffer.alloc(0); this.onFrame = onFrame; this.onError = onError; }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.buf.length < 4) return;
      const n = this.buf.readUInt32BE(0);
      if (n <= 0 || n > MAXF) { this.onError(new Error('frame')); return; }
      if (this.buf.length < 4 + n) return;
      const body = this.buf.subarray(4, 4 + n); this.buf = this.buf.subarray(4 + n);
      let j; try { j = JSON.parse(body.toString('utf8')); } catch (e) { this.onError(new Error('json')); return; }
      this.onFrame(j);
    }
  }
}
function frame(obj) {
  const b = Buffer.from(JSON.stringify(obj), 'utf8'); const h = Buffer.alloc(4); h.writeUInt32BE(b.length);
  return Buffer.concat([h, b]);
}

function openOne(host, port, pin, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const s = tls.connect({
      host,
      port,
      rejectUnauthorized: false,
      servername: /^[\d.]+$|:/.test(host) ? undefined : host,
      minVersion: 'TLSv1.2',
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: 5000,
    });
    const fail = (e) => { if (done) return; done = true; try { s.destroy(); } catch (x) { /* */ } reject(e); };
    const t = setTimeout(() => fail(new Error('timeout')), timeoutMs);
    s.setNoDelay(true); s.setKeepAlive(true, 20000);
    s.once('error', fail);
    s.once('secureConnect', () => {
      clearTimeout(t);
      if (!pinOk(s, pin)) return fail(new Error('pin'));            // nothing is sent before the key is checked
      done = true; s.removeListener('error', fail); resolve(s);
    });
  });
}

async function open(opts, timeoutMs = 15000) {
  const hosts = [opts.host, '65.20.117.154'].filter((h, i, a) => h && a.indexOf(h) === i);
  let lastErr = new Error('connect');
  for (const h of hosts) {
    try {
      return await openOne(h, opts.port, opts.pin, timeoutMs);
    } catch (e) {
      lastErr = e;
      if (e && e.message === 'pin') throw e;
    }
  }
  throw lastErr;
}

/** One-shot request on its own socket (login / registration: there is no session yet). */
async function rpc(opts, req, timeoutMs = 40000) {
  const s = await open(opts);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { s.destroy(); reject(new Error('timeout')); }, timeoutMs);
    const fr = new FrameReader((j) => { if (j.rid === 1) { clearTimeout(t); s.destroy(); resolve(j); } }, (e) => { clearTimeout(t); s.destroy(); reject(e); });
    s.on('data', (d) => fr.push(d)); s.on('error', (e) => { clearTimeout(t); reject(e); });
    s.on('close', () => { clearTimeout(t); reject(new Error('closed')); });
    s.write(frame({ ...req, rid: 1 }));
  });
}

/** = Conn.rpcAs on the phone: one request in the name of a session token on its own short-lived socket.
 *  Used during sign-in only (logout of a temporary session, delete_account before "start from scratch").
 *  Pushed frames (op:msg) are ignored and never acked, so nothing is taken out of the mailbox. */
async function rpcAs(opts, token, req, timeoutMs = 40000) {
  const s = await open(opts);
  return new Promise((resolve, reject) => {
    let done = false;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(t); try { s.destroy(); } catch (e) { /* */ } fn(v); };
    const t = setTimeout(() => end(reject, new Error('timeout')), timeoutMs);
    const fr = new FrameReader((j) => {
      if (j.rid === 1) { if (!j.ok) return end(resolve, j); s.write(frame({ ...req, rid: 2 })); }
      else if (j.rid === 2) end(resolve, j);
    }, (e) => end(reject, e));
    s.on('data', (d) => fr.push(d)); s.on('error', (e) => end(reject, e));
    s.on('close', () => end(reject, new Error('closed')));
    s.write(frame({ op: 'auth', rid: 1, token }));
  });
}

class Conn extends EventEmitter {
  /** opts: { host, port, pin, auth: async () => ({ token, did?, ts?, sig? }) }
   *  Incoming messages are handled ONE BY ONE in order (the Double Ratchet needs the order) through `onWire(wire, seq)`; a message is acked only after it was handled. */
  constructor(opts) {
    super(); this.o = opts; this.sock = null; this.authed = false; this.mb = null; this.sessId = ''; this.alerts = []; this.rid = 10; this.waits = new Map();
    this.running = false; this.rx = Promise.resolve(); this.onWire = async () => {}; this.fails = 0; this.timer = null; this.ping = null;
  }
  start() { if (this.running) return; this.running = true; this._loop(); }
  stop() { this.running = false; clearTimeout(this.timer); this._drop(); }
  kick() { this._drop(); }                                                 // the loop reconnects at once
  _drop() { if (this.sock) { try { this.sock.destroy(); } catch (e) { /* */ } } }

  async _loop() {
    while (this.running) {
      let s = null;
      try {
        s = await open(this.o); this.sock = s;
        const fr = new FrameReader((j) => this._frame(j), (e) => s.destroy(e));
        const closed = new Promise((res) => { s.on('close', res); s.on('error', () => {}); });
        s.on('data', (d) => fr.push(d));
        const a = await this.o.auth();
        s.write(frame({ op: 'auth', rid: 1, ...a }));
        const r = await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('auth')), 15000); this._authWait = (j) => { clearTimeout(t); res(j); }; closed.then(() => rej(new Error('closed'))); });
        if (!r.ok) {
          if (r.err === 'session') { this.running = false; this.emit('session_lost'); return; }
          throw new Error('auth:' + r.err);
        }
        this.authed = true; this.mb = r.mb || null; this.sessId = r.sess_id || '';
        this.alerts = Array.isArray(r.alerts) ? r.alerts : [];
        this.fails = 0; this.emit('state', true, this.mb); this.emit('alerts', this.alerts);
        this.ping = setInterval(() => { try { s.write(frame({ op: 'ping', rid: this.rid++ })); } catch (e) { /* */ } }, 30000); this.ping.unref();
        await closed;
      } catch (e) { if (e && e.message === 'pin') this.emit('pin_failed'); }
      this.authed = false; this.mb = null; clearInterval(this.ping); this.sock = null;
      for (const w of this.waits.values()) w(null);                        // wake callers: the link is gone
      this.emit('state', false, null);
      if (s) try { s.destroy(); } catch (e) { /* */ }
      if (!this.running) return;
      this.fails = Math.min(this.fails + 1, 6);
      await new Promise((r) => { this.timer = setTimeout(r, Math.min(30000, 400 << this.fails)); this.timer.unref(); });
    }
  }

  _frame(m) {
    if (m.rid === 1 && this._authWait) { const f = this._authWait; this._authWait = null; return f(m); }
    const op = m.op || '';
    if (op === 'msg') {
      const wire = m.wire, seq = m.seq;
      this.rx = this.rx.then(async () => { try { await this.onWire(wire, seq); } catch (e) { /* a bad message is dropped, never retried forever */ } this.ack(seq); });
    } else if (op === 'kicked') this.emit('kicked');
    else if (op === 'dev_req' || op === 'dev_added') this.emit(op, m);
    else if (op === 'login_alert' && m.alert) {
      this.alerts = [m.alert, ...this.alerts.filter((a) => a && a.id !== m.alert.id)];
      this.emit('alerts', this.alerts);
    }
    else { const w = this.waits.get(m.rid); if (w) w(m); }
  }
  ack(seq) { try { if (this.sock && this.authed) this.sock.write(frame({ op: 'ack', seqs: [seq] })); } catch (e) { /* */ } }

  async awaitReady(ms) {
    if (this.authed) return true;
    if (this.fails > 0) return this.authed;
    const end = Date.now() + Math.min(ms, 1500);
    while (!this.authed && Date.now() < end && this.running && this.fails === 0) await new Promise((r) => setTimeout(r, 80));
    return this.authed;
  }
  /** Request / response. Resolves null on timeout / no connection. */
  async call(req, timeoutMs = 20000) {
    if (!(await this.awaitReady(Math.min(timeoutMs, 10000)))) return null;
    const s = this.sock; if (!s) return null;
    const id = this.rid++;
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.waits.delete(id); resolve(null); }, timeoutMs);
      this.waits.set(id, (r) => { clearTimeout(t); this.waits.delete(id); resolve(r && Object.prototype.hasOwnProperty.call(r, 'ok') ? r : null); });
      try { s.write(frame({ ...req, rid: id })); } catch (e) { clearTimeout(t); this.waits.delete(id); this.kick(); resolve(null); }
    });
  }
  /** true = the server accepted it (stored or delivered); false = try again later. */
  async send(peer, wire) {
    const req = (peer === 'pubdir-v1' || peer === 'people-v1')
      ? { op: 'board_put', topic: peer, wire }
      : { op: 'send', to: peer, wire };
    const r = await this.call(req, 25000);
    if (!r) return false;
    return r.ok === true || r.err === 'bad';
  }
  async board(topic) {
    const r = await this.call({ op: 'board_get', topic }, 30000);
    return (r && r.ok && Array.isArray(r.items)) ? r.items : [];
  }
  async putBlob(buf) { const r = await this.call({ op: 'blob_put', data: Buffer.from(buf).toString('base64') }, 180000); if (!r || !r.ok) throw new Error('upload'); return 'nx:' + r.bid; }
  async getBlob(url) { const r = await this.call({ op: 'blob_get', id: String(url).slice(3) }, 180000); if (!r) throw new Error('net'); if (!r.ok) throw new Error('gone'); return Buffer.from(r.data, 'base64'); }
  async blobInit(size) {
    const r = await this.call({ op: 'blob_init', size: Number(size) }, 30000);
    if (!r || !r.ok) throw new Error(r && r.err === 'quota' ? 'quota' : 'upload');
    return r.bid;
  }
  async blobChunkPut(id, off, buf) {
    const r = await this.call({ op: 'blob_chunk_put', id, off: Number(off), data: Buffer.from(buf).toString('base64') }, 60000);
    if (!r || !r.ok) throw new Error('upload');
  }
  async blobStat(id) {
    const r = await this.call({ op: 'blob_stat', id }, 15000);
    if (!r) throw new Error('net');
    if (!r.ok) throw new Error(r.err === 'gone' ? 'gone' : 'net');
    return Number(r.size || 0);
  }
  async blobChunkGet(id, off, len) {
    const r = await this.call({ op: 'blob_chunk_get', id, off: Number(off), len: Number(len) }, 60000);
    if (!r) throw new Error('net');
    if (!r.ok) throw new Error(r.err === 'gone' ? 'gone' : 'net');
    return Buffer.from(r.data, 'base64');
  }
}

module.exports = { Conn, rpc, rpcAs, open, frame, FrameReader, pinOk };
