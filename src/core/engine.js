'use strict';
/** The desktop device: login as a LINKED DEVICE of an account, certificate from the phone, end-to-end encrypted messaging.
 *  Protocol notes: docs/MULTIDEVICE-PROTOCOL.md. Wire-compatible with the Android app (checked against its real classes). */
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const C = require('./crypto');
const { Store, SAVED, OFFICIAL } = require('./store');
const { Sessions } = require('./sessions');
const Recovery = require('./recovery');
const { Conn, rpc, rpcAs } = require('./conn');
const { LanMesh } = require('./lan');

const certMsg = (acc, did, sp, dh, dt, ts) => `nx-dev|${acc}|${did}|${sp}|${dh}|${dt}|${ts}`;
const pwk = (email, pw) => C.b64(C.pbkdf2(pw, C.u8('nx-auth|' + email.trim().toLowerCase()), 100000, 32));
const emailHash = (email) => C.sha256(C.u8('nx-email|' + email.trim().toLowerCase())).toString('hex');       // 64 hex, like the server's email_hash
const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]{2,}$/;                                        // = LoginActivity on the phone
const DEV_TTL = 5 * 60 * 1000;
const DIR_TOPIC = 'pubdir-v1';
const PEOPLE_TOPIC = 'people-v1';
const fail = (code) => Object.assign(new Error(code || 'error'), { code: code || 'error' });

class Engine extends EventEmitter {
  /** store: Store (loaded); server: { host, port, pin }; deviceName: shown on the phone (set automatically, never asked) */
  constructor(store, server, deviceName) {
    super(); this.st = store; this.server = server; this.conn = null; this.lan = null; this.pendingLogin = null; this.pendingRecovery = null; this.pendingReg = null;
    this.devCache = new Map(); this.lanDevs = new Map(); this.lanPeers = new Set(); this.syncSeen = new Set();
    this.sessions = null; this.pollTimer = null; this.purgeTimer = null; this.deviceName = String(deviceName || 'Desktop').slice(0, 80);
    this.asm = new Map(); this.asmT = new Map(); this.doneCid = new Set();
    this.blobAsm = new Map(); this.blobAsmTs = new Map(); this.blobWaiters = new Map();
    this.secSessions = new Map(); this.xferPct = new Map(); this.chunkReady = new Map(); this.chunkWaiters = new Map();
  }
  get d() { return this.st.d; }
  /** primary = this computer IS the account (created here); otherwise a linked device that needs the certificate from the phone */
  primary() { return !!(this.d.device && this.d.device.primary); }
  linked() { return !!(this.d.device && (this.d.device.cert || this.d.device.primary)); }
  loggedIn() { return !!(this.d.account && this.d.account.token); }
  lanConnected() { return !!(this.lan && this.lan.peerCount() > 0); }
  serverConnected() { return !!(this.conn && this.conn.authed); }
  hasDeviceKey(acc) {
    const l = this.lanDevs.get(acc);
    if (l && l.length > 0) return true;
    const h = this.devCache.get(acc);
    return !!(h && h.list && h.list.length > 0);
  }

  // ------------------------------------------------------------------ sign-in (same steps as LoginActivity on the phone)
  //  1 e-mail -> 2 password (log1) -> 3 first code (log2) -> 4 account: the existing one, or a new empty one with the same
  //  e-mail + password -> 5 final code (log2 "link" for the existing account / reg2 for a new one) -> 6 main screen.
  //  No e-mail account yet (log1 = nouser): step 3 is skipped, step 4 only offers the new account.
  static validEmail(email) { return EMAIL_RE.test(String(email || '').trim().toLowerCase()); }

  /** Ask the server which sign-in screen this e-mail needs: pass | phrase | new. No password is checked and no e-mail is sent. */
  async loginInfo(email) {
    email = String(email || '').trim().toLowerCase();
    if (!Engine.validEmail(email)) throw fail('email');
    const r = await rpc(this.server, { op: 'log_info', email });
    if (!r || !r.ok) throw fail((r && r.err) || 'net');
    return { email, state: r.state || 'pass' };
  }

  /** step 2: password. -> { step: 'code1', hint } | { step: 'account', exists: false } */
  async loginPassword(email, password) {
    await this.loginCancel();
    email = String(email || '').trim().toLowerCase();
    if (!Engine.validEmail(email)) throw fail('email');
    if (typeof password !== 'string' || password.length < 8) throw fail('pwshort');
    const r = await rpc(this.server, { op: 'log1', email, pwk: pwk(email, password), device: this.deviceName });
    if (r.ok) { this.pendingLogin = { email, pw: password, flow: r.flow, stage: 'code1' }; return { step: 'code1', hint: r.hint || '' }; }
    if (r.err === 'nouser') {
      this.pendingLogin = { email, pw: password, stage: 'account', exists: false };
      return { step: 'account', exists: false, account: { email, name: email.slice(0, email.indexOf('@')) } };
    }
    throw fail(r.err);
  }

  /** step 3: the first code proves the e-mail. The session it opens is only kept in memory (it never reads the mailbox):
   *  it is needed to delete the old account if the person chooses to start from scratch. -> { step: 'account', exists: true, account } */
  async loginCode1(code) {
    const p = this.pendingLogin; if (!p || p.stage !== 'code1') throw fail('flow');
    code = String(code || '').trim(); if (!/^\d{6}$/.test(code)) throw fail('code');
    const r = await rpc(this.server, { op: 'log2', flow: p.flow, code, device: this.deviceName });
    if (!r.ok) throw fail(r.err);
    Object.assign(p, { stage: 'account', exists: true, tmp: r.token, id: r.id, name: r.name || '', flow: null });
    return { step: 'account', exists: true, account: { id: r.id, name: r.name || '', email: p.email } };
  }

  /** step 4: 'existing' = link this computer to the account; 'new' = a new empty account with the same e-mail + password
   *  (an existing one is deleted first, exactly like "Without Google: start from scratch" on the phone). -> { step: 'code2', hint } */
  async loginChoose(mode, name) {
    const p = this.pendingLogin; if (!p || p.stage !== 'account') throw fail('flow');
    if (mode === 'existing') {
      if (!p.exists) throw fail('nouser');
      const r = await rpc(this.server, { op: 'log1', email: p.email, pwk: pwk(p.email, p.pw), device: this.deviceName });
      if (!r.ok) throw fail(r.err);
      Object.assign(p, { stage: 'code2', mode: 'existing', flow: r.flow });
      return { step: 'code2', hint: r.hint || '' };
    }
    if (mode !== 'new') throw fail('bad');
    if (p.exists) {
      const d = await rpcAs(this.server, p.tmp, { op: 'delete_account', pwk: pwk(p.email, p.pw) });
      if (!d.ok) throw fail(d.err);
      p.exists = false; p.tmp = null;
    }
    const nm = String(name || p.name || p.email.slice(0, p.email.indexOf('@'))).trim().slice(0, 80) || 'Nortix';
    const sp = C.genEc(), dh = C.genEc(); const id = C.idOf(sp.pub); const ts = Date.now(); const dt = ts;
    const sig = C.b64(C.sign(sp.priv, C.u8(`nx-reg|${id}|${ts}`)));                 // proves that I hold the identity key
    const r = await rpc(this.server, { op: 'reg1', email: p.email, pwk: pwk(p.email, p.pw), id, sp: C.b64(sp.pub), dh: C.b64(dh.pub), dt, name: nm, device: this.deviceName, ts, sig });
    if (!r.ok) throw fail(r.err);
    Object.assign(p, { stage: 'code2', mode: 'new', flow: r.flow, name: nm, keys: { id, sp, dh, dt } });
    return { step: 'code2', hint: r.hint || '' };
  }

  /** step 5: the final code. Afterwards the main screen is shown (a linked computer still waits there for the phone's approval). */
  async loginCode2(code) {
    const p = this.pendingLogin; if (!p || p.stage !== 'code2') throw fail('flow');
    code = String(code || '').trim(); if (!/^\d{6}$/.test(code)) throw fail('code');
    if (p.mode === 'new') {
      const r = await rpc(this.server, { op: 'reg2', flow: p.flow, code, device: this.deviceName });
      if (!r.ok) throw fail(r.err);
      const k = p.keys;
      this.d.account = { id: r.id || k.id, name: p.name, email: p.email, token: r.token, asp: C.b64(k.sp.pub), dh: C.b64(k.dh.pub), dt: k.dt };
      this.d.device = { did: k.id, sp: { pub: C.b64(k.sp.pub), priv: C.b64(k.sp.priv) }, dh: { pub: C.b64(k.dh.pub), priv: C.b64(k.dh.priv) }, dt: k.dt, name: this.deviceName, cert: null, cts: 0, primary: true };
      this.pendingLogin = null; this.st.flush();
      this._initSessions(); this._connect();
      return 'main';
    }
    const r = await rpc(this.server, { op: 'log2', flow: p.flow, code, device: this.deviceName, link: true });
    if (!r.ok) throw fail(r.err);
    this.pendingLogin = null;
    if (p.tmp) rpcAs(this.server, p.tmp, { op: 'logout' }).catch(() => {});        // the temporary session of the first code is not needed any more
    this.d.account = { id: r.id, name: r.name || p.name || '', email: p.email, token: r.token, asp: null };
    const sp = C.genEc(), dh = C.genEc();
    this.d.device = { did: C.idOf(sp.pub), sp: { pub: C.b64(sp.pub), priv: C.b64(sp.priv) }, dh: { pub: C.b64(dh.pub), priv: C.b64(dh.priv) }, dt: Date.now(), name: this.deviceName, cert: null, cts: 0 };
    this.st.flush();
    this._initSessions();
    this._connect();
    this._requestLink();
    return 'main';
  }

  /** "Back" to the start / window closed during sign-in: forget everything, end the temporary session */
  async loginCancel() {
    const p = this.pendingLogin; this.pendingLogin = null; this.pendingRecovery = null; this.pendingReg = null;
    if (p && p.tmp) { try { await rpcAs(this.server, p.tmp, { op: 'logout' }, 10000); } catch (e) { /* it expires on the server */ } }
  }

  // ------------------------------------------------------------------ recovery phrase sign-in / new phrase account
  async recoveryLogin(email, phrase) {
    await this.loginCancel();
    email = String(email || '').trim().toLowerCase();
    if (!Engine.validEmail(email)) throw fail('email');
    const keys = Recovery.derive(phrase);
    if (!keys.lookupHex || keys.lookupHex.length !== 64) throw fail('phrase_bad');
    const r = await rpc(this.server, { op: 'rec_begin', lookup: keys.lookupHex, purpose: 'login' });
    if (!r || !r.ok) throw fail((r && r.err) || 'net');
    if (!r.blob || !r.flow || !r.nonce) throw fail('norec');
    let blob, exp;
    try {
      blob = Buffer.from(r.blob, 'base64');
      exp = Recovery.readBlob(blob, keys);
    } catch (e) { throw fail('phrase_bad'); }
    const p = this.pendingRecovery = { email, keys, flow: r.flow, nonce: r.nonce, id: exp.id, spPriv: exp.spPriv, exp, blob, version: r.version || 0 };
    if (r.twofa === false) {
      const fr = await rpc(this.server, { op: 'rec_finish', flow: r.flow, code: '', device: this.deviceName, sig: Recovery.finishSig(exp.spPriv, exp.id, r.nonce) });
      if (!fr || !fr.ok) throw fail((fr && fr.err) || 'code');
      return this._finishRecovery(fr);
    }
    return { step: 'reccode', hint: r.hint || '***' };
  }

  async recoveryCode(code) {
    const p = this.pendingRecovery; if (!p) throw fail('flow');
    code = String(code || '').replace(/[\s-]+/g, '');
    if (!code) throw fail('code');
    const r = await rpc(this.server, { op: 'rec_finish', flow: p.flow, code, device: this.deviceName, sig: Recovery.finishSig(p.spPriv, p.id, p.nonce) });
    if (!r || !r.ok) throw fail((r && r.err) || 'code');
    return this._finishRecovery(r);
  }

  _finishRecovery(r) {
    const p = this.pendingRecovery; if (!p) throw fail('flow');
    const exp = p.exp;
    if (exp.nxdesk) {
      const nx = exp.nxdesk;
      for (const k of ['contacts', 'groups', 'chats', 'secretChats', 'stories', 'dir', 'people', 'kv', 'settings']) {
        if (nx[k] && typeof nx[k] === 'object') this.d[k] = nx[k];
      }
      if (!this.d.chats || !Object.keys(this.d.chats).length) this.d.chats = {};
      if (exp.nxdesk.deviceName && !this.deviceName) this.deviceName = exp.nxdesk.deviceName;
    }
    const id = r.id || exp.id;
    const spPub = exp.spPub, spPriv = exp.spPriv, dhPub = exp.dhPub, dhPriv = exp.dhPriv, dt = exp.dt || Date.now();
    this.d.account = { id, name: r.name || exp.name || '', email: p.email, token: r.token, asp: spPub, dh: dhPub, dt };
    this.d.device = { did: id, sp: { pub: spPub, priv: spPriv }, dh: { pub: dhPub, priv: dhPriv }, dt, name: this.deviceName, cert: null, cts: 0, primary: true };
    this.pendingLogin = null; this.pendingRecovery = null; this.pendingReg = null;
    if (this.st._ensureFields) this.st._ensureFields();
    this.sessions = null; this.st.flush();
    this._initSessions(); this._connect();
    return 'main';
  }

  /** Local preparation for a passwordless phrase account: identity keys + 12-word phrase (reg1 is sent only after the user confirms the phrase). */
  async newAccountInit(email, name) {
    await this.loginCancel();
    email = String(email || '').trim().toLowerCase();
    if (!Engine.validEmail(email)) throw fail('email');
    const nm = String(name || email.slice(0, email.indexOf('@'))).trim().slice(0, 80) || 'Nortix';
    const sp = C.genEc(), dh = C.genEc(); const id = C.idOf(sp.pub); const dt = Date.now();
    const phrase = Recovery.generate(12);
    const keys = Recovery.derive(phrase);
    this.pendingReg = { email, name: nm, id, sp, dh, dt, phrase, keys };
    return { phrase };
  }
  async newAccountSend() {
    const p = this.pendingReg; if (!p) throw fail('flow');
    const ts = Date.now();
    const sig = C.b64(C.sign(p.sp.priv, C.u8(`nx-reg|${p.id}|${ts}`)));
    const r = await rpc(this.server, {
      op: 'reg1', email: p.email, id: p.id, sp: C.b64(p.sp.pub), dh: C.b64(p.dh.pub), dt: p.dt,
      name: p.name, device: this.deviceName, ts, sig,
    });
    if (!r || !r.ok) throw fail((r && r.err) || 'net');
    p.flow = r.flow; p.hint = r.hint || '';
    return { hint: p.hint };
  }
  async newAccountCode2(code) {
    const p = this.pendingReg; if (!p) throw fail('flow');
    code = String(code || '').trim(); if (!/^\d{6}$/.test(code)) throw fail('code');
    const r = await rpc(this.server, { op: 'reg2', flow: p.flow, code, device: this.deviceName });
    if (!r || !r.ok) throw fail((r && r.err) || 'net');
    const spPub = C.b64(p.sp.pub), spPriv = C.b64(p.sp.priv), dhPub = C.b64(p.dh.pub), dhPriv = C.b64(p.dh.priv);
    const id = r.id || p.id;
    this.d.account = { id, name: p.name, email: p.email, token: r.token, asp: spPub, dh: dhPub, dt: p.dt };
    this.d.device = { did: id, sp: { pub: spPub, priv: spPriv }, dh: { pub: dhPub, priv: dhPriv }, dt: p.dt, name: this.deviceName, cert: null, cts: 0, primary: true };
    this.pendingLogin = null; this.pendingReg = null;
    let codes = [], recErr = null;
    try {
      const blob = Recovery.exportBlob(this.d, p.keys.encKey);
      const req = Recovery.putRequest(spPriv, id, p.keys, blob, 1, Date.now(), false);
      const pr = await rpcAs(this.server, r.token, req);
      if (pr && pr.ok) { if (Array.isArray(pr.backup_codes)) codes = pr.backup_codes; }
      else recErr = (pr && pr.err) || 'net';
    } catch (e) { recErr = e.code || e.message || 'error'; }
    if (this.st._ensureFields) this.st._ensureFields();
    this.sessions = null; this.st.flush();
    this._initSessions(); this._connect();
    return { codes, recErr };
  }

  /** Existing primary account (made with a password before): add a recovery phrase and switch future sign-in to it. */
  async createRecovery() {
    if (!this.loggedIn()) throw fail('session');
    if (!this.primary()) throw fail('onlyprimary');
    const phrase = Recovery.generate(12);
    const keys = Recovery.derive(phrase);
    const blob = Recovery.exportBlob(this.d, keys.encKey);
    const req = Recovery.putRequest(this.d.device.sp.priv, this.d.account.id, keys, blob, 1, Date.now(), false);
    const r = await this.conn.call(req, 40000);
    if (!r || !r.ok) throw fail((r && r.err) || 'net');
    return { phrase, codes: Array.isArray(r.backup_codes) ? r.backup_codes : [] };
  }
  async _requestLink() {
    const dv = this.d.device;
    for (let i = 0; i < 30 && this.loggedIn() && !this.linked(); i++) {
      const r = await this.conn.call({ op: 'dev_req', did: dv.did, sp: dv.sp.pub, dh: dv.dh.pub, dt: dv.dt, name: dv.name }, 20000);
      if (r && (r.ok || r.err === 'idtaken')) break;
      if (r && r.err === 'limit') { this.emit('link_failed', 'limit'); return; }
      await new Promise((x) => setTimeout(x, 2000));
    }
    this.emit('link_waiting', dv.name);
    this._poll();
  }
  /** the phone has 10 minutes to approve; poll the server (a pending connection is not pushed to) */
  _poll() {
    const dv = this.d.device; const until = Date.now() + 10 * 60 * 1000;
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(async () => {
      if (this.linked() || !this.conn) { clearInterval(this.pollTimer); return; }
      if (Date.now() > until) { clearInterval(this.pollTimer); this.emit('link_failed', 'expired'); return; }
      const r = await this.conn.call({ op: 'dev_status', did: dv.did }, 15000);
      if (!r || !r.ok) return;
      if (r.state === 'added') {
        clearInterval(this.pollTimer);
        const acc = this.d.account;
        if (!C.verify(C.unb64(r.asp), C.u8(certMsg(acc.id, dv.did, dv.sp.pub, dv.dh.pub, dv.dt, r.ts)), C.unb64(r.cert)) || C.idOf(C.unb64(r.asp)) !== acc.id) { this.emit('link_failed', 'cert'); return; }
        dv.cert = r.cert; dv.cts = r.ts; acc.asp = r.asp; if (r.name) acc.name = r.name; this.st.flush();
        this.conn.kick();                                    // reconnect: now authenticated as the device (its own mailbox)
        this.emit('linked');
      } else if (r.state === 'none') { clearInterval(this.pollTimer); this.emit('link_failed', 'expired'); }
    }, 3000);
    this.pollTimer.unref();
  }

  // ------------------------------------------------------------------ connection
  _auth() {
    const a = this.d.account, dv = this.d.device;
    if (!dv || dv.primary || !dv.cert) return { token: a.token };   // primary: the account mailbox; pending: no mailbox yet
    const ts = Date.now();
    return { token: a.token, did: dv.did, ts, sig: C.b64(C.sign(C.unb64(dv.sp.priv), C.u8(`nx-devauth|${dv.did}|${ts}`))) };
  }
  _connect() {
    if (!this.lan) {
      this.lan = new LanMesh(this);
      this.lan.start();
    }
    if (this.conn) return;
    const c = this.conn = new Conn({ ...this.server, auth: async () => this._auth() });
    c.onWire = (wire) => this._handleWire(wire);
    c.on('state', (up, mb) => {
      this.emit('connection', up || this.lanConnected(), mb);
      if (up && this.primary()) this._sendCard();
    });
    c.on('session_lost', () => { this.emit('signed_out'); });
    c.on('kicked', () => { this.emit('signed_out'); });
    c.on('pin_failed', () => this.emit('pin_failed'));
    c.on('dev_req', (m) => this.emit('dev_req', m));
    c.on('dev_added', (m) => { this.devCache.delete(this.d.account.id); this.emit('dev_added', m); });
    c.on('alerts', (a) => this.emit('alerts', a));
    c.start();
    clearInterval(this.purgeTimer);
    this.purgeTimer = setInterval(() => { if (this.st.purgeExpired()) this.emit('chat', ''); }, 5000);
    if (this.purgeTimer.unref) this.purgeTimer.unref();
  }
  _onLanStateChanged() {
    this.emit('connection', this.serverConnected() || this.lanConnected(), true);
  }
  _sendCard() {
    if (!this.conn || !this.primary()) return;
    const dv = this.d.device, a = this.d.account;
    const pub = (this.d.settings.find_mode || 'all') !== 'nobody';
    this.conn.call({ op: 'card_put', dh: dv.dh.pub, dt: dv.dt, name: a.name || '', public: pub }, 15000).catch(() => {});
  }
  getMySessId() { return (this.conn && this.conn.sessId) || ''; }
  getAlerts() { return (this.conn && Array.isArray(this.conn.alerts)) ? [...this.conn.alerts] : []; }
  async ackAlert(id) {
    if (!this.conn) return false;
    if (id === 'all') this.conn.alerts = [];
    else this.conn.alerts = (this.conn.alerts || []).filter((a) => a && a.id !== id);
    this.emit('alerts', this.conn.alerts);
    const r = await this.conn.call({ op: 'alert_ack', id: String(id || '') }, 8000).catch(() => null);
    return !!(r && r.ok);
  }
  async terminateAlert(al) {
    if (!this.conn || !al || !al.sess_id || al.sess_id === this.conn.sessId) return false;
    const r = await this.conn.call({ op: 'sess_del', id: String(al.sess_id) }, 10000).catch(() => null);
    if (r && r.ok) {
      if (al.id) await this.ackAlert(al.id);
      return true;
    }
    return false;
  }
  async sessList() {
    if (!this.conn) return [];
    const r = await this.conn.call({ op: 'sess_list' }, 10000).catch(() => null);
    return (r && r.ok && Array.isArray(r.sessions)) ? r.sessions : [];
  }
  async sessDel(id) {
    if (!this.conn) return false;
    const r = await this.conn.call({ op: 'sess_del', id: String(id || '') }, 10000).catch(() => null);
    return !!(r && r.ok);
  }
  async sessEndOthers() {
    if (!this.conn) return false;
    const r = await this.conn.call({ op: 'sess_end_others' }, 10000).catch(() => null);
    if (r && r.ok) await this.ackAlert('all');
    return !!(r && r.ok);
  }
  /** call after the store was loaded */
  start() {
    if (!this.loggedIn()) return;
    this._initSessions(); this._connect();
    if (!this.linked()) this._requestLink();
  }
  stop() {
    clearInterval(this.pollTimer);
    clearInterval(this.purgeTimer);
    if (this.lan) { this.lan.stop(); this.lan = null; }
    if (this.conn) { this.conn.stop(); this.conn = null; }
    this.st.flush();
  }

  _initSessions() {
    if (this.sessions || !this.d.device) return;
    const dv = this.d.device;
    this.sessions = new Sessions(this.st.kv(), {
      myId: () => dv.did,
      spks: () => [{ pub: C.unb64(dv.dh.pub), priv: C.unb64(dv.dh.priv) }],
      dhPub: () => C.unb64(dv.dh.pub), dhPriv: () => C.unb64(dv.dh.priv),
      peerSpk: (peer) => this._dhOf(peer),
    });
  }
  _dhOf(id) {
    if (id === this.d.account.id) return this.d.account.dh ? C.unb64(this.d.account.dh) : null;     // my phone: its key came in a message it signed
    const c = this.d.contacts[id]; if (c && c.dh) return C.unb64(c.dh);
    for (const e of this.devCache.values()) for (const dv of e.list) if (dv.id === id) return dv.dh;
    for (const list of this.lanDevs.values()) for (const dv of list) if (dv.id === id) return dv.dh;
    return null;
  }

  // ------------------------------------------------------------------ certificates of other devices
  accountSp(acc) { return acc === this.d.account.id ? (this.d.account.asp || (this.primary() ? this.d.device.sp.pub : null)) : (this.d.contacts[acc] ? this.d.contacts[acc].sp : null); }
  certOk(acc, accSp, did, sp, dh, dt, ts, cert) {
    try {
      if (C.idOf(C.unb64(accSp)) !== acc || C.idOf(C.unb64(sp)) !== did) return false;
      C.unb64(dh);
      return C.verify(C.unb64(accSp), C.u8(certMsg(acc, did, sp, dh, dt, ts)), C.unb64(cert));
    } catch (e) { return false; }
  }
  learnLanDevice(acc, did, name, dhBuf, dt) {
    if (!acc || !did || !dhBuf || acc === did) return;
    let list = this.lanDevs.get(acc);
    if (!list) { list = []; this.lanDevs.set(acc, list); }
    const idx = list.findIndex((x) => x.id === did);
    if (idx >= 0) {
      if ((dt || 0) >= (list[idx].dt || 0)) list[idx] = { id: did, name: name || list[idx].name || '', dh: dhBuf, dt: dt || 0 };
    } else {
      list.push({ id: did, name: name || '', dh: dhBuf, dt: dt || 0 });
    }
  }
  _mergedDevs(acc) {
    const out = [];
    const ids = new Set();
    const hit = this.devCache.get(acc);
    if (hit && Array.isArray(hit.list)) {
      for (const d of hit.list) { out.push(d); ids.add(d.id); }
    }
    const lan = this.lanDevs.get(acc);
    if (Array.isArray(lan)) {
      for (const d of lan) if (!ids.has(d.id)) { out.push(d); ids.add(d.id); }
    }
    return out;
  }
  /** verified devices of an account (cached 5 min, merged with LAN-discovered devices) */
  async devicesOf(acc) {
    if (!this.conn || !this.conn.authed) return this._mergedDevs(acc);
    const hit = this.devCache.get(acc); if (hit && Date.now() - hit.at < DEV_TTL) return this._mergedDevs(acc);
    const asp = this.accountSp(acc); if (!asp) return this._mergedDevs(acc);
    const r = await this.conn.call({ op: 'dev_list', uid: acc }, 15000); if (!r || !r.ok) return this._mergedDevs(acc);
    const list = [];
    for (const x of r.devices || []) if (this.certOk(acc, asp, x.id, x.sp, x.dh, x.dt, x.ts, x.cert)) list.push({ id: x.id, name: x.n, dh: C.unb64(x.dh), dt: x.dt, ts: x.ts });
    this.devCache.set(acc, { at: Date.now(), list }); return this._mergedDevs(acc);
  }

  // ------------------------------------------------------------------ sending
  _identity() {
    const a = this.d.account, dv = this.d.device;
    const bio = String(this.d.settings.bio || '').slice(0, 70);
    const fv = this.d.settings.ls !== false ? 1 : 0;
    if (dv.primary) return { fid: dv.did, fsp: dv.sp.pub, fdh: dv.dh.pub, fdt: dv.dt, fn: a.name, fb: bio, fv };   // like the phone: no certificate, I am the account
    return { fid: dv.did, fsp: dv.sp.pub, fdh: dv.dh.pub, fdt: dv.dt, fn: a.name, fb: bio, fv, acc: a.id, asp: a.asp, cert: dv.cert, cts: dv.cts };
  }
  _pack(target, payload) {
    const dv = this.d.device; const inner = JSON.stringify(payload);
    const sig = C.sign(C.unb64(dv.sp.priv), C.cat(C.u8(`mnm2-msg|${target}|`), C.u8(inner)));
    const env = JSON.stringify({ b: inner, s: C.b64(sig) });
    return this.sessions.encrypt(target, C.u8(env)).toString('base64');
  }
  async _sendWire(target, payload) {
    try {
      const wire = this._pack(target, payload);
      const sentLan = this.lan ? this.lan.send(target, wire) : false;
      if (this.conn && this.conn.authed && await this.conn.send(target, wire)) return true;
      if (!sentLan && this.conn && this.conn.authed) {
        await new Promise((r) => setTimeout(r, 800));
        if (this.conn && this.conn.authed && await this.conn.send(target, wire)) return true;
      }
      const tt = String((payload && payload.t) || '');
      if (!tt.startsWith('c_') && tt !== 'pr') this._outbox(target, wire);
      return sentLan;
    } catch (e) { this.emit('send_error', target, e); return false; }
  }
  _outbox(target, wire) { const o = this.d.settings.outbox || (this.d.settings.outbox = []); o.push({ target, wire, at: Date.now() }); if (o.length > 500) o.shift(); this.st.touch(); }
  _flushLanOutbox() {
    if (!this.lanConnected()) return;
    const o = this.d.settings.outbox || [];
    for (const x of o) {
      if (x && x.target && x.wire && x.target !== DIR_TOPIC && x.target !== PEOPLE_TOPIC) {
        this.lan.send(x.target, x.wire);
      }
    }
  }
  async flushOutbox() {
    this._flushLanOutbox();
    const o = this.d.settings.outbox || []; if (!o.length || !this.conn || !this.conn.authed) return;
    const keep = [];
    for (const x of o) { if (Date.now() - x.at > 14 * 86400e3) continue; if (!(await this.conn.send(x.target, x.wire))) keep.push(x); }
    this.d.settings.outbox = keep; this.st.touch();
  }

  // ------------------------------------------------------------------ LAN discovery & offline LAN blob transfer
  _buildLanHello() {
    if (!this.loggedIn() || !this.linked()) return null;
    const a = this.d.account, dv = this.d.device;
    const pub = (this.d.settings.find_mode || 'all') !== 'nobody';
    const h = { relay: !!(this.d.settings.mesh_relay) };
    if (this.primary()) {
      const b = {
        id: a.id,
        ts: Date.now(),
        sp: dv.sp.pub,
        dh: dv.dh.pub,
        dt: dv.dt,
        n: String(a.name || '').slice(0, 40),
        bio: String(this.d.settings.bio || '').slice(0, 70),
      };
      const inner = JSON.stringify(b);
      const sig = C.b64(C.sign(C.unb64(dv.sp.priv), C.cat(C.u8('mnm2-ppl|'), C.u8(inner))));
      h.card = JSON.stringify({ b: inner, s: sig });
      h.pub = pub;
    } else if (dv.cert && a.asp) {
      h.dev = {
        acc: a.id,
        asp: a.asp,
        did: dv.did,
        sp: dv.sp.pub,
        dh: dv.dh.pub,
        dt: dv.dt,
        cts: dv.cts,
        cert: dv.cert,
        n: String(a.name || '').slice(0, 40),
      };
    }
    return h;
  }
  _onLanHello(h) {
    try {
      if (!this.loggedIn()) return;
      const myAcc = this.d.account.id;
      const myPub = (this.d.settings.find_mode || 'all') !== 'nobody';
      if (typeof h.card === 'string') {
        const env = JSON.parse(h.card);
        const inner = env.b;
        const b = JSON.parse(inner);
        const sp = C.unb64(b.sp);
        if (C.idOf(sp) === b.id && C.verify(sp, C.cat(C.u8('mnm2-ppl|'), C.u8(inner)), C.unb64(env.s))) {
          C.unb64(b.dh);
          if (b.id !== myAcc) {
            this.lanPeers.add(b.id);
            const known = !!this.d.contacts[b.id];
            if (known || (h.pub !== false && myPub)) {
              this._learn({ fid: b.id, fsp: b.sp, fdh: b.dh, fdt: b.dt || 0, fn: b.n || '', fb: b.bio || '', fv: 1, ts: Date.now() });
            }
            const ppl = this.d.people || (this.d.people = {});
            ppl[b.id] = b;
            this.st.touch();
            this.emit('chat', b.id);
          } else if (!this.primary() && b.dh && (b.dt || 0) > (this.d.account.dt || -1)) {
            this.d.account.dh = b.dh;
            this.d.account.dt = b.dt;
            this.st.touch();
          }
        }
      }
      if (h.dev && typeof h.dev === 'object') {
        const dv = h.dev;
        if (this.certOk(dv.acc, dv.asp, dv.did, dv.sp, dv.dh, dv.dt, dv.cts, dv.cert)) {
          this.learnLanDevice(dv.acc, dv.did, dv.n || '', C.unb64(dv.dh), dv.dt || 0);
          if (dv.acc !== myAcc) {
            this.lanPeers.add(dv.acc);
            const known = !!this.d.contacts[dv.acc];
            if (known || myPub) {
              this._learn({ fid: dv.acc, fsp: dv.asp, fdh: '', fdt: -1, fn: dv.n || '', fv: 1, ts: Date.now() });
            }
            this.emit('chat', dv.acc);
          }
        }
      }
    } catch (e) {}
  }
  _pushBlobToLan(to, bid, buf) {
    if (!this.lanConnected() || !buf) return;
    const CHUNK = 49152;
    const n = Math.max(1, Math.ceil(buf.length / CHUNK));
    for (let i = 0; i < n; i++) {
      const slice = buf.subarray(i * CHUNK, Math.min(buf.length, (i + 1) * CHUNK));
      this.lan.sendBlobChunk(to, bid, i, n, slice.toString('base64'));
    }
  }
  _onBlobReq(bid, reqFrom, ci = -1) {
    if (ci >= 0) {
      const src = this._readChunkSrc(bid);
      if (!src) return;
      const plain = this.st.readPlainMediaChunk(src.id, ci, src.csz);
      if (!plain || !plain.length) return;
      const enc = C.gcmEnc(C.unb64(src.mk), plain, C.u8('nxc|' + ci));
      const CHUNK = 49152;
      const n = Math.max(1, Math.ceil(enc.length / CHUNK));
      for (let i = 0; i < n; i++) {
        const slice = enc.subarray(i * CHUNK, Math.min(enc.length, (i + 1) * CHUNK));
        this.lan.sendBlobChunk(reqFrom || '*', bid, i, n, slice.toString('base64'), ci);
      }
      return;
    }
    const buf = this.st.readBlob(bid);
    if (buf) this._pushBlobToLan(reqFrom || '*', bid, buf);
  }
  _onBlobChunk(j) {
    try {
      const bid = j.bdat;
      const ci = Number.isInteger(j.ci) ? j.ci : -1;
      const i = Number(j.i), n = Number(j.n);
      const d = j.d;
      if (ci >= 0) {
        if (!bid || i < 0 || n < 1 || i >= n || n > 256 || typeof d !== 'string' || !d) return;
        const ak = bid + '#' + ci;
        if (this.chunkReady.has(ak)) {
          const w = this.chunkWaiters.get(ak);
          if (w) { this.chunkWaiters.delete(ak); w(this.chunkReady.get(ak)); }
          return;
        }
        let parts = this.blobAsm.get(ak);
        if (!parts || parts.length !== n) {
          parts = new Array(n).fill(null);
          this.blobAsm.set(ak, parts);
        }
        parts[i] = d;
        this.blobAsmTs.set(ak, Date.now());
        if (parts.some((x) => x === null)) return;
        this.blobAsm.delete(ak);
        this.blobAsmTs.delete(ak);
        const full = Buffer.concat(parts.map((s) => Buffer.from(s, 'base64')));
        if (full.length > 1048576 + 4096) return;
        const w = this.chunkWaiters.get(ak);
        if (w) { this.chunkWaiters.delete(ak); w(full); }
        else { this.chunkReady.set(ak, full); }
        return;
      }
      if (!bid || i < 0 || n < 1 || i >= n || n > 600 || typeof d !== 'string' || !d) return;
      if (this.st.hasBlob(bid)) {
        const w = this.blobWaiters.get(bid);
        if (w) { this.blobWaiters.delete(bid); w(this.st.readBlob(bid)); }
        return;
      }
      let parts = this.blobAsm.get(bid);
      if (!parts || parts.length !== n) {
        parts = new Array(n).fill(null);
        this.blobAsm.set(bid, parts);
      }
      parts[i] = d;
      this.blobAsmTs.set(bid, Date.now());
      if (parts.some((x) => x === null)) return;
      this.blobAsm.delete(bid);
      this.blobAsmTs.delete(bid);
      const full = Buffer.concat(parts.map((s) => Buffer.from(s, 'base64')));
      if (full.length > 26 * 1024 * 1024) return;
      this.st.writeBlob(bid, full);
      const w = this.blobWaiters.get(bid);
      if (w) { this.blobWaiters.delete(bid); w(full); }
    } catch (e) {}
  }
  async _fetchLanChunk(bid, ci, waitMs = 10000) {
    const ak = bid + '#' + ci;
    if (this.chunkReady.has(ak)) { const b = this.chunkReady.get(ak); this.chunkReady.delete(ak); return b; }
    if (!this.lanConnected()) return null;
    const myDid = this.d.device ? this.d.device.did : '*';
    this.blobAsmTs.set(ak, Date.now());
    this.lan.sendBlobReq(bid, myDid, ci);
    return new Promise((resolve) => {
      let done = false;
      const finish = (buf) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        this.chunkWaiters.delete(ak);
        resolve(buf || null);
      };
      this.chunkWaiters.set(ak, finish);
      const start = Date.now();
      let retried = false;
      const timer = setInterval(() => {
        if (this.chunkReady.has(ak)) {
          const hit = this.chunkReady.get(ak); this.chunkReady.delete(ak);
          finish(hit); return;
        }
        const lastAct = this.blobAsmTs.get(ak) || start;
        const idle = Date.now() - lastAct;
        if (!retried && idle > 2000) {
          retried = true;
          if (this.lanConnected()) this.lan.sendBlobReq(bid, myDid, ci);
        }
        if (idle > waitMs) finish(null);
      }, 250);
    });
  }
  async _fetchLanBlob(bid, waitMs = 8000) {
    const existing = this.st.readBlob(bid);
    if (existing) return existing;
    if (!this.lanConnected()) return null;
    const myDid = this.d.device ? this.d.device.did : '*';
    this.blobAsmTs.set(bid, Date.now());
    this.lan.sendBlobReq(bid, myDid);
    return new Promise((resolve) => {
      let done = false;
      const finish = (buf) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        this.blobWaiters.delete(bid);
        resolve(buf || null);
      };
      this.blobWaiters.set(bid, finish);
      const start = Date.now();
      let retried = false;
      const timer = setInterval(() => {
        const hit = this.st.readBlob(bid);
        if (hit) { finish(hit); return; }
        const lastAct = this.blobAsmTs.get(bid) || start;
        const idle = Date.now() - lastAct;
        if (!retried && idle > 2000) {
          retried = true;
          if (this.lanConnected()) this.lan.sendBlobReq(bid, myDid);
        }
        if (idle > waitMs) finish(null);
      }, 300);
    });
  }
  _syncType(pl) {
    const t = pl.t; if (!['m', 'g', 'e', 'x', 'r', 'p'].includes(t)) return false;
    if (t !== 'g' && !pl.gid) return true;
    const k = `${t}|${pl.gid}|${pl.id || pl.ref}|${pl.pin == null ? '' : pl.pin}`;
    if (this.syncSeen.has(k)) return false;
    this.syncSeen.add(k); if (this.syncSeen.size > 300) this.syncSeen.delete(this.syncSeen.values().next().value); return true;
  }
  /** one signed + encrypted copy per mailbox: the peer's primary + its linked devices, and a copy for MY other devices (my phone first). */
  async post(peer, payload) {
    if (!this.linked()) throw new Error('notlinked');
    const full = { ...payload, ...this._identity(), ts: Date.now() };
    const me = this.d.account.id, myDid = this.d.device.did;
    const targets = [];
    if (peer !== me) {
      if (this._dhOf(peer)) targets.push(peer);
      for (const dv of await this.devicesOf(peer)) targets.push(dv.id);
    }
    const jobs = targets.map((t) => this._sendWire(t, full));
    if (peer !== me && this._syncType(full)) {
      const cp = { ...full, sy: peer };
      const mine = [me, ...(await this.devicesOf(me)).map((x) => x.id)].filter((x) => x !== myDid && this._dhOf(x));
      for (const t of mine) jobs.push(this._sendWire(t, cp));
    }
    const res = await Promise.all(jobs);
    return res.length > 0 && res.some(Boolean);
  }
  _secSession(sid) {
    if (this.secSessions.has(sid)) return this.secSessions.get(sid);
    const sc = this.st.secretChat(sid);
    if (!sc || !sc.myDhPub || !sc.myDhPriv || !sc.pdh) return null;
    const mp = C.unb64(sc.myDhPub), mpr = C.unb64(sc.myDhPriv), pp = C.unb64(sc.pdh);
    const pfx = 'secs_' + sid + '_';
    const ss = new Sessions({
      get: (k) => (Object.prototype.hasOwnProperty.call(this.d.kv, pfx + k) ? this.d.kv[pfx + k] : null),
      put: (k, v) => { this.d.kv[pfx + k] = v; this.st.touch(); },
    }, {
      myId: () => sid,
      spks: () => [{ pub: mp, priv: mpr }],
      dhPub: () => mp,
      dhPriv: () => mpr,
      peerSpk: () => pp,
    });
    this.secSessions.set(sid, ss);
    return ss;
  }
  async _postToDev(accPeer, targetDid, payload) {
    if (!this.linked()) throw new Error('notlinked');
    let rdh = this._dhOf(targetDid);
    if (!rdh && targetDid !== accPeer) { await this.devicesOf(accPeer); rdh = this._dhOf(targetDid); }
    if (!rdh) return false;
    const full = { ...payload, ...this._identity(), ts: Date.now() };
    return this._sendWire(targetDid, full);
  }
  async startSecretChat(peer) {
    if (!this.linked()) throw new Error('notlinked');
    const sid = 'sec_' + crypto.randomBytes(8).toString('hex');
    const kp = C.genEc();
    const mp = C.b64(kp.pub), mpr = C.b64(kp.priv);
    this.st.putSecretChat(sid, {
      sid, peer, pdid: '', out: true, state: 'wait',
      myDhPub: mp, myDhPriv: mpr, pdh: '', ttl: 0, fp: '', ts: Date.now(),
    });
    this.st.addSys(sid, 'sec_wait');
    this.emit('chat', sid);
    await this.post(peer, { t: 'sc_req', sid, dh: mp, ttl: 0 }).catch(() => {});
    return sid;
  }
  async endSecretChat(sid) {
    const sc = this.st.secretChat(sid);
    this.secSessions.delete(sid);
    if (sc && sc.peer && sc.pdid) {
      await this._postToDev(sc.peer, sc.pdid, { t: 'sc_end', sid }).catch(() => {});
    }
    this.st.deleteSecretChat(sid);
    this.emit('chat', sid);
  }
  async _sendSecretPayload(sid, inner) {
    const sc = this.st.secretChat(sid);
    if (!sc || sc.state !== 'open') return false;
    const ss = this._secSession(sid);
    if (!ss) return false;
    const w = ss.encrypt(sid, C.u8(JSON.stringify(inner))).toString('base64');
    return this._postToDev(sc.peer, sc.pdid, { t: 'sc_m', sid, w });
  }
  async _handleSecret(from, fromDid, t, j) {
    const sid = String(j.sid || '');
    if (!Store.isSecret(sid) || sid.length > 32) return;
    if (t === 'sc_req') {
      if (this.st.secretChat(sid)) return;
      C.checkPub(C.unb64(j.dh));
      const kp = C.genEc();
      const bDh = C.b64(kp.pub), bPriv = C.b64(kp.priv);
      const scT = Store.validTtl(j.ttl) ? Number(j.ttl) : 0;
      const fp = Store.secFp(j.dh, bDh).toString('hex');
      this.st.putSecretChat(sid, {
        sid, peer: from, pdid: fromDid, out: false, state: 'open',
        myDhPub: bDh, myDhPriv: bPriv, pdh: j.dh, ttl: scT, fp, ts: Date.now(),
      });
      if (scT > 0) this.st.chat(sid).ttl = scT;
      this.st.addSys(sid, 'sec_open');
      await this._postToDev(from, fromDid, { t: 'sc_acc', sid, dh: bDh }).catch(() => {});
      this.emit('chat', sid, { out: false, text: '🔒' });
      return;
    }
    const sc = this.st.secretChat(sid);
    if (!sc || sc.peer !== from) return;
    if (t === 'sc_acc') {
      if (!sc.out) return;
      if (sc.state !== 'wait') {
        await this._postToDev(from, fromDid, { t: 'sc_end', sid }).catch(() => {});
        return;
      }
      C.checkPub(C.unb64(j.dh));
      sc.state = 'open'; sc.pdid = fromDid; sc.pdh = j.dh;
      sc.fp = Store.secFp(sc.myDhPub, j.dh).toString('hex');
      this.st.putSecretChat(sid, sc);
      this.st.addSys(sid, 'sec_open');
      await this._postToDev(from, fromDid, { t: 'sc_ok', sid }).catch(() => {});
      this.emit('chat', sid);
      return;
    }
    if (t === 'sc_ok') {
      if (sc.pdid === fromDid) this.emit('chat', sid);
      return;
    }
    if (t === 'sc_end') {
      if (sc.pdid && sc.pdid !== fromDid) return;
      sc.state = 'closed';
      this.st.putSecretChat(sid, sc);
      this.secSessions.delete(sid);
      const pfx = 'secs_' + sid + '_';
      if (this.d.kv) for (const k of Object.keys(this.d.kv)) if (k.startsWith(pfx)) delete this.d.kv[k];
      this.st.addSys(sid, 'sec_end');
      this.emit('chat', sid);
      return;
    }
    if (t === 'sc_m') {
      if (sc.state !== 'open' || sc.pdid !== fromDid) return;
      const ss = this._secSession(sid);
      if (!ss) return;
      const op = ss.receive(Buffer.from(j.w, 'base64'), () => sid);
      const inner = JSON.parse(op.plain.toString('utf8'));
      const it = inner.t;
      if (it === 'm') {
        const m = this._msgFromWire(inner);
        if (m.tl > 0 && !m.once) delete m.xat;
        if (this.st.addMsg(sid, m)) {
          this.emit('chat', sid, m);
          if (m.k && m.u) this.fetchMedia(sid, m);
        }
      } else if (it === 'a') {
        const m = this.st.findMsg(sid, inner.ref);
        if (m && m.out) {
          m.st = 2;
          if (m.tl > 0 && !m.xat) m.xat = Date.now() + m.tl * 1000;
          this.st.touch(); this.emit('chat', sid);
        }
      } else if (it === 'e') {
        if (this.st.editMsg(sid, inner.ref, inner.text, from)) this.emit('chat', sid);
      } else if (it === 'x') {
        if (this.st.deleteMsg(sid, inner.ref, from)) this.emit('chat', sid);
      } else if (it === 'r') {
        if (this.st.setReaction(sid, inner.ref, from, String(inner.e || '').slice(0, 16))) this.emit('chat', sid);
      } else if (it === 'p') {
        const pin = inner.pin !== 0;
        if (this.st.setPinMsg(sid, inner.ref, pin)) {
          if (pin) this.st.addSys(sid, 'pin:' + this.st.pinPreview(this.st.findMsg(sid, inner.ref)));
          this.emit('chat', sid);
        }
      } else if (it === 'b') {
        const m = this.st.findMsg(sid, inner.ref);
        if (m && m.once) { m.onceOpened = true; m.xat = Date.now() + 3600000; this.st.touch(); this.emit('chat', sid); }
      } else if (it === 'tt') {
        const scT = Number(inner.s || 0);
        if (scT === 0 || Store.validTtl(scT)) {
          const c = this.st.chat(sid);
          if (c.ttl !== scT) { c.ttl = scT; this.st.addSys(sid, 'ttl:' + scT); this.emit('chat', sid); }
        }
      } else if (it === 'shot') {
        this.st.addSys(sid, 'sec_shot');
        this.emit('chat', sid, { out: false, text: '📸' });
      }
    }
  }
  _srcPath(bid) {
    const s = String(bid || '').replace(/[^0-9a-zA-Z_-]/g, '');
    return path.join(this.st.blobDir(), 'src_' + (s || 'x') + '.json');
  }
  _writeChunkSrc(bid, info) {
    try {
      fs.mkdirSync(this.st.blobDir(), { recursive: true });
      fs.writeFileSync(this._srcPath(bid), JSON.stringify(info), { mode: 0o600 });
    } catch (e) {}
  }
  _readChunkSrc(bid) {
    try { return JSON.parse(fs.readFileSync(this._srcPath(bid), 'utf8')); } catch (e) { return null; }
  }
  /** 1:1 chat, secret chat, or a group / channel. */
  async _deliver(chat, id, extra, text, reply) {
    if (Store.isSecret(chat)) return this._sendSecretPayload(chat, { t: 'm', id, text, reply, ...extra });
    const g = this.d.groups[chat];
    if (!g) return this.post(chat, { t: 'm', id, text, reply, ...extra });
    const me = this.d.account.id;
    const isOwner = g.owner === me;
    const isAdmin = Array.isArray(g.admins) && g.admins.includes(me);
    if (g.type === 'c' && !isOwner && !isAdmin) throw new Error('channel-readonly');
    const rl = g.type === 'c' && !isOwner ? { rl: 1 } : {};
    let any = false;
    const members = g.type === 'c' && !isOwner ? [g.owner] : (g.members || []);
    for (const mid of members) {
      if (mid === me) continue;
      if (await this.post(mid, { t: 'g', gid: chat, id, text, reply, ...rl, ...extra })) any = true;
    }
    return any;
  }
  async sendText(chat, text, reply = '', rid = '', ttl = -1, once = false) {
    const id = crypto.randomUUID(); const ts = Date.now();
    const chatObj = this.st.chat(chat);
    const effTtl = ttl >= 0 ? ttl : (chatObj.ttl || 0);
    const sec = Store.isSecret(chat);
    const m = { id, out: true, text: once ? '' : text, onceText: once ? text : undefined, reply: once ? '' : reply, ts, st: chat === SAVED ? 1 : 0 };
    if (!once && rid) m.rid = String(rid).slice(0, 64);
    if (effTtl > 0) { m.tl = effTtl; if (!sec) m.xat = ts + effTtl * 1000; }
    if (once) m.once = 1;
    if (this.d.groups[chat]) m.au = this.d.account.id;
    this.st.addMsg(chat, m); this.emit('chat', chat);
    if (chat === SAVED) { this.st.touch(); return m; }
    const ex = {};
    if (effTtl > 0) ex.tl = effTtl;
    if (once) ex.once = 1;
    if (!once && rid) ex.rid = String(rid).slice(0, 64);
    try { await this._deliver(chat, id, ex, text, reply); m.st = 1; } catch (e) { this.st.touch(); this.emit('chat', chat); throw e; }
    this.st.touch(); this.emit('chat', chat);
    return m;
  }
  /** Stream-based sendMediaFile supporting up to 5 GB (uses 1 MB chunked AES-GCM for files > 4 MB). */
  async sendMediaFile(chat, kind, filePath, name, text = '', dur = 0, once = false, alb = '', pwLocked = false) {
    if (!['img', 'vid', 'aud', 'file'].includes(kind)) throw new Error('bad');
    const stStat = fs.statSync(filePath);
    const MAX_MEDIA = 5 * 1024 * 1024 * 1024;
    if (!stStat.size || stStat.size > MAX_MEDIA) throw fail('toobig');
    if (stStat.size <= 4 * 1024 * 1024) {
      return this.sendMedia(chat, kind, fs.readFileSync(filePath), name, text, dur, once, alb, pwLocked);
    }
    const id = crypto.randomUUID(); const ts = Date.now(); name = String(name || 'file').slice(0, 80);
    const chatObj = this.st.chat(chat);
    const effTtl = chatObj.ttl || 0;
    const sec = Store.isSecret(chat);
    this.st.writeMediaFromFile(id, filePath);
    const m = { id, out: true, text, reply: '', ts, st: chat === SAVED ? 1 : 0, k: kind, fn: name, sz: stStat.size, d: dur || 0, up: chat === SAVED ? 0 : 1 };
    if (pwLocked) m.pw = 1;
    if (alb) m.alb = String(alb).slice(0, 40);
    if (effTtl > 0) { m.tl = effTtl; if (!sec) m.xat = ts + effTtl * 1000; }
    if (once && kind === 'img') m.once = 1;
    if (this.d.groups[chat]) m.au = this.d.account.id;
    this.st.addMsg(chat, m); this.emit('chat', chat);
    if (chat === SAVED) { this.st.touch(); return m; }
    try {
      const csz = 1048576;
      const nChunks = Math.ceil(stStat.size / csz);
      const encSz = stStat.size + nChunks * 28;
      const mk = C.newKey();
      const mkB = C.unb64(mk);
      const lanBid = 'lan_' + id.replace(/-/g, '');
      let bid = lanBid;
      if (this.conn && this.conn.authed) {
        try {
          bid = await this.conn.blobInit(encSz);
          let nextC = 0, doneC = 0, lastPct = -1;
          const worker = async () => {
            while (nextC < nChunks) {
              const c = nextC++;
              const plain = this.st.readPlainMediaChunk(id, c, csz);
              if (!plain) throw new Error('io');
              const enc = C.gcmEnc(mkB, plain, C.u8('nxc|' + c));
              let ok = false;
              for (let at = 0; at < 3; at++) {
                try { await this.conn.blobChunkPut(bid, c * (csz + 28), enc); ok = true; break; }
                catch (err) { if (!this.conn.authed) break; await new Promise((r) => setTimeout(r, 600 * (at + 1))); }
              }
              if (!ok) throw new Error('upload');
              doneC++;
              const p = Math.floor((doneC * 100) / nChunks);
              if (p >= lastPct + 5 || p === 100) { lastPct = p; this.xferPct.set(id, p); this.emit('chat', chat); }
            }
          };
          await Promise.all([worker(), worker()]);
        } catch (err) {
          if (!this.lanConnected()) throw err;
          bid = lanBid;
        }
      } else if (!this.lanConnected()) {
        // Queueable for offline LAN if peer connects later
        bid = lanBid;
      }
      this._writeChunkSrc(bid, { id, mk, sz: stStat.size, csz });
      this.xferPct.delete(id);
      const u = `nxc:${bid}:${stStat.size}:${csz}`;
      m.up = 0; m.st = 1; this.st.touch();
      const ex = { k: kind, u, mk, fn: name, sz: stStat.size, d: dur || 0 };
      if (pwLocked) ex.pw = 1;
      if (alb) ex.alb = String(alb).slice(0, 40);
      if (effTtl > 0) ex.tl = effTtl;
      if (once && kind === 'img') ex.once = 1;
      await this._deliver(chat, id, ex, text, '');
    } catch (e) { this.xferPct.delete(id); m.up = 2; this.st.touch(); this.emit('chat', chat); throw e; }
    this.emit('chat', chat);
    return m;
  }
  /** photo / video / audio / document: encrypted with a fresh key, uploaded as a blob; the key travels inside the (end-to-end encrypted) message */
  async sendMedia(chat, kind, data, name, text = '', dur = 0, once = false, alb = '', pwLocked = false) {
    if (!['img', 'vid', 'aud', 'file'].includes(kind) || data.length > 5 * 1024 * 1024 * 1024) throw fail('toobig');
    const id = crypto.randomUUID(); const ts = Date.now(); name = String(name || 'file').slice(0, 80);
    const chatObj = this.st.chat(chat);
    const effTtl = chatObj.ttl || 0;
    const sec = Store.isSecret(chat);
    const m = { id, out: true, text, reply: '', ts, st: chat === SAVED ? 1 : 0, k: kind, fn: name, sz: data.length, d: dur || 0, up: chat === SAVED ? 0 : 1 };
    if (pwLocked) m.pw = 1;
    if (alb) m.alb = String(alb).slice(0, 40);
    if (effTtl > 0) { m.tl = effTtl; if (!sec) m.xat = ts + effTtl * 1000; }
    if (once && kind === 'img') m.once = 1;
    if (this.d.groups[chat]) m.au = this.d.account.id;
    this.st.writeMedia(id, data); this.st.addMsg(chat, m); this.emit('chat', chat);
    if (chat === SAVED) { this.st.touch(); return m; }
    try {
      const mk = C.newKey();
      const encBuf = C.encB(mk, data);
      const lanBid = 'lan_' + C.sha256(encBuf).subarray(0, 16).toString('hex');
      this.st.writeBlob(lanBid, encBuf);
      let u = 'nx:' + lanBid;
      if (this.conn && this.conn.authed) {
        try {
          const su = await this.conn.putBlob(encBuf);
          if (su && su.startsWith('nx:')) {
            u = su;
            this.st.writeBlob(su.slice(3), encBuf);
          }
        } catch (err) {
          if (!this.lanConnected()) throw err;
        }
      }
      if (this.lanConnected() && encBuf.length <= 196608) {
        this._pushBlobToLan('*', u.slice(3), encBuf);
      }
      m.up = 0; m.st = 1; this.st.touch();
      const ex = { k: kind, u, mk, fn: name, sz: data.length, d: dur || 0 };
      if (pwLocked) ex.pw = 1;
      if (alb) ex.alb = String(alb).slice(0, 40);
      if (effTtl > 0) ex.tl = effTtl;
      if (once && kind === 'img') ex.once = 1;
      await this._deliver(chat, id, ex, text, '');
    } catch (e) { m.up = 2; this.st.touch(); this.emit('chat', chat); throw e; }
    this.emit('chat', chat);
    return m;
  }
  /** download + decrypt the file of a received media message into the local encrypted cache (supports up to 5 GB chunked streams) */
  async fetchMedia(chat, m) {
    if (!m.u || !m.mk || this.st.hasMedia(m.id) || (m.sz || 0) > 5 * 1024 * 1024 * 1024) return;
    try {
      const uStr = String(m.u);
      if (uStr.startsWith('nxc:')) {
        const ps = uStr.split(':');
        if (ps.length !== 4) throw new Error('fmt');
        const bid = ps[1], plainSz = Number(ps[2]), csz = Number(ps[3]);
        if (plainSz <= 0 || plainSz > 5 * 1024 * 1024 * 1024 || csz <= 0 || csz > 4 * 1024 * 1024) throw new Error('big');
        const nChunks = Math.ceil(plainSz / csz);
        const mkB = C.unb64(m.mk);
        this.st.initMediaPart(m.id, plainSz, csz);
        const mapPath = this.st._mf(m.id) + '.map';
        const mapBytes = Math.ceil(nChunks / 8);
        let doneMap = Buffer.alloc(mapBytes);
        try { const old = fs.readFileSync(mapPath); if (old.length === mapBytes) doneMap = old; } catch (e) {}
        let doneCount = 0;
        for (let c = 0; c < nChunks; c++) if ((doneMap[c >> 3] & (1 << (c & 7))) !== 0) doneCount++;
        let nextC = 0, lastPct = -1;
        const workersN = bid.startsWith('lan_') ? 1 : 2;
        const worker = async () => {
          while (nextC < nChunks) {
            const c = nextC++;
            if ((doneMap[c >> 3] & (1 << (c & 7))) !== 0) continue;
            const expPlain = Math.min(csz, plainSz - c * csz), expEnc = expPlain + 28;
            let enc = null;
            for (let at = 0; at < 4 && !enc; at++) {
              try {
                if (!bid.startsWith('lan_') && this.conn && this.conn.authed) {
                  enc = await this.conn.blobChunkGet(bid, c * (csz + 28), expEnc);
                } else if (this.lanConnected() || bid.startsWith('lan_')) {
                  enc = await this._fetchLanChunk(bid, c, 10000);
                }
              } catch (ex) {
                if (ex && ex.message === 'gone') throw ex;
                if (this.lanConnected() && !bid.startsWith('lan_')) {
                  enc = await this._fetchLanChunk(bid, c, 7000);
                }
                if (!enc) await new Promise((r) => setTimeout(r, 1000 * (at + 1)));
              }
            }
            if (!enc) throw new Error('net');
            const plain = C.gcmDec(mkB, enc, C.u8('nxc|' + c));
            if (plain.length !== expPlain) throw new Error('bad');
            this.st.writeMediaPartChunk(m.id, c, plain, csz);
            doneMap[c >> 3] |= (1 << (c & 7));
            doneCount++;
            if ((doneCount & 7) === 0 || doneCount === nChunks) fs.writeFileSync(mapPath, doneMap, { mode: 0o600 });
            const p = Math.floor((doneCount * 100) / nChunks);
            if (p >= lastPct + 5 || p === 100) { lastPct = p; this.xferPct.set(m.id, p); this.emit('chat', chat); }
          }
        };
        await Promise.all(Array.from({ length: workersN }, () => worker()));
        this.st.finishMediaPart(m.id);
        this.xferPct.delete(m.id);
        this._writeChunkSrc(bid, { id: m.id, mk: m.mk, sz: plainSz, csz });
        m.got = 1;
        this.st.touch(); this.emit('chat', chat);
        return;
      }
      const bid = uStr.startsWith('nx:') ? uStr.slice(3) : '';
      let encBuf = bid ? this.st.readBlob(bid) : null;
      if (!encBuf && (this.lanConnected() || bid.startsWith('lan_'))) {
        encBuf = await this._fetchLanBlob(bid, 8000);
      }
      if (!encBuf && this.conn && this.conn.authed && !bid.startsWith('lan_')) {
        encBuf = await this.conn.getBlob(m.u);
        if (encBuf && bid) this.st.writeBlob(bid, encBuf);
      }
      if (!encBuf) throw new Error('net');
      const data = C.decB(m.mk, encBuf);
      this.st.writeMedia(m.id, data);
      m.got = 1;
    } catch (e) { this.xferPct.delete(m.id); m.got = 2; }          // expired or damaged
    this.st.touch(); this.emit('chat', chat);
  }
  async sendPin(chat, ref, pin = true, forBoth = true) {
    if (chat === OFFICIAL) return;
    if (Store.isSecret(chat)) {
      await this._sendSecretPayload(chat, { t: 'p', ref, pin: pin ? 1 : 0 }).catch(() => {});
      return;
    }
    const g = this.d.groups[chat];
    if (chat === SAVED || (!g && !forBoth)) {
      if (!this.linked()) return;
      const me = this.d.account.id, myDid = this.d.device.did;
      const cp = { t: 'p', ref, pin: pin ? 1 : 0, sy: chat, ...this._identity(), ts: Date.now() };
      const mine = [me, ...(await this.devicesOf(me)).map((x) => x.id)].filter((x) => x !== myDid && this._dhOf(x));
      await Promise.all(mine.map((t) => this._sendWire(t, cp))).catch(() => {});
      return;
    }
    await this.sendOp(chat, 'p', ref, pin ? '1' : '0', null);
  }
  async sendOp(chat, t, ref, text = null, emoji = null) {
    if (chat === SAVED || chat === OFFICIAL) return;
    const pl = { t, ref };
    if (t === 'p') pl.pin = text === '0' ? 0 : 1;
    else if (text != null) pl.text = text;
    if (emoji != null) pl.e = emoji;
    if (Store.isSecret(chat)) {
      await this._sendSecretPayload(chat, pl).catch(() => {});
      return;
    }
    const g = this.d.groups[chat];
    if (g) {
      const me = this.d.account.id;
      for (const mid of g.members || []) {
        if (mid === me) continue;
        await this.post(mid, { ...pl, gid: chat }).catch(() => {});
      }
    } else {
      await this.post(chat, pl).catch(() => {});
    }
  }
  async setChatTtl(chat, seconds) {
    const c = this.st.chat(chat);
    c.ttl = seconds;
    this.st.addSys(chat, 'ttl:' + seconds);
    this.emit('chat', chat);
    if (Store.isSecret(chat)) {
      await this._sendSecretPayload(chat, { t: 'tt', s: seconds }).catch(() => {});
    } else if (chat !== SAVED && chat !== OFFICIAL && !this.d.groups[chat] && this.d.contacts[chat]) {
      await this.post(chat, { t: 'tt', s: seconds }).catch(() => {});
    }
  }

  /** WebRTC call signaling: deflates and chunks big SDPs (>600 bytes) matching Android Net.postChunked */
  async sendCallSignal(peer, payload) {
    const sd = String(payload.sdp || '');
    if (sd.length > 600 && !payload.cn) {
      const raw = Buffer.from(sd, 'utf8');
      const z = zlib.deflateRawSync(raw, { level: 9 });
      const zb = z.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const cid = crypto.randomUUID().slice(0, 8);
      const SDP_CHUNK = 900;
      const n = Math.ceil(zb.length / SDP_CHUNK);
      for (let i = 0; i < n; i++) {
        const p = { ...payload };
        delete p.sdp;
        p.cid = cid;
        p.ci = i;
        p.cn = n;
        p.zd = zb.slice(i * SDP_CHUNK, Math.min(zb.length, (i + 1) * SDP_CHUNK));
        await this.post(peer, p).catch(() => {});
      }
      return;
    }
    await this.post(peer, payload);
  }

  // ------------------------------------------------------------------ receiving
  _verify(plain) {
    const env = JSON.parse(plain.toString('utf8')); const inner = env.b; const pl = JSON.parse(inner);
    const sp = C.unb64(pl.fsp), fid = pl.fid;
    if (C.idOf(sp) !== fid) throw new Error('id');
    const acc = pl.acc || ''; const dev = acc.length > 0 && acc !== fid;
    if (!dev) { const kc = this.d.contacts[fid]; if (kc && kc.sp && kc.sp !== pl.fsp) throw new Error('sp'); }
    if (!C.verify(sp, C.cat(C.u8(`mnm2-msg|${this.d.device.did}|`), C.u8(inner)), C.unb64(env.s))) throw new Error('sig');
    pl._sess = fid;
    if (dev) {
      const known = this.accountSp(acc); if (known && known !== pl.asp) throw new Error('asp');
      if (!this.certOk(acc, pl.asp, fid, pl.fsp, pl.fdh, pl.fdt, pl.cts, pl.cert)) throw new Error('cert');
      try { this.learnLanDevice(acc, fid, pl.fn || '', C.unb64(pl.fdh), pl.fdt || 0); } catch (e) {}
      pl.fid = acc; pl.fsp = pl.asp; delete pl.fdh; delete pl.fdt;
    }
    return pl;
  }
  _learn(j) {
    const id = j.fid; if (id === this.d.account.id || !j.fsp || C.idOf(C.unb64(j.fsp)) !== id) return;
    const c = this.d.contacts[id] || (this.d.contacts[id] = { id, sp: j.fsp, dh: '', dt: -1, name: '' });
    if (c.sp !== j.fsp) return;
    if (j.fdh && (j.fdt || 0) > (c.dt || -1)) { C.unb64(j.fdh); c.dh = j.fdh; c.dt = j.fdt; }
    if (j.fn) c.name = String(j.fn).slice(0, 80);
    if (typeof j.fb === 'string') c.bio = j.fb.slice(0, 300);
    c.seen = Math.min(Date.now(), j.ts || Date.now());
    c.seenEx = j.fv === 1;
    this.st.touch();
  }
  _msgFromWire(j) {
    const m = { id: j.id, out: false, text: j.text || '', reply: j.reply || '', ts: Date.now() };
    if (j.rid) m.rid = String(j.rid).slice(0, 64);
    if (j.k) Object.assign(m, { k: j.k, fn: String(j.fn || '').slice(0, 80), sz: j.sz, d: j.d || 0, u: j.u, mk: j.mk });
    if (j.pw === 1) m.pw = 1;
    if (j.alb) m.alb = String(j.alb).slice(0, 40);
    if (j.tl && Store.validTtl(j.tl)) { m.tl = j.tl; m.xat = Date.now() + j.tl * 1000; }
    if (j.once === 1) m.once = 1;
    return m;
  }
  async _handleWire(wireB64) {
    let out;
    const w = Buffer.from(wireB64, 'base64');
    const o = this.sessions.receive(w, (plain) => { out = this._verify(plain); return out._sess; });
    const j = out; const from = j.fid, fromDid = j._sess || from, t = j.t;
    if (from === this.d.account.id) {                       // my own account: my phone (or another device of mine)
      const a = this.d.account;
      if (j.fdh && (j.fdt || 0) > (a.dt || -1)) { C.unb64(j.fdh); a.dh = j.fdh; a.dt = j.fdt; this.st.touch(); }   // only a message signed by the primary carries its DH key
      if (t === 'boot') this._boot(j); else if (j.sy) this._syncIn(j, t);
      return o;
    }
    if (this.d.settings.find_mode === 'nobody' && t !== 'g_join' && !this.d.contacts[from]) return o;
    if (this.st.isBlocked(from)) {
      const isDirectBlocked = t === 'm' || t.startsWith('c_') || t.startsWith('sc_') || t === 'st' || t === 'hb' || ((t === 'e' || t === 'x' || t === 'r' || t === 'p' || t === 'b' || t === 'tl') && !j.gid);
      if (isDirectBlocked) return o;
    }
    this._learn(j);
    if (t.startsWith('sc_')) {
      await this._handleSecret(from, fromDid, t, j);
      return o;
    }
    if (t.startsWith('c_')) {
      let sig = j;
      if (j.cn) {
        const cid = from + '|' + j.cid;
        const n = Number(j.cn), i = Number(j.ci);
        if (n >= 1 && n <= 40 && i >= 0 && i < n) {
          const now = Date.now();
          for (const [k, tm] of this.asmT.entries()) {
            if (now - tm > 90000) { this.asm.delete(k); this.asmT.delete(k); }
          }
          if (this.doneCid.has(cid)) return o;
          let parts = this.asm.get(cid);
          if (!parts || parts.length !== n) { parts = new Array(n).fill(null); this.asm.set(cid, parts); this.asmT.set(cid, now); }
          parts[i] = j.zd;
          if (parts.every((x) => x !== null)) {
            this.asm.delete(cid); this.asmT.delete(cid);
            if (this.doneCid.size > 60) this.doneCid.clear();
            this.doneCid.add(cid);
            const combined = parts.join('');
            const unb64 = Buffer.from(combined.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (combined.length % 4)) % 4), 'base64');
            const decomp = zlib.inflateRawSync(unb64).toString('utf8');
            sig = { ...j };
            delete sig.cid; delete sig.ci; delete sig.cn; delete sig.zd;
            sig.sdp = decomp;
          } else {
            return o;
          }
        } else {
          return o;
        }
      }
      this.emit('call:signal', { from, signal: sig });
      return o;
    }
    if (t === 'm') {
      const m = this._msgFromWire(j);
      if (this.st.addMsg(from, m)) { this.emit('chat', from, m); if (m.k && m.u) this.fetchMedia(from, m); }
    } else if (t === 'g') {
      const m = { ...this._msgFromWire(j), au: from };
      if (this.st.addMsg(j.gid, m)) { this.emit('chat', j.gid, m); if (m.k && m.u) this.fetchMedia(j.gid, m); }
    } else if (t === 'e') {
      const chat = j.gid || from;
      if (this.st.editMsg(chat, j.ref, j.text, from)) this.emit('chat', chat);
    } else if (t === 'x') {
      const chat = j.gid || from;
      const g = this.d.groups[chat];
      const auth = g && g.type === 'c' && g.owner === from;
      if (this.st.deleteMsg(chat, j.ref, auth ? null : from)) this.emit('chat', chat);
    } else if (t === 'r') {
      const chat = j.gid || from;
      const em = String(j.e || '').slice(0, 16);
      if (this.st.setReaction(chat, j.ref, j.ru || from, em)) this.emit('chat', chat);
    } else if (t === 'p') {
      const chat = j.gid || from;
      const g = j.gid ? this.d.groups[chat] : null;
      if (j.gid && (!g || !(g.members || []).includes(from))) return o;
      if (g && g.type === 'c' && !(g.owner === from || (Array.isArray(g.admins) && g.admins.includes(from)))) return o;
      const pin = j.pin !== 0;
      if (this.st.setPinMsg(chat, j.ref, pin)) {
        if (pin) this.st.addSys(chat, 'pin:' + this.st.pinPreview(this.st.findMsg(chat, j.ref)));
        this.emit('chat', chat);
      }
      if (g && g.type === 'c' && g.owner === this.d.account.id) {
        for (const mid of g.members || []) {
          if (mid === this.d.account.id || mid === from) continue;
          this.post(mid, { t: 'p', gid: chat, ref: j.ref, pin: pin ? 1 : 0 }).catch(() => {});
        }
      }
    } else if (t === 'tt') {
      const sc = Number(j.s || 0);
      if (sc === 0 || Store.validTtl(sc)) {
        const c = this.st.chat(from);
        if (c.ttl !== sc) { c.ttl = sc; this.st.addSys(from, 'ttl:' + sc); this.emit('chat', from); }
      }
    } else if (t === 'a') {
      const m = this.st.findMsg(from, j.ref);
      if (m && m.out) { m.st = 2; this.st.touch(); this.emit('chat', from); }
    } else if (t === 'g_inv' && j.g && j.g.gid) {
      this._applyInvite(j.g, from);
    } else if (t === 'g_join' && j.gid) {
      this._handleJoinReq(j.gid, from, j.tok || '');
    } else if (t === 'g_rm' && j.gid) {
      const g = this.d.groups[j.gid];
      if (g && g.owner === from) { this.st.deleteChat(j.gid); this.emit('chat', j.gid); }
    } else if (t === 's' && j.id) {
      const stObj = { id: j.id, au: from, ts: Date.now(), text: String(j.text || '').slice(0, 300), bg: j.bg || 0x1b6b47, k: j.k, u: j.u, mk: j.mk, seen: 0, vw: {} };
      this.d.stories[j.id] = stObj;
      this.st.touch(); this.emit('chat', '');
      if (stObj.k && stObj.u && stObj.mk) this.fetchMedia('', stObj).catch(() => {});
    } else if (t === 'sx' && j.ref) {
      const s = this.d.stories[j.ref];
      if (s && s.au === from) { delete this.d.stories[j.ref]; this.st.delMedia(j.ref); this.st.touch(); this.emit('chat', ''); }
    }
    return o;
  }
  /** contacts / groups / recent history handed over by my phone right after it approved this device */
  _boot(j) {
    if (j.part === 'c') {
      for (const x of j.list || []) {
        try {
          if (!x.id || !x.sp || C.idOf(C.unb64(x.sp)) !== x.id || x.id === this.d.account.id) continue;
          const c = this.d.contacts[x.id];
          if (c && c.sp !== x.sp) continue;                       // never replace a key I already pinned
          if (x.dh) C.unb64(x.dh);
          if (!c) this.d.contacts[x.id] = { id: x.id, sp: x.sp, dh: x.dh || '', dt: x.dt == null ? -1 : x.dt, name: String(x.n || '').slice(0, 80), bio: String(x.bio || '').slice(0, 300) };
          else { if (x.dh && (x.dt || 0) > (c.dt || -1)) { c.dh = x.dh; c.dt = x.dt; } if (!c.name && x.n) c.name = String(x.n).slice(0, 80); }
        } catch (e) { /* a malformed entry is skipped */ }
      }
    } else if (j.part === 'g') {
      for (const g of j.list || []) if (g && g.gid && typeof g.gid === 'string') { const { gid, ...rest } = g; this.d.groups[gid] = rest; this.st.chat(gid); }
    } else if (j.part === 'h' && j.chat && Array.isArray(j.msgs)) {
      for (const m of j.msgs) if (m && m.id && typeof m.text === 'string') this.st.addMsg(j.chat, { id: String(m.id), out: !!m.out, text: m.text, reply: String(m.reply || ''), ts: m.ts || 0, st: 0, au: m.au, old: true }, true);
    } else if (j.part === 'pins' && Array.isArray(j.list)) {
      for (const it of j.list) {
        if (!it || !it.chat || !Array.isArray(it.ids) || Store.isSecret(it.chat)) continue;
        for (let i = it.ids.length - 1; i >= 0; i--) this.st.setPinMsg(it.chat, String(it.ids[i] || ''), true);
      }
    }
    this.st.touch(); this.emit('boot', j.part);
  }
  /** a copy of something I sent from another of my devices: show it as MY message */
  _syncIn(j, t) {
    const chat = j.gid || j.sy;
    if (t === 'm' || t === 'g') {
      const m = { ...this._msgFromWire(j), out: true, st: 1 };
      if (t === 'g') m.au = this.d.account.id;
      if (this.st.addMsg(chat, m)) { this.emit('chat', chat, m); if (m.k && m.u) this.fetchMedia(chat, m); }
    } else if (t === 'e') { if (this.st.editMsg(chat, j.ref, j.text, null)) this.emit('chat', chat); }
    else if (t === 'x') { if (this.st.deleteMsg(chat, j.ref, null)) this.emit('chat', chat); }
    else if (t === 'r') { if (this.st.setReaction(chat, j.ref, this.d.account.id, String(j.e || '').slice(0, 16))) this.emit('chat', chat); }
    else if (t === 'p') {
      const pin = j.pin !== 0;
      if (this.st.setPinMsg(chat, j.ref, pin)) {
        if (pin) this.st.addSys(chat, 'pin:' + this.st.pinPreview(this.st.findMsg(chat, j.ref)));
        this.emit('chat', chat);
      }
    }
  }

  // ------------------------------------------------------------------ groups, channels, links, directories
  myLink(prefix = 'mnm2') {
    const a = this.d.account, dv = this.d.device;
    if (!a || !dv) return '';
    const sp = a.asp || dv.sp.pub;
    const dh = (dv.primary ? dv.dh.pub : a.dh) || dv.dh.pub;
    const dt = (dv.primary ? dv.dt : a.dt) || dv.dt;
    return `${prefix}:${sp}:${dh}:${dt}`;
  }
  groupLink(gid) {
    const g = this.d.groups[gid];
    if (!g) return '';
    if (!g.pub && !g.tok) { g.tok = C.b64(C.rnd(12)); this.st.touch(); }
    return this.myLink('mnmg2') + ':' + gid + (g.pub ? '' : ':' + g.tok);
  }
  async handleLink(raw) {
    const p = String(raw || '').trim().split(':');
    if (p.length < 4 || (p[0] !== 'mnm2' && p[0] !== 'mnmg2')) throw fail('bad_link');
    const sp = p[1], dh = p[2], dt = Number(p[3] || 0);
    const id = C.idOf(C.unb64(sp));
    C.unb64(dh);
    if (id === this.d.account.id) throw fail('self_link');
    const c = this.d.contacts[id] || (this.d.contacts[id] = { id, sp, dh: '', dt: -1, name: '' });
    if (c.sp !== sp) throw fail('key_mismatch');
    if (dt >= (c.dt || -1)) { c.dh = dh; c.dt = dt; }
    c.paired = true;
    if (p[0] === 'mnm2') {
      this.st.chat(id);
      this.st.touch();
      return { type: 'chat', id };
    }
    const gid = p[4];
    const tok = p[5] || '';
    if (!gid || !/^g[0-9a-f]{16}$/.test(gid)) throw fail('bad_link');
    const jr = { t: 'g_join', gid };
    if (tok) jr.tok = tok;
    await this.post(id, jr).catch(() => {});
    this.st.touch();
    return { type: 'join_sent', gid };
  }
  async createGroup(name, isChannel, isPublic, memberIds = []) {
    name = String(name || '').trim().slice(0, 40);
    if (!name) throw fail('empty');
    const gid = 'g' + C.rnd(8).toString('hex');
    const me = this.d.account.id;
    const members = [me, ...memberIds.filter((x) => x && x !== me)];
    if (!isChannel && members.length > 7) throw fail('group_limit');
    const g = {
      name, desc: '', type: isChannel ? 'c' : 'g',
      owner: me, members, admins: [], ban: [],
      pub: !!isPublic, tok: isPublic ? '' : C.b64(C.rnd(12)),
    };
    this.d.groups[gid] = g;
    this.st.chat(gid);
    this.st.touch();
    this.sendInvite(gid).catch(() => {});
    if (isPublic) this.publishDir(gid, false).catch(() => {});
    return gid;
  }
  _entry(id) {
    if (id === this.d.account.id) {
      const a = this.d.account, dv = this.d.device;
      return { id, sp: a.asp || dv.sp.pub, dh: (dv.primary ? dv.dh.pub : a.dh) || dv.dh.pub, dt: (dv.primary ? dv.dt : a.dt) || dv.dt, n: String(a.name || '').slice(0, 20) };
    }
    const c = this.d.contacts[id];
    if (!c || !c.dh) return null;
    return { id, sp: c.sp, dh: c.dh, dt: c.dt || 0, n: String(c.name || '').slice(0, 20) };
  }
  async sendInvite(gid, only = null) {
    const g = this.d.groups[gid]; if (!g) return;
    const me = this.d.account.id;
    const ch = g.type === 'c';
    const ms = [];
    if (ch) { const e = this._entry(me); if (e) ms.push(e); }
    else for (const mid of g.members || []) { const e = this._entry(mid); if (e) ms.push(e); }
    const inv = { gid, name: String(g.name || '').slice(0, 40), type: g.type, owner: me, members: ms, pub: !!g.pub };
    if (ch) inv.desc = String(g.desc || '').slice(0, 200);
    const admins = g.admins || [];
    for (const mid of g.members || []) {
      if (mid === me) continue;
      if (only && !only.includes(mid)) continue;
      await this.post(mid, { t: 'g_inv', g: { ...inv, adm: admins.includes(mid) } }).catch(() => {});
    }
  }
  _applyInvite(gi, from) {
    const gid = gi.gid;
    if (!gid || !/^g[0-9a-f]{16}$/.test(gid) || gi.owner !== from) return;
    const old = this.d.groups[gid];
    if (old && old.owner !== from) return;
    const members = [];
    for (const m of gi.members || []) {
      if (!m || !m.id) continue;
      members.push(m.id);
      if (m.id !== this.d.account.id && m.sp && m.dh) {
        this._learn({ fid: m.id, fsp: m.sp, fdh: m.dh, fdt: m.dt || 0, fn: m.n || '' });
      }
    }
    if (!members.includes(this.d.account.id)) members.push(this.d.account.id);
    this.d.groups[gid] = {
      name: String(gi.name || 'Group').slice(0, 40),
      desc: String(gi.desc || '').slice(0, 200),
      type: gi.type === 'c' ? 'c' : 'g',
      owner: from,
      members,
      admins: gi.adm ? [this.d.account.id] : [],
      pub: !!gi.pub,
      adm: !!gi.adm,
    };
    this.st.chat(gid);
    this.st.touch();
    this.emit('chat', gid);
  }
  _handleJoinReq(gid, from, tok) {
    const g = this.d.groups[gid];
    if (!g || g.owner !== this.d.account.id) return;
    if ((g.ban || []).includes(from)) return;
    if (!g.members.includes(from)) {
      if (!g.pub && g.tok && g.tok !== tok) return;
      if (g.type !== 'c' && g.members.length >= 7) return;
      g.members.push(from);
      this.st.touch();
    }
    this.sendInvite(gid, g.type === 'c' ? [from] : null).catch(() => {});
    this.emit('chat', gid);
  }
  async publishDir(gid, del = false) {
    if (!this.primary() || !this.conn) return;
    const g = this.d.groups[gid];
    if (!g && !del) return;
    const dv = this.d.device, a = this.d.account;
    const b = { gid, ts: Date.now(), owner: a.id, sp: dv.sp.pub, dh: dv.dh.pub, dt: dv.dt };
    if (del || !g || !g.pub) b.del = 1;
    else Object.assign(b, { name: String(g.name || '').slice(0, 40), desc: String(g.desc || '').slice(0, 100), type: g.type, on: String(a.name || '').slice(0, 20), mc: (g.members || []).length });
    const inner = JSON.stringify(b);
    const sig = C.b64(C.sign(C.unb64(dv.sp.priv), C.cat(C.u8('mnm2-dir|'), C.u8(inner))));
    const wire = JSON.stringify({ b: inner, s: sig });
    await this.conn.send(DIR_TOPIC, wire);
  }
  async dirRefresh() {
    if (!this.conn || !this.conn.authed) return this.d.dir || {};
    const items = await this.conn.board(DIR_TOPIC);
    const d = this.d.dir || (this.d.dir = {});
    for (const msg of items) {
      try {
        const env = JSON.parse(msg); const inner = env.b; const b = JSON.parse(inner);
        const sp = C.unb64(b.sp);
        if (C.idOf(sp) !== b.owner) continue;
        if (!C.verify(sp, C.cat(C.u8('mnm2-dir|'), C.u8(inner)), C.unb64(env.s))) continue;
        if (!/^g[0-9a-f]{16}$/.test(b.gid)) continue;
        const old = d[b.gid];
        if (old && (old.ts >= b.ts || old.owner !== b.owner)) continue;
        if (b.del === 1) delete d[b.gid]; else d[b.gid] = b;
      } catch (e) { /* */ }
    }
    this.st.touch();
    return d;
  }
  async joinPublic(entry) {
    if (!entry || !entry.owner || !entry.gid) return false;
    if (entry.owner === this.d.account.id) return true;
    this._learn({ fid: entry.owner, fsp: entry.sp, fdh: entry.dh, fdt: entry.dt || 0, fn: entry.on || '' });
    if (this.d.contacts[entry.owner]) this.d.contacts[entry.owner].paired = true;
    await this.post(entry.owner, { t: 'g_join', gid: entry.gid });
    return true;
  }
  async publishMe(del = false) {
    if (!this.primary() || !this.conn) return;
    const dv = this.d.device, a = this.d.account;
    const b = { id: a.id, ts: Date.now(), sp: dv.sp.pub, dh: dv.dh.pub, dt: dv.dt };
    if (del) b.del = 1;
    else Object.assign(b, { n: String(a.name || '').slice(0, 40), bio: String(this.d.settings.bio || '').slice(0, 70) });
    const inner = JSON.stringify(b);
    const sig = C.b64(C.sign(C.unb64(dv.sp.priv), C.cat(C.u8('mnm2-ppl|'), C.u8(inner))));
    const wire = JSON.stringify({ b: inner, s: sig });
    await this.conn.send(PEOPLE_TOPIC, wire);
  }
  async peopleRefresh() {
    if (!this.conn || !this.conn.authed) return this.d.people || {};
    const items = await this.conn.board(PEOPLE_TOPIC);
    const d = this.d.people || (this.d.people = {});
    for (const msg of items) {
      try {
        const env = JSON.parse(msg); const inner = env.b; const b = JSON.parse(inner);
        const sp = C.unb64(b.sp);
        if (C.idOf(sp) !== b.id) continue;
        if (!C.verify(sp, C.cat(C.u8('mnm2-ppl|'), C.u8(inner)), C.unb64(env.s))) continue;
        const old = d[b.id];
        if (old && old.ts >= b.ts) continue;
        if (b.del === 1) delete d[b.id]; else { C.unb64(b.dh); d[b.id] = b; }
      } catch (e) { /* */ }
    }
    this.st.touch();
    return d;
  }

  // ------------------------------------------------------------------ contacts & profile
  /** find a person by e-mail address (only a hash leaves this computer) */
  async lookupEmail(email) {
    if (!this.conn) return null;
    const r = await this.conn.call({ op: 'lookup', phones: [emailHash(email)] }, 30000);
    if (!r || !r.ok) return null;
    for (const f of r.found || []) {
      if (f.id === this.d.account.id || C.idOf(C.unb64(f.sp)) !== f.id) continue;
      const c = this.d.contacts[f.id] || (this.d.contacts[f.id] = { id: f.id, sp: f.sp, dh: '', dt: -1, name: '' });
      if (c.sp !== f.sp) continue;
      c.dh = f.dh; c.dt = f.dt; c.name = f.n || c.name; c.paired = true; this.st.touch(); return c;
    }
    return null;
  }
  safetyNumber(peer) {
    try {
      const mySp = this.accountSp(this.d.account.id);
      const peerSp = this.d.contacts[peer] && this.d.contacts[peer].sp;
      if (!mySp || !peerSp) return '?';
      return C.safety(C.unb64(mySp), C.unb64(peerSp));
    } catch (e) { return '?'; }
  }
  async postStory(text, bg, imgBuf = null) {
    const id = crypto.randomUUID();
    const ts = Date.now();
    const s = { id, au: this.d.account.id, ts, text: String(text || '').slice(0, 300), bg: bg || 0x1b6b47, vw: {} };
    if (imgBuf) {
      this.st.writeMedia(id, imgBuf);
      s.k = 'img'; s.sz = imgBuf.length;
    }
    this.d.stories[id] = s;
    this.st.touch();
    const pl = { t: 's', id, text: s.text, bg: s.bg };
    if (imgBuf) {
      try {
        const mk = C.newKey();
        const encBuf = C.encB(mk, imgBuf);
        const lanBid = 'lan_' + C.sha256(encBuf).subarray(0, 16).toString('hex');
        this.st.writeBlob(lanBid, encBuf);
        let u = 'nx:' + lanBid;
        if (this.conn && this.conn.authed) {
          try {
            const su = await this.conn.putBlob(encBuf);
            if (su && su.startsWith('nx:')) {
              u = su;
              this.st.writeBlob(su.slice(3), encBuf);
            }
          } catch (e) {}
        }
        if (this.lanConnected() && encBuf.length <= 196608) {
          this._pushBlobToLan('*', u.slice(3), encBuf);
        }
        pl.k = 'img'; pl.u = u; pl.mk = mk; pl.sz = imgBuf.length;
      } catch (e) { /* */ }
    }
    for (const cid of Object.keys(this.d.contacts)) {
      this.post(cid, pl).catch(() => {});
    }
    return s;
  }
  async deleteStory(id) {
    delete this.d.stories[id];
    this.st.delMedia(id);
    this.st.touch();
    for (const cid of Object.keys(this.d.contacts)) {
      this.post(cid, { t: 'sx', ref: id }).catch(() => {});
    }
  }

  // ------------------------------------------------------------------ linked devices management
  async devPending() {
    if (!this.conn) return [];
    const r = await this.conn.call({ op: 'dev_pending' }, 15000);
    return (r && r.ok && Array.isArray(r.pending)) ? r.pending : [];
  }
  async devList() {
    if (!this.conn || !this.d.account) return [];
    const r = await this.conn.call({ op: 'dev_list', uid: this.d.account.id }, 15000);
    return (r && r.ok && Array.isArray(r.devices)) ? r.devices : [];
  }
  async devApprove(p) {
    if (!this.primary() || !this.conn || !p || !p.did) return false;
    const ts = Date.now();
    const sig = C.b64(C.sign(C.unb64(this.d.device.sp.priv), C.u8(certMsg(this.d.account.id, p.did, p.sp, p.dh, p.dt, ts))));
    const r = await this.conn.call({ op: 'dev_add', did: p.did, ts, sig }, 20000);
    this.devCache.delete(this.d.account.id);
    return !!(r && r.ok);
  }
  async devRemove(did) {
    if (!this.conn || !did) return false;
    const r = await this.conn.call({ op: 'dev_del', did }, 15000);
    this.devCache.delete(this.d.account.id);
    return !!(r && r.ok);
  }
}
module.exports = { Engine, certMsg, pwk, emailHash };
