'use strict';
/** Local storage of the desktop app: one JSON document, encrypted with AES-256-GCM (key supplied by the app: OS keychain via
 *  Electron safeStorage, or derived from a password), written atomically. Contains keys, ratchet state, contacts and the chat history. */
const fs = require('fs');
const path = require('path');
const C = require('./crypto');

const MAX_MSGS = 3000;
const SAVED = 'saved';
const OFFICIAL = 'official';
const TTLS = [2, 10, 30, 60, 300, 600, 1200, 1800, 2700, 3600, 43200, 86400];

class Store {
  constructor(file, key) { this.file = file; this.key = key; this.d = null; this.timer = null; this.kvCache = null; }
  exists() { return fs.existsSync(this.file); }
  load() {
    if (!fs.existsSync(this.file)) { this.d = this.blank(); return this.d; }
    const raw = fs.readFileSync(this.file);
    this.d = JSON.parse(C.gcmDec(this.key, raw, C.u8('nx-desktop-store')).toString('utf8'));
    this._ensureFields();
    return this.d;
  }
  blank() {
    const d = {
      v: 1, server: null, account: null, device: null,
      contacts: {}, groups: {}, chats: {}, secretChats: {}, stories: {}, dir: {}, people: {}, kv: {}, settings: {},
    };
    d.chats[SAVED] = { id: SAVED, msgs: [], unread: 0, ts: 0, pin: true, mute: false, arch: false, ttl: 0 };
    return d;
  }
  _ensureFields() {
    const d = this.d;
    if (!d.contacts) d.contacts = {};
    if (!d.groups) d.groups = {};
    if (!d.chats) d.chats = {};
    if (!d.secretChats) d.secretChats = {};
    if (!d.stories) d.stories = {};
    if (!d.dir) d.dir = {};
    if (!d.people) d.people = {};
    if (!d.kv) d.kv = {};
    if (!d.settings) d.settings = {};
    if (!d.chats[SAVED]) d.chats[SAVED] = { id: SAVED, msgs: [], unread: 0, ts: 0, pin: true, mute: false, arch: false, ttl: 0 };
  }
  save() {
    const blob = C.gcmEnc(this.key, Buffer.from(JSON.stringify(this.d)), C.u8('nx-desktop-store'));
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, blob, { mode: 0o600 }); fs.renameSync(tmp, this.file);
  }
  /** debounced: many messages in a row cause one write */
  touch() { if (this.timer) return; this.timer = setTimeout(() => { this.timer = null; try { this.save(); } catch (e) { /* disk full etc.: next touch retries */ } }, 400); if (this.timer.unref) this.timer.unref(); }
  flush() { if (this.timer) { clearTimeout(this.timer); this.timer = null; } this.save(); }
  wipe() {
    try { fs.unlinkSync(this.file); } catch (e) { /* */ }
    try { fs.rmSync(this.mediaDir(), { recursive: true, force: true }); } catch (e) { /* */ }
    try { fs.rmSync(this.blobDir(), { recursive: true, force: true }); } catch (e) { /* */ }
    this.d = this.blank();
  }

  // encrypted wire blobs (for offline LAN / Mesh media transfer, already encrypted with per-file AES-GCM key mk)
  blobDir() { return path.join(path.dirname(this.file), 'blobs'); }
  _bf(id) { const s = String(id || '').replace(/[^0-9a-zA-Z_-]/g, ''); return path.join(this.blobDir(), (s || 'x') + '.bin'); }
  hasBlob(id) { return fs.existsSync(this._bf(id)); }
  writeBlob(id, encBuf) { try { fs.mkdirSync(this.blobDir(), { recursive: true }); fs.writeFileSync(this._bf(id), encBuf, { mode: 0o600 }); } catch (e) {} }
  readBlob(id) { try { return fs.readFileSync(this._bf(id)); } catch (e) { return null; } }

  // media files (photos, videos, voice, documents): one encrypted file per message, bound to the message id
  mediaDir() { return path.join(path.dirname(this.file), 'media'); }
  _mf(id) { const s = /^[0-9a-zA-Z_-]{4,64}$/.test(id) ? id : C.sha256(C.u8(id)).toString('hex'); return path.join(this.mediaDir(), s + '.bin'); }
  hasMedia(id) { return fs.existsSync(this._mf(id)); }
  writeMedia(id, buf) { fs.mkdirSync(this.mediaDir(), { recursive: true }); fs.writeFileSync(this._mf(id), C.gcmEnc(this.key, buf, C.u8('nx-media|' + id)), { mode: 0o600 }); }
  readMedia(id) {
    try {
      const m = this.mediaMeta(id);
      if (!m || m.chunked) return null;
      return C.gcmDec(this.key, fs.readFileSync(this._mf(id)), C.u8('nx-media|' + id));
    } catch (e) { return null; }
  }
  mediaMeta(id) {
    try {
      const p = this._mf(id);
      if (!fs.existsSync(p)) return null;
      const st = fs.statSync(p);
      if (st.size >= 16) {
        const fd = fs.openSync(p, 'r');
        const hdr = Buffer.alloc(16);
        try { fs.readSync(fd, hdr, 0, 16, 0); } finally { fs.closeSync(fd); }
        if (hdr.subarray(0, 4).toString('latin1') === 'NXC1') {
          return { chunked: true, plainSz: Number(hdr.readBigUInt64BE(4)), chunkSz: hdr.readUInt32BE(12) };
        }
      }
      return { chunked: false, encSz: st.size };
    } catch (e) { return null; }
  }
  mediaPlainSize(id) {
    const m = this.mediaMeta(id);
    if (!m) return 0;
    if (m.chunked) return m.plainSz;
    const b = this.readMedia(id);
    return b ? b.length : 0;
  }
  writeMediaFromFile(id, srcPath) {
    const sz = fs.statSync(srcPath).size;
    fs.mkdirSync(this.mediaDir(), { recursive: true });
    if (sz <= 4 * 1024 * 1024) {
      this.writeMedia(id, fs.readFileSync(srcPath));
      return sz;
    }
    const csz = 1048576;
    const hdr = Buffer.alloc(16);
    hdr.write('NXC1', 0, 4, 'latin1');
    hdr.writeBigUInt64BE(BigInt(sz), 4);
    hdr.writeUInt32BE(csz, 12);
    const sfd = fs.openSync(srcPath, 'r');
    const dfd = fs.openSync(this._mf(id), 'w', 0o600);
    try {
      fs.writeSync(dfd, hdr, 0, 16);
      const buf = Buffer.allocUnsafe(csz);
      let off = 0, ci = 0;
      while (off < sz) {
        const want = Math.min(csz, sz - off);
        const n = fs.readSync(sfd, buf, 0, want, off);
        if (n <= 0) break;
        const enc = C.gcmEnc(this.key, buf.subarray(0, n), C.u8('nx-media|' + id + '|' + ci));
        fs.writeSync(dfd, enc, 0, enc.length);
        off += n; ci++;
      }
    } finally { fs.closeSync(sfd); fs.closeSync(dfd); }
    return sz;
  }
  readPlainMediaChunk(id, ci, reqChunkSz = 1048576) {
    const m = this.mediaMeta(id);
    if (!m) return null;
    if (!m.chunked) {
      const b = this.readMedia(id);
      if (!b) return null;
      const st = ci * reqChunkSz;
      if (st >= b.length) return Buffer.alloc(0);
      return b.subarray(st, Math.min(b.length, st + reqChunkSz));
    }
    const csz = m.chunkSz;
    const pOff = ci * csz;
    if (pOff >= m.plainSz) return Buffer.alloc(0);
    const expPlain = Math.min(csz, m.plainSz - pOff);
    const expEnc = expPlain + 28;
    const fd = fs.openSync(this._mf(id), 'r');
    try {
      const enc = Buffer.allocUnsafe(expEnc);
      const n = fs.readSync(fd, enc, 0, expEnc, 16 + ci * (csz + 28));
      if (n !== expEnc) return null;
      return C.gcmDec(this.key, enc, C.u8('nx-media|' + id + '|' + ci));
    } catch (e) { return null; } finally { fs.closeSync(fd); }
  }
  readMediaRange(id, start, endInclusive) {
    const m = this.mediaMeta(id);
    if (!m) return null;
    if (!m.chunked) {
      const b = this.readMedia(id);
      return b ? b.subarray(start, Math.min(b.length, endInclusive + 1)) : null;
    }
    const csz = m.chunkSz;
    const s = Math.max(0, start), e = Math.min(m.plainSz - 1, endInclusive);
    if (e < s) return Buffer.alloc(0);
    const c0 = Math.floor(s / csz), c1 = Math.floor(e / csz);
    const fd = fs.openSync(this._mf(id), 'r');
    const parts = [];
    try {
      for (let c = c0; c <= c1; c++) {
        const expPlain = Math.min(csz, m.plainSz - c * csz);
        const expEnc = expPlain + 28;
        const enc = Buffer.allocUnsafe(expEnc);
        const n = fs.readSync(fd, enc, 0, expEnc, 16 + c * (csz + 28));
        if (n !== expEnc) return null;
        parts.push(C.gcmDec(this.key, enc, C.u8('nx-media|' + id + '|' + c)));
      }
    } catch (err) { return null; } finally { fs.closeSync(fd); }
    const cat = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    const relStart = s - c0 * csz;
    return cat.subarray(relStart, relStart + (e - s + 1));
  }
  copyMediaToFile(id, destPath) {
    const m = this.mediaMeta(id);
    if (!m) throw new Error('gone');
    if (!m.chunked) {
      const b = this.readMedia(id);
      if (!b) throw new Error('gone');
      fs.writeFileSync(destPath, b);
      return true;
    }
    const nChunks = Math.ceil(m.plainSz / m.chunkSz);
    const out = fs.openSync(destPath, 'w');
    try {
      for (let c = 0; c < nChunks; c++) {
        const chunk = this.readPlainMediaChunk(id, c, m.chunkSz);
        if (!chunk) throw new Error('gone');
        fs.writeSync(out, chunk, 0, chunk.length);
      }
    } finally { fs.closeSync(out); }
    return true;
  }
  initMediaPart(id, plainSz, csz) {
    fs.mkdirSync(this.mediaDir(), { recursive: true });
    const part = this._mf(id) + '.part';
    const hdr = Buffer.alloc(16);
    hdr.write('NXC1', 0, 4, 'latin1');
    hdr.writeBigUInt64BE(BigInt(plainSz), 4);
    hdr.writeUInt32BE(csz, 12);
    if (!fs.existsSync(part) || fs.statSync(part).size < 16) {
      fs.writeFileSync(part, hdr, { mode: 0o600 });
    }
    return part;
  }
  writeMediaPartChunk(id, ci, plainBuf, csz) {
    const part = this._mf(id) + '.part';
    const enc = C.gcmEnc(this.key, plainBuf, C.u8('nx-media|' + id + '|' + ci));
    const fd = fs.openSync(part, 'r+');
    try { fs.writeSync(fd, enc, 0, enc.length, 16 + ci * (csz + 28)); } finally { fs.closeSync(fd); }
  }
  finishMediaPart(id) {
    const part = this._mf(id) + '.part';
    const dst = this._mf(id);
    if (fs.existsSync(dst)) fs.unlinkSync(dst);
    fs.renameSync(part, dst);
    try { fs.unlinkSync(this._mf(id) + '.map'); } catch (e) { /* */ }
  }
  delMedia(id) {
    try { fs.unlinkSync(this._mf(id)); } catch (e) { /* */ }
    try { fs.unlinkSync(this._mf(id) + '.part'); } catch (e) { /* */ }
    try { fs.unlinkSync(this._mf(id) + '.map'); } catch (e) { /* */ }
  }

  // avatars (self = 'self', peer/group = id)
  writeAvatar(id, buf) { this.writeMedia('av_' + id, buf); }
  readAvatar(id) { return this.readMedia('av_' + id); }
  hasAvatar(id) { return this.hasMedia('av_' + id); }

  // key/value area used by Sessions (strings)
  kv() { return { get: (k) => (Object.prototype.hasOwnProperty.call(this.d.kv, k) ? this.d.kv[k] : null), put: (k, v) => { this.d.kv[k] = v; this.touch(); } }; }

  // chats
  chat(id) {
    if (!this.d.chats[id]) {
      this.d.chats[id] = { id, msgs: [], unread: 0, ts: 0, pin: id === SAVED, mute: false, arch: false, ttl: 0 };
    }
    return this.d.chats[id];
  }
  static validTtl(s) { return TTLS.includes(Number(s)); }
  /** false when a message with this id exists already (every message is delivered once per device, but copies can arrive twice) */
  addMsg(chatId, m, silent) {
    const c = this.chat(chatId);
    if (c.msgs.some((x) => x.id === m.id)) return false;
    c.msgs.push(m); if (c.msgs.length > MAX_MSGS) c.msgs.splice(0, c.msgs.length - MAX_MSGS);
    c.ts = Math.max(c.ts || 0, m.ts || Date.now());
    if (!m.out && !silent && m.k !== 'sys') {
      c.unread = (c.unread || 0) + 1;
      if (c.arch && !this.d.settings.keep_arch) c.arch = false;
    }
    c.msgs.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    this.touch(); return true;
  }
  addSys(chatId, text) {
    return this.addMsg(chatId, { id: require('crypto').randomUUID(), out: false, k: 'sys', text, ts: Date.now() }, true);
  }
  findMsg(chatId, id) { const c = this.d.chats[chatId]; return c ? c.msgs.find((x) => x.id === id) : null; }
  editMsg(chatId, msgId, text, author) {
    const m = this.findMsg(chatId, msgId);
    if (!m || m.k === 'sys' || m.once) return false;
    if (author && !m.out && (m.au || chatId) !== author) return false;
    m.text = String(text || '');
    m.edited = true;
    this.touch();
    return true;
  }
  deleteMsg(chatId, msgId, author) {
    const c = this.d.chats[chatId];
    if (!c) return false;
    const idx = c.msgs.findIndex((x) => x.id === msgId);
    if (idx < 0) return false;
    const m = c.msgs[idx];
    if (author && !m.out && (m.au || chatId) !== author) return false;
    c.msgs.splice(idx, 1);
    this.delMedia(msgId);
    if (Array.isArray(c.pinMsgs)) c.pinMsgs = c.pinMsgs.filter((x) => x !== msgId);
    this.touch();
    return true;
  }
  pinnedIds(chatId) {
    const c = this.d.chats[chatId];
    return c && Array.isArray(c.pinMsgs) ? c.pinMsgs : [];
  }
  isMsgPinned(chatId, msgId) {
    return !!msgId && this.pinnedIds(chatId).includes(msgId);
  }
  setPinMsg(chatId, msgId, pin) {
    if (!msgId) return false;
    const c = this.chat(chatId);
    if (!Array.isArray(c.pinMsgs)) c.pinMsgs = [];
    if (pin) {
      if (c.pinMsgs[0] === msgId) return false;
      c.pinMsgs = [msgId, ...c.pinMsgs.filter((x) => x && x !== msgId)].slice(0, 25);
      this.touch(); return true;
    }
    const before = c.pinMsgs.length;
    c.pinMsgs = c.pinMsgs.filter((x) => x !== msgId);
    if (c.pinMsgs.length === before) return false;
    this.touch(); return true;
  }
  pinnedMessages(chatId) {
    const c = this.d.chats[chatId];
    if (!c || !Array.isArray(c.pinMsgs) || !c.pinMsgs.length) return [];
    const byId = new Map((c.msgs || []).map((m) => [m.id, m]));
    const out = [], clean = [];
    for (const id of c.pinMsgs) {
      const m = byId.get(id);
      if (m && !m.once) { out.push(m); clean.push(id); }
    }
    if (clean.length !== c.pinMsgs.length) { c.pinMsgs = clean; this.touch(); }
    return out;
  }
  pinPreview(m) {
    if (!m) return '';
    const t = String(m.text || m.fn || (m.k === 'img' ? '🖼 Фото' : m.k === 'vid' ? '🎬 Відео' : m.k === 'aud' ? '🎤 Голосове' : '📌')).replace(/\s+/g, ' ').trim();
    return t.length > 80 ? t.slice(0, 80) + '…' : t;
  }
  setReaction(chatId, msgId, uid, emoji) {
    const m = this.findMsg(chatId, msgId);
    if (!m) return false;
    if (!m.rx) m.rx = {};
    if (!emoji) delete m.rx[uid];
    else m.rx[uid] = emoji;
    this.touch();
    return true;
  }
  static isSecret(id) { return typeof id === 'string' && id.startsWith('sec_'); }
  static secFp(pubA, pubB) {
    const a = String(pubA || ''), b = String(pubB || '');
    const lo = a <= b ? a : b, hi = a <= b ? b : a;
    return C.sha256(C.u8(`nx-sec-v1|${lo}|${hi}`));
  }
  secretChat(sid) { return (this.d.secretChats && this.d.secretChats[sid]) || null; }
  putSecretChat(sid, sc) { if (!this.d.secretChats) this.d.secretChats = {}; this.d.secretChats[sid] = sc; this.touch(); }
  deleteSecretChat(sid) {
    if (this.d.secretChats) delete this.d.secretChats[sid];
    const pfx = 'secs_' + sid + '_';
    if (this.d.kv) for (const k of Object.keys(this.d.kv)) if (k.startsWith(pfx)) delete this.d.kv[k];
    const c = this.d.chats[sid];
    if (c) for (const m of c.msgs || []) this.delMedia(m.id);
    delete this.d.chats[sid];
    this.touch();
  }
  exportSafeObject() {
    const copy = JSON.parse(JSON.stringify(this.d));
    copy.secretChats = {};
    if (copy.chats) for (const k of Object.keys(copy.chats)) if (Store.isSecret(k)) delete copy.chats[k];
    if (copy.kv) for (const k of Object.keys(copy.kv)) if (k.startsWith('secs_')) delete copy.kv[k];
    return copy;
  }
  deleteChat(chatId) {
    if (Store.isSecret(chatId)) { this.deleteSecretChat(chatId); return; }
    const c = this.d.chats[chatId];
    if (c) {
      for (const m of c.msgs || []) this.delMedia(m.id);
    }
    if (chatId === SAVED) {
      this.d.chats[SAVED] = { id: SAVED, msgs: [], unread: 0, ts: 0, pin: true, mute: false, arch: false, ttl: 0 };
    } else {
      delete this.d.chats[chatId];
      delete this.d.groups[chatId];
    }
    this.touch();
  }
  purgeExpired() {
    const now = Date.now();
    let changed = false;
    for (const c of Object.values(this.d.chats)) {
      if (!c.msgs || !c.msgs.length) continue;
      const before = c.msgs.length;
      c.msgs = c.msgs.filter((m) => {
        if (m.xat && m.xat <= now) { this.delMedia(m.id); return false; }
        return true;
      });
      if (c.msgs.length !== before) {
        if (Array.isArray(c.pinMsgs)) {
          const alive = new Set(c.msgs.map((m) => m.id));
          c.pinMsgs = c.pinMsgs.filter((id) => alive.has(id));
        }
        changed = true;
      }
    }
    for (const [sid, s] of Object.entries(this.d.stories || {})) {
      if (now - (s.ts || 0) > 86400000) {
        this.delMedia(sid);
        delete this.d.stories[sid];
        changed = true;
      }
    }
    if (changed) this.touch();
    return changed;
  }
  isBlocked(id) {
    if (!id) return false;
    const b = this.d.settings && this.d.settings.blocked;
    return !!(b && b[String(id)]);
  }
  setBlocked(id, blocked) {
    if (!id) return false;
    if (!this.d.settings.blocked || typeof this.d.settings.blocked !== 'object') this.d.settings.blocked = {};
    if (blocked) this.d.settings.blocked[String(id)] = true;
    else delete this.d.settings.blocked[String(id)];
    this.touch();
    return !!blocked;
  }
  blockedList() {
    const b = this.d.settings && this.d.settings.blocked;
    return b && typeof b === 'object' ? Object.keys(b).filter((k) => b[k]) : [];
  }
}
module.exports = { Store, SAVED, OFFICIAL, TTLS };
