'use strict';
/** Electron main process: window, encrypted local store, the Engine (protocol) and the IPC bridge to the UI. */
const { app, BrowserWindow, ipcMain, Notification, safeStorage, shell, Menu, dialog, clipboard, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { Store, SAVED, OFFICIAL } = require('./core/store');
const { Engine } = require('./core/engine');
const C = require('./core/crypto');
const FileLock = require('./core/filelock');
const { qrSvgDataUrl } = require('./core/qr');

if (process.platform === 'win32') app.setAppUserModelId('app.nortix.talk');   // Windows: needed for desktop notifications

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

let win = null, store = null, engine = null, connected = false, linkState = '';
let mediaSrv = null, mediaPort = 0;
const mediaTok = crypto.randomBytes(24).toString('hex');

function mimeFromExt(fn, fallback) {
  const ext = path.extname(String(fn || '')).toLowerCase();
  if (ext === '.mp4' || ext === '.mov') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  return fallback || 'application/octet-stream';
}

function startMediaServer() {
  if (mediaSrv) return;
  mediaSrv = http.createServer((req, res) => {
    try {
      if (req.method !== 'GET' || !store) { res.writeHead(404).end(); return; }
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.searchParams.get('tok') !== mediaTok || !u.pathname.startsWith('/media/')) { res.writeHead(403).end(); return; }
      const id = decodeURIComponent(u.pathname.slice(7));
      const meta = store.mediaMeta(id);
      if (!meta) { res.writeHead(404).end(); return; }
      const total = meta.chunked ? meta.plainSz : store.mediaPlainSize(id);
      if (total <= 0) { res.writeHead(404).end(); return; }
      const head = store.readMediaRange(id, 0, Math.min(total - 1, 15));
      let mime = detectMime(head);
      if (!mime || mime === 'application/octet-stream') mime = mimeFromExt(u.searchParams.get('fn'), mime);
      const rng = req.headers.range;
      if (rng) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(rng);
        if (!m) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }).end(); return; }
        const start = m[1] ? Number(m[1]) : 0;
        const reqEnd = m[2] ? Number(m[2]) : total - 1;
        if (start >= total || reqEnd < start) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }).end(); return; }
        const end = Math.min(total - 1, reqEnd, start + 2 * 1024 * 1024 - 1);
        const body = store.readMediaRange(id, start, end);
        if (!body) { res.writeHead(500).end(); return; }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': body.length,
          'Content-Type': mime,
          'Cache-Control': 'no-store',
        });
        res.end(body);
        return;
      }
      if (!meta.chunked) {
        const b = store.readMedia(id);
        if (!b) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Length': b.length, 'Accept-Ranges': 'bytes', 'Content-Type': mime, 'Cache-Control': 'no-store' });
        res.end(b);
        return;
      }
      res.writeHead(200, { 'Content-Length': total, 'Accept-Ranges': 'bytes', 'Content-Type': mime, 'Cache-Control': 'no-store' });
      const nChunks = Math.ceil(total / meta.chunkSz);
      for (let c = 0; c < nChunks; c++) {
        if (res.destroyed) break;
        const ch = store.readPlainMediaChunk(id, c, meta.chunkSz);
        if (!ch) break;
        res.write(ch);
      }
      res.end();
    } catch (e) { try { res.writeHead(500).end(); } catch (_) {} }
  });
  mediaSrv.listen(0, '127.0.0.1', () => {
    const a = mediaSrv.address();
    mediaPort = a && typeof a === 'object' ? a.port : 0;
  });
}

// ---------- server settings: bundled config.json, optionally overridden by <userData>/server.json ----------
function serverConfig() {
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  try { return { ...base, ...JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'server.json'), 'utf8')) }; } catch (e) { return base; }
}

// ---------- the key of the local database: OS keychain (safeStorage) when available, otherwise a 0600 file ----------
function storeKey() {
  const f = path.join(app.getPath('userData'), 'store.key');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (fs.existsSync(f)) {
    const raw = fs.readFileSync(f);
    if (raw[0] === 0x4b /* 'K' = keychain */) return Buffer.from(safeStorage.decryptString(raw.subarray(1)), 'base64');
    return raw.subarray(1);
  }
  const key = crypto.randomBytes(32);
  if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(f, Buffer.concat([Buffer.from('K'), safeStorage.encryptString(key.toString('base64'))]), { mode: 0o600 });
  else fs.writeFileSync(f, Buffer.concat([Buffer.from('F'), key]), { mode: 0o600 });
  return key;
}

function send(channel, payload) { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); }

function lang() {
  const s = (store && store.d && store.d.settings && store.d.settings.lang) || '';
  if (s && s !== 'sys') return s;
  return 'uk';
}

function nameOf(id) {
  const d = store.d;
  if (id === SAVED) return lang() === 'en' ? 'Saved messages' : 'Нотатка для себе';
  if (id === OFFICIAL) return 'Nortix Talk';
  if (Store.isSecret(id)) {
    const sc = store.secretChat(id);
    return '🔒 ' + nameOf((sc && sc.peer) || id.slice(0, 8));
  }
  if (d.groups[id]) return d.groups[id].customName || d.groups[id].name || d.groups[id].n || 'Group';
  const c = d.contacts[id];
  if (c && (c.customName || c.name)) return c.customName || c.name;
  return id.slice(0, 8);
}

function isVerified(id) {
  if (id === SAVED || id === OFFICIAL) return true;
  if (Store.isSecret(id)) {
    const sc = store.secretChat(id);
    return !!(sc && isVerified(sc.peer));
  }
  const g = store.d.groups[id];
  return !!(g && g.ver);
}

function isHiddenMarkerText(t){ const x=String(t||''); return x.startsWith('\u0001VOTE')||x.startsWith('\u0001POLLEND'); }
function pollPreviewText(t){ try{ const j=JSON.parse(String(t||'').replace(/^\u0001POLL/,'').split('\n')[0]); return '\ud83d\udcca '+(j.q||'Poll'); }catch(e){ return '\ud83d\udcca Poll'; } }
function lastPreview(c) {
  if (!c || !c.msgs || !c.msgs.length) return '';
  const last = c.msgs[c.msgs.length - 1];
  if (!last) return '';
  if (isHiddenMarkerText(last.text)) return '';
  if (String(last.text || '').startsWith('\u0001POLL')) return pollPreviewText(last.text).slice(0, 80);
  if (last.k === 'sys') {
    if ((last.text || '').startsWith('sec_')) return '🔒';
    if ((last.text || '').startsWith('vcall:')) return '📹 ' + (lang() === 'en' ? 'Video call' : 'Відеодзвінок');
    if ((last.text || '').startsWith('call:')) return '📞 ' + (lang() === 'en' ? 'Call' : 'Дзвінок');
    if ((last.text || '').startsWith('pin:')) return '📌 ' + last.text.slice(4);
    if (last.text === 'missed') return '📵 ' + (lang() === 'en' ? 'Missed call' : 'Пропущений дзвінок');
    if (last.text === 'noans') return '📞 ' + (lang() === 'en' ? 'Cancelled call' : 'Скасований дзвінок');
    return '⏱ ' + (last.text || '');
  }
  if (last.once) return '🔥 ' + (lang() === 'en' ? 'View once' : 'Переглянути один раз');
  let body = last.text || '';
  if (last.k === 'img') body = '🖼 ' + (body || (lang() === 'en' ? 'Photo' : 'Фото'));
  else if (last.k === 'vid') body = '📹 ' + (body || (lang() === 'en' ? 'Video' : 'Відео'));
  else if (last.k === 'aud') body = '🎤 ' + (body || (lang() === 'en' ? 'Voice message' : 'Голосове повідомлення'));
  else if (last.k === 'file') body = (last.pw ? '🔒 ' : '📎 ') + (last.fn || (lang() === 'en' ? 'File' : 'Файл'));
  return (last.out ? '✓ ' : '') + body.slice(0, 80);
}

function snapshot() {
  const d = store.d; const e = engine;
  const screen = d.account ? 'main' : 'login';
  // Ensure saved chat is always present
  store.chat(SAVED);
  // Ensure any group or secret chat also has a chat entry
  for (const gid of Object.keys(d.groups || {})) store.chat(gid);
  for (const sid of Object.keys(d.secretChats || {})) store.chat(sid);

  const allChats = Object.values(d.chats).filter((c) => c.id === SAVED || c.msgs.length > 0 || d.groups[c.id] || (d.secretChats && d.secretChats[c.id]) || c.opened);
  allChats.sort((a, b) => {
    const ap = a.pin ? 1 : 0, bp = b.pin ? 1 : 0;
    if (ap !== bp) return bp - ap;
    if (a.id === SAVED && !a.ts) return -1;
    if (b.id === SAVED && !b.ts) return 1;
    return (b.ts || 0) - (a.ts || 0);
  });

  const now = Date.now();
  const isPeerOnline = (peerId) => {
    const ct = d.contacts && d.contacts[peerId];
    return !!(ct && ct.seen && ct.seenEx && (now - ct.seen) < 120000);
  };
  const chats = allChats.map((c) => {
    const g = d.groups[c.id];
    const sec = Store.isSecret(c.id);
    const sc = sec && d.secretChats ? d.secretChats[c.id] : null;
    const avId = sc ? sc.peer : c.id;
    const isDirect = !g && c.id !== SAVED && c.id !== OFFICIAL;
    const lastMsg = c.msgs && c.msgs.length ? c.msgs[c.msgs.length - 1] : null;
    let receipt = '';
    if (lastMsg && lastMsg.out && !lastMsg.sys) {
      if (c.id === SAVED || c.id === OFFICIAL || !!g) receipt = '✓';
      else if (lastMsg.up === 1) receipt = '⏳';
      else if (lastMsg.up === 2) receipt = '✗';
      else receipt = lastMsg.st === 1 ? '✓✓' : '✓';
    }
    return {
      id: c.id,
      name: nameOf(c.id),
      saved: c.id === SAVED,
      official: c.id === OFFICIAL,
      secret: sec,
      secState: sc ? (sc.state || '') : '',
      secPeer: sc ? (sc.peer || '') : '',
      group: !!g,
      channel: !!(g && g.type === 'c'),
      verified: isVerified(c.id),
      pin: !!c.pin,
      mute: !!c.mute,
      arch: !!c.arch,
      ttl: c.ttl || 0,
      last: lastPreview(c),
      receipt,
      ts: c.ts || 0,
      unread: c.unread || 0,
      online: isDirect && isPeerOnline(avId) && !store.isBlocked(avId),
      blocked: isDirect && store.isBlocked(avId),
      hasAvatar: store.hasAvatar(avId),
    };
  });

  const contacts = Object.values(d.contacts || {}).map((c) => ({
    id: c.id,
    sp: c.sp || '',
    name: c.customName || c.name || c.id.slice(0, 8),
    bio: c.bio || '',
    paired: !!c.paired,
    seen: c.seen || 0,
    seenEx: !!c.seenEx,
    online: isPeerOnline(c.id) && !store.isBlocked(c.id),
    blocked: store.isBlocked(c.id),
    hasAvatar: store.hasAvatar(c.id),
  })).sort((a, b) => a.name.localeCompare(b.name));

  const stories = Object.values(d.stories || {}).sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const myLink = e && d.account ? e.myLink('mnm2') : '';
  const outboxCount = (d.settings && Array.isArray(d.settings.outbox)) ? d.settings.outbox.length : 0;

  return {
    screen,
    version: app.getVersion(),
    blockedIds: store.blockedList(),
    linked: !!(e && e.linked()),
    primary: !!(e && e.primary()),
    account: d.account ? {
      id: d.account.id,
      name: d.account.name || '',
      email: d.account.email || '',
      sp: e ? (e.accountSp(d.account.id) || '') : '',
      bio: (d.settings && d.settings.bio) || '',
      verified: isVerified(d.account.id),
      hasAvatar: store.hasAvatar('self'),
    } : null,
    device: d.device ? d.device.name : '',
    deviceId: d.device ? d.device.did : '',
    connected: !!(connected || (e && e.lanConnected())),
    serverConnected: !!(e && e.serverConnected()),
    lanConnected: !!(e && e.lanConnected()),
    lanPeers: e ? Array.from(e.lanPeers || []) : [],
    linkState,
    outboxCount,
    myLink,
    mySessId: e ? e.getMySessId() : '',
    alerts: e ? e.getAlerts() : [],
    chats,
    contacts,
    stories,
    settings: d.settings || {},
  };
}
function pushState() { send('state', snapshot()); }

/** the name the phone shows in "Linked devices": set automatically, the user is never asked for it */
function autoDeviceName() {
  const os = require('os');
  const host = String(os.hostname() || '').replace(/\.local(domain)?$/i, '').trim();
  return ('Nortix Talk+ · ' + (host || 'Linux')).slice(0, 80);
}

function setup() {
  store = new Store(path.join(app.getPath('userData'), 'nortix.db'), storeKey()); store.load();
  engine = new Engine(store, serverConfig(), autoDeviceName());
  engine.on('chat', (chat, m) => {
    pushState(); if (chat) send('chat-changed', chat);
    const notifOn = store.d.settings.notif !== false;
    const chatObj = chat ? store.d.chats[chat] : null;
    const muted = chatObj && chatObj.mute;
    const archSilent = chatObj && chatObj.arch && store.d.settings.keep_arch !== false;
    if (m && !m.out && notifOn && !muted && !archSilent && Notification.isSupported() && !(win && win.isFocused()) && !isHiddenMarkerText(m.text)) {
      const body = String(m.text || '').startsWith('\u0001POLL') ? pollPreviewText(m.text) : (m.text || '•••');
      const n = new Notification({ title: nameOf(chat), body: body.slice(0, 120), silent: false });
      n.on('click', () => { if (win) { win.show(); win.focus(); send('open-chat', chat); } }); n.show();
    }
  });
  engine.on('connection', (up) => { connected = up; pushState(); if (up) engine.flushOutbox().catch(() => {}); });
  engine.on('link_waiting', () => { linkState = 'waiting'; pushState(); });
  engine.on('link_failed', (why) => { linkState = 'failed:' + why; pushState(); });
  engine.on('linked', () => { linkState = ''; pushState(); });
  engine.on('boot', () => pushState());
  engine.on('dev_req', () => pushState());
  engine.on('dev_added', () => pushState());
  engine.on('alerts', () => pushState());
  engine.on('signed_out', () => signOutLocal());
  engine.on('pin_failed', () => send('error', 'The server certificate does not match the pinned key. The connection was refused.'));
  engine.on('call:signal', (data) => send('call:signal', data));
  if (store.d.account) engine.start();
}

function signOutLocal() {
  try { engine.stop(); } catch (e) { /* */ }
  store.wipe(); engine = null; connected = false; linkState = '';
  setup(); pushState();
}

function detectMime(b) {
  if (!b || b.length < 4) return null;
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE') return 'audio/wav';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  if (b.subarray(0, 4).toString('latin1') === 'OggS') return 'audio/ogg';
  if ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (b.length > 12 && b.subarray(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
  return 'application/octet-stream';
}

const wrap = (fn) => async (_e, ...a) => { try { return { ok: true, data: await fn(...a) }; } catch (err) { return { ok: false, error: err.code || err.message || 'error' }; } };

function ipc() {
  ipcMain.handle('state', wrap(() => snapshot()));
  // sign-in, one call per screen: e-mail -> password -> first code -> account -> final code -> main
  ipcMain.handle('login:email', wrap((email) => engine.loginInfo(String(email || ''))));
  ipcMain.handle('login:recovery', wrap((email, phrase) => engine.recoveryLogin(String(email || ''), String(phrase || ''))));
  ipcMain.handle('login:recoveryCode', wrap((code) => engine.recoveryCode(String(code || ''))));
  ipcMain.handle('login:newInit', wrap((email, name) => engine.newAccountInit(String(email || ''), String(name || ''))));
  ipcMain.handle('login:newSend', wrap(() => engine.newAccountSend()));
  ipcMain.handle('login:newCode', wrap(async (code) => { const r = await engine.newAccountCode2(String(code || '')); pushState(); return r; }));
  ipcMain.handle('recovery:create', wrap(() => engine.createRecovery()));
  ipcMain.handle('login:password', wrap((email, pw) => {
    if (typeof email !== 'string' || typeof pw !== 'string') throw new Error('bad');
    return engine.loginPassword(email, pw);
  }));
  ipcMain.handle('login:code1', wrap((code) => engine.loginCode1(String(code))));
  ipcMain.handle('login:choose', wrap((mode, name) => engine.loginChoose(String(mode), typeof name === 'string' ? name : '')));
  ipcMain.handle('login:code2', wrap(async (code) => { const r = await engine.loginCode2(String(code)); pushState(); return r; }));
  ipcMain.handle('login:cancel', wrap(() => engine.loginCancel()));

  // chat
  function assertCanSend(id) {
    if (id === SAVED || store.d.groups[id]) return;
    if (Store.isSecret(id)) {
      const sc = store.secretChat(id);
      if (!sc || sc.state !== 'open') throw new Error('closed');
      return;
    }
    const c = store.d.contacts[id];
    if (!c || (!c.dh && !engine.hasDeviceKey(id))) throw new Error('nokey');
  }

  ipcMain.handle('chat:get', wrap((id) => {
    store.purgeExpired();
    const sid = String(id);
    const c = store.chat(sid);
    c.opened = true;
    const sec = Store.isSecret(sid);
    const sc = sec ? store.secretChat(sid) : null;
    const ackIds = [];
    for (const m of c.msgs || []) {
      if (!m.out && m.k !== 'sys' && !m.rd) {
        m.rd = 1;
        if (sec && m.tl > 0 && !m.xat && !m.once) m.xat = Date.now() + m.tl * 1000;
        if (sid !== SAVED && !store.d.groups[sid] && sid !== OFFICIAL) ackIds.push(m.id);
      }
    }
    if (c.unread) c.unread = 0;
    if (c.unread === 0 || ackIds.length) store.touch();
    for (const mid of ackIds) engine.sendOp(sid, 'a', mid).catch(() => {});
    if (ackIds.length) pushState();
    const g = store.d.groups[sid];
    const targetPeer = sec && sc ? sc.peer : sid;
    const ct = store.d.contacts[targetPeer];
    const me = store.d.account ? store.d.account.id : '';
    const pct = {};
    if (engine && engine.xferPct) for (const [k, v] of engine.xferPct.entries()) pct[k] = v;
    return {
      id: sid,
      name: nameOf(sid),
      saved: sid === SAVED,
      official: sid === OFFICIAL,
      secret: sec,
      secState: sc ? (sc.state || '') : '',
      secPeer: sc ? (sc.peer || '') : '',
      secFp: sc ? (sc.fp || '') : '',
      pct,
      group: !!g,
      channel: !!(g && g.type === 'c'),
      owner: !!(g && g.owner === me),
      admin: !!(g && (g.owner === me || (Array.isArray(g.admins) && g.admins.includes(me)))),
      verified: isVerified(sid),
      pin: !!c.pin,
      mute: !!c.mute,
      arch: !!c.arch,
      ttl: c.ttl || 0,
      desc: g ? (g.desc || '') : '',
      pub: !!(g && g.pub),
      members: g ? (g.members || []).map((mid) => ({
        id: mid,
        name: mid === me ? (store.d.account.name || 'Me') : nameOf(mid),
        owner: mid === g.owner,
        admin: Array.isArray(g.admins) && g.admins.includes(mid),
      })) : [],
      banned: g ? (g.ban || []).map((bid) => ({ id: bid, name: nameOf(bid) })) : [],
      bio: ct ? (ct.bio || '') : '',
      seen: ct ? (ct.seen || 0) : 0,
      seenEx: ct ? !!ct.seenEx : false,
      online: !g && sid !== SAVED && sid !== OFFICIAL && !!(ct && ct.seen && ct.seenEx && (Date.now() - ct.seen) < 120000) && !store.isBlocked(targetPeer),
      blocked: !g && sid !== SAVED && sid !== OFFICIAL && store.isBlocked(targetPeer),
      hasAvatar: store.hasAvatar(targetPeer),
      pinnedIds: store.pinnedIds(sid),
      pinnedMsgs: store.pinnedMessages(sid),
      msgs: c.msgs.slice(-300),
    };
  }));

  ipcMain.handle('chat:search', wrap((query) => {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const hits = [];
    for (const c of Object.values(store.d.chats || {})) {
      const msgs = c.msgs || [];
      for (let i = msgs.length - 1; i >= Math.max(0, msgs.length - 400); i--) {
        const m = msgs[i];
        if (!m || m.sys) continue;
        const hay = `${m.text || ''} ${m.fn || ''}`.toLowerCase();
        if (hay.includes(q)) {
          hits.push({
            chatId: c.id,
            chatName: nameOf(c.id),
            msgId: m.id,
            text: (m.text || m.fn || '').slice(0, 100),
            ts: m.ts || 0,
          });
          break;
        }
      }
    }
    hits.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return hits;
  }));

  ipcMain.handle('chat:send', wrap(async (id, text, opts = {}) => {
    if (typeof id !== 'string' || typeof text !== 'string' || !text.trim()) throw new Error('empty');
    assertCanSend(id);
    const reply = typeof opts.reply === 'string' ? opts.reply.slice(0, 120) : '';
    const rid = typeof opts.rid === 'string' ? opts.rid.slice(0, 64) : '';
    const ttl = typeof opts.ttl === 'number' ? opts.ttl : -1;
    const once = !!opts.once;
    if (once) {
      await engine.sendText(id, text.slice(0, 700), reply, rid, ttl, true);
      pushState();
      return true;
    }
    const parts = []; for (let i = 0; i < text.length; i += 4000) parts.push(text.slice(i, i + 4000));
    let first = true;
    for (const p of parts) {
      await engine.sendText(id, p, first ? reply : '', first ? rid : '', ttl, false);
      first = false;
    }
    pushState();
    return true;
  }));

  ipcMain.handle('chat:attach', wrap(async (id, kindFilter = 'any', caption = '', once = false) => {
    if (typeof id !== 'string') throw new Error('bad');
    assertCanSend(id);
    const filters = [];
    const props = ['openFile'];
    if (kindFilter === 'img') {
      filters.push({ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] });
      if (!once) props.push('multiSelections');
    } else if (kindFilter === 'vid') {
      filters.push({ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv'] });
    }
    const r = await dialog.showOpenDialog(win, { properties: props, filters });
    if (r.canceled || !r.filePaths.length) return false;
    const files = r.filePaths.slice(0, 10);
    const imgExts = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
    const allImgs = files.length >= 2 && files.every((fp) => imgExts.includes(path.extname(fp).toLowerCase()));
    const alb = (allImgs && !once) ? ('alb_' + crypto.randomBytes(6).toString('hex')) : '';
    for (let i = 0; i < files.length; i++) {
      const fp = files[i];
      if (fs.statSync(fp).size > 5 * 1024 * 1024 * 1024) throw new Error('toobig');
      const ext = path.extname(fp).toLowerCase();
      let kind = 'file';
      if (imgExts.includes(ext)) kind = 'img';
      else if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) kind = 'vid';
      else if (['.mp3', '.wav', '.ogg', '.m4a', '.opus'].includes(ext)) kind = 'aud';
      await engine.sendMediaFile(id, kind, fp, path.basename(fp), i === 0 ? String(caption || '') : '', 0, !!once, alb);
    }
    pushState();
    return true;
  }));

  ipcMain.handle('chat:pickAnyFiles', wrap(async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
    });
    if (r.canceled || !r.filePaths.length) return [];
    const out = [];
    for (const fp of r.filePaths.slice(0, 10)) {
      const st = fs.statSync(fp);
      if (!st.isFile() || st.size <= 0 || st.size > 5 * 1024 * 1024 * 1024) continue;
      out.push({ path: fp, name: path.basename(fp), size: st.size });
    }
    return out;
  }));

  ipcMain.handle('chat:sendPickedFiles', wrap(async (id, files = [], caption = '', password = '') => {
    if (typeof id !== 'string' || !Array.isArray(files) || !files.length) throw new Error('bad');
    assertCanSend(id);
    const pw = String(password || '');
    const os = require('os');
    for (let i = 0; i < files.slice(0, 10).length; i++) {
      const it = files[i] || {};
      const fp = String(it.path || '');
      if (!fp || !fs.existsSync(fp)) continue;
      const st = fs.statSync(fp);
      if (st.size <= 0 || st.size > 5 * 1024 * 1024 * 1024) throw new Error('toobig');
      const fn = String(it.name || path.basename(fp)).slice(0, 80);
      if (pw.length > 0) {
        const tmpLocked = path.join(os.tmpdir(), `nxlock_${process.pid}_${Date.now()}_${i}.nxlock`);
        try {
          FileLock.encryptFile(fp, tmpLocked, pw);
          await engine.sendMediaFile(id, 'file', tmpLocked, fn, i === 0 ? String(caption || '') : '', 0, false, '', true);
        } finally {
          try { if (fs.existsSync(tmpLocked)) fs.unlinkSync(tmpLocked); } catch (e) {}
        }
      } else {
        await engine.sendMediaFile(id, 'file', fp, fn, i === 0 ? String(caption || '') : '', 0, false, '', false);
      }
    }
    pushState();
    return true;
  }));

  ipcMain.handle('chat:pickImages', wrap(async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
    });
    if (r.canceled || !r.filePaths.length) return [];
    const out = [];
    for (const fp of r.filePaths.slice(0, 10)) {
      const st = fs.statSync(fp);
      if (st.size > 35 * 1024 * 1024) continue;
      const buf = fs.readFileSync(fp);
      const mime = detectMime(buf) || mimeFromExt(fp, 'image/jpeg');
      out.push({ name: path.basename(fp), dataUrl: `data:${mime};base64,${buf.toString('base64')}` });
    }
    return out;
  }));

  ipcMain.handle('chat:sendDataImages', wrap(async (id, items = [], caption = '', once = false) => {
    if (typeof id !== 'string' || !Array.isArray(items) || !items.length) throw new Error('bad');
    assertCanSend(id);
    const list = items.slice(0, 10);
    const alb = (list.length >= 2 && !once) ? ('alb_' + crypto.randomBytes(6).toString('hex')) : '';
    for (let i = 0; i < list.length; i++) {
      const it = list[i] || {};
      const m = /^data:([^;]+);base64,(.+)$/.exec(String(it.dataUrl || ''));
      if (!m) continue;
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length || buf.length > 50 * 1024 * 1024) continue;
      const fn = String(it.name || `photo_${i + 1}.png`).slice(0, 80);
      await engine.sendMedia(id, 'img', buf, fn, i === 0 ? String(caption || '') : '', 0, !!once, alb);
    }
    pushState();
    return true;
  }));

  ipcMain.handle('chat:sendGif', wrap(async (id, file, caption = '') => {
    if (typeof id !== 'string' || typeof file !== 'string') throw new Error('bad');
    assertCanSend(id);
    const safe = String(file).replace(/[^a-z0-9._-]/gi, '');
    const fp = path.join(__dirname, 'renderer', 'gifs', safe);
    const buf = fs.readFileSync(fp);
    await engine.sendMedia(id, 'img', buf, safe, String(caption || ''), 0, false, '');
    pushState();
    return true;
  }));

  ipcMain.handle('chat:sendVoice', wrap(async (id, b64Data, durSec = 1, mime = 'audio/webm') => {
    if (typeof id !== 'string' || typeof b64Data !== 'string') throw new Error('bad');
    assertCanSend(id);
    const buf = Buffer.from(b64Data, 'base64');
    if (!buf.length || buf.length > 16 * 1024 * 1024) throw new Error('bad');
    const ext = mime.includes('wav') ? '.wav' : '.webm';
    await engine.sendMedia(id, 'aud', buf, 'voice' + ext, '', Math.max(1, Math.round(Number(durSec) || 1)), false);
    pushState();
    return true;
  }));

  ipcMain.handle('chat:op', wrap(async (id, op, msgId, val) => {
    const c = store.chat(String(id));
    if (op === 'pin') { c.pin = !c.pin; store.touch(); pushState(); return c.pin; }
    if (op === 'mute') { c.mute = !c.mute; store.touch(); pushState(); return c.mute; }
    if (op === 'arch') { c.arch = !c.arch; store.touch(); pushState(); return c.arch; }
    if (op === 'ttl') { await engine.setChatTtl(id, Number(val) || 0); pushState(); return c.ttl; }
    if (op === 'delete-chat') { store.deleteChat(id); pushState(); return true; }
    if (op === 'rename') {
      const nm = String(val || '').trim().slice(0, 60);
      if (nm) {
        if (store.d.groups[id]) store.d.groups[id].customName = nm;
        else if (store.d.contacts[id]) store.d.contacts[id].customName = nm;
        store.touch(); pushState();
      }
      return true;
    }
    if (op === 'edit-msg') {
      const txt = String(val || '').trim();
      if (!txt) return false;
      if (store.editMsg(id, msgId, txt, null)) {
        await engine.sendOp(id, 'e', msgId, txt, null);
        pushState(); send('chat-changed', id);
      }
      return true;
    }
    if (op === 'del-msg-me') {
      if (store.deleteMsg(id, msgId, null)) { pushState(); send('chat-changed', id); }
      return true;
    }
    if (op === 'del-msg-all') {
      if (store.deleteMsg(id, msgId, null)) {
        await engine.sendOp(id, 'x', msgId, null, null);
        pushState(); send('chat-changed', id);
      }
      return true;
    }
    if (op === 'react') {
      const myId = (store.d.account && store.d.account.id) || 'me';
      const m = store.findMsg(id, msgId);
      if (!m) return false;
      const curEm = (m.rx && m.rx[myId]) || '';
      const nextEm = curEm === val ? '' : String(val || '').slice(0, 16);
      store.setReaction(id, msgId, myId, nextEm);
      if (nextEm) {
        const rec = String(store.d.settings.rx_recent || '').split('|').filter((x) => x && x !== nextEm);
        rec.unshift(nextEm);
        store.d.settings.rx_recent = rec.slice(0, 24).join('|');
      }
      await engine.sendOp(id, 'r', msgId, null, nextEm);
      pushState(); send('chat-changed', id);
      return true;
    }
    if (op === 'pin-msg') {
      const opts = (val && typeof val === 'object') ? val : { pin: val !== false, both: true };
      const pin = opts.pin !== false;
      const forBoth = opts.both !== false;
      const msgObj = store.findMsg(id, msgId);
      if (store.setPinMsg(id, msgId, pin)) {
        if (pin) store.addSys(id, 'pin:' + store.pinPreview(msgObj));
        await engine.sendPin(id, msgId, pin, forBoth);
        pushState(); send('chat-changed', id);
      }
      return true;
    }
    if (op === 'open-once') {
      const m = store.findMsg(id, msgId);
      if (!m || !m.once) return null;
      const res = { text: m.onceText || m.text || '', k: m.k || '' };
      if (m.k === 'img') {
        const b = store.readMedia(m.id);
        if (b) res.img = 'data:' + (detectMime(b) || 'image/jpeg') + ';base64,' + b.toString('base64');
      }
      m.onceOpened = true;
      m.text = '';
      delete m.onceText;
      store.delMedia(m.id);
      store.touch();
      if (!m.out && id !== SAVED) engine.sendOp(id, 'b', msgId).catch(() => {});
      pushState(); send('chat-changed', id);
      return res;
    }
    return false;
  }));

  ipcMain.handle('chat:safety', wrap((id) => ({
    safety: engine.safetyNumber(String(id)),
    myId: (store.d.account && store.d.account.id) || '',
    myName: (store.d.account && store.d.account.name) || '',
    peerId: String(id),
    peerName: nameOf(String(id)),
  })));
  ipcMain.handle('chat:startSecret', wrap(async (peer) => {
    const sid = await engine.startSecretChat(String(peer));
    pushState();
    return sid;
  }));
  ipcMain.handle('chat:endSecret', wrap(async (sid) => {
    await engine.endSecretChat(String(sid));
    pushState();
    return true;
  }));
  ipcMain.handle('chat:setProtect', wrap((on) => {
    if (win) try { win.setContentProtection(!!on); } catch (e) {}
    return true;
  }));

  // media
  ipcMain.handle('media:get', wrap((id) => {
    const m = store.mediaMeta(String(id));
    if (!m || m.chunked) return null;
    const b = store.readMedia(String(id)); if (!b || b.length > 8 * 1024 * 1024) return null;
    const mime = detectMime(b);
    return mime ? { mime, b64: b.toString('base64') } : null;
  }));
  ipcMain.handle('media:url', wrap((id, fn = '') => {
    if (!mediaPort || !store.hasMedia(String(id))) return null;
    return `http://127.0.0.1:${mediaPort}/media/${encodeURIComponent(String(id))}?tok=${mediaTok}&fn=${encodeURIComponent(String(fn || ''))}`;
  }));
  ipcMain.handle('media:save', wrap(async (chatId, msgId, password = '') => {
    const m = store.findMsg(String(chatId), String(msgId));
    if (!m || !store.hasMedia(String(msgId))) throw new Error('gone');
    const hdr = store.readMediaRange(String(msgId), 0, 7);
    const locked = !!(m.pw === 1 || (hdr && FileLock.isLockedBuf(Buffer.concat([hdr, Buffer.alloc(28)]))));
    const p2n = (n) => String(n).padStart(2, '0');
    const dNow = new Date();
    const stamp = `${dNow.getFullYear()}-${p2n(dNow.getMonth() + 1)}-${p2n(dNow.getDate())}_${p2n(dNow.getHours())}-${p2n(dNow.getMinutes())}-${p2n(dNow.getSeconds())}`;
    let ext = (path.extname(String(m.fn || '')).toLowerCase().match(/\.[a-z0-9]{1,6}$/) || [''])[0].replace('.', '');
    if (!ext) ext = m.k === 'img' ? 'jpg' : m.k === 'vid' ? 'mp4' : m.k === 'aud' ? 'm4a' : 'bin';
    const prefix = m.k === 'img' ? 'photo' : m.k === 'vid' ? 'video' : m.k === 'aud' ? 'voice' : 'file';
    const defName = `${prefix}_${stamp}.${ext}`;
    if (locked) {
      const pw = String(password || '');
      if (!pw.length) return { needPassword: true, fn: defName };
      const os = require('os');
      const tmpEnc = path.join(os.tmpdir(), `nxenc_in_${process.pid}_${Date.now()}.nxlock`);
      const tmpDec = path.join(os.tmpdir(), `nxenc_dec_${process.pid}_${Date.now()}.bin`);
      try {
        store.copyMediaToFile(String(msgId), tmpEnc);
        FileLock.decryptFile(tmpEnc, tmpDec, pw);
        const r = await dialog.showSaveDialog(win, { defaultPath: defName });
        if (r.canceled || !r.filePath) return { canceled: true };
        fs.copyFileSync(tmpDec, r.filePath);
        return { saved: true };
      } finally {
        try { if (fs.existsSync(tmpEnc)) fs.unlinkSync(tmpEnc); } catch (e) {}
        try { if (fs.existsSync(tmpDec)) fs.unlinkSync(tmpDec); } catch (e) {}
      }
    }
    const r = await dialog.showSaveDialog(win, { defaultPath: defName });
    if (r.canceled || !r.filePath) return { canceled: true };
    store.copyMediaToFile(String(msgId), r.filePath);
    return { saved: true };
  }));

  // contacts, links, QR, directories
  ipcMain.handle('contact:find', wrap(async (email) => {
    const c = await engine.lookupEmail(String(email)); if (!c) return null;
    const ch = store.chat(c.id); ch.opened = true; store.touch(); pushState();
    return { id: c.id, name: c.name || c.id.slice(0, 8) };
  }));
  ipcMain.handle('contact:delete', wrap((id) => {
    delete store.d.contacts[id];
    store.deleteChat(id);
    pushState();
    return true;
  }));
  ipcMain.handle('contact:block', wrap((id, blocked) => {
    store.setBlocked(String(id), !!blocked);
    pushState();
    send('chat-changed', String(id));
    return !!blocked;
  }));
  ipcMain.handle('people:search', wrap(async (q) => {
    const d = await engine.peopleRefresh();
    const s = String(q || '').trim().toLowerCase().replace(/\s+/g, '');
    if (s.length < 6) return [];
    const me = (store.d.account && store.d.account.id) || '';
    return Object.values(d).filter((e) => e && e.id && e.id !== me && e.id.toLowerCase().startsWith(s)).slice(0, 20);
  }));
  ipcMain.handle('people:write', wrap((e) => {
    if (!e || !e.id || !e.sp || !e.dh) throw new Error('bad');
    engine._learn({ fid: e.id, fsp: e.sp, fdh: e.dh, fdt: e.dt || 0, fn: e.n || '', fb: e.bio || '' });
    if (store.d.contacts[e.id]) store.d.contacts[e.id].paired = true;
    const ch = store.chat(e.id); ch.opened = true; store.touch(); pushState();
    return e.id;
  }));
  ipcMain.handle('link:handle', wrap(async (raw) => {
    const res = await engine.handleLink(String(raw || ''));
    if (res && res.id) { const ch = store.chat(res.id); ch.opened = true; }
    pushState();
    return res;
  }));
  ipcMain.handle('qr:make', wrap((text) => qrSvgDataUrl(String(text || ''))));
  ipcMain.handle('clipboard:copy', wrap((text) => { clipboard.writeText(String(text || '')); return true; }));

  // groups & channels
  ipcMain.handle('group:create', wrap(async (opts) => {
    const gid = await engine.createGroup(opts.name, !!opts.channel, !!opts.pub, Array.isArray(opts.members) ? opts.members : []);
    store.chat(gid).opened = true;
    pushState();
    return gid;
  }));
  ipcMain.handle('group:manage', wrap(async (gid, action, payload = {}) => {
    const g = store.d.groups[gid]; if (!g) throw new Error('notfound');
    const me = store.d.account.id;
    const isOwner = g.owner === me;
    if (action === 'edit') {
      if (payload.name) g.name = String(payload.name).trim().slice(0, 40);
      if (typeof payload.desc === 'string') g.desc = payload.desc.trim().slice(0, 200);
      store.touch();
      if (isOwner) { engine.sendInvite(gid).catch(() => {}); if (g.pub) engine.publishDir(gid, false).catch(() => {}); }
      pushState(); send('chat-changed', gid);
      return true;
    }
    if (action === 'toggle-pub' && isOwner) {
      g.pub = !g.pub;
      if (!g.pub && !g.tok) g.tok = C.b64(C.rnd(12));
      store.touch();
      engine.publishDir(gid, !g.pub).catch(() => {});
      engine.sendInvite(gid).catch(() => {});
      pushState();
      return g.pub;
    }
    if (action === 'reset-link' && isOwner) {
      g.tok = C.b64(C.rnd(12)); store.touch(); pushState(); return g.tok;
    }
    if (action === 'link') {
      const l = engine.groupLink(gid);
      return { link: l, qr: qrSvgDataUrl(l) };
    }
    if (action === 'add-members' && isOwner) {
      const add = Array.isArray(payload.ids) ? payload.ids : [];
      for (const id of add) {
        if (!g.members.includes(id) && (g.type === 'c' || g.members.length < 7)) g.members.push(id);
      }
      store.touch();
      engine.sendInvite(gid, g.type === 'c' ? add : null).catch(() => {});
      pushState();
      return true;
    }
    if (action === 'toggle-admin' && isOwner) {
      const uid = payload.id;
      if (!Array.isArray(g.admins)) g.admins = [];
      const idx = g.admins.indexOf(uid);
      if (idx >= 0) g.admins.splice(idx, 1); else g.admins.push(uid);
      store.touch();
      engine.sendInvite(gid, [uid]).catch(() => {});
      pushState();
      return true;
    }
    if (action === 'remove-member' && isOwner) {
      const uid = payload.id;
      g.members = (g.members || []).filter((x) => x !== uid);
      g.admins = (g.admins || []).filter((x) => x !== uid);
      store.touch();
      engine.post(uid, { t: 'g_rm', gid }).catch(() => {});
      if (g.type !== 'c') engine.sendInvite(gid).catch(() => {});
      pushState();
      return true;
    }
    if (action === 'ban-member' && isOwner) {
      const uid = payload.id;
      g.members = (g.members || []).filter((x) => x !== uid);
      g.admins = (g.admins || []).filter((x) => x !== uid);
      if (!Array.isArray(g.ban)) g.ban = [];
      if (!g.ban.includes(uid)) g.ban.push(uid);
      store.touch();
      engine.post(uid, { t: 'g_rm', gid }).catch(() => {});
      if (g.type !== 'c') engine.sendInvite(gid).catch(() => {});
      pushState();
      return true;
    }
    if (action === 'unban' && isOwner) {
      g.ban = (g.ban || []).filter((x) => x !== payload.id);
      store.touch(); pushState(); return true;
    }
    if (action === 'toggle-verify') {
      const verCount = Object.values(store.d.groups).filter((x) => x && x.ver).length;
      if (!g.ver && verCount >= 3) throw new Error('verify_limit');
      g.ver = !g.ver;
      store.touch(); pushState(); send('chat-changed', gid);
      return g.ver;
    }
    if (action === 'leave' || action === 'delete') {
      if (isOwner) {
        for (const mid of g.members || []) {
          if (mid !== me) engine.post(mid, { t: 'g_rm', gid }).catch(() => {});
        }
        if (g.pub) engine.publishDir(gid, true).catch(() => {});
      } else {
        engine.post(g.owner, { t: 'g_leave', gid }).catch(() => {});
      }
      store.deleteChat(gid);
      pushState();
      return true;
    }
    return false;
  }));

  ipcMain.handle('pubdir:search', wrap(async (q) => {
    const d = await engine.dirRefresh();
    let s = String(q || '').trim().toLowerCase();
    if (s.startsWith('@')) s = s.slice(1);
    const list = Object.values(d).filter((e) => {
      if (!e || !e.gid) return false;
      if (!s) return true;
      return String(e.name || '').toLowerCase().includes(s) || String(e.gid).toLowerCase().includes(s);
    });
    list.sort((a, b) => (b.mc || 0) - (a.mc || 0));
    return list.slice(0, 60).map((e) => ({
      ...e,
      joined: !!(store.d.groups[e.gid] || (store.d.account && e.owner === store.d.account.id)),
    }));
  }));
  ipcMain.handle('pubdir:join', wrap(async (entry) => {
    await engine.joinPublic(entry);
    return true;
  }));

  // profile & avatars & stories
  ipcMain.handle('profile:save', wrap((name, bio) => {
    const nm = String(name || '').trim().slice(0, 60);
    if (nm && store.d.account) store.d.account.name = nm;
    store.d.settings.bio = String(bio || '').trim().slice(0, 70);
    store.touch();
    engine._sendCard();
    if ((store.d.settings.find_mode || 'all') === 'all') engine.publishMe(false).catch(() => {});
    pushState();
    return true;
  }));
  ipcMain.handle('profile:avatar', wrap(async (target = 'self') => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
    if (r.canceled || !r.filePaths[0]) return false;
    const buf = fs.readFileSync(r.filePaths[0]);
    if (buf.length > 8 * 1024 * 1024) throw new Error('toobig');
    store.writeAvatar(String(target), buf);
    store.touch(); pushState();
    return true;
  }));
  ipcMain.handle('avatar:get', wrap((id) => {
    const b = store.readAvatar(String(id));
    if (!b) return null;
    const mime = detectMime(b) || 'image/png';
    return 'data:' + mime + ';base64,' + b.toString('base64');
  }));
  ipcMain.handle('story:post', wrap(async (text, bg, pickPhoto) => {
    let imgBuf = null;
    if (pickPhoto) {
      const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (r.canceled || !r.filePaths[0]) return false;
      imgBuf = fs.readFileSync(r.filePaths[0]);
      if (imgBuf.length > 10 * 1024 * 1024) throw new Error('toobig');
    }
    await engine.postStory(text, bg, imgBuf);
    pushState();
    return true;
  }));
  ipcMain.handle('story:delete', wrap(async (id) => {
    await engine.deleteStory(String(id));
    pushState();
    return true;
  }));

  // settings & appearance & devices & backup & lock
  ipcMain.handle('ice:servers', wrap((relayOnly) => {
    const c = serverConfig();
    const list = Array.isArray(c.ice_servers) ? c.ice_servers : [];
    const out = list.filter((x) => x && typeof x.urls === 'string' && /^(stun|stuns|turn|turns):/i.test(x.urls));
    const relay = relayOnly !== false;
    const turnOnly = out.filter((x) => /^turns?:/i.test(x.urls));
    if (relay) return turnOnly;
    return out.concat([{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }]);
  }));
  ipcMain.handle('settings:set', wrap((patch) => {
    if (!patch || typeof patch !== 'object') return false;
    const oldFind = store.d.settings.find_mode || 'all';
    Object.assign(store.d.settings, patch);
    store.touch();
    if (patch.find_mode && patch.find_mode !== oldFind) {
      engine._sendCard();
      engine.publishMe(patch.find_mode !== 'all').catch(() => {});
    }
    pushState();
    return store.d.settings;
  }));
  ipcMain.handle('settings:pickWallpaper', wrap(async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    if (r.canceled || !r.filePaths[0]) return false;
    const buf = fs.readFileSync(r.filePaths[0]);
    if (buf.length > 12 * 1024 * 1024) throw new Error('toobig');
    store.writeMedia('wallpaper', buf);
    store.d.settings.wall_img = Date.now();
    store.touch(); pushState();
    return true;
  }));
  ipcMain.handle('settings:getWallpaper', wrap(() => {
    if (!store.d.settings.wall_img) return null;
    const b = store.readMedia('wallpaper');
    if (!b) return null;
    return 'data:' + (detectMime(b) || 'image/jpeg') + ';base64,' + b.toString('base64');
  }));
  ipcMain.handle('settings:resetAppearance', wrap((onlyWall) => {
    const s = store.d.settings;
    delete s.wall_c1; delete s.wall_c2; delete s.wall_dim; delete s.wall_img;
    store.delMedia('wallpaper');
    if (!onlyWall) {
      for (const k of ['acc', 'tstyle', 'fsize', 'bpad', 'brad', 'btn_sz', 'btn_col', 'isl_sz', 'isl_col', 'c_out', 'c_in', 't_out', 't_in', 'c_bg', 'c_card', 'c_bar', 'c_online']) {
        delete s[k];
      }
    }
    store.touch(); pushState();
    return s;
  }));

  ipcMain.handle('devices:list', wrap(async () => ({
    pending: await engine.devPending(),
    devices: await engine.devList(),
    sessions: await engine.sessList(),
  })));
  ipcMain.handle('devices:approve', wrap(async (p) => {
    const ok = await engine.devApprove(p);
    pushState();
    return ok;
  }));
  ipcMain.handle('devices:remove', wrap(async (did) => {
    const ok = await engine.devRemove(String(did));
    pushState();
    return ok;
  }));
  ipcMain.handle('alert:ack', wrap(async (id) => {
    const ok = await engine.ackAlert(String(id || ''));
    pushState();
    return ok;
  }));
  ipcMain.handle('alert:kill', wrap(async (al) => {
    const ok = await engine.terminateAlert(al);
    pushState();
    return ok;
  }));
  ipcMain.handle('sess:del', wrap(async (id) => {
    const ok = await engine.sessDel(String(id || ''));
    pushState();
    return ok;
  }));
  ipcMain.handle('sess:endOthers', wrap(async () => {
    const ok = await engine.sessEndOthers();
    pushState();
    return ok;
  }));

  ipcMain.handle('backup:export', wrap(async (pw) => {
    if (typeof pw !== 'string' || pw.length < 8) throw new Error('pwshort');
    const r = await dialog.showSaveDialog(win, { defaultPath: 'nortix-talk-backup.nortix' });
    if (r.canceled || !r.filePath) return false;
    const salt = C.rnd(16);
    const key = C.pbkdf2(pw, salt, 200000, 32);
    const safeData = store.exportSafeObject();
    const blob = C.gcmEnc(key, Buffer.from(JSON.stringify(safeData), 'utf8'), C.u8('NXBK1'));
    fs.writeFileSync(r.filePath, Buffer.concat([Buffer.from('NXBK1'), salt, blob]), { mode: 0o600 });
    store.d.settings.backup_last = Date.now();
    store.touch(); pushState();
    return true;
  }));
  ipcMain.handle('backup:import', wrap(async (pw) => {
    if (typeof pw !== 'string' || pw.length < 8) throw new Error('pwshort');
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return false;
    const raw = fs.readFileSync(r.filePaths[0]);
    if (raw.length < 5 + 16 + 28 || raw.subarray(0, 5).toString('utf8') !== 'NXBK1') throw new Error('bad_file');
    const salt = raw.subarray(5, 21);
    const key = C.pbkdf2(pw, salt, 200000, 32);
    let plain;
    try { plain = C.gcmDec(key, raw.subarray(21), C.u8('NXBK1')); } catch (e) { throw new Error('pw_wrong'); }
    const data = JSON.parse(plain.toString('utf8'));
    if (!data || !data.account || !data.device) throw new Error('bad_file');
    try { engine.stop(); } catch (e) { /* */ }
    store.d = data;
    store._ensureFields();
    store.flush();
    engine = new Engine(store, serverConfig(), autoDeviceName());
    setup(); pushState();
    return true;
  }));

  // ---------- storage: cache like Telegram / Signal (matches Android 2.2.23 "Сховище") ----------
  const dirSize = (p) => {
    let n = 0;
    try {
      const s = fs.statSync(p);
      if (s.isFile()) return s.size;
      for (const f of fs.readdirSync(p)) n += dirSize(path.join(p, f));
    } catch (e) { /* missing */ }
    return n;
  };
  const tmpLeftovers = () => {
    try { return fs.readdirSync(require("os").tmpdir()).filter((f) => /^nx(lock|enc)_/.test(f)).map((f) => path.join(require("os").tmpdir(), f)); } catch (e) { return []; }
  };
  ipcMain.handle('storage:info', wrap(async () => {
    const ses = win ? win.webContents.session : require('electron').session.defaultSession;
    const httpCache = await ses.getCacheSize().catch(() => 0);
    const ud = app.getPath('userData');
    const extra = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache']
      .reduce((n, d) => n + dirSize(path.join(ud, d)), 0);
    const tmp = tmpLeftovers().reduce((n, f) => n + dirSize(f), 0);
    return { cache: Math.max(httpCache, 0) + extra + tmp, media: store ? dirSize(store.mediaDir()) : 0 };
  }));
  ipcMain.handle('storage:clearCache', wrap(async () => {
    const ses = win ? win.webContents.session : require('electron').session.defaultSession;
    await ses.clearCache().catch(() => {});
    await ses.clearCodeCaches({}).catch(() => {});
    for (const f of tmpLeftovers()) { try { fs.rmSync(f, { recursive: true, force: true }); } catch (e) { /* */ } }
    return true;
  }));

  ipcMain.handle('signout', wrap(async () => {
    try {
      if (engine.conn) {
        if (engine.primary()) await engine.conn.call({ op: 'logout' }, 8000);
        else if (store.d.device) await engine.conn.call({ op: 'dev_del', did: store.d.device.did }, 8000);
      }
    } catch (e) { /* offline: the phone can remove it later */ }
    signOutLocal(); return true;
  }));
  ipcMain.handle('call:signal', wrap(async (peer, sig) => engine.sendCallSignal(peer, sig)));
  ipcMain.handle('call:log', wrap(async (peer, code) => { store.addSys(peer, code); store.touch(); pushState(); return true; }));
  ipcMain.handle('open-external', wrap((url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); }));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1120, height: 760, minWidth: 420, minHeight: 560, backgroundColor: '#000000', title: 'Nortix Talk+', autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.webContents.session.setPermissionRequestHandler((_wc, perm, cb) => {
    cb(['media', 'microphone', 'camera', 'notifications'].includes(perm));
  });
  win.webContents.session.setPermissionCheckHandler((_wc, perm) => {
    return ['media', 'microphone', 'camera', 'notifications'].includes(perm);
  });
  win.webContents.session.setDisplayMediaRequestHandler((_wc, _req, cb) => {
    desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
      .then((srcs) => { cb(srcs && srcs.length ? { video: srcs[0] } : {}); })
      .catch(() => cb({}));
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

if (gotLock) {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    startMediaServer();
    setup(); ipc(); createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  });
  app.on('before-quit', () => {
    try { if (mediaSrv) mediaSrv.close(); } catch (e) { /* */ }
    try { if (engine) { engine.loginCancel().catch(() => {}); engine.stop(); } } catch (e) { /* */ }
  });
  app.on('window-all-closed', () => app.quit());
}
