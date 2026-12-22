'use strict';
/**
 * Local Wi-Fi / Ethernet LAN Mesh (wire-compatible with Android LanMesh.java + Mesh.java).
 * Works when a Wi-Fi router is powered on WITHOUT an internet/Ethernet cable:
 * - UDP 8992 broadcast + multicast (239.255.77.78) beacons ("mnm1 <id>")
 * - /24 TCP port 8991 subnet discovery sweep (survives routers that block UDP broadcast)
 * - TCP 8991 newline-delimited JSON flood routing for E2EE messages, WebRTC call signaling,
 *   signed identity/device hello cards, and encrypted media blobs (photos, voice notes, videos, files).
 */
const net = require('net');
const dgram = require('dgram');
const os = require('os');
const crypto = require('crypto');

const TCP_PORT = 8991;
const UDP_PORT = 8992;
const MCAST_ADDR = '239.255.77.78';
const MAX_LINE = 8 * 1024 * 1024;
const IDLE_MS = 45000;

function cleanIp(ip) {
  if (!ip) return '';
  ip = String(ip).trim();
  if (ip.toLowerCase().startsWith('::ffff:')) ip = ip.slice(7);
  else if (ip.toLowerCase().startsWith('0:0:0:0:0:ffff:')) ip = ip.slice(15);
  return ip;
}

function isLanHost(h) {
  h = cleanIp(h).toLowerCase();
  if (!h) return false;
  if (h.endsWith('.local')) return true;
  if (h.includes(':')) {
    const z = h.indexOf('%');
    if (z > 0) h = h.slice(0, z);
    return h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb') || h.startsWith('fc') || h.startsWith('fd');
  }
  const p = h.split('.');
  if (p.length !== 4) return false;
  const a = Number(p[0]), b = Number(p[1]);
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function localLanInterfaces() {
  const out = [];
  const ifaces = os.networkInterfaces() || {};
  for (const [name, list] of Object.entries(ifaces)) {
    const nm = String(name || '').toLowerCase();
    if (nm.startsWith('tun') || nm.startsWith('tap') || nm.startsWith('wg') || nm.startsWith('docker') || nm.startsWith('veth') || nm.startsWith('virbr')) continue;
    for (const info of list || []) {
      if (!info || info.internal || info.family !== 'IPv4') continue;
      const ip = cleanIp(info.address);
      if (!isLanHost(ip)) continue;
      let bcast = '255.255.255.255';
      try {
        const ipParts = ip.split('.').map(Number);
        const maskParts = String(info.netmask || '255.255.255.0').split('.').map(Number);
        if (ipParts.length === 4 && maskParts.length === 4) {
          bcast = ipParts.map((oct, idx) => (oct | (~maskParts[idx] & 255))).join('.');
        }
      } catch (e) {}
      out.push({ name, ip, netmask: info.netmask, bcast });
    }
  }
  return out;
}

class LanMesh {
  constructor(engine) {
    this.engine = engine;
    this.me = crypto.randomBytes(8).toString('hex');
    this.conns = new Map(); // key ("lan:<ip>") -> { key, ip, sock, buf }
    this.dialling = new Set();
    this.heard = new Map();
    this.seen = new Set();
    this.tcpServer = null;
    this.udpSock = null;
    this.beaconTimer = null;
    this.sweeping = false;
    this.tickCount = 0;
    this.running = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._startTcp();
    this._startUdp();
    this.beaconTimer = setInterval(() => this._tick(), 5000);
    if (this.beaconTimer.unref) this.beaconTimer.unref();
    setTimeout(() => { if (this.running) { this._sendBeacons(); this.sweep(); } }, 400);
  }

  stop() {
    this.running = false;
    if (this.beaconTimer) { clearInterval(this.beaconTimer); this.beaconTimer = null; }
    for (const c of this.conns.values()) {
      try { c.sock.destroy(); } catch (e) {}
    }
    this.conns.clear();
    this.dialling.clear();
    if (this.tcpServer) { try { this.tcpServer.close(); } catch (e) {} this.tcpServer = null; }
    if (this.udpSock) { try { this.udpSock.close(); } catch (e) {} this.udpSock = null; }
  }

  peerCount() {
    return this.conns.size;
  }

  _ttl(base) {
    const r = this.engine && this.engine.d && this.engine.d.settings && this.engine.d.settings.mesh_relay;
    return r ? 64 : base;
  }

  _rememberSeen(id) {
    if (!id || this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > 4000) {
      const first = this.seen.values().next().value;
      this.seen.delete(first);
    }
    return true;
  }

  _startTcp() {
    const srv = net.createServer((sock) => {
      if (!this.running) { sock.destroy(); return; }
      const ip = cleanIp(sock.remoteAddress);
      if (!isLanHost(ip)) { sock.destroy(); return; }
      const key = 'lan:' + ip;
      if (this.conns.has(key)) {
        const old = this.conns.get(key);
        this.conns.delete(key);
        try { old.sock.destroy(); } catch (e) {}
      }
      this._attach(key, ip, sock);
    });
    srv.on('error', () => {
      if (!this.running) return;
      setTimeout(() => { if (this.running) this._startTcp(); }, 5000);
    });
    try {
      srv.listen({ port: TCP_PORT, host: '0.0.0.0', exclusive: false });
      this.tcpServer = srv;
    } catch (e) {}
  }

  _startUdp() {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {});
      sock.on('message', (msg, rinfo) => {
        if (!this.running) return;
        const text = msg.toString('utf8');
        if (!text.startsWith('mnm1 ')) return;
        const who = text.slice(5).trim();
        const ip = cleanIp(rinfo && rinfo.address);
        if (!who || who === this.me || !isLanHost(ip)) return;
        const myIps = localLanInterfaces().map((x) => x.ip);
        if (myIps.includes(ip)) return;
        const key = 'lan:' + ip;
        if (this.conns.has(key) || this.dialling.has(key)) {
          this.heard.delete(ip);
          return;
        }
        const n = (this.heard.get(ip) || 0) + 1;
        this.heard.set(ip, n);
        if (this.me < who || n >= 2) this._dial(ip, 3000);
      });
      sock.bind(UDP_PORT, () => {
        try { sock.setBroadcast(true); } catch (e) {}
        this._joinMulticast(sock);
      });
      this.udpSock = sock;
    } catch (e) {}
  }

  _joinMulticast(sock) {
    if (!sock) return;
    try { sock.addMembership(MCAST_ADDR); } catch (e) {}
    for (const iface of localLanInterfaces()) {
      try { sock.addMembership(MCAST_ADDR, iface.ip); } catch (e) {}
    }
  }

  _dial(ip, timeoutMs = 3000) {
    ip = cleanIp(ip);
    const key = 'lan:' + ip;
    if (!this.running || !isLanHost(ip) || this.conns.has(key) || this.dialling.has(key)) return;
    this.dialling.add(key);
    const sock = new net.Socket();
    let connected = false;
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => {
      connected = true;
      this.dialling.delete(key);
      this.heard.delete(ip);
      if (!this.running || this.conns.has(key)) { sock.destroy(); return; }
      this._attach(key, ip, sock);
    });
    sock.on('timeout', () => {
      if (!connected) { this.dialling.delete(key); sock.destroy(); }
    });
    sock.on('error', () => {
      this.dialling.delete(key);
      sock.destroy();
    });
    try { sock.connect(TCP_PORT, ip); } catch (e) { this.dialling.delete(key); sock.destroy(); }
  }

  _attach(key, ip, sock) {
    try {
      sock.setNoDelay(true);
      sock.setKeepAlive(true, 15000);
      sock.setTimeout(IDLE_MS);
    } catch (e) {}
    const entry = { key, ip, sock, buf: '' };
    const wasEmpty = this.conns.size === 0;
    this.conns.set(key, entry);
    if (wasEmpty) this.engine._onLanStateChanged();

    this.sendHello(entry);
    this.engine._flushLanOutbox();

    sock.on('data', (chunk) => {
      entry.buf += chunk.toString('utf8');
      if (entry.buf.length > MAX_LINE) {
        sock.destroy();
        return;
      }
      let nl;
      while ((nl = entry.buf.indexOf('\n')) >= 0) {
        const line = entry.buf.slice(0, nl).trim();
        entry.buf = entry.buf.slice(nl + 1);
        if (line) this._onPacket(line, entry);
      }
    });
    sock.on('timeout', () => { sock.destroy(); });
    sock.on('error', () => { sock.destroy(); });
    sock.on('close', () => {
      if (this.conns.get(key) === entry) {
        this.conns.delete(key);
        if (this.conns.size === 0) this.engine._onLanStateChanged();
      }
    });
  }

  _tick() {
    if (!this.running) return;
    // Keep-alive empty newline on active LAN links
    for (const c of this.conns.values()) {
      try { c.sock.write('\n'); } catch (e) {}
    }
    this._sendBeacons();
    this.tickCount++;
    if (this.tickCount % 3 === 0) {
      this.sendHello(null);
      this.sweep();
    }
  }

  _sendBeacons() {
    if (!this.udpSock) return;
    this._joinMulticast(this.udpSock);
    const msg = Buffer.from('mnm1 ' + this.me, 'utf8');
    const targets = new Set(['255.255.255.255', MCAST_ADDR]);
    for (const iface of localLanInterfaces()) {
      if (iface.bcast && isLanHost(iface.bcast)) targets.add(iface.bcast);
    }
    for (const t of targets) {
      try { this.udpSock.send(msg, 0, msg.length, UDP_PORT, t); } catch (e) {}
    }
  }

  /** Fast /24 TCP port 8991 sweep across local Wi-Fi/Ethernet subnets so peers find each other even if the router blocks UDP broadcast. */
  sweep() {
    if (!this.running || this.sweeping) return;
    this.sweeping = true;
    const ifaces = localLanInterfaces();
    const myIps = new Set(ifaces.map((x) => x.ip));
    const prefixes = [];
    for (const x of ifaces) {
      const d = x.ip.lastIndexOf('.');
      if (d > 0) {
        const pfx = x.ip.slice(0, d + 1);
        if (!prefixes.includes(pfx)) prefixes.push(pfx);
      }
    }
    const candidates = [];
    for (const pfx of prefixes) {
      for (let i = 1; i <= 254; i++) {
        const ip = pfx + i;
        if (!myIps.has(ip) && !this.conns.has('lan:' + ip) && !this.dialling.has('lan:' + ip)) {
          candidates.push(ip);
        }
      }
    }
    let idx = 0;
    const CONCURRENCY = 24;
    let activeWorkers = 0;
    const next = () => {
      if (!this.running) { this.sweeping = false; return; }
      while (activeWorkers < CONCURRENCY && idx < candidates.length) {
        const ip = candidates[idx++];
        activeWorkers++;
        this._probeOne(ip, 160, () => {
          activeWorkers--;
          if (idx >= candidates.length && activeWorkers === 0) {
            this.sweeping = false;
          } else {
            next();
          }
        });
      }
      if (candidates.length === 0) this.sweeping = false;
    };
    next();
  }

  _probeOne(ip, timeoutMs, done) {
    const key = 'lan:' + ip;
    if (!this.running || this.conns.has(key) || this.dialling.has(key)) { done(); return; }
    const sock = new net.Socket();
    let finished = false;
    const finish = (ok) => {
      if (finished) return;
      finished = true;
      if (!ok) { try { sock.destroy(); } catch (e) {} }
      done();
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => {
      if (!this.running || this.conns.has(key)) { finish(false); return; }
      this.heard.delete(ip);
      this._attach(key, ip, sock);
      finish(true);
    });
    sock.on('timeout', () => finish(false));
    sock.on('error', () => finish(false));
    try { sock.connect(TCP_PORT, ip); } catch (e) { finish(false); }
  }

  _flood(line, except = null) {
    const payload = line.endsWith('\n') ? line : (line + '\n');
    for (const c of this.conns.values()) {
      if (c === except) continue;
      try { c.sock.write(payload); } catch (e) {}
    }
  }

  send(to, wire) {
    if (!this.running || this.conns.size === 0) return false;
    const id = crypto.randomUUID();
    this._rememberSeen(id);
    const line = JSON.stringify({ p: id, to, ttl: this._ttl(8), b: wire });
    this._flood(line, null);
    return true;
  }

  sendHello(targetEntry = null) {
    if (!this.running || this.conns.size === 0) return;
    try {
      const h = this.engine._buildLanHello();
      if (!h) return;
      const id = crypto.randomUUID();
      this._rememberSeen(id);
      const line = JSON.stringify({ p: id, to: '*', ttl: this._ttl(4), hello: h });
      if (targetEntry) {
        try { targetEntry.sock.write(line + '\n'); } catch (e) {}
      } else {
        this._flood(line, null);
      }
    } catch (e) {}
  }

  sendBlobReq(bid, fromDid, ci = -1) {
    if (!this.running || this.conns.size === 0) return;
    const id = crypto.randomUUID();
    this._rememberSeen(id);
    const pkt = { p: id, to: '*', ttl: this._ttl(ci >= 0 ? 2 : 4), breq: bid, from: fromDid || '*' };
    if (ci >= 0) pkt.ci = ci;
    this._flood(JSON.stringify(pkt), null);
  }

  sendBlobChunk(to, bid, i, n, b64, ci = -1) {
    if (!this.running || this.conns.size === 0) return;
    const id = crypto.randomUUID();
    this._rememberSeen(id);
    const pkt = { p: id, to: to || '*', ttl: this._ttl(4), bdat: bid, i, n, d: b64 };
    if (ci >= 0) pkt.ci = ci;
    this._flood(JSON.stringify(pkt), null);
  }

  _onPacket(line, fromEntry) {
    try {
      const j = JSON.parse(line);
      if (!j || typeof j.p !== 'string' || !this._rememberSeen(j.p)) return;
      const myDid = this.engine.d && this.engine.d.device ? this.engine.d.device.did : '';
      const myAcc = this.engine.d && this.engine.d.account ? this.engine.d.account.id : '';

      if (j.hello && typeof j.hello === 'object') {
        this.engine._onLanHello(j.hello);
        const ttl = Number(j.ttl || 0);
        if (ttl > 1) { j.ttl = ttl - 1; this._flood(JSON.stringify(j), fromEntry); }
        return;
      }
      if (typeof j.breq === 'string' && j.breq) {
        this.engine._onBlobReq(j.breq, j.from || '*', Number.isInteger(j.ci) ? j.ci : -1);
        const ttl = Number(j.ttl || 0);
        if (ttl > 1) { j.ttl = ttl - 1; this._flood(JSON.stringify(j), fromEntry); }
        return;
      }
      if (typeof j.bdat === 'string' && j.bdat) {
        const to = j.to || '*';
        if (to === '*' || to === myDid || to === myAcc) {
          this.engine._onBlobChunk(j);
        }
        const ttl = Number(j.ttl || 0);
        if (ttl > 1 && to !== myDid) { j.ttl = ttl - 1; this._flood(JSON.stringify(j), fromEntry); }
        return;
      }
      const to = j.to || '';
      if ((to === myDid || to === myAcc) && typeof j.b === 'string') {
        Promise.resolve(this.engine._handleWire(j.b)).catch(() => {});
      }
      const ttl = Number(j.ttl || 0);
      if (ttl > 1 && to !== myDid) {
        j.ttl = ttl - 1;
        this._flood(JSON.stringify(j), fromEntry);
      }
    } catch (e) {}
  }
}

module.exports = { LanMesh, isLanHost, cleanIp };
