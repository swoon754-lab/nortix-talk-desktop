'use strict';
/**
 * Nortix Talk+ Desktop Client UI & State Controller
 * Fully mirrors the Android Nortix Talk+ interface (MainActivity, ChatActivity, SettingsActivity, PageActivity).
 * Safe DOM manipulation, strict CSP compliant.
 */

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) {
    if (window.stRich && tag !== 'textarea' && tag !== 'input' && tag !== 'option' && tag !== 'title') {
      window.stRich(e, text);
    } else {
      e.textContent = text;
    }
  }
  return e;
};
const elPlain = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const setRich = (node, text) => {
  if (!node) return;
  if (window.stRich) window.stRich(node, text);
  else node.textContent = text == null ? '' : String(text);
};

// ---------------- Translations (Ukrainian + all 6 official UN languages from i18n.js) ----------------
const T = window.NX_I18N || { uk: { err: {} } };
const SUPPORTED_LANGS = [
  'uk', 'en', 'es', 'fr', 'zh', 'ar', 'ru',
  'de', 'it', 'pl', 'pt', 'tr', 'nl', 'cs', 'ro', 'bg', 'el', 'hu', 'sv',
  'he', 'hi', 'ja', 'ko', 'vi', 'id', 'kk',
];

function activeLang() {
  const pref = (st && st.settings && st.settings.lang) || 'sys';
  if (pref && pref !== 'sys' && T[pref]) return pref;
  const nav = String((navigator && navigator.language) || 'uk').toLowerCase().split(/[-_]/)[0];
  if (T[nav]) return nav;
  return 'en';
}

function applyLangUi() {
  const lang = activeLang();
  document.documentElement.lang = lang;
  document.documentElement.dir = (lang === 'ar' || lang === 'he') ? 'rtl' : 'ltr';
  const setText = (sel, key) => { const n = $(sel); if (n) setRich(n, t(key)); };
  const setTitle = (sel, key) => { const n = $(sel); if (n) { n.title = t(key); if (n.hasAttribute('aria-label')) n.setAttribute('aria-label', t(key)); } };
  const setPh = (sel, key) => { const n = $(sel); if (n) n.placeholder = t(key); };
  setText('#bn-chats', 'chats');
  setText('#bn-contacts', 'contacts');
  setText('#bn-stories', 'stories');
  setText('#bn-settings', 'settings');
  setPh('#in-msg', 'message');
  setTitle('#btn-search-top', 'search');
  setTitle('#btn-page-back', 'back');
  setTitle('#btn-chat-back', 'back');
  setTitle('#btn-call-vid', 'video_call');
  setTitle('#btn-call-aud', 'call');
  setTitle('#btn-chat-more', 'menu');
  setTitle('#btn-pin-clear', 'unpin');
  setTitle('#att-img', 'photo');
  setTitle('#att-cam', 'camera');
  setTitle('#att-vid', 'video');
  setTitle('#att-file', 'file');
  setTitle('#att-voice', 'voice');
  setText('#call-enc-btn', 'call_verify_enc');
  setTitle('#call-btn-mini', 'minimize');
  setTitle('#call-btn-mute', 'mic');
  setTitle('#call-btn-cam', 'camera');
  setTitle('#call-btn-hangup', 'hangup');
  setTitle('#call-btn-decline', 'decline');
  setTitle('#call-btn-accept', 'accept');
}

const FAQ_ITEMS = [
  {
    q: 'Як додати контакт?',
    a: 'Натисніть + на головному екрані й вставте посилання запрошення, знайдіть співрозмовника за поштою, публічним пошуком чи ID, або скористайтеся «Mesh / Wi-Fi» (працює навіть через роутер без інтернету).',
  },
  {
    q: 'Чи потрібен номер телефону або SIM-карта?',
    a: 'Ні. Номер телефону не використовується. Криптографічні ключі генеруються локально на пристрої; пошта потрібна лише як резервний вхід і зв\'язування ПК.',
  },
  {
    q: 'Як працює месенджер без інтернету (через Wi-Fi роутер / Mesh)?',
    a: 'Коли інтернет зникає або від\'єднаний Ethernet-кабель провайдера, але Wi-Fi роутер увімкнений у розетку — пристрої в одній мережі Wi-Fi автоматично знаходять одне одного напряму (UDP/TCP LAN Mesh). Повідомлення, голосові, файли до 5 ГБ, секретні чати й дзвінки працюють локально!',
  },
  {
    q: 'Який максимальний розмір медіа та файлів?',
    a: 'До 5 ГБ на одне відео, фото чи будь-який файл! Файли понад 4 МБ шифруються й передаються потоковими блоками по 1 МБ (AES-256-GCM на кожен блок) без перевантаження пам\'яті, з підтримкою докачування та індикатором прогресу як через сервер (до 7 днів для файлів > 100 МБ), так і напряму по Wi-Fi LAN.',
  },
  {
    q: 'Як працюють Секретні чати (як у Telegram)?',
    a: 'Відкрийте + → «🔒 Новий секретний чат» або меню ⋮ у 1:1 чаті → «🔒 Почати секретний чат». Чат прив\'язаний виключно до двох фізичних пристроїв (ізольований Double Ratchet P-256), не синхронізується на інші пристрої, не потрапляє в резервні копії, має захист вікна від захоплення екрана, візуальний ключ 8×8 і таймер самознищення після прочитання.',
  },
  {
    q: 'Хто бачить мої повідомлення й IP-адресу?',
    a: 'Лише ви й ваш співрозмовник: сервер бачить тільки зашифровані дані. Ваша IP-адреса при листуванні й передачі файлів прихована від контактів.',
  },
  {
    q: 'Чи видає дзвінок мою IP-адресу?',
    a: 'Дзвінки працюють напряму (P2P WebRTC). У режимі «Тільки в локальній мережі» запити STUN/TURN не надсилаються й передається лише локальна адреса (напр. 192.168.x.x), тому дзвінки бездоганно працюють через Wi-Fi роутер без інтернету.',
  },
  {
    q: 'Що таке «Переглянути один раз» (🔥)?',
    a: 'Натисніть + → Фото → позначте 🔥 або оберіть одноразове текстове повідомлення. Вміст можна відкрити лише один раз, після чого він назавжди знищується.',
  },
  {
    q: 'Як перевірити ключ шифрування чату?',
    a: 'У звичайному чаті відкрийте ⋮ → «🔑 Номер безпеки», а в Секретному чаті — ⋮ → «🔑 Ключ шифрування», щоб звірити візерунок 8×8 і відбиток зі співрозмовником.',
  },
  {
    q: 'Чи потрапляють Секретні чати у резервну копію?',
    a: 'Ніколи. Експорт резервної копії (.nortix) та мультидевайс-синхронізація повністю виключають усі секретні чати, їхні ключі й листування.',
  },
  {
    q: 'Що означає «Немає маршруту»?',
    a: 'Зараз немає зв\'язку ані з сервером через інтернет, ані з пристроями поруч по Wi-Fi / Mesh. Повідомлення зачекають у черзі й підуть автоматично при появі зв\'язку.',
  },
  {
    q: 'Де взяти збірки для Android, Windows та Linux?',
    a: 'Android (APK і F-Droid репозиторій maksnortix.online/v2/repo), Windows 7/8/10/11 (.exe), Debian/Mint/Ubuntu (.deb) та Arch/Manjaro (.pkg.tar.zst) доступні на сайті maksnortix.online та GitHub Releases.',
  },
];

const TTLS = [
  { s: 0, l: 'Вимкнено' },
  { s: 2, l: '2 с' },
  { s: 10, l: '10 с' },
  { s: 30, l: '30 с' },
  { s: 60, l: '1 хв' },
  { s: 300, l: '5 хв' },
  { s: 600, l: '10 хв' },
  { s: 1200, l: '20 хв' },
  { s: 1800, l: '30 хв' },
  { s: 2700, l: '45 хв' },
  { s: 3600, l: '1 год' },
  { s: 43200, l: '12 год' },
  { s: 86400, l: '1 д' },
];

const QUICK_EMOJIS = ['❤️', '⭐', '👍', '😂', '🔥'];
const EMOJI_TABS = ['🕒', '😀', '👍', '🐶', '🍕', '⚽', '💡', '✈️', '❤️', '🏁'];
function recentEmojis() {
  try { const a = JSON.parse(localStorage.getItem('nx_emoji_recent') || '[]'); return Array.isArray(a) ? a.slice(0, 35) : []; } catch (e) { return []; }
}
function rememberEmoji(em) {
  try { const a = recentEmojis().filter((x) => x !== em); a.unshift(em); localStorage.setItem('nx_emoji_recent', JSON.stringify(a.slice(0, 35))); } catch (e) {}
}
const PRESET_ACCENTS = ['#3df0a6', '#3bbdfa', '#b388ff', '#ff6fa5', '#ff5c5c', '#ff9f43', '#ffd93d', '#2dd4bf'];
const TITLE_STYLES = [
  'Звичайний', 'ВЕЛИКІ ЛІТЕРИ', 'Тонкий', 'Курсив', 'З засічками', 'Моноширинний', 'Рукописний', 'ЖИРНІ ВЕЛИКІ',
];

const t = (k, ...a) => {
  const d = T[activeLang()] || T.en || T.uk;
  let s = (d && d[k]) || (T.en && T.en[k]) || (T.uk && T.uk[k]) || k;
  a.forEach((v, i) => { s = s.replace('{' + i + '}', v); });
  return s;
};
const errText = (c) => {
  const d = T[activeLang()] || T.en || T.uk;
  return (d && d.err && d.err[c]) || (T.en && T.en.err && T.en.err[c]) || (T.uk && T.uk.err && T.uk.err[c]) || String(c || 'error');
};

// ---------------- Application State ----------------
let st = null;
let cur = null;
let curChatData = null;
let replyTo = null;
let editMsgObj = null;
let pinBarIdx = 0;
let searchFilter = '';
let showArchived = false;

// Sign In State Machine
const STEPS = ['email', 'pass', 'code1', 'account', 'code2', 'recover', 'reccode', 'new', 'newphrase', 'codes'];
const A = { step: 'email', email: '', hint: '', exists: false, account: null, choice: 'existing', name: '', busy: false, phrase: '', newPhrase: '', codes: [], recNew: false };
const F = {};

// Voice Recorder State
let mediaRecorder = null;
let audioChunks = [];
let voiceTimer = null;
let voiceStartTime = 0;
let voiceDuration = 0;

// ---------------- SVG Blue Verified Badge Generator ----------------
function verifiedBadgeSvg() {
  const s = 20;
  const n = 12;
  const c = s / 2;
  const ro = s * 0.5;
  const ri = s * 0.40;
  let pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = Math.PI * i / n - Math.PI / 2;
    const r = (i % 2 === 0) ? ro : ri;
    const x = (c + Math.cos(a) * r).toFixed(1);
    const y = (c + Math.sin(a) * r).toFixed(1);
    pts.push(`${x},${y}`);
  }
  return `<svg viewBox="0 0 20 20" width="20" height="20">
    <polygon points="${pts.join(' ')}" fill="#2aabee"/>
    <path d="M5.6 10.4 L8.8 13.4 L14.6 7" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

function savedChatIconSvg(sz = 24) {
  return `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="none" stroke="white" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="display:block;margin:auto;"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`;
}

// ---------------- Modals & Dialogs ----------------
function openModal(renderFn) {
  const overlay = $('#modal-overlay');
  const box = $('#modal-box');
  box.textContent = '';
  renderFn(box, () => closeModal());
  overlay.classList.remove('hidden');
}
function closeModal() {
  const overlay = $('#modal-overlay');
  overlay.classList.add('hidden');
  $('#modal-box').textContent = '';
}
$('#modal-overlay').addEventListener('click', (e) => {
  if (e.target === $('#modal-overlay')) closeModal();
});

function toast(msg) {
  const tBox = $('#toast');
  tBox.textContent = msg;
  tBox.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => tBox.classList.add('hidden'), 2600);
}

// ---------------- Sign In View ----------------
function renderAuth() {
  const body = $('#auth-body');
  body.textContent = '';
  $('#auth-extra').textContent = '';
  for (const k of Object.keys(F)) delete F[k];

  const bars = $('#auth-steps');
  bars.textContent = '';
  const at = STEPS.indexOf(A.step);
  STEPS.forEach((_, i) => bars.appendChild(el('i', i < at ? 'done' : i === at ? 'on' : '')));

  let sub = '', main = t('next');
  switch (A.step) {
    case 'email':
      sub = t('emailInfo');
      F.email = el('input', 'field');
      F.email.type = 'email';
      F.email.placeholder = t('emailPh');
      F.email.value = A.email;
      body.appendChild(F.email);
      break;
    case 'pass':
      sub = t('passInfo');
      body.appendChild(el('div', 'chip', A.email));
      F.pw = el('input', 'field');
      F.pw.type = 'password';
      F.pw.placeholder = t('pwPh');
      body.appendChild(F.pw);
      break;
    case 'code1':
      sub = t('code1Info', A.hint || A.email);
      main = t('confirm');
      F.code = el('input', 'field code');
      F.code.type = 'text';
      F.code.placeholder = t('codePh');
      F.code.maxLength = 6;
      F.code.addEventListener('input', () => {
        F.code.value = F.code.value.replace(/\D/g, '').slice(0, 6);
        if (F.code.value.length === 6 && !A.busy) $('#auth').requestSubmit();
      });
      body.appendChild(F.code);
      break;
    case 'account':
      if (A.exists) {
        sub = t('acctInfo');
        body.appendChild(renderAcctChoice('existing'));
        body.appendChild(renderAcctChoice('new'));
        if (A.choice === 'new') {
          $('#auth-extra').appendChild(el('p', 'warn', t('newWarn')));
          main = t('create');
        } else {
          main = t('useAcc');
        }
      } else {
        sub = t('acctNone');
        A.choice = 'new';
        body.appendChild(renderAcctChoice('new'));
        F.name = el('input', 'field');
        F.name.type = 'text';
        F.name.placeholder = t('namePh');
        F.name.value = A.name || A.email.slice(0, A.email.indexOf('@'));
        body.appendChild(F.name);
        main = t('create');
      }
      break;
    case 'code2':
      sub = t('code2Info', A.hint || A.email) + '\n' + (A.choice === 'new' ? t('code2New') : t('code2Link'));
      main = t('confirm');
      F.code = el('input', 'field code');
      F.code.type = 'text';
      F.code.placeholder = t('codePh');
      F.code.maxLength = 6;
      F.code.addEventListener('input', () => {
        F.code.value = F.code.value.replace(/\D/g, '').slice(0, 6);
        if (F.code.value.length === 6 && !A.busy) $('#auth').requestSubmit();
      });
      body.appendChild(F.code);
      break;
    case 'recover':
      sub = t('recoverInfo');
      main = t('confirm');
      F.phrase = el('textarea', 'field');
      F.phrase.rows = 4;
      F.phrase.spellcheck = false;
      F.phrase.autocomplete = 'off';
      F.phrase.placeholder = t('recoverPh');
      F.phrase.value = A.phrase;
      body.appendChild(F.phrase);
      break;
    case 'reccode':
      sub = t('reccodeInfo', A.hint || A.email);
      main = t('confirm');
      F.code = el('input', 'field code');
      F.code.type = 'text';
      F.code.placeholder = t('reccodePh');
      F.code.addEventListener('input', () => {
        if (F.code.value.length >= 10 && !A.busy) $('#auth').requestSubmit();
      });
      body.appendChild(F.code);
      break;
    case 'new':
      sub = t('newInfo');
      main = t('create');
      F.name = el('input', 'field');
      F.name.type = 'text';
      F.name.placeholder = t('namePh');
      F.name.value = A.name || A.email.slice(0, A.email.indexOf('@'));
      body.appendChild(F.name);
      break;
    case 'newphrase':
      sub = t('newPhraseWarn');
      main = t('recovery_saved');
      const phraseCard = el('div', 'phrase-card');
      phraseCard.style.cssText = 'background:#10231b;border:1px solid #1f6b47;border-radius:14px;padding:16px;color:#eafff2;font-size:19px;line-height:1.7;font-weight:700;word-spacing:6px;user-select:all;';
      phraseCard.textContent = A.newPhrase || '';
      body.appendChild(phraseCard);
      break;
    case 'codes':
      sub = t('recovery_codes_warn');
      main = t('recovery_done');
      const codesWrap = el('div', 'phrase-card');
      codesWrap.style.cssText = 'background:#10231b;border:1px solid #1f6b47;border-radius:14px;padding:14px;color:#eafff2;font-size:16px;line-height:1.8;';
      for (const c of (A.codes || [])) codesWrap.appendChild(el('div', null, c));
      body.appendChild(codesWrap);
      break;
  }
  $('#auth-sub').textContent = sub;
  $('#auth-main').textContent = main;
  $('#auth-back').textContent = t('back');
  $('#auth-back').classList.toggle('hidden', A.step === 'email');
  setAuthStatus('');
  setAuthBusy(false);
  const first = F.email || F.pw || F.code || F.name;
  if (first) setTimeout(() => first.focus(), 0);
}

function renderAcctChoice(kind) {
  const b = el('button', 'acct' + (A.choice === kind ? ' sel' : ''));
  b.type = 'button';
  const av = el('div', 'avatar' + (kind === 'new' ? ' plus' : ''), kind === 'new' ? '+' : ((A.account && A.account.name) || A.email || '?').charAt(0).toUpperCase());
  const info = el('div', 'ai');
  if (kind === 'existing') {
    info.append(el('div', 'an', (A.account && A.account.name) || t('acctExisting')), el('div', 'ae', A.email));
  } else {
    info.append(el('div', 'an', t('acctNew')), el('div', 'ae', t('acctNewSub')));
  }
  b.append(av, info, el('span', 'tick'));
  b.addEventListener('click', () => {
    if (A.busy) return;
    A.choice = kind;
    renderAuth();
  });
  return b;
}

function setAuthStatus(text, isErr) {
  const s = $('#auth-status');
  s.textContent = text || '';
  s.classList.toggle('err', !!isErr);
  s.classList.remove('busy');
}
function setAuthBusy(b) {
  A.busy = b;
  $('#auth-main').disabled = b;
  $('#auth-back').disabled = b;
  $$('#auth-body input, #auth-body button').forEach((e) => { e.disabled = b; });
  const s = $('#auth-status');
  if (b) {
    s.textContent = '';
    s.classList.remove('err');
    s.classList.add('busy');
  } else {
    s.classList.remove('busy');
  }
}
function goAuth(step) { A.step = step; renderAuth(); }
function failAuth(code) {
  setAuthBusy(false);
  setAuthStatus(errText(code), true);
  if (F.code) { F.code.value = ''; F.code.focus(); }
}
async function runAuth(fn) {
  setAuthBusy(true);
  try { return await fn(); } catch (e) { return { ok: false, error: 'net' }; }
}

async function onAuthSubmit() {
  if (A.busy) return;
  switch (A.step) {
    case 'email': {
      const email = F.email.value.trim().toLowerCase();
      const r = await runAuth(() => window.nx.loginEmail(email));
      if (!r.ok) return failAuth(r.error);
      A.email = r.data.email || email;
      const state = r.data.state || 'pass';
      if (state === 'phrase') { A.phrase = ''; goAuth('recover'); }
      else if (state === 'new') { A.name = A.email.slice(0, A.email.indexOf('@')); goAuth('new'); }
      else goAuth('pass');
      return;
    }
    case 'recover': {
      const phrase = F.phrase.value.trim().toLowerCase();
      if (!phrase) return failAuth('phrase_bad');
      const r = await runAuth(() => window.nx.recoveryLogin(A.email, phrase));
      if (!r.ok) return failAuth(r.error);
      A.phrase = phrase;
      if (r.data && r.data.step === 'reccode') { A.hint = r.data.hint; goAuth('reccode'); }
      else { resetAuth(); await refreshState(); }
      return;
    }
    case 'reccode': {
      const code = F.code.value.trim();
      if (!code) return failAuth('code');
      const r = await runAuth(() => window.nx.recoveryCode(code));
      if (!r.ok) return failAuth(r.error);
      resetAuth();
      await refreshState();
      return;
    }
    case 'new': {
      const nm = F.name.value.trim();
      const r = await runAuth(() => window.nx.newAccountInit(A.email, nm));
      if (!r.ok) return failAuth(r.error);
      A.name = nm;
      A.newPhrase = r.data.phrase || '';
      goAuth('newphrase');
      return;
    }
    case 'newphrase': {
      const r = await runAuth(() => window.nx.newAccountSend());
      if (!r.ok) return failAuth(r.error);
      A.hint = r.data.hint || '';
      A.recNew = true;
      goAuth('code2');
      return;
    }
    case 'codes': {
      resetAuth();
      await refreshState();
      return;
    }
    case 'pass': {
      const pw = F.pw.value;
      if (pw.length < 8) return failAuth('pwshort');
      const r = await runAuth(() => window.nx.loginPassword(A.email, pw));
      if (!r.ok) return failAuth(r.error);
      F.pw.value = '';
      if (r.data.step === 'code1') {
        A.hint = r.data.hint;
        goAuth('code1');
      } else {
        A.exists = false;
        A.account = r.data.account;
        A.choice = 'new';
        A.name = (r.data.account && r.data.account.name) || '';
        goAuth('account');
      }
      return;
    }
    case 'code1': {
      const code = F.code.value.trim();
      if (!/^\d{6}$/.test(code)) return failAuth('code');
      const r = await runAuth(() => window.nx.loginCode1(code));
      if (!r.ok) return failAuth(r.error);
      A.exists = true;
      A.account = r.data.account;
      A.choice = 'existing';
      goAuth('account');
      return;
    }
    case 'account': {
      if (A.choice === 'new' && A.exists && !confirm(t('freshQ'))) return;
      if (F.name) A.name = F.name.value.trim();
      const r = await runAuth(() => window.nx.loginChoose(A.choice, A.choice === 'new' ? (A.name || (A.account && A.account.name) || '') : ''));
      if (!r.ok) {
        if (r.error === 'exists') { A.exists = false; goAuth('pass'); return failAuth('exists'); }
        return failAuth(r.error);
      }
      if (A.choice === 'new') A.exists = false;
      A.hint = r.data.hint;
      goAuth('code2');
      return;
    }
    case 'code2': {
      const code = F.code.value.trim();
      if (!/^\d{6}$/.test(code)) return failAuth('code');
      if (A.recNew) {
        const r = await runAuth(() => window.nx.newAccountCode(code));
        if (!r.ok) return failAuth(r.error);
        A.codes = (r.data && r.data.codes) || [];
        A.recNew = false;
        if (r.data && r.data.recErr) toast(errText(r.data.recErr));
        if (A.codes.length) showRecoveryResult({ codes: A.codes });
        resetAuth();
        await refreshState();
        return;
      }
      const r = await runAuth(() => window.nx.loginCode2(code));
      if (!r.ok) return failAuth(r.error);
      resetAuth();
      await refreshState();
      return;
    }
  }
}
async function onAuthBack() {
  if (A.busy) return;
  switch (A.step) {
    case 'pass': goAuth('email'); break;
    case 'code1': goAuth('pass'); break;
    case 'recover':
    case 'new':
    case 'newphrase':
      setAuthBusy(true);
      await window.nx.loginCancel();
      goAuth('email');
      break;
    case 'reccode': goAuth('recover'); break;
    case 'account':
    case 'code2':
      setAuthBusy(true);
      await window.nx.loginCancel();
      goAuth(A.recNew ? 'email' : 'pass');
      break;
  }
}
function resetAuth() {
  Object.assign(A, { step: 'email', email: '', hint: '', exists: false, account: null, choice: 'existing', name: '', busy: false, phrase: '', newPhrase: '', codes: [], recNew: false });
}

// ---------------- Look & Themes ----------------
function hexLum(h) {
  h = String(h || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6) return 0;
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}
function applyLook(settings = {}) {
  const root = document.documentElement;
  const acc = settings.acc || '#3df0a6';
  const bg = settings.c_bg || '#000000';
  const card = settings.c_card || '#1c1c1c';
  const inC = settings.c_in || '#1e1e1e';
  const bar = settings.c_bar || '#000000';
  const lightBg = hexLum(bg) > 0.55;
  root.dataset.light = lightBg ? '1' : '0';
  root.style.setProperty('--acc', acc);
  root.style.setProperty('--acc2', acc);
  root.style.setProperty('--accd', acc);
  root.style.setProperty('--dark', hexLum(acc) > 0.55 ? '#0a0f0c' : '#ffffff');
  root.style.setProperty('--c-out', settings.c_out || acc);
  root.style.setProperty('--c-in', inC);
  root.style.setProperty('--t-out', settings.t_out || (hexLum(settings.c_out || acc) > 0.55 ? '#0a0f0c' : '#ffffff'));
  root.style.setProperty('--t-in', settings.t_in || (hexLum(inC) > 0.55 ? '#0a0f0c' : '#ffffff'));
  root.style.setProperty('--bg', bg);
  root.style.setProperty('--card', card);
  root.style.setProperty('--panel', bar);
  root.style.setProperty('--panel2', lightBg ? '#ffffff' : '#1e1e1e');
  root.style.setProperty('--in', lightBg ? '#f0f0f0' : '#111111');
  root.style.setProperty('--line', lightBg ? '#dcdcdc' : '#222222');
  root.style.setProperty('--txt', lightBg ? '#0a0f0c' : '#ffffff');
  root.style.setProperty('--muted', lightBg ? '#55595e' : '#9a9a9a');
  root.style.setProperty('--c-bar', bar);
  root.style.setProperty('--c-online', settings.c_online || '#2ed573');

  const fsize = (Number(settings.fsize) || 16) + 'px';
  root.style.setProperty('--fsize', fsize);
  const brad = (Number(settings.brad) || 18) + 'px';
  root.style.setProperty('--brad', brad);
  const bpadScale = (Number(settings.bpad) || 100) / 100;
  root.style.setProperty('--bpad-v', Math.round(10 * bpadScale) + 'px');
  root.style.setProperty('--bpad-h', Math.round(14 * bpadScale) + 'px');
  const btnScale = (Number(settings.btn_sz) || 100) / 100;
  root.style.setProperty('--btn-scale', String(btnScale));

  // Title Style
  const bTitle = $('#brand-title');
  if (bTitle) {
    const ts = Number(settings.tstyle) || 0;
    bTitle.style.textTransform = (ts === 1 || ts === 7) ? 'uppercase' : 'none';
    bTitle.style.letterSpacing = ts === 1 ? '0.08em' : ts === 7 ? '0.04em' : 'normal';
    bTitle.style.fontWeight = ts === 2 ? '300' : ts === 7 ? '900' : '800';
    bTitle.style.fontStyle = ts === 3 ? 'italic' : 'normal';
    bTitle.style.fontFamily = ts === 4 ? 'Georgia, serif' : ts === 5 ? 'monospace' : ts === 6 ? 'cursive, sans-serif' : 'inherit';
  }

  // Wallpaper
  const wrap = $('#msgs-wrap');
  const dim = $('#wall-dim');
  if (wrap && dim) {
    if (settings.wall_img) {
      window.nx.getWallpaper().then((r) => {
        if (r && r.ok && r.data) wrap.style.backgroundImage = `url("${r.data}")`;
      });
    } else if (settings.wall_c1 && settings.wall_c2) {
      wrap.style.backgroundImage = `linear-gradient(135deg, ${settings.wall_c1}, ${settings.wall_c2})`;
    } else if (settings.wall_c1) {
      wrap.style.backgroundImage = 'none';
      wrap.style.backgroundColor = settings.wall_c1;
    } else {
      wrap.style.backgroundImage = 'none';
      wrap.style.backgroundColor = 'transparent';
    }
    dim.style.opacity = ((Number(settings.wall_dim) || 0) / 100).toFixed(2);
  }
}

// ---------------- Main & Chat State Rendering ----------------
function showScreen(id) {
  for (const s of ['s-login', 's-main']) $('#' + s).classList.toggle('hidden', s !== id);
}

function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function fmtDay(ts) {
  const d = new Date(ts), n = new Date();
  if (d.toDateString() === n.toDateString()) return t('today');
  const y = new Date(n); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t('yesterday');
  return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function renderState() {
  if (!st) return;
  applyLangUi();
  applyLook(st.settings || {});
  if (st.screen === 'login') {
    showScreen('s-login');
    if (!$('#auth-body').childElementCount) renderAuth();
    return;
  }
  showScreen('s-main');

  // Left header name, verified badge & status
  $('#me-name').textContent = (st.account && (st.account.name || st.account.email)) || 'maks';
  const mv = $('#me-verified');
  if (mv) {
    const showV = !!(st.account && st.account.verified);
    mv.classList.toggle('hidden', !showV);
    if (showV && !mv.innerHTML) mv.innerHTML = verifiedBadgeSvg();
  }
  const dot = $('#dot');
  dot.classList.toggle('up', !!st.connected);
  dot.title = st.connected ? t('online') : t('offline');

  // Linked approval waiting banner
  const waiting = !st.linked;
  $('#approve').classList.toggle('hidden', !waiting);
  if (waiting) {
    renderApprove();
    $('#chat').classList.add('hidden');
    $('#page').classList.add('hidden');
    $('#empty').classList.add('hidden');
    return;
  }

  renderLoginBanner();
  renderChatList();
}

function renderLoginBanner() {
  const box = $('#login-banner');
  if (!box) return;
  const alerts = (st && Array.isArray(st.alerts)) ? st.alerts : [];
  box.textContent = '';
  if (!alerts.length) { box.classList.add('hidden'); return; }
  const al = alerts[0];
  const dev = (al.device || '').trim() || 'Device';
  const city = (al.city || '').trim(), country = (al.country || '').trim(), ip = (al.ip || '').trim();
  const loc = (city && country) ? `${city}, ${country}` : (city || country || (ip ? 'IP ' + ip : ''));
  const other = !!(al.sess_id && st.mySessId && al.sess_id !== st.mySessId);
  const when = al.ts ? fmtTime(al.ts) : '';

  box.classList.remove('hidden');
  box.classList.toggle('warn', other);

  const head = el('div', 'lb-head');
  const ttl = el('div', 'lb-title', (other ? '⚠ ' : '🛡 ') + t('login_banner_title') + (alerts.length > 1 ? ` (+${alerts.length - 1})` : '') + (when ? ` · ${when}` : ''));
  const closeBtn = el('button', 'bare-icon lb-close', '✕');
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', (ev) => { ev.stopPropagation(); window.nx.alertAck(al.id); });
  head.append(ttl, closeBtn);

  const body = el('div', 'lb-body', loc ? t('login_banner_body', dev, loc) : t('login_banner_dev_only', dev));
  body.addEventListener('click', openDevicesPage);

  const acts = el('div', 'lb-acts');
  const yesBtn = el('button', 'lb-btn yes', '✓  ' + t('login_banner_yes'));
  yesBtn.type = 'button';
  yesBtn.addEventListener('click', (ev) => { ev.stopPropagation(); window.nx.alertAck(al.id); });
  acts.appendChild(yesBtn);

  const endBtn = el('button', 'lb-btn ' + (other ? 'kill' : 'sec'), other ? ('⛔  ' + t('login_banner_end')) : ('🖥  ' + t('devices')));
  endBtn.type = 'button';
  endBtn.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    if (other) {
      const res = await window.nx.alertKill(al);
      toast(res && res.ok && res.data ? t('login_banner_killed') : errText('net'));
    } else {
      await window.nx.alertAck(al.id);
      openDevicesPage();
    }
  });
  acts.appendChild(endBtn);
  box.append(head, body, acts);
}

function renderApprove() {
  const ol = $('#approve-steps');
  ol.textContent = '';
  ol.appendChild(el('li', null, t('a1')));
  ol.appendChild(el('li', null, t('a2')));
  ol.appendChild(el('li', null, t('a3', st.device || '')));
  $('#approve-title').textContent = t('approveTitle');
  $('#approve-note').textContent = t('approveNote');
  $('#btn-approve-cancel').textContent = t('cancel');
  const f = (st.linkState || '').startsWith('failed:') ? st.linkState.slice(7) : '';
  $('#approve-err').textContent = f ? t('linkFailed' + f) : '';
  $('.spinner').classList.toggle('hidden', !!f);
}

// Stories Strip
function renderStories() {
  const box = $('#stories-strip');
  box.textContent = '';
  const myStories = (st.stories || []).filter((s) => s.au === st.account.id);
  const myItem = el('div', 'story-item');
  const ring = el('div', 'story-ring' + (myStories.length ? ' active' : ''));
  const av = el('img');
  av.src = 'logo.png';
  if (st.account && st.account.hasAvatar) {
    window.nx.avatar('self').then((r) => { if (r && r.ok && r.data) av.src = r.data; });
  }
  ring.appendChild(av);
  ring.appendChild(el('div', 'story-plus', '+'));
  myItem.append(ring, el('div', 'story-label', t('my_story')));
  myItem.addEventListener('click', () => {
    if (!myStories.length) openStoryCreate();
    else openStoryView(myStories);
  });
  box.appendChild(myItem);

  // Other contacts stories
  const byAuthor = new Map();
  for (const s of st.stories || []) {
    if (s.au === st.account.id) continue;
    if (!byAuthor.has(s.au)) byAuthor.set(s.au, []);
    byAuthor.get(s.au).push(s);
  }
  for (const [au, list] of byAuthor.entries()) {
    const contact = (st.contacts || []).find((c) => c.id === au);
    const name = contact ? contact.name : au.slice(0, 8);
    const item = el('div', 'story-item');
    const cRing = el('div', 'story-ring active');
    const cAv = el('div', 'avatar', name.charAt(0).toUpperCase());
    if (contact && contact.hasAvatar) {
      window.nx.avatar(au).then((r) => {
        if (r && r.ok && r.data) {
          cRing.textContent = '';
          const im = el('img'); im.src = r.data; cRing.appendChild(im);
        }
      });
    } else {
      cRing.appendChild(cAv);
    }
    item.append(cRing, el('div', 'story-label', name));
    item.addEventListener('click', () => openStoryView(list, name));
    box.appendChild(item);
  }
}

// Chat List
function renderChatList() {
  const ul = $('#chat-list');
  ul.textContent = '';
  const q = searchFilter.trim().toLowerCase();

  const msgMap = new Map();
  if (q) {
    for (const h of searchMsgHits) msgMap.set(h.chatId, h);
  }
  const filtered = (st.chats || []).filter((c) => {
    if (!q && c.arch !== showArchived) return false;
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || msgMap.has(c.id);
  });

  // Archive row if archived chats exist and we're not inside the archive view
  const archCount = (st.chats || []).filter((c) => c.arch).length;
  if (!showArchived && archCount > 0) {
    const aLi = el('li', 'archive-row');
    const av = el('div', 'avatar', '🗄');
    av.style.background = '#2c2c2c';
    const ci = el('div', 'ci');
    ci.append(el('div', 'cn', t('archived_chats')), el('div', 'cl', `${archCount}`));
    aLi.append(av, ci);
    aLi.addEventListener('click', () => { showArchived = true; renderChatList(); });
    ul.appendChild(aLi);
  } else if (showArchived) {
    const backLi = el('li', 'archive-back');
    const av = el('div', 'avatar', '←');
    av.style.background = '#2c2c2c';
    const ci = el('div', 'ci');
    ci.append(el('div', 'cn', t('chats')), el('div', 'cl', t('back_to_chats')));
    backLi.append(av, ci);
    backLi.addEventListener('click', () => { showArchived = false; renderChatList(); });
    ul.appendChild(backLi);
  }

  for (const c of filtered) {
    const li = el('li', c.id === cur ? 'sel' : '');
    const avWrap = el('div', 'av-online-wrap');
    const av = el('div', 'avatar');
    if (c.saved) {
      av.style.background = '#2aabee';
      av.innerHTML = savedChatIconSvg(28);
    } else if (c.official) {
      av.textContent = '';
      const im = el('img'); im.src = 'logo.png'; av.appendChild(im);
    } else {
      av.textContent = (c.name || '?').replace(/^🔒\s*/, '').trim().charAt(0).toUpperCase();
      if (c.hasAvatar) {
        window.nx.avatar(c.secret ? c.secPeer : c.id).then((r) => {
          if (r && r.ok && r.data) {
            av.textContent = '';
            const im = el('img'); im.src = r.data; av.appendChild(im);
          }
        });
      }
    }
    avWrap.appendChild(av);
    if (c.online) avWrap.appendChild(el('span', 'av-online-dot'));

    const info = el('div', 'ci');
    const top = el('div', 'ct');
    const wrapN = el('div', 'cn-wrap');
    const cnEl = el('span', 'cn', c.name);
    if (c.secret) cnEl.style.color = 'var(--txt)';
    wrapN.appendChild(cnEl);
    if (c.verified) {
      const v = el('span', 'verified-badge');
      v.innerHTML = verifiedBadgeSvg();
      wrapN.appendChild(v);
    }
    top.append(wrapN, el('span', 'ctime', c.ts ? fmtTime(c.ts) : ''));

    const bot = el('div', 'ct');
    const mHit = q ? msgMap.get(c.id) : null;
    const prevTxt = mHit && !(c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
      ? ('🔎 ' + mHit.text)
      : ((c.pin ? '📌 ' : '') + (c.mute ? '🔕 ' : '') + c.last);
    const lastSpan = el('span', 'cl', prevTxt);
    bot.appendChild(lastSpan);
    if (c.receipt && !c.unread && !q) {
      const rc = el('span', 'creceipt' + (c.receipt === '✓✓' ? ' read' : (c.receipt === '✗' ? ' err' : '')), c.receipt);
      bot.appendChild(rc);
    }
    if (c.unread) bot.appendChild(el('span', 'badge', String(c.unread)));

    info.append(top, bot);
    li.append(avWrap, info);

    li.addEventListener('click', () => openChat(c.id));
    li.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openChatContextMenu(c);
    });
    ul.appendChild(li);
  }

  // Remote search results by nickname (@nick) / people / public groups
  if (q && searchRemoteHits.length) {
    const hdr = el('li', 'search-sec-title', 'Користувачі та канали');
    ul.appendChild(hdr);
    for (const p of searchRemoteHits) {
      const li = el('li');
      const av = el('div', 'avatar', (p.name || p.nick || '?').replace(/^@/, '').charAt(0).toUpperCase());
      const ci = el('div', 'ci');
      const top = el('div', 'ct');
      const title = p.name || p.nick || p.id;
      top.append(el('span', 'cn', title), el('span', 'ctime', p.kind === 'pub' ? '📢' : '@'));
      const sub = p.nick ? ('@' + p.nick.replace(/^@/, '')) : (p.id ? p.id.slice(0, 12) : '');
      ci.append(top, el('div', 'cl', sub));
      li.append(av, ci);
      li.addEventListener('click', async () => {
        if (p.kind === 'pub') {
          const r = await window.nx.pubJoin(p.raw);
          if (r && r.ok) { await refreshState(); openChat(p.id); }
        } else {
          const r = await window.nx.peopleWrite(p.raw);
          if (r && r.ok && r.data) { await refreshState(); openChat(r.data); }
        }
      });
      ul.appendChild(li);
    }
  }
}

// ---------------- Chat Header, Menu & Operations ----------------
async function openChat(id) {
  cur = id;
  closeSubpage();
  $('#empty').classList.add('hidden');
  $('#chat').classList.remove('hidden');
  $('#s-main').classList.add('pane-open');

  const r = await window.nx.chat(id);
  if (!r.ok) return;
  curChatData = r.data;
  window.nx.setProtect(!!curChatData.secret);

  // Header update
  const chatNameEl = $('#chat-name');
  setRich(chatNameEl, curChatData.name);
  chatNameEl.style.color = curChatData.secret ? 'var(--acc)' : '';
  $('#chat-verified').classList.toggle('hidden', !curChatData.verified);
  if (curChatData.verified) $('#chat-verified').innerHTML = verifiedBadgeSvg();

  const sub = $('#chat-sub');
  sub.style.color = '';
  if (curChatData.secret) {
    if (curChatData.secState === 'wait') {
      setRich(sub, '🔒 ' + t('sec_wait'));
    } else if (curChatData.secState === 'closed') {
      setRich(sub, '🔒 ' + t('sec_ended'));
      sub.style.color = '#ff6666';
    } else {
      setRich(sub, '🔒 ' + (curChatData.seen ? (t('today') + ' ' + fmtTime(curChatData.seen)) : t('sec_active')));
      sub.style.color = 'var(--txt)';
    }
    sub.classList.remove('hidden');
  } else if (curChatData.group) {
    setRich(sub, (curChatData.channel ? '📢 ' : '👥 ') + curChatData.members.length + (curChatData.owner ? ' · ' + t('owner') : curChatData.admin ? ' · ' + t('admin') : ''));
    sub.classList.remove('hidden');
  } else if (!curChatData.saved && !curChatData.official) {
    if (curChatData.blocked) {
      setRich(sub, '🚫 ' + t('user_blocked_banner'));
      sub.style.color = '#ff7b7b';
    } else if (curChatData.online) {
      sub.textContent = t('ls_online');
      sub.style.color = 'var(--c-online, #2ed573)';
    } else {
      sub.textContent = curChatData.seen ? (fmtDay(curChatData.seen) + ' ' + fmtTime(curChatData.seen)) : 'Nortix';
    }
    sub.classList.remove('hidden');
  } else {
    sub.classList.add('hidden');
  }

  const fSend = $('#f-send');
  const bBar = $('#blocked-bar');
  const isBlockedChat = !!curChatData.blocked;
  if (bBar) {
    bBar.textContent = '';
    if (isBlockedChat) {
      const peerId = curChatData.secret ? (curChatData.secPeer || id) : id;
      bBar.appendChild(el('span', null, '🚫 ' + t('user_blocked_banner')));
      const uBtn = el('button', null, t('unblock_user'));
      uBtn.addEventListener('click', async () => {
        await window.nx.blockContact(peerId, false);
        openChat(curChatData.id);
      });
      bBar.appendChild(uBtn);
    }
    bBar.classList.toggle('hidden', !isBlockedChat);
  }
  if (fSend) fSend.classList.toggle('hidden', isBlockedChat || !!(curChatData.secret && curChatData.secState !== 'open'));

  // Header avatar
  const avBox = $('#chat-av');
  avBox.textContent = '';
  const avWrap = el('div', 'av-online-wrap');
  const av = el('div', 'avatar');
  if (curChatData.saved) {
    av.style.background = '#2aabee';
    av.innerHTML = savedChatIconSvg(26);
  } else if (curChatData.official) {
    const im = el('img'); im.src = 'logo.png'; av.appendChild(im);
  } else {
    const cleanName = (curChatData.name || '?').replace(/^🔒\s*/, '').trim();
    av.textContent = cleanName.charAt(0).toUpperCase();
    const avId = curChatData.secret ? (curChatData.secPeer || id) : id;
    if (curChatData.hasAvatar) {
      window.nx.avatar(avId).then((res) => {
        if (res && res.ok && res.data) {
          av.textContent = '';
          const im = el('img'); im.src = res.data; av.appendChild(im);
        }
      });
    }
  }
  avWrap.appendChild(av);
  if (curChatData.online) avWrap.appendChild(el('span', 'av-online-dot'));
  avBox.appendChild(avWrap);

  // Call buttons visibility (1:1 non-system chats)
  const is1to1 = !curChatData.saved && !curChatData.official && !curChatData.group;
  $('#btn-call-vid').classList.toggle('hidden', !is1to1);
  $('#btn-call-aud').classList.toggle('hidden', !is1to1);

  pinBarIdx = 0;
  window.__nxForceScroll = true;
  renderPinBar();
  renderMessages(curChatData.msgs || []);
  renderChatList();
  if (!curChatData.secret || curChatData.secState === 'open') $('#in-msg').focus();
}

function canPinInChat(cd) {
  if (!cd) return false;
  if (cd.official) return false;
  if (cd.channel) return !!(cd.owner || cd.admin);
  return true;
}

function jumpToMsg(id) {
  const target = document.querySelector(`.m[data-mid="${CSS.escape(String(id))}"]`);
  if (!target) return false;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash');
  return true;
}

function openForwardDialog(m) {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('forward')));
    const chats = (st && Array.isArray(st.chats)) ? st.chats.filter((c) => !c.saved) : [];
    if (!chats.length) {
      box.appendChild(el('div', 'muted small', t('search_none')));
      return;
    }
    for (const c of chats) {
      const b = el('button', 'modal-menu-item', (c.name || c.id).slice(0, 60));
      b.addEventListener('click', async () => {
        close();
        const text = isPollText(m.text) ? m.text : '↪ ' + m.text;
        const r = await window.nx.send(c.id, text, {});
        toast(r ? t('copied') : errText('send'));
      });
      box.appendChild(b);
    }
  });
}

function openChatSearch() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('search_messages')));
    const inp = el('input', 'search-pill');
    inp.placeholder = t('search_messages');
    const list = el('div', 'chat-search-results');
    box.append(inp, list);
    const msgs = (curChatData && curChatData.msgs) || [];
    const run = () => {
      const q = inp.value.trim().toLowerCase();
      list.textContent = '';
      if (!q) return;
      let n = 0;
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (!m || m.k === 'sys') continue;
        const txt = String(m.text || m.reply || m.fn || '');
        if (!txt.toLowerCase().includes(q)) continue;
        n++;
        const row = el('div', 'chat-search-row');
        row.appendChild(el('span', 'muted small', fmtDay(m.ts || 0) + ' ' + fmtTime(m.ts || 0)));
        row.appendChild(el('span', 'chat-search-text', txt.replace(/\s+/g, ' ').slice(0, 140)));
        row.addEventListener('click', () => { const id = m.id; close(); setTimeout(() => jumpToMsg(id), 60); });
        list.appendChild(row);
        if (n >= 100) break;
      }
      if (!n) list.appendChild(el('div', 'muted small', t('search_none')));
    };
    inp.addEventListener('input', run);
    setTimeout(() => inp.focus(), 50);
  });
}

function renderPinBar() {
  const bar = $('#pin-bar');
  if (!bar) return;
  const pins = (curChatData && Array.isArray(curChatData.pinnedMsgs)) ? curChatData.pinnedMsgs : [];
  if (!pins.length) { bar.classList.add('hidden'); pinBarIdx = 0; return; }
  if (pinBarIdx >= pins.length) pinBarIdx = 0;
  const p = pins[pinBarIdx];
  bar.classList.remove('hidden');
  setRich($('#pin-bar-title'), pins.length > 1
    ? `📌 ${t('pin_bar_multi', pins.length)} (${pinBarIdx + 1}/${pins.length})`
    : `📌 ${t('pin_bar_title')}`);
  setRich($('#pin-bar-prev'), String(p.text || p.fn || '📌').replace(/\s+/g, ' ').slice(0, 90));
  bar.onclick = (ev) => {
    if (ev.target && ev.target.id === 'btn-pin-clear') return;
    jumpToMsg(p.id);
    if (pins.length > 1) { pinBarIdx = (pinBarIdx + 1) % pins.length; renderPinBar(); }
  };
  const clr = $('#btn-pin-clear');
  clr.classList.toggle('hidden', !canPinInChat(curChatData));
  clr.onclick = async (ev) => {
    ev.stopPropagation();
    await promptPinAction(p, true);
  };
}

async function promptPinAction(m, isPinned) {
  if (!m || !curChatData) return;
  const isPersonal = !curChatData.saved && !curChatData.group && !curChatData.secret && !curChatData.official;
  if (isPersonal) {
    openModal((box, close) => {
      box.appendChild(el('div', 'modal-title', '📌 ' + t(isPinned ? 'unpin_q' : 'pin_msg')));
      const bBoth = el('button', 'modal-menu-item', t(isPinned ? 'unpin_for_both' : 'pin_for_both', curChatData.name || ''));
      bBoth.addEventListener('click', async () => { close(); await window.nx.chatOp(cur, 'pin-msg', m.id, { pin: !isPinned, both: true }); });
      const bMe = el('button', 'modal-menu-item', t(isPinned ? 'unpin_only_me' : 'pin_only_me'));
      bMe.addEventListener('click', async () => { close(); await window.nx.chatOp(cur, 'pin-msg', m.id, { pin: !isPinned, both: false }); });
      box.append(bBoth, bMe);
    });
    return;
  }
  await window.nx.chatOp(cur, 'pin-msg', m.id, { pin: !isPinned, both: true });
}

function openChatContextMenu(chat) {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', chat.name));
    const addBtn = (label, fn, isDanger) => {
      const b = el('button', 'modal-menu-item' + (isDanger ? ' danger' : ''), label);
      b.addEventListener('click', () => { close(); fn(); });
      box.appendChild(b);
    };
    addBtn(chat.pin ? '📌  ' + t('unpin') : '📌  ' + t('pin'), async () => {
      await window.nx.chatOp(chat.id, 'pin');
    });
    if (!chat.saved) {
      addBtn(chat.mute ? '🔔  ' + t('unmute') : '🔕  ' + t('mute'), async () => {
        await window.nx.chatOp(chat.id, 'mute');
      });
    }
    addBtn(chat.arch ? '📤  ' + t('unarchive') : '🗄  ' + t('archive'), async () => {
      const ar = await window.nx.chatOp(chat.id, 'arch');
      toast(ar ? t('archived_toast') : t('unarchived_toast'));
    });
    if (!chat.saved && !chat.official && !chat.group) {
      const peerId = chat.secret ? (chat.secPeer || chat.id) : chat.id;
      addBtn(chat.blocked ? '🔓  ' + t('unblock_user') : '🚫  ' + t('block_user'), async () => {
        if (chat.blocked || confirm(t('block_confirm'))) {
          await window.nx.blockContact(peerId, !chat.blocked);
          if (cur === chat.id) openChat(chat.id);
        }
      }, !chat.blocked);
    }
    addBtn('🗑  ' + (chat.secret ? t('sec_delete') : t('delete')), async () => {
      const prompt = chat.secret ? t('sec_del_msg') : (chat.group ? (chat.channel ? t('delete_channel') : t('delete_group')) : 'Видалити цей чат?');
      if (confirm(prompt)) {
        if (chat.secret) await window.nx.endSecret(chat.id);
        else await window.nx.chatOp(chat.id, 'delete-chat');
        if (cur === chat.id) closeChatView();
      }
    }, true);
  });
}

function openSecretKeyDialog() {
  if (!curChatData || !curChatData.secret) return;
  const fpHex = String(curChatData.secFp || '').toUpperCase().padEnd(64, '0');
  const cols = ['#0a0f0c', '#3df0a6', '#2aabee', '#ffffff'];
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', '🔑  ' + t('sec_key')));
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 8 8');
    svg.setAttribute('width', '192');
    svg.setAttribute('height', '192');
    svg.style.display = 'block';
    svg.style.margin = '10px auto';
    svg.style.borderRadius = '12px';
    svg.style.border = '1px solid #333';
    for (let r = 0; r < 8; r++) {
      for (let k = 0; k < 8; k++) {
        const bit = (r * 8 + k) * 2;
        const bIdx = bit >> 3;
        const bVal = parseInt(fpHex.slice(bIdx * 2, bIdx * 2 + 2), 16) || 0;
        const idx = (bVal >> (bit & 7)) & 3;
        const rect = document.createElementNS(svgNS, 'rect');
        rect.setAttribute('x', String(k));
        rect.setAttribute('y', String(r));
        rect.setAttribute('width', '1');
        rect.setAttribute('height', '1');
        rect.setAttribute('fill', cols[idx]);
        svg.appendChild(rect);
      }
    }
    box.appendChild(svg);
    const lines = [];
    for (let i = 0; i < 64; i += 16) {
      lines.push([fpHex.slice(i, i + 4), fpHex.slice(i + 4, i + 8), fpHex.slice(i + 8, i + 12), fpHex.slice(i + 12, i + 16)].join(' '));
    }
    const fpPre = el('pre', null, lines.join('\n'));
    fpPre.style.textAlign = 'center';
    fpPre.style.color = 'var(--txt)';
    fpPre.style.fontFamily = 'monospace';
    fpPre.style.fontSize = '13px';
    fpPre.style.margin = '8px 0';
    box.appendChild(fpPre);
    const info = el('p', 'muted small', t('sec_key_info', curChatData.name.replace(/^🔒\s*/, '')));
    info.style.textAlign = 'center';
    box.appendChild(info);
    const acts = el('div', 'modal-actions');
    const ok = el('button', 'modal-act-btn', t('ok'));
    ok.addEventListener('click', close);
    acts.appendChild(ok);
    box.appendChild(acts);
  });
}

// Header 3-dots Menu
$('#btn-chat-more').addEventListener('click', () => {
  if (!curChatData) return;
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', curChatData.name));
    const addBtn = (label, fn, isDanger) => {
      const b = el('button', 'modal-menu-item' + (isDanger ? ' danger' : ''), label);
      b.addEventListener('click', () => { close(); fn(); });
      box.appendChild(b);
    };
    addBtn('🔎  ' + t('search_messages'), () => openChatSearch());
    if (curChatData.secret) {
      addBtn('🔑  ' + t('sec_key'), () => openSecretKeyDialog());
    }
    if (!curChatData.official) {
      const ttlSec = curChatData.ttl || 0;
      const curTtlLabel = (TTLS.find((x) => x.s === ttlSec) || { l: 'Вимкнено' }).l;
      addBtn(`⏱  ${t('t_title')}: ${curTtlLabel}`, () => openTtlDialog());
    }
    addBtn(curChatData.pin ? '📌  ' + t('unpin') : '📌  ' + t('pin'), async () => {
      curChatData.pin = await window.nx.chatOp(curChatData.id, 'pin');
    });
    if (!curChatData.saved) {
      addBtn(curChatData.mute ? '🔔  ' + t('unmute') : '🔕  ' + t('mute'), async () => {
        curChatData.mute = await window.nx.chatOp(curChatData.id, 'mute');
      });
    }
    addBtn(curChatData.arch ? '📤  ' + t('unarchive') : '🗄  ' + t('archive'), async () => {
      curChatData.arch = await window.nx.chatOp(curChatData.id, 'arch');
      toast(curChatData.arch ? t('archived_toast') : t('unarchived_toast'));
      if (curChatData.arch) closeChatView();
    });
    if (curChatData.group) {
      addBtn('⚙  ' + t('manage'), () => openGroupManagePage(curChatData.id));
    }
    if (!curChatData.saved && !curChatData.official && !curChatData.group && !curChatData.secret) {
      addBtn('🔒  ' + t('sec_start'), async () => {
        const res = await window.nx.startSecret(curChatData.id);
        if (res && res.ok && res.data) openChat(res.data);
      });
      addBtn('🔑  ' + t('safety_title'), () => openSafetyDialog());
      addBtn('✎  ' + t('rename'), () => openRenameChatDialog());
      addBtn(curChatData.blocked ? '🔓  ' + t('unblock_user') : '🚫  ' + t('block_user'), async () => {
        if (curChatData.blocked || confirm(t('block_confirm'))) {
          await window.nx.blockContact(curChatData.id, !curChatData.blocked);
          openChat(curChatData.id);
        }
      }, !curChatData.blocked);
    }
    if (curChatData.secret) {
      const secPeer = curChatData.secPeer || curChatData.id;
      addBtn(curChatData.blocked ? '🔓  ' + t('unblock_user') : '🚫  ' + t('block_user'), async () => {
        if (curChatData.blocked || confirm(t('block_confirm'))) {
          await window.nx.blockContact(secPeer, !curChatData.blocked);
          openChat(curChatData.id);
        }
      }, !curChatData.blocked);
      addBtn('🗑  ' + t('sec_delete'), async () => {
        if (confirm(t('sec_del_msg'))) {
          await window.nx.endSecret(curChatData.id);
          closeChatView();
        }
      }, true);
    }
  });
});

function openTtlDialog() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('t_title')));
    const curSec = (curChatData && curChatData.ttl) || 0;
    for (const item of TTLS) {
      const rRow = el('div', 'nx-radio-row');
      const r = el('span', 'nx-radio' + (curSec === item.s ? ' on' : ''));
      const lbl = el('span', null, item.l);
      rRow.append(r, lbl);
      rRow.addEventListener('click', async () => {
        close();
        await window.nx.chatOp(cur, 'ttl', null, item.s);
      });
      box.appendChild(rRow);
    }
    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    acts.appendChild(cancel);
    box.appendChild(acts);
  });
}

function openSafetyDialog() {
  window.nx.safety(cur).then((r) => {
    if (!r.ok) return;
    openModal((box, close) => {
      box.appendChild(el('div', 'modal-title', '🔑 ' + t('safety_title')));
      const numP = el('p', null, r.data.safety || '');
      numP.style.fontFamily = 'monospace';
      numP.style.fontSize = '18px';
      numP.style.letterSpacing = '1px';
      numP.style.whiteSpace = 'pre-wrap';
      numP.style.textAlign = 'center';
      numP.style.margin = '14px 0';
      box.appendChild(numP);
      box.appendChild(el('p', 'muted small', t('safety_hint')));
      const acts = el('div', 'modal-actions');
      const ok = el('button', 'modal-act-btn', t('ok'));
      ok.addEventListener('click', close);
      acts.appendChild(ok);
      box.appendChild(acts);
    });
  });
}

function openRenameChatDialog() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('rename')));
    const inName = el('input', 'modal-line-input');
    inName.value = curChatData.name;
    box.appendChild(inName);
    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const ok = el('button', 'modal-act-btn', t('ok'));
    ok.addEventListener('click', async () => {
      const v = inName.value.trim();
      if (v) await window.nx.chatOp(cur, 'rename', null, v);
      close();
    });
    acts.append(cancel, ok);
    box.appendChild(acts);
    setTimeout(() => inName.focus(), 50);
  });
}

// ---------------- Messages Rendering ----------------
function fmtSize(b) {
  b = Number(b || 0);
  if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
  if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
  return Math.max(1, Math.round(b / 1024)) + ' KB';
}

function loadImgSrc(m, cb) {
  window.nx.media(m.id).then((r) => {
    if (r && r.ok && r.data) cb('data:' + r.data.mime + ';base64,' + r.data.b64);
    else window.nx.mediaUrl(m.id, m.fn).then((u) => { if (u && u.ok && u.data) cb(u.data); });
  });
}

function openPhotoGallery(items, startIdx = 0) {
  if (!items || !items.length) return;
  let idx = Math.max(0, Math.min(startIdx, items.length - 1));
  const ov = el('div', 'gal-overlay');
  const top = el('div', 'gal-top');
  const counter = el('span', null, `${idx + 1} / ${items.length}`);
  const acts = el('div');
  const saveBtn = el('button', 'modal-act-btn', t('save'));
  const closeBtn = el('button', 'modal-act-btn', '✕');
  acts.append(saveBtn, closeBtn);
  top.append(counter, acts);

  const stage = el('div', 'gal-stage');
  const mainImg = el('img');
  const prevBtn = el('button', 'gal-nav prev', '‹');
  const nextBtn = el('button', 'gal-nav next', '›');
  stage.append(prevBtn, mainImg, nextBtn);

  const thumbs = el('div', 'gal-thumbs');
  const thumbEls = items.map((it, i) => {
    const im = el('img');
    loadImgSrc(it, (src) => { im.src = src; if (i === idx && !mainImg.src) mainImg.src = src; });
    im.addEventListener('click', () => show(i));
    thumbs.appendChild(im);
    return im;
  });

  const show = (n) => {
    idx = (n + items.length) % items.length;
    counter.textContent = `${idx + 1} / ${items.length}`;
    prevBtn.style.display = items.length > 1 ? '' : 'none';
    nextBtn.style.display = items.length > 1 ? '' : 'none';
    thumbs.style.display = items.length > 1 ? 'flex' : 'none';
    thumbEls.forEach((im, i) => im.classList.toggle('active', i === idx));
    const tSrc = thumbEls[idx] && thumbEls[idx].src;
    if (tSrc) mainImg.src = tSrc;
    else loadImgSrc(items[idx], (src) => { mainImg.src = src; });
  };
  const onKey = (ev) => {
    if (ev.key === 'Escape') cleanup();
    else if (ev.key === 'ArrowLeft' && items.length > 1) show(idx - 1);
    else if (ev.key === 'ArrowRight' && items.length > 1) show(idx + 1);
  };
  const cleanup = () => {
    document.removeEventListener('keydown', onKey);
    ov.remove();
  };
  prevBtn.addEventListener('click', (ev) => { ev.stopPropagation(); show(idx - 1); });
  nextBtn.addEventListener('click', (ev) => { ev.stopPropagation(); show(idx + 1); });
  saveBtn.addEventListener('click', (ev) => { ev.stopPropagation(); window.nx.saveMedia(cur, items[idx].id); });
  closeBtn.addEventListener('click', cleanup);
  ov.addEventListener('click', (ev) => { if (ev.target === ov || ev.target === stage) cleanup(); });
  document.addEventListener('keydown', onKey);

  ov.append(top, stage, thumbs);
  document.body.appendChild(ov);
  show(idx);
}

function isHiddenMarker(t){ const x=String(t||''); return x.startsWith('\u0001VOTE')||x.startsWith('\u0001POLLEND'); }
function isPollText(t){ return String(t||'').startsWith('\u0001POLL'); }
function pollData(t){ try{ const j=JSON.parse(String(t||'').replace(/^\u0001POLL/,'').split('\n')[0]); return j; }catch(e){ return null; } }
function renderPoll(m){
  const j=pollData(m.text); const wrap=el('div','poll');
  const q=j&&j.q?String(j.q):'Poll';
  wrap.appendChild(el('div','poll-q','\ud83d\udcca '+q));
  const opts=j&&Array.isArray(j.opts)?j.opts:[];
  for(const o of opts) wrap.appendChild(el('div','poll-opt','\u2022 '+String(o)));
  return wrap;
}
function renderMessages(msgs) {
  const box = $('#msgs');
  const oldTop = box.scrollTop;
  const nearBottom = box.scrollHeight - oldTop - box.clientHeight < 120;
  const stick = window.__nxForceScroll || nearBottom || !box.children.length;
  window.__nxForceScroll = false;
  box.textContent = '';
  let day = '';

  for (let mi = 0; mi < msgs.length; mi++) {
    const m = msgs[mi];
    if (m.k !== 'sys' && isHiddenMarker(m.text)) continue;
    const dStr = fmtDay(m.ts || 0);
    if (dStr !== day) {
      day = dStr;
      box.appendChild(el('div', 'day', day));
    }
    if (m.k === 'sys') {
      let text = m.text;
      if (m.text.startsWith('ttl:')) {
        text = `${t('t_title')}: ${(TTLS.find((x) => x.s === Number(m.text.slice(4))) || { l: m.text.slice(4) + ' s' }).l}`;
      } else if (m.text.startsWith('pin:')) {
        const pv = m.text.slice(4);
        text = '📌 ' + t('msg_pinned') + (pv ? ': ' + pv : '');
      } else if (m.text === 'sec_wait') {
        text = '🔒 ' + t('sec_wait');
      } else if (m.text === 'sec_open') {
        text = '🔒 ' + t('sec_started');
      } else if (m.text === 'sec_end') {
        text = '🔒 ' + t('sec_ended');
      } else if (m.text === 'sec_shot') {
        text = '📸 ' + t('sec_shot_peer');
      } else if (m.text === 'sec_shot_me') {
        text = '📸 ' + t('sec_shot_me');
      } else if (m.text.startsWith('vcall:')) {
        const s = Number(m.text.slice(6)) || 0;
        text = `📹 ${t('call_log_vid')} (${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')})`;
      } else if (m.text.startsWith('call:')) {
        const s = Number(m.text.slice(5)) || 0;
        text = `📞 ${t('call_log_aud')} (${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')})`;
      } else if (m.text === 'missed') {
        text = '📵 ' + t('call_missed');
      } else if (m.text === 'noans') {
        text = '📞 ' + t('call_noans');
      }
      box.appendChild(el('div', 'sys-msg', text));
      continue;
    }

    // Group consecutive photos sharing the same album ID OR sent within 60 s from the same sender
    let albumGroup = null;
    if (!m.once && m.k === 'img') {
      const grp = [m];
      while (mi + 1 < msgs.length && grp.length < 10) {
        const nx = msgs[mi + 1];
        if (nx.once || nx.k !== 'img' || !!nx.out !== !!m.out || (nx.au || '') !== (m.au || '')) break;
        const sameAlb = !!(m.alb && nx.alb === m.alb);
        const closeTime = !m.alb && !nx.alb && !nx.text && Math.abs((nx.ts || 0) - (grp[grp.length - 1].ts || 0)) <= 60000;
        if (sameAlb || closeTime) {
          grp.push(nx);
          mi++;
        } else break;
      }
      if (grp.length > 1) albumGroup = grp;
    }

    const e = el('div', 'm' + (m.out ? ' out' : ''));
    e.dataset.mid = m.id;
    if (curChatData && curChatData.group && !m.out && m.au) {
      const sender = curChatData.members.find((x) => x.id === m.au);
      e.appendChild(el('div', 'au', (sender && sender.name) || m.au.slice(0, 8)));
    }
    if (m.reply) {
      const q = el('div', 'q-reply', '⤷ ' + m.reply);
      if (m.rid) q.addEventListener('click', (ev) => { ev.stopPropagation(); jumpToMsg(m.rid); });
      e.appendChild(q);
    }

    // View Once Message
    if (m.once) {
      const pill = el('div', 'once-pill', m.onceOpened ? '🔥 ' + t('once_opened') : '🔥 ' + t('once_tap'));
      e.appendChild(pill);
      if (!m.onceOpened) {
        pill.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const res = await window.nx.chatOp(cur, 'open-once', m.id);
          if (res && res.ok && res.data) {
            openModal((mBox, close) => {
              mBox.appendChild(el('div', 'modal-title', '🔥 ' + t('once_title')));
              if (res.data.img) {
                const im = el('img'); im.src = res.data.img; im.style.maxWidth = '100%'; im.style.borderRadius = '14px';
                mBox.appendChild(im);
              }
              if (res.data.text) {
                const p = elPlain('p', null, res.data.text); p.style.fontSize = '18px'; mBox.appendChild(p);
              }
              const acts = el('div', 'modal-actions');
              const ok = el('button', 'modal-act-btn', t('ok'));
              ok.addEventListener('click', close);
              acts.appendChild(ok);
              mBox.appendChild(acts);
            });
          }
        });
      }
    } else if (albumGroup) {
      const n = albumGroup.length;
      const gCls = n === 2 ? 'g2' : n === 3 ? 'g3' : n === 4 ? 'g4' : 'gm';
      const grid = el('div', 'album-grid ' + gCls);
      const showMax = Math.min(n, 6);
      for (let ai = 0; ai < showMax; ai++) {
        const am = albumGroup[ai];
        const tile = el('div', 'album-tile');
        const im = el('img');
        im.alt = am.fn || '';
        loadImgSrc(am, (src) => { im.src = src; });
        tile.appendChild(im);
        if (ai === showMax - 1 && n > showMax) {
          tile.appendChild(el('div', 'album-more', '+' + (n - showMax)));
        }
        tile.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openPhotoGallery(albumGroup, ai);
        });
        grid.appendChild(tile);
      }
      e.appendChild(grid);
      const cap = albumGroup.find((x) => x.text);
      if (cap && cap.text) e.appendChild(renderRichNode(cap.text));
    } else if (m.k === 'img') {
      const img = el('img', 'chat-img');
      img.alt = m.fn || '';
      img.style.cursor = 'pointer';
      e.appendChild(img);
      loadImgSrc(m, (src) => { img.src = src; });
      img.addEventListener('click', (ev) => { ev.stopPropagation(); openPhotoGallery([m], 0); });
      if (m.text) e.appendChild(renderRichNode(m.text));
    } else if (m.k === 'vid') {
      const pMap = (curChatData && curChatData.pct) || {};
      const pct = pMap[m.id];
      if (pct != null) e.appendChild(el('div', 'muted small', (m.out ? `⏳ ${pct}%` : `⬇ ${pct}%`) + ' · ' + fmtSize(m.sz || 0)));
      const vid = el('video', 'chat-vid');
      vid.controls = true;
      e.appendChild(vid);
      window.nx.mediaUrl(m.id, m.fn).then((u) => {
        if (u && u.ok && u.data) vid.src = u.data;
        else window.nx.media(m.id).then((r) => { if (r && r.ok && r.data) vid.src = 'data:' + r.data.mime + ';base64,' + r.data.b64; });
      });
      const vf = el('div', 'file', `🎬 ${m.fn || 'video.mp4'} (${fmtSize(m.sz || 0)})`);
      vf.style.marginTop = '4px';
      vf.addEventListener('click', (ev) => { ev.stopPropagation(); handleSaveMedia(m); });
      e.appendChild(vf);
      if (m.text) e.appendChild(renderRichNode(m.text));
    } else if (m.k === 'aud') {
      const aud = el('audio', 'chat-aud');
      aud.controls = true;
      e.appendChild(aud);
      window.nx.mediaUrl(m.id, m.fn).then((u) => {
        if (u && u.ok && u.data) aud.src = u.data;
        else window.nx.media(m.id).then((r) => { if (r && r.ok && r.data) aud.src = 'data:' + r.data.mime + ';base64,' + r.data.b64; });
      });
    } else if (m.k === 'file') {
      const pMap = (curChatData && curChatData.pct) || {};
      const pct = pMap[m.id];
      const pfx = (m.out && m.up === 1) ? (pct != null ? `⏳ ${pct}% ` : '⏳ ') : (m.up === 2 ? '✗ ' : (!m.out && m.got !== 1 && pct != null ? `⬇ ${pct}% ` : ''));
      const locked = !!m.pw;
      const f = el('div', 'file' + (locked ? ' locked' : ''), `${locked ? '🔒 ' : '📎 '}${pfx}${m.fn || 'file'} (${fmtSize(m.sz || 0)})${locked ? ' · ' + t('file_locked_badge') : ''}`);
      f.addEventListener('click', (ev) => {
        ev.stopPropagation();
        handleSaveMedia(m);
      });
      e.appendChild(f);
      if (m.text) e.appendChild(renderRichNode(m.text));
    } else if (isPollText(m.text)) {
      e.appendChild(renderPoll(m));
    } else if (m.text) {
      e.appendChild(renderRichNode(m.text));
    }

    // Time & Status
    const stIcon = m.out ? (m.up === 1 ? '⏳ ' : m.up === 2 ? '✗ ' : m.st === 2 ? '✓✓ ' : m.st === 1 ? '✓ ' : '⏳ ') : '';
    let ttlStr = '';
    if (m.xat && m.xat > Date.now()) {
      const sLeft = Math.max(0, Math.ceil((m.xat - Date.now()) / 1000));
      ttlStr = '⏱ ' + (sLeft < 60 ? sLeft + 's' : sLeft < 3600 ? Math.ceil(sLeft / 60) + 'm' : Math.ceil(sLeft / 3600) + 'h') + '  ';
    } else if (m.tl > 0) ttlStr = '⏱  ';
    const pinIcon = (curChatData && Array.isArray(curChatData.pinnedIds) && curChatData.pinnedIds.includes(m.id)) ? '📌 ' : '';
    const tm = el('div', 'tm', `${pinIcon}${m.edited ? '✎ ' : ''}${ttlStr}${stIcon}${fmtTime(m.ts || 0)}`);
    e.appendChild(tm);

    // Reactions display
    if (m.rx && Object.keys(m.rx).length > 0) {
      const rxBar = el('div', 'rx-bar');
      const counts = {};
      for (const emoji of Object.values(m.rx)) counts[emoji] = (counts[emoji] || 0) + 1;
      for (const [em, cnt] of Object.entries(counts)) {
        const chip = el('span', 'rx-chip', cnt > 1 ? `${em} ${cnt}` : em);
        chip.addEventListener('click', (ev) => {
          ev.stopPropagation();
          window.nx.chatOp(cur, 'react', m.id, em);
        });
        rxBar.appendChild(chip);
      }
      e.appendChild(rxBar);
    }

    // Message click / context menu
    e.addEventListener('click', () => openMsgMenu(m));
    e.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      openMsgMenu(m);
    });
    box.appendChild(e);
  }
  if (stick) box.scrollTop = box.scrollHeight;
  else box.scrollTop = oldTop;
}

// ---------------- Message Context Menu & Reactions ----------------
function openMsgMenu(m) {
  openModal((box, close) => {
    // Quick reactions row + chevron
    const rxPill = el('div', 'rx-quick-pill');
    for (const em of QUICK_EMOJIS) {
      const b = el('button', 'rx-quick-btn', em);
      b.addEventListener('click', async () => {
        rememberEmoji(em);
        close();
        await window.nx.chatOp(cur, 'react', m.id, em);
      });
      rxPill.appendChild(b);
    }
    const chev = el('button', 'rx-quick-btn', '⋯');
    chev.addEventListener('click', () => {
      rxPill.classList.add('hidden');
      box.prepend(renderEmojiPanel((picked) => {
        close();
        window.nx.chatOp(cur, 'react', m.id, picked);
      }));
    });
    rxPill.appendChild(chev);
    box.appendChild(rxPill);

    // Action cards
    const addAction = (label, fn, isDanger) => {
      const b = el('button', 'modal-menu-item' + (isDanger ? ' danger' : ''), label);
      b.addEventListener('click', () => { close(); fn(); });
      box.appendChild(b);
    };

    addAction('💬  ' + t('reply'), () => {
      replyTo = { id: m.id, text: (m.text || m.fn || '•••').slice(0, 100) };
      setRich($('#reply-bar-text'), '⤷ ' + replyTo.text);
      $('#reply-bar').classList.remove('hidden');
      $('#in-msg').focus();
    });

    if (m.text && !m.once) {
      addAction('⧉  ' + t('copy'), () => {
        window.nx.copyText(m.text);
        toast(t('copied'));
      });
      addAction('↪  ' + t('forward'), () => openForwardDialog(m));
    }

    if (!m.once && canPinInChat(curChatData)) {
      const pinnedNow = Array.isArray(curChatData.pinnedIds) && curChatData.pinnedIds.includes(m.id);
      addAction('📌  ' + t(pinnedNow ? 'unpin_msg' : 'pin_msg'), () => promptPinAction(m, pinnedNow));
    }

    if (m.out && m.text && !m.once && !m.k) {
      addAction('✎  ' + t('edit'), () => {
        editMsgObj = m;
        $('#in-msg').value = m.text;
        setRich($('#reply-bar-text'), '✎ ' + m.text);
        $('#reply-bar').classList.remove('hidden');
        $('#in-msg').focus();
      });
    }

    addAction('🗑  ' + t('delete_me'), async () => {
      await window.nx.chatOp(cur, 'del-msg-me', m.id);
    }, true);

    if (m.out) {
      addAction('🗑  ' + t('delete_all'), async () => {
        await window.nx.chatOp(cur, 'del-msg-all', m.id);
      }, true);
    }
  });
}

function renderEmojiPanel(onPick) {
  const wrap = el('div', 'emoji-panel');
  const tabs = el('div', 'emoji-tabs');
  const g = el('div', 'emoji-grid emoji-grid-scroll');
  const groups = window.NX_EMOJI_GROUPS || [];
  let curTab = 0;
  const show = (idx) => {
    curTab = idx;
    g.textContent = '';
    const list = idx === 0 ? recentEmojis() : (groups[idx - 1] || []);
    for (const em of list) {
      const c = el('button', 'emoji-cell', em);
      c.addEventListener('click', () => { rememberEmoji(em); onPick(em); });
      g.appendChild(c);
    }
    Array.from(tabs.children).forEach((b, i) => b.classList.toggle('on', i === idx));
    g.scrollTop = 0;
  };
  EMOJI_TABS.forEach((ic, i) => {
    const b = el('button', 'emoji-tab', ic);
    b.addEventListener('click', () => show(i));
    tabs.appendChild(b);
  });
  wrap.append(tabs, g);
  show(0);
  return wrap;
}

// ---------------- Rich Text Parser (Spoilers, Underline, Strikethrough, Bold, Italic, Code, Links) ----------------
const RICH_TOKEN_RE = /(\|\|[\s\S]+?\|\||__[\s\S]+?__|~~[\s\S]+?~~|\*\*[\s\S]+?\*\*|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"]+|\*[^*\n]+\*)/g;

function renderRichInline(parent, str) {
  if (!str) return;
  let last = 0;
  RICH_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = RICH_TOKEN_RE.exec(str)) !== null) {
    if (m.index > last) parent.appendChild(document.createTextNode(str.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('||') && tok.endsWith('||') && tok.length > 4) {
      const sp = document.createElement('span');
      sp.className = 'nx-spoiler';
      renderRichInline(sp, tok.slice(2, -2));
      sp.addEventListener('click', (ev) => {
        ev.stopPropagation();
        sp.classList.toggle('revealed');
      });
      parent.appendChild(sp);
    } else if (tok.startsWith('__') && tok.endsWith('__') && tok.length > 4) {
      const u = document.createElement('u');
      renderRichInline(u, tok.slice(2, -2));
      parent.appendChild(u);
    } else if (tok.startsWith('~~') && tok.endsWith('~~') && tok.length > 4) {
      const s = document.createElement('s');
      renderRichInline(s, tok.slice(2, -2));
      parent.appendChild(s);
    } else if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      const b = document.createElement('strong');
      renderRichInline(b, tok.slice(2, -2));
      parent.appendChild(b);
    } else if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      const c = document.createElement('code');
      c.className = 'nx-code';
      c.textContent = tok.slice(1, -1);
      parent.appendChild(c);
    } else if (tok.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(tok);
      if (lm) {
        const a = document.createElement('a');
        a.className = 'nx-link';
        a.textContent = lm[1];
        a.title = lm[2];
        a.addEventListener('click', (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          window.nx.openExternal(lm[2]);
        });
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(tok));
      }
    } else if (tok.startsWith('http://') || tok.startsWith('https://')) {
      const a = document.createElement('a');
      a.className = 'nx-link';
      a.textContent = tok;
      a.addEventListener('click', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        window.nx.openExternal(tok);
      });
      parent.appendChild(a);
    } else if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      const em = document.createElement('em');
      renderRichInline(em, tok.slice(1, -1));
      parent.appendChild(em);
    } else {
      parent.appendChild(document.createTextNode(tok));
    }
    last = m.index + tok.length;
  }
  if (last < str.length) parent.appendChild(document.createTextNode(str.slice(last)));
}

function renderRichNode(text) {
  const d = document.createElement('div');
  d.className = 'nx-rich-text';
  renderMarkdown(d, String(text || ''));
  return d;
}

// Block-level markdown: fenced code, headings, blockquote, lists, hr + inline formatting.
function renderMarkdown(root, text) {
  const lines = text.split('\n');
  let i = 0;
  const n = lines.length;
  while (i < n) {
    const line = lines[i];
    if (/^```/.test(line)) {                       // fenced code block
      const buf = [];
      i++;
      while (i < n && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;                                          // closing fence
      const pre = el('pre', 'md-pre');
      const code = el('code', 'md-code');
      code.textContent = buf.join('\n');
      pre.appendChild(code);
      root.appendChild(pre);
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { // horizontal rule
      root.appendChild(el('hr', 'md-hr'));
      i++;
      continue;
    }
    const h = /^(#{1,4})\s+(.+)$/.exec(line);       // heading
    if (h) {
      const d = el('div', 'md-h md-h' + h[1].length);
      renderRichInline(d, h[2]);
      root.appendChild(d);
      i++;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {                    // blockquote
      const q = el('blockquote', 'md-quote');
      while (i < n && /^\s*>\s?/.test(lines[i])) {
        const p = el('div', null);
        renderRichInline(p, lines[i].replace(/^\s*>\s?/, ''));
        q.appendChild(p);
        i++;
      }
      root.appendChild(q);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {                // unordered list
      const ul = el('ul', 'md-list');
      while (i < n && /^\s*[-*+]\s+/.test(lines[i])) {
        const li = el('li', null);
        renderRichInline(li, lines[i].replace(/^\s*[-*+]\s+/, ''));
        ul.appendChild(li);
        i++;
      }
      root.appendChild(ul);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {              // ordered list
      const ol = el('ol', 'md-list');
      while (i < n && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const li = el('li', null);
        renderRichInline(li, lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        ol.appendChild(li);
        i++;
      }
      root.appendChild(ol);
      continue;
    }
    if (line.trim() === '') { i++; continue; }      // blank line = spacing
    const p = el('div', 'md-p');                    // paragraph
    renderRichInline(p, line);
    root.appendChild(p);
    i++;
  }
}

function wrapTextareaMarker(ta, marker) {
  const val = ta.value;
  const s = ta.selectionStart || 0;
  const e = ta.selectionEnd || 0;
  if (e > s) {
    const sel = val.slice(s, e);
    if (sel.startsWith(marker) && sel.endsWith(marker) && sel.length >= marker.length * 2) {
      const inner = sel.slice(marker.length, sel.length - marker.length);
      ta.value = val.slice(0, s) + inner + val.slice(e);
      ta.setSelectionRange(s, s + inner.length);
    } else {
      ta.value = val.slice(0, s) + marker + sel + marker + val.slice(e);
      ta.setSelectionRange(s, e + marker.length * 2);
    }
  } else if (val.trim()) {
    if (val.startsWith(marker) && val.endsWith(marker) && val.length >= marker.length * 2) {
      ta.value = val.slice(marker.length, val.length - marker.length);
    } else {
      ta.value = marker + val + marker;
    }
  } else {
    ta.value = marker + marker;
    ta.setSelectionRange(marker.length, marker.length);
  }
  ta.focus();
}

function openSendFormatModal() {
  if (!cur) return;
  const mainIn = $('#in-msg');
  const initVal = mainIn.value || '';
  const initS = mainIn.selectionStart || 0;
  const initE = mainIn.selectionEnd || 0;

  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', '✎ ' + t('fmt_title')));
    const hint = el('p', 'muted small', t('fmt_hint'));
    hint.style.marginTop = '-6px';
    box.appendChild(hint);

    const bar = elPlain('div', 'fmt-toolbar');
    const ta = elPlain('textarea', 'fmt-textarea');
    ta.value = initVal;

    const linkBox = elPlain('div', 'hidden');
    linkBox.style.cssText = 'background:#161616;padding:10px;border-radius:12px;margin-bottom:10px;border:1px solid #333;';
    const inLbl = el('input', 'modal-line-input');
    inLbl.placeholder = t('fmt_link_text');
    const inUrl = el('input', 'modal-line-input');
    inUrl.placeholder = t('fmt_link_url');
    inUrl.value = 'https://';
    const addLinkOk = el('button', 'modal-act-btn', '+ ' + t('fmt_link'));

    const previewWrap = elPlain('div');
    previewWrap.appendChild(el('div', 'muted small', t('fmt_preview')));
    const previewBox = elPlain('div', 'fmt-preview-box nx-rich-text');
    previewWrap.appendChild(previewBox);

    const refreshPreview = () => {
      previewBox.textContent = '';
      previewBox.appendChild(renderRichNode(ta.value));
    };
    ta.addEventListener('input', refreshPreview);

    const addFmtBtn = (label, onClick) => {
      const b = el('button', 'fmt-pill', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        onClick();
        refreshPreview();
      });
      bar.appendChild(b);
    };

    addFmtBtn('👁 ' + t('fmt_spoiler'), () => wrapTextareaMarker(ta, '||'));
    addFmtBtn('U̲ ' + t('fmt_underline'), () => wrapTextareaMarker(ta, '__'));
    addFmtBtn('S̶ ' + t('fmt_strike'), () => wrapTextareaMarker(ta, '~~'));
    addFmtBtn('B ' + t('fmt_bold'), () => wrapTextareaMarker(ta, '**'));
    addFmtBtn('I ' + t('fmt_italic'), () => wrapTextareaMarker(ta, '*'));
    addFmtBtn('<> ' + t('fmt_code'), () => wrapTextareaMarker(ta, '`'));
    addFmtBtn('🔗 ' + t('fmt_link'), () => {
      const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
      const sel = e > s ? ta.value.slice(s, e) : ta.value.trim();
      if (sel && !inLbl.value) inLbl.value = sel;
      linkBox.classList.toggle('hidden');
      if (!linkBox.classList.contains('hidden')) inUrl.focus();
    });

    addLinkOk.addEventListener('click', () => {
      let u = inUrl.value.trim();
      if (!u) return;
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      const lbl = inLbl.value.trim() || u;
      const md = `[${lbl}](${u})`;
      const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
      if (e > s) {
        ta.value = ta.value.slice(0, s) + md + ta.value.slice(e);
      } else if (ta.value.trim() === lbl) {
        ta.value = md;
      } else {
        ta.value = (ta.value ? ta.value + ' ' : '') + md;
      }
      inLbl.value = '';
      inUrl.value = 'https://';
      linkBox.classList.add('hidden');
      refreshPreview();
    });
    linkBox.append(inLbl, inUrl, addLinkOk);

    const onceRow = el('label', 'nx-check-row');
    const onceChk = elPlain('input'); onceChk.type = 'checkbox';
    onceRow.append(onceChk, el('span', null, '⚡ ' + t('once_title')));

    box.append(bar, linkBox, ta, previewWrap, onceRow);

    const acts = el('div', 'modal-actions');
    const cancelB = el('button', 'modal-act-btn', t('cancel'));
    cancelB.addEventListener('click', close);
    const applyB = el('button', 'modal-act-btn', t('fmt_apply'));
    applyB.addEventListener('click', () => {
      mainIn.value = ta.value;
      updateSendIcon();
      close();
      mainIn.focus();
    });
    const sendB = el('button', 'modal-act-btn', '➤ ' + t('send'));
    sendB.addEventListener('click', async () => {
      if (!ta.value.trim()) return;
      mainIn.value = ta.value;
      close();
      await doSend(onceChk.checked);
    });
    acts.append(cancelB, applyB, sendB);
    box.appendChild(acts);

    refreshPreview();
    setTimeout(() => {
      ta.focus();
      try { ta.setSelectionRange(initS, initE); } catch (e) {}
    }, 40);
  });
}

// ---------------- Sending Messages & Attachments ----------------
async function doSend(once = false) {
  const box = $('#in-msg');
  const text = box.value;
  if (editMsgObj) {
    const editId = editMsgObj.id;
    editMsgObj = null;
    cancelReply();
    box.value = '';
    box.style.height = 'auto';
    await window.nx.chatOp(cur, 'edit-msg', editId, text);
    return;
  }
  if (!text.trim() || !cur) return;
  const replyTxt = replyTo ? replyTo.text : '';
  const rid = replyTo ? replyTo.id : '';
  cancelReply();
  box.value = '';
  box.style.height = 'auto';
  updateSendIcon();
  $('#send-err').classList.add('hidden');
  window.__nxForceScroll = true;
  const r = await window.nx.send(cur, text, { reply: replyTxt, rid, once });
  if (!r.ok) {
    $('#send-err').textContent = errText(r.error);
    $('#send-err').classList.remove('hidden');
    box.value = text;
    updateSendIcon();
  }
}

function cancelReply() {
  replyTo = null;
  editMsgObj = null;
  $('#reply-bar').classList.add('hidden');
  $('#reply-bar-text').textContent = '';
}
$('#btn-reply-close').addEventListener('click', cancelReply);
if ($('#reply-bar')) $('#reply-bar').addEventListener('click', (ev) => {
  if (ev.target.closest('#btn-reply-close')) return;
  if (replyTo && replyTo.id) jumpToMsg(replyTo.id);
});

function updateSendIcon() {
  const hasText = !!$('#in-msg').value.trim();
  $('#ic-mic').classList.toggle('hidden', hasText);
  $('#ic-send').classList.toggle('hidden', !hasText);
  $('#btn-action').title = hasText ? t('send') : 'Голосове повідомлення';
}

$('#in-msg').addEventListener('input', (e) => {
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(120, e.target.scrollHeight) + 'px';
  updateSendIcon();
});
$('#in-msg').addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'u' && !e.shiftKey) { e.preventDefault(); wrapTextareaMarker($('#in-msg'), '__'); updateSendIcon(); return; }
    if (k === 'b' && !e.shiftKey) { e.preventDefault(); wrapTextareaMarker($('#in-msg'), '**'); updateSendIcon(); return; }
    if (k === 'i' && !e.shiftKey) { e.preventDefault(); wrapTextareaMarker($('#in-msg'), '*'); updateSendIcon(); return; }
    if (k === 'x' && e.shiftKey) { e.preventDefault(); wrapTextareaMarker($('#in-msg'), '~~'); updateSendIcon(); return; }
    if (k === 's' && e.shiftKey) { e.preventDefault(); wrapTextareaMarker($('#in-msg'), '||'); updateSendIcon(); return; }
    if (k === 'k') { e.preventDefault(); openSendFormatModal(); return; }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    doSend(false);
  }
});

// Long-press (hold) OR right-click on the paper-plane send button -> Format & Link Composer!
let sendHoldTimer = null;
let sendHoldFired = false;
$('#btn-action').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  sendHoldFired = false;
  clearTimeout(sendHoldTimer);
  sendHoldTimer = setTimeout(() => {
    sendHoldFired = true;
    openSendFormatModal();
  }, 380);
});
['pointerup', 'pointerleave', 'pointercancel'].forEach((evName) => {
  $('#btn-action').addEventListener(evName, () => clearTimeout(sendHoldTimer));
});
$('#btn-action').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  clearTimeout(sendHoldTimer);
  openSendFormatModal();
});

$('#f-send').addEventListener('submit', (e) => {
  e.preventDefault();
  if (sendHoldFired) { sendHoldFired = false; return; }
  const hasText = !!$('#in-msg').value.trim();
  if (hasText) doSend(false);
  else openVoiceRecorder();
});

// Built-in GIFs (short clips, <=6s) shipped with the app
const GIFS = [
  { file: 'gif01.gif', duration: 3.4 },
  { file: 'gif02.gif', duration: 4.2 },
  { file: 'gif03.gif', duration: 4.2 },
  { file: 'gif04.gif', duration: 4.0 },
  { file: 'gif05.gif', duration: 4.4 },
  { file: 'gif06.gif', duration: 3.809 },
];

function openGifPanel() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', 'GIF'));
    const grid = el('div', 'gif-grid');
    GIFS.forEach((g) => {
      const cell = el('div', 'gif-cell');
      const im = el('img', 'gif-thumb');
      im.src = 'gifs/' + g.file; im.alt = g.file; im.loading = 'lazy';
      const dur = el('span', 'gif-dur', g.duration.toFixed(1) + 's');
      cell.appendChild(im); cell.appendChild(dur);
      cell.addEventListener('click', async () => {
        close();
        try { await window.nx.sendGif(cur, g.file, ''); } catch (e) {}
      });
      grid.appendChild(cell);
    });
    box.appendChild(grid);
    const add = el('button', 'btn g', '＋ ' + t('gif_add'));
    add.type = 'button';
    add.addEventListener('click', async () => {
      close();
      try { const items = await window.nx.pickImages(); if (items && items.length) await window.nx.sendDataImages(cur, items, '', false); } catch (e) {}
    });
    box.appendChild(add);
  });
}

// Attachment column toggle (+)
$('#btn-plus').addEventListener('click', () => {
  $('#attach-pop').classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#attach-pop') && !e.target.closest('#btn-plus')) {
    $('#attach-pop').classList.add('hidden');
  }
});

$('#att-img').addEventListener('click', () => {
  $('#attach-pop').classList.add('hidden');
  openPhotoSendModal();
});
if ($('#att-gif')) $('#att-gif').addEventListener('click', () => {
  $('#attach-pop').classList.add('hidden');
  openGifPanel();
});

function openPollModal(){
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', '\ud83d\udcca ' + t('poll')));
    const q = el('input', 'modal-line-input');
    q.placeholder = t('poll_question'); q.maxLength = 64;
    box.appendChild(q);
    const opts = el('div'); box.appendChild(opts);
    const inputs = [];
    const addOpt = () => {
      if (inputs.length >= 10) return;
      const e = el('input', 'modal-line-input');
      e.placeholder = String(t('poll_option')).replace('%1$d', String(inputs.length + 1));
      e.maxLength = 64; inputs.push(e); opts.appendChild(e);
    };
    addOpt(); addOpt();
    const add = el('button', 'modal-act-btn', '＋ ' + t('poll_add_option'));
    add.addEventListener('click', addOpt); box.appendChild(add);
    const wrap = el('label'); wrap.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:12px;color:#ddd';
    const cb = document.createElement('input'); cb.type = 'checkbox';
    wrap.append(cb, document.createTextNode(' ' + t('poll_allow_multiple'))); box.appendChild(wrap);
    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const create = el('button', 'modal-act-btn', t('create'));
    create.addEventListener('click', () => {
      const question = q.value.trim();
      const list = inputs.map((e) => e.value.trim()).filter(Boolean);
      if (!question || list.length < 2) { toast(t('poll_invalid')); return; }
      const o = { id: Math.random().toString(36).slice(2, 14), q: question.slice(0, 64), opts: list.slice(0, 10).map((x) => x.slice(0, 64)), multi: !!cb.checked };
      const text = '\u0001POLL' + JSON.stringify(o) + '\n' + String(t('poll_fallback')).replace('%1$s', question);
      close();
      window.nx.send(cur, text, {}).catch(() => {});
    });
    acts.append(cancel, create); box.appendChild(acts);
  });
}
$('#att-poll').addEventListener('click', () => {
  $('#attach-pop').classList.add('hidden');
  openPollModal();
});
if ($('#att-cam')) {
  $('#att-cam').addEventListener('click', async () => {
    $('#attach-pop').classList.add('hidden');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      openModal((box, close) => {
        const stopCam = () => { try { stream.getTracks().forEach((tr) => tr.stop()); } catch (e) {} };
        box.appendChild(el('div', 'modal-title', '📷 ' + t('camera')));
        const vid = el('video');
        vid.autoplay = true; vid.playsInline = true; vid.muted = true;
        vid.srcObject = stream;
        vid.style.cssText = 'width:100%;max-height:360px;border-radius:14px;background:#000;object-fit:cover;';
        box.appendChild(vid);
        const inCap = el('input', 'modal-line-input');
        inCap.placeholder = t('add_caption');
        box.appendChild(inCap);
        const acts = el('div', 'modal-actions');
        const cancel = el('button', 'modal-act-btn', t('cancel'));
        cancel.addEventListener('click', () => { stopCam(); close(); });
        const snapEdit = el('button', 'modal-act-btn', '✎ ' + t('photo_edit_btn'));
        snapEdit.addEventListener('click', () => {
          const cv = document.createElement('canvas');
          cv.width = vid.videoWidth || 1280;
          cv.height = vid.videoHeight || 720;
          cv.getContext('2d').drawImage(vid, 0, 0, cv.width, cv.height);
          const dataUrl = cv.toDataURL('image/jpeg', 0.92);
          const capVal = inCap.value.trim();
          stopCam(); close();
          if (window.openPhotoEditor) {
            window.openPhotoEditor(dataUrl, async (editedUrl) => {
              await window.nx.sendDataImages(cur, [{ name: 'camera.jpg', dataUrl: editedUrl }], capVal, false);
            });
          }
        });
        const snap = el('button', 'modal-act-btn', '📸 ' + t('send'));
        snap.addEventListener('click', async () => {
          const cv = document.createElement('canvas');
          cv.width = vid.videoWidth || 1280;
          cv.height = vid.videoHeight || 720;
          cv.getContext('2d').drawImage(vid, 0, 0, cv.width, cv.height);
          const dataUrl = cv.toDataURL('image/jpeg', 0.92);
          stopCam(); close();
          await window.nx.sendDataImages(cur, [{ name: 'camera.jpg', dataUrl }], inCap.value.trim(), false);
        });
        acts.append(cancel, snapEdit, snap);
        box.appendChild(acts);
      });
    } catch (e) {
      toast(t('call_media_err'));
    }
  });
}
if ($('#att-vid')) $('#att-vid').addEventListener('click', () => {
  $('#attach-pop').classList.add('hidden');
  openAttachModal('vid');
});
$('#att-file').addEventListener('click', () => {
  $('#attach-pop').classList.add('hidden');
  openFileSendModal();
});
if ($('#att-voice')) $('#att-voice').addEventListener('click', () => {
  $('#attach-pop').classList.add('hidden');
  openVoiceRecorder();
});

async function openPhotoSendModal() {
  if (!cur) return;
  const r = await window.nx.pickImages();
  if (!r || !r.ok || !r.data || !r.data.length) return;
  const items = r.data.slice(0, 10);
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', '🖼 ' + t('photo') + ` (${items.length})`));
    const grid = elPlain('div', 'att-prev-grid');

    const renderGrid = () => {
      grid.textContent = '';
      items.forEach((it, idx) => {
        const card = elPlain('div', 'att-prev-card');
        const im = elPlain('img');
        im.src = it.dataUrl;
        const eb = el('button', 'att-prev-edit', '✎ ' + t('edit'));
        eb.type = 'button';
        eb.addEventListener('click', () => {
          if (window.openPhotoEditor) {
            window.openPhotoEditor(it.dataUrl, (editedUrl) => {
              items[idx].dataUrl = editedUrl;
              renderGrid();
            });
          }
        });
        card.append(im, eb);
        grid.appendChild(card);
      });
    };
    renderGrid();
    box.appendChild(grid);

    const inCap = el('input', 'modal-line-input');
    inCap.placeholder = t('add_caption');
    box.appendChild(inCap);

    const onceCheck = el('label', 'nx-check-row');
    const ch = elPlain('input'); ch.type = 'checkbox';
    onceCheck.append(ch, el('span', null, '🔥 ' + t('once_title')));
    box.appendChild(onceCheck);

    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const editFirst = el('button', 'modal-act-btn', '✎ ' + t('photo_edit_btn'));
    editFirst.addEventListener('click', () => {
      if (window.openPhotoEditor && items[0]) {
        window.openPhotoEditor(items[0].dataUrl, (editedUrl) => {
          items[0].dataUrl = editedUrl;
          renderGrid();
        });
      }
    });
    const sendBtn = el('button', 'modal-act-btn', '➤ ' + t('send'));
    sendBtn.addEventListener('click', async () => {
      const capVal = inCap.value.trim();
      const onceVal = ch.checked;
      close();
      const res = await window.nx.sendDataImages(cur, items, capVal, onceVal);
      if (res && !res.ok) toast(errText(res.error));
    });
    acts.append(cancel, editFirst, sendBtn);
    box.appendChild(acts);
  });
}

async function openFileSendModal() {
  if (!cur) return;
  const r = await window.nx.pickAnyFiles();
  if (!r || !r.ok || !r.data || !r.data.length) return;
  const files = r.data;
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', '📎 ' + t('file_send_title')));
    const listBox = elPlain('div');
    listBox.style.cssText = 'background:#161616;padding:10px 12px;border-radius:12px;margin-bottom:8px;max-height:120px;overflow-y:auto;';
    for (const f of files) {
      listBox.appendChild(el('div', 'small', `📎 ${f.name} (${fmtSize(f.size)})`));
    }
    box.appendChild(listBox);

    const inCap = el('input', 'modal-line-input');
    inCap.placeholder = t('add_caption');
    box.appendChild(inCap);

    const pwToggleRow = el('label', 'nx-check-row');
    const pwChk = elPlain('input'); pwChk.type = 'checkbox';
    pwToggleRow.append(pwChk, el('span', null, '🔒 ' + t('file_pw_lock')));
    box.appendChild(pwToggleRow);

    const pwWrap = elPlain('div', 'hidden');
    pwWrap.style.cssText = 'background:#151a18;border:1px solid rgba(61,240,166,0.35);padding:10px 12px;border-radius:14px;margin-top:6px;';
    pwWrap.appendChild(el('p', 'muted small', t('file_pw_desc')));
    const inPw1 = el('input', 'modal-line-input');
    inPw1.type = 'password';
    inPw1.placeholder = t('file_pw_ph');
    const inPw2 = el('input', 'modal-line-input');
    inPw2.type = 'password';
    inPw2.placeholder = t('file_pw_ph2');
    const errP = elPlain('p', 'error small hidden');
    pwWrap.append(inPw1, inPw2, errP);
    box.appendChild(pwWrap);

    pwChk.addEventListener('change', () => {
      pwWrap.classList.toggle('hidden', !pwChk.checked);
      errP.classList.add('hidden');
      if (pwChk.checked) inPw1.focus();
    });

    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const sendBtn = el('button', 'modal-act-btn', '➤ ' + t('send'));
    sendBtn.addEventListener('click', async () => {
      let pw = '';
      if (pwChk.checked) {
        if (!inPw1.value || inPw1.value !== inPw2.value) {
          errP.textContent = t('file_pw_mismatch');
          errP.classList.remove('hidden');
          return;
        }
        pw = inPw1.value;
      }
      const capVal = inCap.value.trim();
      close();
      const res = await window.nx.sendPickedFiles(cur, files, capVal, pw);
      if (res && !res.ok) toast(errText(res.error));
    });
    acts.append(cancel, sendBtn);
    box.appendChild(acts);
  });
}

async function handleSaveMedia(m) {
  if (!cur || !m) return;
  const r = await window.nx.saveMedia(cur, m.id, '');
  if (!r || !r.ok) {
    toast(errText((r && r.error) || 'error'));
    return;
  }
  if (r.data && r.data.needPassword) {
    openModal((box, close) => {
      box.appendChild(el('div', 'modal-title', '🔒 ' + t('file_locked_badge')));
      box.appendChild(el('p', 'muted small', (m.fn || 'file') + ' — ' + t('file_pw_enter')));
      const inPw = el('input', 'modal-line-input');
      inPw.type = 'password';
      inPw.placeholder = t('file_pw_ph');
      const errP = elPlain('p', 'error small hidden');
      box.append(inPw, errP);

      const tryUnlock = async () => {
        if (!inPw.value) return;
        errP.classList.add('hidden');
        const res = await window.nx.saveMedia(cur, m.id, inPw.value);
        if (!res || !res.ok) {
          errP.textContent = t('file_pw_wrong');
          errP.classList.remove('hidden');
          inPw.select();
          return;
        }
        close();
        if (res.data && res.data.saved) toast('✓ ' + t('save'));
      };
      inPw.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); tryUnlock(); }
      });

      const acts = el('div', 'modal-actions');
      const cancel = el('button', 'modal-act-btn', t('cancel'));
      cancel.addEventListener('click', close);
      const ok = el('button', 'modal-act-btn', '🔓 ' + t('save'));
      ok.addEventListener('click', tryUnlock);
      acts.append(cancel, ok);
      box.appendChild(acts);
      setTimeout(() => inPw.focus(), 40);
    });
    return;
  }
  if (r.data && r.data.saved) toast('✓ ' + t('save'));
}

function openAttachModal(kind) {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', kind === 'img' ? 'Фото' : 'Відео'));
    const inCap = el('input', 'modal-line-input');
    inCap.placeholder = 'Додати підпис…';
    box.appendChild(inCap);
    const onceCheck = el('label', 'nx-check-row');
    const ch = el('input'); ch.type = 'checkbox';
    onceCheck.append(ch, el('span', null, '🔥 ' + t('once_title')));
    if (kind === 'img') box.appendChild(onceCheck);

    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const pick = el('button', 'modal-act-btn', 'Обрати файл');
    pick.addEventListener('click', async () => {
      close();
      const r = await window.nx.attach(cur, kind, inCap.value.trim(), ch.checked);
      if (r && !r.ok) toast(errText(r.error));
    });
    acts.append(cancel, pick);
    box.appendChild(acts);
    setTimeout(() => inCap.focus(), 50);
  });
}

// ---------------- Voice Recorder Modal ----------------
function openVoiceRecorder() {
  audioChunks = [];
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', '🎤  ' + t('rec_record')));
    const timeDisplay = el('div', 'day', '0:00');
    timeDisplay.style.fontSize = '24px';
    timeDisplay.style.padding = '8px 24px';
    box.appendChild(timeDisplay);

    const acts = el('div', 'modal-actions');
    const cancelBtn = el('button', 'modal-act-btn', t('cancel'));
    const pauseBtn = el('button', 'modal-act-btn', t('rec_pause'));
    const sendBtn = el('button', 'modal-act-btn', t('send'));

    cancelBtn.addEventListener('click', () => {
      stopRecording(false);
      close();
    });
    pauseBtn.addEventListener('click', () => {
      if (!mediaRecorder) return;
      if (mediaRecorder.state === 'recording') {
        mediaRecorder.pause();
        pauseBtn.textContent = t('rec_resume');
        clearInterval(voiceTimer);
      } else if (mediaRecorder.state === 'paused') {
        mediaRecorder.resume();
        pauseBtn.textContent = t('rec_pause');
        startTimer(timeDisplay);
      }
    });
    sendBtn.addEventListener('click', () => {
      stopRecording(true);
      close();
    });
    acts.append(cancelBtn, pauseBtn, sendBtn);
    box.appendChild(acts);

    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        clearInterval(voiceTimer);
        if (voiceDuration > 0 && audioChunks.length > 0) {
          const blob = new Blob(audioChunks, { type: 'audio/webm' });
          const reader = new FileReader();
          reader.onload = async () => {
            const b64 = reader.result.split(',')[1];
            await window.nx.sendVoice(cur, b64, voiceDuration, 'audio/webm');
          };
          reader.readAsDataURL(blob);
        }
      };
      mediaRecorder.start(200);
      voiceStartTime = Date.now();
      startTimer(timeDisplay);
    }).catch((err) => {
      timeDisplay.textContent = 'Мікрофон недоступний';
      pauseBtn.disabled = true;
      sendBtn.disabled = true;
    });
  });
}

function startTimer(display) {
  clearInterval(voiceTimer);
  voiceTimer = setInterval(() => {
    voiceDuration = Math.round((Date.now() - voiceStartTime) / 1000);
    const m = Math.floor(voiceDuration / 60);
    const s = voiceDuration % 60;
    display.textContent = `${m}:${s < 10 ? '0' : ''}${s}`;
  }, 500);
}
function stopRecording(sendIt) {
  if (!mediaRecorder) return;
  if (!sendIt) { voiceDuration = 0; audioChunks = []; }
  try { mediaRecorder.stop(); } catch (e) { /* */ }
}

// ---------------- Floating + FAB Modal (7 items) ----------------
$('#btn-fab').addEventListener('click', () => {
  openModal((box, close) => {
    const addItem = (iconName, label, fn) => {
      const b = elPlain('button', 'modal-menu-item');
      if (window.stIcon && iconName) b.appendChild(window.stIcon(iconName, { size: 20, color: 'var(--acc)' }));
      b.appendChild(elPlain('span', null, label));
      b.addEventListener('click', () => { close(); fn(); });
      box.appendChild(b);
    };

    addItem('qr', t('my_qr'), () => openMyQrModal());
    addItem('camera', t('scan'), () => openAddLinkModal());
    addItem('image', t('gallery'), () => openAddLinkModal());
    addItem('users', t('new_chat'), () => openNewGroupModal());
    addItem('lock', t('sec_new'), () => openNewSecretChatModal());
    addItem('link', t('add_link'), () => openAddLinkModal());
    addItem('search', t('public_search'), () => openPublicSearchPage());
    addItem('tag', t('find_by_id'), () => openFindByIdPage());
  });
});

function openNewSecretChatModal() {
  const cs = (st && st.contacts) || [];
  if (!cs.length) { toast(t('no_contacts')); return; }
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', '🔒  ' + t('sec_new')));
    for (const c of cs) {
      const b = el('button', 'modal-menu-item', c.name);
      b.addEventListener('click', async () => {
        close();
        const r = await window.nx.startSecret(c.id);
        if (r && r.ok && r.data) openChat(r.data);
      });
      box.appendChild(b);
    }
  });
}

function openMyQrModal() {
  const link = (st && st.myLink) || (engine ? engine.myLink('mnm2') : '');
  window.nx.qrMake(link).then((r) => {
    openModal((box, close) => {
      box.appendChild(el('div', 'modal-title', t('my_qr')));
      if (r && r.ok && r.data) {
        const im = el('img');
        im.src = r.data;
        im.style.width = '240px';
        im.style.height = '240px';
        im.style.display = 'block';
        im.style.margin = '8px auto';
        im.style.background = '#fff';
        im.style.padding = '8px';
        im.style.borderRadius = '16px';
        box.appendChild(im);
      }
      const lp = el('p', 'muted small', link);
      lp.style.wordBreak = 'break-all';
      lp.style.textAlign = 'center';
      box.appendChild(lp);

      const copyBtn = el('button', 'btn ring', t('copy'));
      copyBtn.addEventListener('click', () => {
        window.nx.copyText(link);
        toast(t('copied'));
      });
      box.appendChild(copyBtn);

      const acts = el('div', 'modal-actions');
      const ok = el('button', 'modal-act-btn', t('ok'));
      ok.addEventListener('click', close);
      acts.appendChild(ok);
      box.appendChild(acts);
    });
  });
}

function openAddLinkModal() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('add_link')));
    const inLink = el('input', 'modal-line-input');
    inLink.placeholder = 'mnm2:… / mnmg2:…';
    box.appendChild(inLink);
    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const ok = el('button', 'modal-act-btn', t('ok'));
    ok.addEventListener('click', async () => {
      const v = inLink.value.trim();
      if (!v) return;
      close();
      const res = await window.nx.handleLink(v);
      if (res && res.ok && res.data && res.data.id) openChat(res.data.id);
      else toast('Запит надіслано');
    });
    acts.append(cancel, ok);
    box.appendChild(acts);
    setTimeout(() => inLink.focus(), 50);
  });
}

function openNewGroupModal() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('new_chat')));
    const inName = el('input', 'modal-line-input');
    inName.placeholder = 'Назва групи';
    box.appendChild(inName);

    const chLabel = el('label', 'nx-check-row');
    const chb = el('input'); chb.type = 'checkbox';
    chLabel.append(chb, el('span', null, '📢 ' + t('as_channel')));
    chb.addEventListener('change', () => {
      inName.placeholder = chb.checked ? 'Назва каналу' : 'Назва групи';
    });
    box.appendChild(chLabel);

    const pubLabel = el('label', 'nx-check-row');
    const pubb = el('input'); pubb.type = 'checkbox';
    pubLabel.append(pubb, el('span', null, '🌐 ' + t('as_public')));
    box.appendChild(pubLabel);

    box.appendChild(el('div', 'nx-sec-title', t('members')));
    const membersBox = el('div');
    membersBox.style.maxHeight = '200px';
    membersBox.style.overflowY = 'auto';
    const checked = new Set();
    for (const c of st.contacts || []) {
      const row = el('label', 'nx-check-row');
      const boxInput = el('input'); boxInput.type = 'checkbox';
      boxInput.addEventListener('change', () => {
        if (boxInput.checked) checked.add(c.id); else checked.delete(c.id);
      });
      row.append(boxInput, el('span', null, c.name));
      membersBox.appendChild(row);
    }
    box.appendChild(membersBox);

    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const ok = el('button', 'modal-act-btn', t('create'));
    ok.addEventListener('click', async () => {
      const name = inName.value.trim();
      if (!name) return;
      close();
      const gid = await window.nx.createGroup({
        name,
        channel: chb.checked,
        pub: pubb.checked,
        members: Array.from(checked),
      });
      if (gid && gid.ok && gid.data) openChat(gid.data);
    });
    acts.append(cancel, ok);
    box.appendChild(acts);
    setTimeout(() => inName.focus(), 50);
  });
}

// ---------------- Stories View & Create ----------------
function openStoryCreate() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('my_story')));
    const pBtn = el('button', 'modal-menu-item', '📷  ' + t('story_photo'));
    pBtn.addEventListener('click', async () => {
      close();
      await window.nx.postStory('', 0x1b6b47, true);
    });
    const tBtn = el('button', 'modal-menu-item', '✍  ' + t('story_text'));
    tBtn.addEventListener('click', () => {
      close();
      openStoryTextModal();
    });
    box.append(pBtn, tBtn);
  });
}

function openStoryTextModal() {
  const BG_COLORS = [0x1B6B47, 0x1E5AA8, 0x6A3FB5, 0xB0336E, 0xB54A2A, 0x2A2A2A];
  let curBg = BG_COLORS[0];
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('story_text')));
    const inText = el('textarea');
    inText.placeholder = t('story_hint');
    inText.rows = 4;
    inText.style.background = '#' + curBg.toString(16).padStart(6, '0');
    inText.style.color = '#fff';
    inText.style.fontSize = '20px';
    inText.style.textAlign = 'center';
    inText.style.padding = '20px';
    box.appendChild(inText);

    const swBox = el('div', 'swatch-row');
    for (const c of BG_COLORS) {
      const hex = '#' + c.toString(16).padStart(6, '0');
      const sw = el('div', 'swatch');
      sw.style.background = hex;
      sw.addEventListener('click', () => {
        curBg = c;
        inText.style.background = hex;
      });
      swBox.appendChild(sw);
    }
    box.appendChild(swBox);

    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const post = el('button', 'modal-act-btn', t('story_post'));
    post.addEventListener('click', async () => {
      const txt = inText.value.trim();
      if (!txt) return;
      close();
      await window.nx.postStory(txt, curBg, false);
    });
    acts.append(cancel, post);
    box.appendChild(acts);
    setTimeout(() => inText.focus(), 50);
  });
}

function openStoryView(stories, authorName) {
  if (!stories || !stories.length) return;
  let idx = 0;
  openModal((box, close) => {
    box.style.background = '#000000';
    box.style.padding = '14px';
    const head = el('div', 'ct');
    head.style.marginBottom = '8px';
    const title = el('div', 'cn', authorName || t('my_story'));
    const delBtn = el('button', 'bare-icon small', '🗑');
    delBtn.style.color = '#ff6b6b';
    head.append(title, delBtn);
    box.appendChild(head);

    const contentBox = el('div');
    contentBox.style.minHeight = '320px';
    contentBox.style.display = 'flex';
    contentBox.style.alignItems = 'center';
    contentBox.style.justifyContent = 'center';
    contentBox.style.borderRadius = '18px';
    contentBox.style.padding = '24px';
    contentBox.style.cursor = 'pointer';
    box.appendChild(contentBox);

    const renderCurrent = () => {
      const s = stories[idx];
      delBtn.classList.toggle('hidden', s.au !== st.account.id);
      contentBox.textContent = '';
      if (s.k === 'img') {
        const im = el('img');
        im.style.maxWidth = '100%';
        im.style.maxHeight = '420px';
        im.style.borderRadius = '14px';
        window.nx.media(s.id).then((r) => {
          if (r && r.ok && r.data) im.src = 'data:' + r.data.mime + ';base64,' + r.data.b64;
        });
        contentBox.style.background = '#000';
        contentBox.appendChild(im);
      } else {
        const hex = '#' + (s.bg || 0x1b6b47).toString(16).padStart(6, '0');
        contentBox.style.background = hex;
        const p = el('p', null, s.text || '');
        p.style.fontSize = '24px';
        p.style.fontWeight = '700';
        p.style.textAlign = 'center';
        contentBox.appendChild(p);
      }
    };
    contentBox.addEventListener('click', () => {
      idx++;
      if (idx >= stories.length) close();
      else renderCurrent();
    });
    delBtn.addEventListener('click', async () => {
      if (confirm(t('story_delete'))) {
        await window.nx.deleteStory(stories[idx].id);
        close();
      }
    });
    renderCurrent();
  });
}

// ---------------- Navigation / Subpages ----------------
function openSubpage(title, renderFn) {
  $('#empty').classList.add('hidden');
  $('#chat').classList.add('hidden');
  $('#page').classList.remove('hidden');
  setRich($('#page-title'), title);
  $('#page-actions').textContent = '';
  const body = $('#page-body');
  body.textContent = '';
  renderFn(body);
  $('#s-main').classList.add('pane-open');
}
function closeSubpage() {
  $('#page').classList.add('hidden');
  setNav('chats');
  if (!cur) $('#empty').classList.remove('hidden');
  else $('#chat').classList.remove('hidden');
}
$('#btn-page-back').addEventListener('click', closeSubpage);
function closeChatView() {
  window.nx.setProtect(false);
  const fSend = $('#f-send'); if (fSend) fSend.classList.remove('hidden');
  cur = null;
  curChatData = null;
  $('#chat').classList.add('hidden');
  $('#s-main').classList.remove('pane-open');
  if ($('#page').classList.contains('hidden')) $('#empty').classList.remove('hidden');
  renderChatList();
}
$('#btn-chat-back').addEventListener('click', closeChatView);

// ---------------- Settings Main Page ----------------

function openSettingsPage() {
  openSubpage(t('settings'), (body) => {
    // Profile card
    const pCard = el('div', 'nx-card profile-card');
    const av = el('div', 'avatar');
    av.style.width = '56px'; av.style.height = '56px';
    const im = el('img'); im.src = 'logo.png';
    if (st.account && st.account.hasAvatar) {
      window.nx.avatar('self').then((r) => { if (r && r.ok && r.data) im.src = r.data; });
    }
    av.appendChild(im);
    const pInfo = el('div', 'ci');
    pInfo.append(el('div', 'cn', st.account.name || 'maks'), el('div', 'cl', (st.settings && st.settings.bio) || t('profile')));
    pCard.append(av, pInfo);
    pCard.addEventListener('click', openProfileModal);
    body.appendChild(pCard);

    const makeIcRow = (iconName, label, fn, isDanger) => {
      const r = elPlain('div', 'nx-row nx-row-ic' + (isDanger ? ' danger' : ''));
      if (window.stIcon) r.appendChild(window.stIcon(iconName, { size: 20 }));
      r.appendChild(elPlain('span', null, label));
      r.addEventListener('click', fn);
      return r;
    };

    // Invite Friend card
    const invCard = el('div', 'nx-card');
    invCard.appendChild(makeIcRow('share', t('invite'), openMyQrModal));
    body.appendChild(invCard);

    // Main Settings card
    const mainCard = el('div', 'nx-card');
    mainCard.appendChild(makeIcRow('server', t('connection'), openConnectionPage));
    mainCard.appendChild(makeIcRow('wifi', t('mesh'), openMeshPage));
    mainCard.appendChild(makeIcRow('activity', t('route'), openRoutePage));
    mainCard.appendChild(makeIcRow('shield', t('privacy'), openPrivacyPage));
    mainCard.appendChild(makeIcRow('bell', t('notifications'), openNotificationsPage));
    mainCard.appendChild(makeIcRow('sun', t('appearance'), openAppearancePage));
    mainCard.appendChild(makeIcRow('globe', t('language'), openLanguagePage));
    mainCard.appendChild(makeIcRow('smartphone', t('devices'), openDevicesPage));
    mainCard.appendChild(makeIcRow('folder', t('storage'), openStoragePage));
    body.appendChild(mainCard);

    // Help & Support Card
    const helpCard = el('div', 'nx-card');
    helpCard.appendChild(makeIcRow('chat', t('help'), openHelpPage));
    helpCard.appendChild(makeIcRow('info', t('faq'), openFaqPage));
    helpCard.appendChild(makeIcRow('heart', t('donate'), openDonateModal));
    body.appendChild(helpCard);

    // Recovery phrase (Signal-style passwordless sign-in)
    if (st && st.primary) {
      const recCard = el('div', 'nx-card');
      recCard.appendChild(makeIcRow('shield', t('recovery_phrase'), () => {
        if (!confirm(t('recovery_create_q'))) return;
        window.nx.recoveryCreate().then((r) => {
          if (!r || !r.ok) { toast(errText((r && r.error) || 'error')); return; }
          showRecoveryResult(r.data || {});
        }).catch(() => toast(errText('net')));
      }));
      body.appendChild(recCard);
    }

    // Backup & Sign Out
    const bkpCard = el('div', 'nx-card');
    bkpCard.append(
      makeIcRow('upload', t('backup_export'), openBackupExportModal),
      makeIcRow('download', t('backup_import'), openBackupImportModal)
    );
    body.appendChild(bkpCard);

    const outCard = el('div', 'nx-card');
    outCard.appendChild(makeIcRow('power', t('signout'), () => {
      if (confirm(st.primary ? t('signout_primary_q') : t('signout_linked_q'))) {
        window.nx.signOut();
      }
    }, true));
    body.appendChild(outCard);
    body.appendChild(el('div', 'ver-footer', `Nortix Talk+ v${(st && st.version) || '3.0.6'}`));
  });
}

function showRecoveryResult(data) {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', data.phrase ? t('recovery_intro') : t('recovery_codes_warn')));
    if (data.phrase) {
      const pCard = el('div', 'phrase-card');
      pCard.style.cssText = 'background:#10231b;border:1px solid #1f6b47;border-radius:14px;padding:16px;color:#eafff2;font-size:18px;line-height:1.7;font-weight:700;word-spacing:6px;user-select:all;margin-bottom:12px;';
      pCard.textContent = data.phrase;
      box.appendChild(pCard);
    }
    if (Array.isArray(data.codes) && data.codes.length) {
      box.appendChild(el('p', 'muted small', t('recovery_codes_warn')));
      const cCard = el('div', 'phrase-card');
      cCard.style.cssText = 'background:#10231b;border:1px solid #1f6b47;border-radius:14px;padding:14px;color:#eafff2;font-size:16px;line-height:1.8;margin-bottom:12px;';
      for (const c of data.codes) cCard.appendChild(el('div', null, c));
      box.appendChild(cCard);
    }
    const acts = el('div', 'modal-actions');
    const ok = el('button', 'modal-act-btn', t('ok'));
    ok.addEventListener('click', close);
    acts.appendChild(ok);
    box.appendChild(acts);
  });
}

function openProfileModal() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('profile')));
    const inName = el('input', 'modal-line-input');
    inName.value = (st.account && st.account.name) || '';
    inName.placeholder = t('name');
    box.appendChild(inName);

    const inBio = el('input', 'modal-line-input');
    inBio.value = (st.settings && st.settings.bio) || '';
    inBio.placeholder = t('bio_hint');
    inBio.maxLength = 70;
    box.appendChild(inBio);
    box.appendChild(el('p', 'muted small', t('bio_info')));

    const idP = el('p', 'muted small', 'ID: ' + ((st.account && st.account.id) || ''));
    idP.style.cursor = 'pointer';
    idP.addEventListener('click', () => {
      window.nx.copyText(st.account.id);
      toast(t('copied'));
    });
    box.appendChild(idP);

    const chPhotoBtn = el('button', 'btn ring', t('change_photo'));
    chPhotoBtn.addEventListener('click', async () => {
      await window.nx.pickAvatar('self');
    });
    box.appendChild(chPhotoBtn);

    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const ok = el('button', 'modal-act-btn', t('ok'));
    ok.addEventListener('click', async () => {
      await window.nx.saveProfile(inName.value.trim(), inBio.value.trim());
      close();
    });
    acts.append(cancel, ok);
    box.appendChild(acts);
    setTimeout(() => inName.focus(), 50);
  });
}

// ---------------- Subpages (Connection, Mesh, Route, Privacy, etc.) ----------------
function openConnectionPage() {
  openSubpage(t('connection'), (body) => {
    const card = el('div', 'nx-card');
    card.appendChild(el('p', null, '65.20.117.154:8443'));
    card.appendChild(el('p', 'muted small', t('conn_desc')));
    body.appendChild(card);
  });
}

function openMeshPage() {
  openSubpage(t('mesh'), (body) => {
    const card = el('div', 'nx-card');
    card.appendChild(el('div', 'nx-sec-title', t('lan_title')));
    card.appendChild(el('p', null, st.lanConnected ? t('lan_active_desc') : t('lan_scan_desc')));
    card.appendChild(el('p', 'muted small', t('lan_note')));
    body.appendChild(card);

    const relCard = el('div', 'nx-card');
    const rel = !!(st.settings && st.settings.mesh_relay);
    const relRow = el('div', 'nx-switch-row');
    relRow.append(el('span', null, t('mesh_relay')), el('span', 'nx-switch' + (rel ? ' on' : '')));
    relRow.addEventListener('click', async () => {
      await window.nx.setSettings({ mesh_relay: !rel });
      if (st.settings) st.settings.mesh_relay = !rel;
      openMeshPage();
    });
    relCard.appendChild(relRow);
    relCard.appendChild(el('p', 'muted small', t('mesh_relay_desc')));
    body.appendChild(relCard);

    const peers = (st && st.lanPeers) || [];
    if (peers.length > 0) {
      const pCard = el('div', 'nx-card');
      pCard.appendChild(el('div', 'nx-sec-title', t('lan_peers_title')));
      for (const pid of peers) {
        const contact = (st.contacts || []).find((c) => c.id === pid);
        const name = contact ? contact.name : pid.slice(0, 8);
        const row = el('div', 'nx-row');
        row.append(el('span', null, '🟢  ' + name), el('span', 'muted small', pid.slice(0, 8)));
        row.addEventListener('click', () => openChat(pid));
        pCard.appendChild(row);
      }
      body.appendChild(pCard);
    }
  });
}

function openRoutePage() {
  openSubpage(t('route'), (body) => {
    const card = el('div', 'nx-card');
    const addStat = (lbl, val) => {
      const row = el('div', 'nx-row');
      row.style.cursor = 'default';
      row.append(el('span', null, lbl), el('span', 'muted', val));
      card.appendChild(row);
    };
    addStat(t('route_server'), st.serverConnected ? t('online') : t('st_offline'));
    addStat(t('route_lan'), st.lanConnected ? t('st_active') : t('st_waiting'));
    addStat(t('route_peers'), String(((st.lanPeers && st.lanPeers.length) || (st.lanConnected ? 1 : 0))));
    addStat(t('route_pending'), String(st.outboxCount || 0));
    body.appendChild(card);
  });
}

function openPrivacyPage() {
  openSubpage(t('privacy'), (body) => {
    const card = el('div', 'nx-card');

    // Who can find me by ID
    const findRow = el('div', 'nx-row');
    const curFind = st.settings.find_mode || 'all';
    findRow.append(el('span', null, t('find_who')), el('span', 'muted', curFind === 'all' ? t('m_all') : curFind === 'contacts' ? t('m_contacts') : t('m_nobody')));
    findRow.addEventListener('click', () => {
      openModal((mBox, close) => {
        mBox.appendChild(el('div', 'modal-title', t('find_who')));
        const modes = [
          { k: 'all', l: t('m_all') },
          { k: 'contacts', l: t('m_contacts') },
          { k: 'nobody', l: t('m_nobody') },
        ];
        for (const m of modes) {
          const rRow = el('div', 'nx-radio-row');
          rRow.append(el('span', 'nx-radio' + ((st.settings.find_mode || 'all') === m.k ? ' on' : '')), el('span', null, m.l));
          rRow.addEventListener('click', async () => {
            close();
            await window.nx.setSettings({ find_mode: m.k });
            openPrivacyPage();
          });
          mBox.appendChild(rRow);
        }
      });
    });
    card.appendChild(findRow);

    // Who can call me
    const callRow = el('div', 'nx-row');
    const curCall = st.settings.call_mode || 'all';
    callRow.append(el('span', null, t('call_who')), el('span', 'muted', curCall === 'all' ? t('m_all') : t('m_contacts')));
    callRow.addEventListener('click', () => {
      openModal((mBox, close) => {
        mBox.appendChild(el('div', 'modal-title', t('call_who')));
        for (const m of [{ k: 'all', l: t('m_all') }, { k: 'contacts', l: t('m_contacts') }]) {
          const rRow = el('div', 'nx-radio-row');
          rRow.append(el('span', 'nx-radio' + ((st.settings.call_mode || 'all') === m.k ? ' on' : '')), el('span', null, m.l));
          rRow.addEventListener('click', async () => {
            close();
            await window.nx.setSettings({ call_mode: m.k });
            openPrivacyPage();
          });
          mBox.appendChild(rRow);
        }
      });
    });
    card.appendChild(callRow);

    // Blocked users
    const blockedIds = (st && Array.isArray(st.blockedIds)) ? st.blockedIds : [];
    const blkRow = el('div', 'nx-row');
    blkRow.append(el('span', null, '🚫  ' + t('blocked_users')), el('span', 'muted', String(blockedIds.length)));
    blkRow.addEventListener('click', () => {
      openModal((mBox, close) => {
        mBox.appendChild(el('div', 'modal-title', '🚫  ' + t('blocked_users')));
        if (!blockedIds.length) {
          mBox.appendChild(el('p', 'muted small', t('blocked_none')));
        } else {
          for (const bid of blockedIds) {
            const ct = (st.contacts || []).find((c) => c.id === bid);
            const row = el('div', 'nx-row');
            row.appendChild(el('span', null, (ct && ct.name) || bid.slice(0, 10)));
            const uBtn = el('button', 'modal-act-btn', t('unblock_user'));
            uBtn.addEventListener('click', async () => {
              await window.nx.blockContact(bid, false);
              close();
              openPrivacyPage();
            });
            row.appendChild(uBtn);
            mBox.appendChild(row);
          }
        }
        const acts = el('div', 'modal-actions');
        const ok = el('button', 'modal-act-btn', t('ok'));
        ok.addEventListener('click', close);
        acts.appendChild(ok);
        mBox.appendChild(acts);
      });
    });
    card.appendChild(blkRow);

    // Toggles
    const addToggle = (label, key, defVal) => {
      const swRow = el('div', 'nx-switch-row');
      const val = st.settings[key] != null ? !!st.settings[key] : defVal;
      const sw = el('span', 'nx-switch' + (val ? ' on' : ''));
      swRow.append(el('span', null, label), sw);
      swRow.addEventListener('click', async () => {
        const patch = {};
        patch[key] = !val;
        await window.nx.setSettings(patch);
        openPrivacyPage();
      });
      card.appendChild(swRow);
    };

    addToggle(t('world_calls'), 'wcalls', true);
    addToggle(t('world_relay'), 'wrelay', true);
    addToggle(t('ls_title'), 'ls', true);
    addToggle(t('rr_title'), 'rr', true);
    addToggle(t('incog_title'), 'incog', true);
    body.appendChild(card);
  });
}

function openNotificationsPage() {
  openSubpage(t('notifications'), (body) => {
    const card = el('div', 'nx-card');
    const addToggle = (label, key, defVal, desc) => {
      const swRow = el('div', 'nx-switch-row');
      const val = st.settings[key] != null ? !!st.settings[key] : defVal;
      const sw = el('span', 'nx-switch' + (val ? ' on' : ''));
      swRow.append(el('span', null, label), sw);
      swRow.addEventListener('click', async () => {
        const patch = {};
        patch[key] = !val;
        await window.nx.setSettings(patch);
        openNotificationsPage();
      });
      card.appendChild(swRow);
      if (desc) card.appendChild(el('p', 'muted small', desc));
    };

    addToggle(t('notifications'), 'notif', true);
    addToggle(t('keep_archived'), 'keep_arch', true, t('keep_archived_desc'));
    body.appendChild(card);
  });
}

function openAppearancePage() {
  openSubpage(t('appearance'), (body) => {
    const s = st.settings || {};

    // ----- Theme presets (same 4 themes as Android: Classic Dark/Light, Ocean Dark/Light) -----
    const THEMES = [
      { name: t('theme_classic_dark'),  acc: '#30f196', c_out: '#30f196', c_in: '#1e1e1e', t_out: '#0a0f0c', t_in: '#ffffff', c_bg: '#000000', c_card: '#1b1b1b', c_bar: '#000000', c_online: '#2ed573', wall_img: false, wall_c1: '#000000', wall_c2: '#000000' },
      { name: t('theme_classic_light'), acc: '#30f196', c_out: '#30f196', c_in: '#f0f0f0', t_out: '#0a0f0c', t_in: '#0a0f0c', c_bg: '#f9f9f9', c_card: '#ffffff', c_bar: '#ffffff', c_online: '#2ed573', wall_img: false, wall_c1: '#f9f9f9', wall_c2: '#f9f9f9' },
      { name: t('theme_ocean_dark'),    acc: '#57c9fb', c_out: '#57c9fb', c_in: '#3d4a5d', t_out: '#0a0f0c', t_in: '#ffffff', c_bg: '#1a1c28', c_card: '#252734', c_bar: '#252734', c_online: '#57c9fb', wall_img: false, wall_c1: '#1a1c28', wall_c2: '#1a1c28' },
      { name: t('theme_ocean_light'),   acc: '#57c9fb', c_out: '#57c9fb', c_in: '#b3edf1', t_out: '#0a0f0c', t_in: '#0a0f0c', c_bg: '#ecfafb', c_card: '#fbffff', c_bar: '#fbffff', c_online: '#57c9fb', wall_img: false, wall_c1: '#ecfafb', wall_c2: '#ecfafb' },
    ];
    const thHead = el('div', 'nx-sec-title', t('theme_title'));
    thHead.style.color = 'var(--txt)';
    body.appendChild(thHead);
    const thCard = el('div', 'nx-card');
    for (const th of THEMES) {
      const row = el('div', 'theme-row');
      row.style.cssText = 'display:flex;align-items:center;gap:14px;padding:9px 4px;cursor:pointer;';
      const thumb = el('div', 'theme-thumb');
      thumb.style.cssText = `position:relative;width:104px;height:62px;border-radius:16px;background:${th.c_bg};overflow:hidden;flex:none;border:2px solid ${s.c_bg === th.c_bg && s.acc === th.acc ? 'var(--acc)' : 'rgba(128,128,128,.35)'};`;
      const bar = el('div'); bar.style.cssText = `position:absolute;left:0;right:0;top:0;height:12px;background:${th.c_bar};`;
      const inB = el('div'); inB.style.cssText = `position:absolute;left:8px;bottom:8px;width:48px;height:18px;border-radius:9px;background:${th.c_in};`;
      const outB = el('div'); outB.style.cssText = `position:absolute;right:8px;bottom:8px;width:34px;height:16px;border-radius:9px;background:${th.c_out};`;
      thumb.append(bar, inB, outB);
      const nm = el('span', null, th.name);
      nm.style.cssText = 'font-size:17px;font-weight:700;color:var(--txt);flex:1;';
      row.append(thumb, nm);
      if (s.c_bg === th.c_bg && s.acc === th.acc && s.c_card === th.c_card) {
        const ck = el('span', null, '✓'); ck.style.color = 'var(--txt)'; ck.style.fontWeight = '700'; row.appendChild(ck);
      }
      row.addEventListener('click', async () => {
        const patch = { ...th }; delete patch.name;
        await window.nx.setSettings(patch);
        if (st.settings) Object.assign(st.settings, patch);
        applyLook(st.settings || {});
        openAppearancePage();
      });
      thCard.appendChild(row);
    }
    body.appendChild(thCard);

    // Helper for color row with clickable color dot and native hidden input[type=color]
    const addColorRow = (parent, label, key, defVal) => {
      const row = el('div', 'color-pick-row');
      const lbl = el('span', null, label);
      const dot = el('div', 'color-dot');
      const curColor = s[key] || defVal;
      dot.style.background = curColor;

      const colIn = el('input');
      colIn.type = 'color';
      colIn.value = curColor.startsWith('#') && curColor.length === 7 ? curColor : '#3df0a6';
      colIn.style.display = 'none';

      colIn.addEventListener('input', () => {
        dot.style.background = colIn.value;
        const patch = {}; patch[key] = colIn.value;
        applyLook({ ...st.settings, ...patch });
      });
      colIn.addEventListener('change', async () => {
        const patch = {}; patch[key] = colIn.value;
        await window.nx.setSettings(patch);
      });

      row.addEventListener('click', () => colIn.click());
      row.append(lbl, dot, colIn);
      parent.appendChild(row);
    };

    // Island Color
    const islandCard = el('div', 'nx-card');
    addColorRow(islandCard, t('look_island_col'), 'c_island', s.acc || '#3df0a6');
    body.appendChild(islandCard);

    // Section Colors
    const colorsCard = el('div', 'nx-card');
    const cHead = el('div', 'nx-sec-title', t('look_colors'));
    cHead.style.color = 'var(--txt)';
    colorsCard.appendChild(cHead);

    addColorRow(colorsCard, t('look_c_out'), 'c_out', s.acc || '#3df0a6');
    addColorRow(colorsCard, t('look_c_in'), 'c_in', '#1e1e1e');
    addColorRow(colorsCard, t('look_t_out'), 't_out', '#0a0f0c');
    addColorRow(colorsCard, t('look_t_in'), 't_in', '#ffffff');
    addColorRow(colorsCard, t('look_c_bg'), 'c_bg', '#000000');
    addColorRow(colorsCard, t('look_c_card'), 'c_card', '#1c1c1c');
    addColorRow(colorsCard, t('look_c_bar'), 'c_bar', '#000000');
    addColorRow(colorsCard, t('look_online'), 'c_online', '#2ed573');
    body.appendChild(colorsCard);

    // Section Wallpaper
    const wallCard = el('div', 'nx-card');
    const wHead = el('div', 'nx-sec-title', t('look_wall'));
    wHead.style.color = 'var(--txt)';
    wallCard.appendChild(wHead);

    // 6 wallpaper gradient presets
    const wallPresets = [
      { c1: '#000000', c2: '#000000', bg: '#000000' },
      { c1: '#101c2d', c2: '#1b2f4a', bg: 'linear-gradient(135deg, #101c2d, #1b2f4a)' },
      { c1: '#1d1633', c2: '#2d2350', bg: 'linear-gradient(135deg, #1d1633, #2d2350)' },
      { c1: '#0d241c', c2: '#15382b', bg: 'linear-gradient(135deg, #0d241c, #15382b)' },
      { c1: '#2b1216', c2: '#441d24', bg: 'linear-gradient(135deg, #2b1216, #441d24)' },
      { c1: '#2e2410', c2: '#483719', bg: 'linear-gradient(135deg, #2e2410, #483719)' },
    ];
    const wpRow = el('div', 'swatch-row');
    wpRow.style.justifyContent = 'space-between';
    for (const p of wallPresets) {
      const sw = el('div', 'swatch');
      sw.style.background = p.bg;
      sw.style.width = '42px';
      sw.style.height = '42px';
      sw.addEventListener('click', async () => {
        await window.nx.setSettings({ wall_img: false, wall_c1: p.c1, wall_c2: p.c2 });
        applyLook({ ...st.settings, wall_img: false, wall_c1: p.c1, wall_c2: p.c2 });
        openAppearancePage();
      });
      wpRow.appendChild(sw);
    }
    wallCard.appendChild(wpRow);

    addColorRow(wallCard, t('look_wall_c1'), 'wall_c1', '#000000');
    addColorRow(wallCard, t('look_wall_c2'), 'wall_c2', '#000000');

    const pickWBtn = el('button', 'btn fill', t('look_pick_wall'));
    pickWBtn.style.marginTop = '12px';
    pickWBtn.style.marginBottom = '12px';
    pickWBtn.addEventListener('click', async () => {
      await window.nx.pickWallpaper();
      openAppearancePage();
    });
    wallCard.appendChild(pickWBtn);

    // Dimming slider
    const curDim = s.wall_dim != null ? s.wall_dim : 0;
    const dimTitle = el('div', 'nx-sec-title', `${t('look_dim')}: ${curDim}`);
    const dimRng = el('input');
    dimRng.type = 'range';
    dimRng.min = 0;
    dimRng.max = 100;
    dimRng.value = curDim;
    dimRng.addEventListener('input', () => {
      dimTitle.textContent = `${t('look_dim')}: ${dimRng.value}`;
      applyLook({ ...st.settings, wall_dim: Number(dimRng.value) });
    });
    dimRng.addEventListener('change', async () => {
      await window.nx.setSettings({ wall_dim: Number(dimRng.value) });
    });
    wallCard.append(dimTitle, dimRng);

    const resetWBtn = el('button', 'btn ring', t('look_reset_wall'));
    resetWBtn.style.marginTop = '8px';
    resetWBtn.addEventListener('click', async () => {
      await window.nx.resetAppearance(true);
      openAppearancePage();
    });
    wallCard.appendChild(resetWBtn);
    body.appendChild(wallCard);

    // Live chat bubble preview
    const prevCard = el('div', 'nx-card');
    prevCard.appendChild(el('div', 'nx-sec-title', t('look_preview')));
    const bIn = el('div', 'm', t('look_prev_in'));
    const bOut = el('div', 'm out', t('look_prev_out'));
    prevCard.append(bIn, bOut);
    body.appendChild(prevCard);

    // App title style & Accent Swatches
    const accCard = el('div', 'nx-card');
    accCard.appendChild(el('div', 'nx-sec-title', t('look_accent_title')));
    const swBox = el('div', 'swatch-row');
    const curAcc = s.acc || '#3df0a6';
    for (const hex of PRESET_ACCENTS) {
      const sw = el('div', 'swatch' + (curAcc === hex ? ' sel' : ''));
      sw.style.background = hex;
      sw.addEventListener('click', async () => {
        await window.nx.setSettings({ acc: hex, c_out: hex });
        openAppearancePage();
      });
      swBox.appendChild(sw);
    }
    accCard.appendChild(swBox);

    const tsRow = el('div', 'nx-row');
    const curTs = Number(s.tstyle) || 0;
    tsRow.append(el('span', null, t('look_title_style')), el('span', 'muted', TITLE_STYLES[curTs]));
    tsRow.addEventListener('click', () => {
      openModal((mBox, close) => {
        mBox.appendChild(el('div', 'modal-title', t('look_title_style')));
        TITLE_STYLES.forEach((lbl, idx) => {
          const rRow = el('div', 'nx-radio-row');
          rRow.append(el('span', 'nx-radio' + (curTs === idx ? ' on' : '')), el('span', null, lbl));
          rRow.addEventListener('click', async () => {
            close();
            await window.nx.setSettings({ tstyle: idx });
            openAppearancePage();
          });
          mBox.appendChild(rRow);
        });
      });
    });
    accCard.appendChild(tsRow);
    body.appendChild(accCard);

    // Sliders
    const slCard = el('div', 'nx-card');
    const addSlider = (label, key, min, max, defVal) => {
      slCard.appendChild(el('div', 'nx-sec-title', `${label}: ${s[key] != null ? s[key] : defVal}`));
      const rng = el('input');
      rng.type = 'range';
      rng.min = min; rng.max = max; rng.value = s[key] != null ? s[key] : defVal;
      rng.addEventListener('input', () => {
        const patch = {}; patch[key] = Number(rng.value);
        applyLook({ ...s, ...patch });
      });
      rng.addEventListener('change', async () => {
        const patch = {}; patch[key] = Number(rng.value);
        await window.nx.setSettings(patch);
      });
      slCard.appendChild(rng);
    };
    addSlider(t('look_fsize'), 'fsize', 12, 24, 16);
    addSlider(t('look_bpad'), 'bpad', 60, 160, 100);
    addSlider(t('look_brad'), 'brad', 4, 30, 18);
    addSlider(t('look_btnsz'), 'btn_sz', 70, 140, 100);

    const resetAllBtn = el('button', 'btn ring danger', t('look_reset_all'));
    resetAllBtn.style.marginTop = '14px';
    resetAllBtn.addEventListener('click', async () => {
      await window.nx.resetAppearance(false);
      openAppearancePage();
    });
    slCard.appendChild(resetAllBtn);
    body.appendChild(slCard);
  });
}

if ($('#btn-lang-quick')) {
  $('#btn-lang-quick').addEventListener('click', openLanguagePage);
}

function openLanguagePage() {
  openSubpage(t('language'), (body) => {
    const card = el('div', 'nx-card');
    const langs = [
      { k: 'sys', l: t('sys_lang') },
      { k: 'uk', l: 'Українська' },
      { k: 'en', l: 'English' },
      { k: 'es', l: 'Español' },
      { k: 'fr', l: 'Français' },
      { k: 'zh', l: '中文 (简体)' },
      { k: 'ar', l: 'العربية' },
      { k: 'ru', l: 'Русский' },
      { k: 'de', l: 'Deutsch' },
      { k: 'it', l: 'Italiano' },
      { k: 'pl', l: 'Polski' },
      { k: 'pt', l: 'Português' },
      { k: 'tr', l: 'Türkçe' },
      { k: 'nl', l: 'Nederlands' },
      { k: 'cs', l: 'Čeština' },
      { k: 'ro', l: 'Română' },
      { k: 'bg', l: 'Български' },
      { k: 'el', l: 'Ελληνικά' },
      { k: 'hu', l: 'Magyar' },
      { k: 'sv', l: 'Svenska' },
      { k: 'he', l: 'עברית' },
      { k: 'hi', l: 'हिन्दी' },
      { k: 'ja', l: '日本語' },
      { k: 'ko', l: '한국어' },
      { k: 'vi', l: 'Tiếng Việt' },
      { k: 'id', l: 'Bahasa Indonesia' },
      { k: 'kk', l: 'Қазақша' },
    ];
    const curLang = st.settings.lang || 'sys';
    for (const l of langs) {
      const rRow = el('div', 'nx-radio-row');
      rRow.append(el('span', 'nx-radio' + (curLang === l.k ? ' on' : '')), el('span', null, l.l));
      rRow.addEventListener('click', async () => {
        await window.nx.setSettings({ lang: l.k });
        if (st && st.settings) st.settings.lang = l.k;
        applyLangUi();
        renderState();
        openLanguagePage();
      });
      card.appendChild(rRow);
    }
    body.appendChild(card);
  });
}

function openDevicesPage() {
  openSubpage(t('devices'), (body) => {
    const card = el('div', 'nx-card');
    card.appendChild(el('div', 'nx-sec-title', t('dev_this')));
    card.appendChild(el('p', null, st.device || 'Nortix Talk+ · Desktop'));
    card.appendChild(el('p', 'muted small', 'did: ' + (st.deviceId || '')));
    body.appendChild(card);

    window.nx.devicesList().then((r) => {
      if (!r || !r.ok) return;
      const { pending, devices, sessions } = r.data;
      if (Array.isArray(sessions) && sessions.length) {
        const sc = el('div', 'nx-card');
        sc.appendChild(el('div', 'nx-sec-title', t('sess_server_list')));
        for (const s of sessions) {
          const row = el('div', 'nx-row');
          const info = el('div');
          const loc = (s.city && s.country) ? `${s.city}, ${s.country}` : (s.city || s.country || t('sess_unknown_loc'));
          const ipPart = s.ip ? ` · ${s.ip}` : '';
          const when = s.created ? fmtDay(s.created) + ' ' + fmtTime(s.created) : '';
          info.append(
            el('div', null, (s.device || 'Device') + (s.current ? ` (${t('sess_this_badge')})` : '')),
            el('div', 'muted small', `${loc}${ipPart}${when ? ' · ' + when : ''}`),
          );
          row.appendChild(info);
          if (!s.current && st.primary) {
            const kBtn = el('button', 'modal-act-btn', t('login_banner_end'));
            kBtn.style.color = '#ff6b6b';
            kBtn.addEventListener('click', async () => {
              await window.nx.sessDel(s.id);
              openDevicesPage();
            });
            row.appendChild(kBtn);
          }
          sc.appendChild(row);
        }
        if (st.primary && sessions.some((x) => !x.current)) {
          const allBtn = el('button', 'btn inline danger', t('ds_end_all'));
          allBtn.style.marginTop = '10px';
          allBtn.addEventListener('click', async () => {
            await window.nx.sessEndOthers();
            openDevicesPage();
          });
          sc.appendChild(allBtn);
        }
        body.appendChild(sc);
      }
      if (pending && pending.length) {
        const pendCard = el('div', 'nx-card');
        pendCard.appendChild(el('div', 'nx-sec-title', t('dev_pending')));
        for (const p of pending) {
          const row = el('div', 'nx-row');
          row.style.cursor = 'default';
          row.append(el('span', null, p.name || 'Пристрій'));
          const actBox = el('div');
          const appBtn = el('button', 'btn inline fill', t('dev_approve'));
          appBtn.addEventListener('click', async () => {
            await window.nx.deviceApprove(p);
            openDevicesPage();
          });
          const rejBtn = el('button', 'btn inline danger', t('dev_reject'));
          rejBtn.style.marginLeft = '8px';
          rejBtn.addEventListener('click', async () => {
            await window.nx.deviceRemove(p.did);
            openDevicesPage();
          });
          actBox.append(appBtn, rejBtn);
          row.appendChild(actBox);
          pendCard.appendChild(row);
        }
        body.appendChild(pendCard);
      }

      if (devices && devices.length) {
        const devCard = el('div', 'nx-card');
        devCard.appendChild(el('div', 'nx-sec-title', t('dev_linked')));
        for (const d of devices) {
          const row = el('div', 'nx-row');
          row.append(el('span', null, d.n || d.name || 'Пристрій'));
          const rmBtn = el('button', 'modal-act-btn', t('dev_remove'));
          rmBtn.style.color = '#ff6b6b';
          rmBtn.addEventListener('click', async () => {
            if (confirm('Відключити цей пристрій?')) {
              await window.nx.deviceRemove(d.id || d.did);
              openDevicesPage();
            }
          });
          row.appendChild(rmBtn);
          devCard.appendChild(row);
        }
        body.appendChild(devCard);
      }
    });
  });
}

function openHelpPage() {
  openSubpage(t('help'), (body) => {
    const card = el('div', 'nx-card');
    card.appendChild(el('div', 'nx-sec-title', 'Nortix Talk+'));
    card.appendChild(el('p', null, 'Nortix Talk+ шифрує всі розмови наскрізно (Double Ratchet) без прив\'язки до номера телефону чи SIM-карти. Працює як через сервер, так і локально без інтернету через Wi-Fi роутер (UDP/TCP LAN Mesh), з підтримкою файлів до 5 ГБ, дзвінків і захищених Секретних чатів на конкретний пристрій.'));
    body.appendChild(card);
  });
}

function openFaqPage() {
  openSubpage(t('faq'), (body) => {
    const card = el('div', 'nx-card');
    for (const item of FAQ_ITEMS) {
      const qRow = el('div', 'nx-row', '▼ ' + item.q);
      const aText = el('p', 'muted small hidden', item.a);
      aText.style.margin = '4px 0 12px';
      qRow.addEventListener('click', () => {
        aText.classList.toggle('hidden');
      });
      card.append(qRow, aText);
    }
    body.appendChild(card);
  });
}

function openDonateModal() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('donate')));
    box.appendChild(el('p', 'muted small', t('donate_info')));
    const amounts = [100, 200, 300, 500];
    let selectedAmount = 200;
    const pillRow = el('div', 'pill-row');
    pillRow.style.margin = '14px 0';
    for (const a of amounts) {
      const b = el('button', 'dark-pill', a + ' ₴');
      b.style.fontSize = '14px';
      if (a === selectedAmount) b.style.borderColor = 'var(--acc)';
      b.addEventListener('click', () => {
        selectedAmount = a;
        customIn.value = '';
        $$('.dark-pill').forEach((x) => x.style.borderColor = '');
        b.style.borderColor = 'var(--acc)';
      });
      pillRow.appendChild(b);
    }
    box.appendChild(pillRow);

    const customIn = el('input', 'modal-line-input');
    customIn.placeholder = 'Інша сума (₴)';
    customIn.type = 'number';
    customIn.addEventListener('input', () => {
      const val = Number(customIn.value);
      if (val > 0) selectedAmount = val;
    });
    box.appendChild(customIn);

    const donateBtn = el('button', 'btn fill', t('donate_go'));
    donateBtn.addEventListener('click', () => {
      close();
      const url = `https://send.monobank.ua/jar/924TAZjSTU?a=${selectedAmount}`;
      window.nx.openExternal(url);
    });
    box.appendChild(donateBtn);

    // Crypto donations (copy-to-clipboard addresses)
    const crypto = el('div', 'crypto-donate');
    crypto.appendChild(el('div', 'muted small', t('donate_crypto')));
    const addCrypto = (label, addr) => {
      const row = el('div', 'crypto-row');
      const name = el('b', 'crypto-name', label);
      const code = el('code', 'crypto-addr', addr);
      code.title = addr;
      const copyBtn = el('button', 'copy-btn', '📋');
      copyBtn.type = 'button';
      copyBtn.title = t('copy');
      copyBtn.addEventListener('click', async () => {
        await window.nx.copyText(addr);
        toast(t('copied'));
      });
      row.appendChild(name);
      row.appendChild(code);
      row.appendChild(copyBtn);
      crypto.appendChild(row);
    };
    addCrypto('TON', 'bc1pahyjzzezgwwzwjcav2j77ygttsgljeq2rush4je7xc6h9vkpht4qs9dkrm');
    addCrypto('Monero (XMR)', '4311RvMU8x8iewo2aNB1rJLnu6QWnom1AiukD4BCN7Na7a5qxEPkShWRXwnpShgo9xPVtxtz3wqPbCZ2uxgZVDHkSf2FQuC');
    box.appendChild(crypto);
  });
}

function openContactsPage() {
  openSubpage(t('contacts'), (body) => {
    const qIn = el('input', 'search-pill');
    qIn.placeholder = t('search');
    body.appendChild(qIn);

    const listCard = el('div', 'nx-card');
    body.appendChild(listCard);

    const renderCList = () => {
      listCard.textContent = '';
      const q = qIn.value.trim().toLowerCase();
      const filtered = (st.contacts || []).filter((c) => !q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q));
      if (!filtered.length) {
        listCard.appendChild(el('p', 'muted small', t('no_contacts_found')));
        return;
      }
      for (const c of filtered) {
        const row = el('div', 'nx-row');
        const left = el('div');
        left.style.cssText = 'display:flex;align-items:center;gap:12px;';
        const avWrap = el('div', 'av-online-wrap');
        const av = el('div', 'avatar', (c.name || '?').charAt(0).toUpperCase());
        av.style.cssText = 'width:38px;height:38px;font-size:15px;';
        if (c.hasAvatar) {
          window.nx.avatar(c.id).then((r) => {
            if (r && r.ok && r.data) {
              av.textContent = '';
              const im = el('img'); im.src = r.data; av.appendChild(im);
            }
          });
        }
        avWrap.appendChild(av);
        if (c.online) avWrap.appendChild(el('span', 'av-online-dot'));
        const nm = el('span', null, (c.blocked ? '🚫 ' : '') + c.name);
        if (c.online) { const on = el('span', 'muted small', '· ' + t('ls_online')); on.style.marginLeft = '8px'; nm.appendChild(on); }
        left.append(avWrap, nm);
        left.style.cssText = 'display:flex;align-items:center;gap:12px;min-width:0;';
        row.append(left);
        row.style.justifyContent = 'flex-start';
        row.addEventListener('click', () => openChat(c.id));
        listCard.appendChild(row);
      }
    };
    qIn.addEventListener('input', renderCList);
    renderCList();
  });
}

// ---------------- v3.0.12: bottom navigation + Stories page + Storage (Android 2.2.23 parity) ----------------
function setNav(id) {
  document.querySelectorAll('#bottom-nav .bn-item').forEach((b) => b.classList.toggle('active', b.dataset.nav === id));
}
document.querySelectorAll('#bottom-nav .bn-item').forEach((b) => {
  b.addEventListener('click', () => {
    const id = b.dataset.nav;
    if (id === 'chats') {
      if (!$('#page').classList.contains('hidden')) closeSubpage();
      setNav('chats');
      return;
    }
    if (id === 'contacts') openContactsPage();
    else if (id === 'stories') openStoriesPage();
    else if (id === 'settings') openSettingsPage();
    setNav(id);
  });
});

const SEEN_KEY = 'nx_seen_stories';
function seenStories() { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch (e) { return new Set(); } }
function markStoriesSeen(list) {
  const s = seenStories();
  for (const x of list || []) if (x && x.id) s.add(x.id);
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-2000))); } catch (e) { /* */ }
}

function openStoriesPage() {
  openSubpage(t('stories'), (body) => {
    const me = st.account || {};
    const all = st.stories || [];
    const mine = all.filter((s) => s.au === me.id);
    const seen = seenStories();

    const row = (avNode, title, sub, subAcc, ringOn, plus, onClick) => {
      const r = el('div', 'story-row');
      const ring = el('div', 'sr-ring' + (ringOn ? ' on' : ''));
      ring.appendChild(avNode);
      if (plus) ring.appendChild(el('div', 'sr-plus', '+'));
      const txt = el('div', 'sr-txt');
      txt.append(el('div', 'sr-title', title), el('div', 'sr-sub' + (subAcc ? ' acc' : ''), sub));
      r.append(ring, txt, el('div', 'sr-arrow', '›'));
      r.addEventListener('click', onClick);
      return r;
    };

    const myAv = el('img'); myAv.src = 'logo.png';
    if (me.hasAvatar) window.nx.avatar('self').then((x) => { if (x && x.ok && x.data) myAv.src = x.data; });
    body.appendChild(row(myAv, t('my_story'), mine.length ? t('story_view') : t('story_tap_add'), true, mine.length > 0, !mine.length, () => {
      if (!mine.length) { openStoryCreate(); return; }
      openModal((box, close) => {
        box.appendChild(el('div', 'modal-title', t('my_story')));
        const v = el('button', 'modal-menu-item', '👁  ' + t('story_view'));
        v.addEventListener('click', () => { close(); openStoryView(mine); });
        const ph = el('button', 'modal-menu-item', '📷  ' + t('story_photo'));
        ph.addEventListener('click', async () => { close(); await window.nx.postStory('', 0x1b6b47, true); });
        const tx = el('button', 'modal-menu-item', '✍  ' + t('story_text'));
        tx.addEventListener('click', () => { close(); openStoryTextModal(); });
        box.append(v, ph, tx);
      });
    }));

    const byAuthor = new Map();
    for (const s of all) {
      if (s.au === me.id) continue;
      if (!byAuthor.has(s.au)) byAuthor.set(s.au, []);
      byAuthor.get(s.au).push(s);
    }
    // unseen first, like Android
    const authors = [...byAuthor.entries()].map(([au, list]) => ({ au, list, unseen: list.some((x) => !seen.has(x.id)) }))
      .sort((a, b) => (b.unseen - a.unseen));
    for (const { au, list, unseen } of authors) {
      const c = (st.contacts || []).find((x) => x.id === au);
      const name = c ? c.name : au.slice(0, 8);
      const av = el('div', 'avatar', (name || '?').charAt(0).toUpperCase());
      if (c && c.hasAvatar) {
        window.nx.avatar(au).then((x) => {
          if (x && x.ok && x.data) { av.textContent = ''; const im = el('img'); im.src = x.data; av.appendChild(im); }
        });
      }
      body.appendChild(row(av, name, unseen ? t('story_new') : t('story_seen'), unseen, unseen, false, () => {
        markStoriesSeen(list);
        openStoryView(list, name);
      }));
    }
    if (!authors.length && !mine.length) body.appendChild(el('div', 'stories-empty', t('no_stories')));
  });
  setNav('stories');
}

function openStoragePage() {
  openSubpage(t('storage'), async (body) => {
    const card = el('div', 'nx-card');
    card.style.padding = '18px';
    body.appendChild(card);
    const draw = async () => {
      card.textContent = '';
      const r = window.nx.storageInfo ? await window.nx.storageInfo() : null;
      const info = (r && r.ok && r.data) || { cache: 0, media: 0 };
      card.appendChild(el('div', 'storage-h', '🗂  ' + t('cache')));
      card.appendChild(el('div', 'storage-big', fmtSize(info.cache)));
      const btn = el('button', 'btn fill', t('clear_cache'));
      btn.style.width = '100%';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await window.nx.clearCache();
        toast(t('cache_cleared'));
        draw();
      });
      card.appendChild(btn);
      card.appendChild(el('p', 'muted small', t('clear_cache_desc')));
      card.appendChild(el('div', 'storage-sep'));
      card.appendChild(el('div', null, '📥  ' + t('media_label')));
      card.appendChild(el('div', 'muted small', fmtSize(info.media)));
      card.appendChild(el('p', 'muted small', t('media_desc')));
    };
    draw();
  });
}

function openPublicSearchPage() {
  openSubpage(t('public_search'), (body) => {
    const qIn = el('input', 'search-pill');
    qIn.placeholder = t('pub_ph');
    body.appendChild(qIn);

    const listCard = el('div', 'nx-card');
    body.appendChild(listCard);

    const doSearch = async () => {
      setRich(listCard, t('searching'));
      const r = await window.nx.pubSearch(qIn.value.trim());
      listCard.textContent = '';
      if (!r || !r.ok || !r.data || !r.data.length) {
        listCard.appendChild(el('p', 'muted small', t('no_results')));
        return;
      }
      for (const e of r.data) {
        const row = el('div', 'nx-row');
        row.style.cursor = 'default';
        const info = el('div');
        info.append(el('div', null, (e.type === 'c' ? '📢 ' : '👥 ') + e.name), el('div', 'muted small', `ID: ${e.gid} · ${e.mc || 0}`));
        const jBtn = el('button', 'btn inline fill', e.joined ? '✓' : t('join'));
        jBtn.disabled = e.joined;
        jBtn.addEventListener('click', async () => {
          jBtn.textContent = '…';
          await window.nx.pubJoin(e);
          toast(t('req_sent'));
          jBtn.textContent = '✓';
          jBtn.disabled = true;
        });
        row.append(info, jBtn);
        listCard.appendChild(row);
      }
    };
    qIn.addEventListener('input', () => {
      clearTimeout(doSearch._t);
      doSearch._t = setTimeout(doSearch, 350);
    });
    doSearch();
  });
}

function openFindByIdPage() {
  openSubpage(t('find_by_id'), (body) => {
    const qIn = el('input', 'search-pill');
    qIn.placeholder = t('find_id_ph');
    body.appendChild(qIn);

    const listCard = el('div', 'nx-card');
    body.appendChild(listCard);

    const doSearch = async () => {
      const q = qIn.value.trim();
      if (q.includes('@')) {
        setRich(listCard, t('searching'));
        const r = await window.nx.find(q);
        listCard.textContent = '';
        if (r && r.ok && r.data) {
          const row = el('div', 'nx-row');
          row.append(el('span', null, r.data.name), el('button', 'btn inline fill', t('write')));
          row.querySelector('button').addEventListener('click', () => openChat(r.data.id));
          listCard.appendChild(row);
        } else {
          listCard.appendChild(el('p', 'muted small', t('nobody_found')));
        }
        return;
      }
      if (q.length < 6) {
        listCard.textContent = '';
        listCard.appendChild(el('p', 'muted small', t('find_id_hint')));
        return;
      }
      setRich(listCard, t('searching'));
      const r = await window.nx.peopleSearch(q);
      listCard.textContent = '';
      if (!r || !r.ok || !r.data || !r.data.length) {
        listCard.appendChild(el('p', 'muted small', t('nobody_found')));
        return;
      }
      for (const e of r.data) {
        const row = el('div', 'nx-row');
        row.append(el('span', null, e.n || e.id.slice(0, 8)));
        const wBtn = el('button', 'btn inline fill', t('write'));
        wBtn.addEventListener('click', async () => {
          await window.nx.peopleWrite(e);
          openChat(e.id);
        });
        row.appendChild(wBtn);
        listCard.appendChild(row);
      }
    };
    qIn.addEventListener('input', () => {
      clearTimeout(doSearch._t);
      doSearch._t = setTimeout(doSearch, 350);
    });
    doSearch();
  });
}

function openGroupManagePage(gid) {
  openSubpage(t('manage'), (body) => {
    const g = (st.chats || []).find((x) => x.id === gid);
    const card = el('div', 'nx-card');
    card.appendChild(el('div', 'nx-sec-title', (curChatData && curChatData.name) || ''));

    const addAction = (label, fn, isDanger) => {
      const r = el('div', 'nx-row' + (isDanger ? ' danger' : ''), label);
      r.addEventListener('click', fn);
      card.appendChild(r);
    };

    if (curChatData && curChatData.owner) {
      addAction(t('edit'), () => {
        openModal((mBox, close) => {
          mBox.appendChild(el('div', 'modal-title', t('edit')));
          const inName = el('input', 'modal-line-input');
          inName.value = curChatData.name;
          mBox.appendChild(inName);
          const inDesc = el('input', 'modal-line-input');
          inDesc.value = curChatData.desc || '';
          inDesc.placeholder = 'Опис';
          if (curChatData.channel) mBox.appendChild(inDesc);
          const acts = el('div', 'modal-actions');
          const ok = el('button', 'modal-act-btn', t('ok'));
          ok.addEventListener('click', async () => {
            await window.nx.manageGroup(gid, 'edit', { name: inName.value.trim(), desc: inDesc.value.trim() });
            close();
            openChat(gid);
          });
          acts.append(el('button', 'modal-act-btn', t('cancel')), ok);
          mBox.appendChild(acts);
        });
      });
      addAction(t('subscribers') + ` (${(curChatData.members || []).length})`, () => {
        openModal((mBox, close) => {
          mBox.appendChild(el('div', 'modal-title', t('subscribers')));
          for (const m of curChatData.members) {
            const mRow = el('div', 'nx-row');
            mRow.append(el('span', null, m.name + (m.owner ? ' [власник]' : m.admin ? ' [адмін]' : '')));
            if (!m.owner) {
              const admBtn = el('button', 'modal-act-btn', m.admin ? t('remove_admin') : t('make_admin'));
              admBtn.addEventListener('click', async () => {
                await window.nx.manageGroup(gid, 'toggle-admin', { id: m.id });
                close();
                openChat(gid);
              });
              const rmBtn = el('button', 'modal-act-btn', t('remove_member'));
              rmBtn.style.color = '#ff6b6b';
              rmBtn.addEventListener('click', async () => {
                await window.nx.manageGroup(gid, 'remove-member', { id: m.id });
                close();
                openChat(gid);
              });
              mRow.append(admBtn, rmBtn);
            }
            mBox.appendChild(mRow);
          }
        });
      });
      addAction(curChatData.pub ? t('vis_public') : t('vis_private'), async () => {
        await window.nx.manageGroup(gid, 'toggle-pub');
        openChat(gid);
      });
      if (curChatData.channel) {
        addAction(curChatData.verified ? t('verify_off') : t('verify_on'), async () => {
          try {
            await window.nx.manageGroup(gid, 'toggle-verify');
            openChat(gid);
          } catch (e) {
            toast(errText(e.message));
          }
        });
      }
      addAction(curChatData.channel ? t('delete_channel') : t('delete_group'), async () => {
        if (confirm('Видалити назавжди для всіх?')) {
          await window.nx.manageGroup(gid, 'delete');
          closeChatView();
        }
      }, true);
    } else {
      addAction(t('leave'), async () => {
        if (confirm('Покинути цей чат?')) {
          await window.nx.manageGroup(gid, 'leave');
          closeChatView();
        }
      }, true);
    }
    body.appendChild(card);
  });
}

function openBackupExportModal() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('backup_export')));
    const inPw = el('input', 'modal-line-input');
    inPw.type = 'password';
    inPw.placeholder = 'Пароль (від 8 символів)';
    box.appendChild(inPw);
    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const ok = el('button', 'modal-act-btn', t('save'));
    ok.addEventListener('click', async () => {
      const pw = inPw.value;
      if (pw.length < 8) return toast(t('err').pwshort);
      close();
      const r = await window.nx.backupExport(pw);
      if (r && r.ok) toast('Резервну копію збережено');
    });
    acts.append(cancel, ok);
    box.appendChild(acts);
    setTimeout(() => inPw.focus(), 50);
  });
}

function openBackupImportModal() {
  openModal((box, close) => {
    box.appendChild(el('div', 'modal-title', t('backup_import')));
    const inPw = el('input', 'modal-line-input');
    inPw.type = 'password';
    inPw.placeholder = 'Пароль файлу';
    box.appendChild(inPw);
    const acts = el('div', 'modal-actions');
    const cancel = el('button', 'modal-act-btn', t('cancel'));
    cancel.addEventListener('click', close);
    const ok = el('button', 'modal-act-btn', 'Обрати файл');
    ok.addEventListener('click', async () => {
      const pw = inPw.value;
      if (pw.length < 8) return toast(t('err').pwshort);
      close();
      const r = await window.nx.backupImport(pw);
      if (r && r.ok) toast('Дані успішно відновлено');
      else toast('Не вдалося відкрити файл цим паролем');
    });
    acts.append(cancel, ok);
    box.appendChild(acts);
    setTimeout(() => inPw.focus(), 50);
  });
}

// ---------------- Search & Filter (лупа: текст, слова, користувачі, @нік) ----------------
let searchMsgHits = [];
let searchRemoteHits = [];
let searchTimer = null;

function toggleTopSearch(forceOpen) {
  const wrap = $('#search-wrap');
  const inp = $('#in-search');
  if (!wrap || !inp) return;
  const open = typeof forceOpen === 'boolean' ? forceOpen : wrap.classList.contains('hidden');
  wrap.classList.toggle('hidden', !open);
  if (open) {
    inp.focus();
  } else {
    inp.value = '';
    searchFilter = '';
    searchMsgHits = [];
    searchRemoteHits = [];
    if ($('#btn-search-clear')) $('#btn-search-clear').classList.add('hidden');
    renderChatList();
  }
}
if ($('#btn-search-top')) $('#btn-search-top').addEventListener('click', () => toggleTopSearch());
if ($('#btn-search-clear')) $('#btn-search-clear').addEventListener('click', () => toggleTopSearch(false));

$('#in-search').addEventListener('input', (e) => {
  searchFilter = e.target.value;
  const q = searchFilter.trim();
  if ($('#btn-search-clear')) $('#btn-search-clear').classList.toggle('hidden', !q);
  if (!q) {
    searchMsgHits = [];
    searchRemoteHits = [];
    renderChatList();
    return;
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const curQ = searchFilter.trim();
    if (!curQ) return;
    const [mr, pr, pbr] = await Promise.all([
      window.nx.searchAll ? window.nx.searchAll(curQ).catch(() => null) : null,
      curQ.length >= 2 && window.nx.peopleSearch ? window.nx.peopleSearch(curQ.replace(/^@/, '')).catch(() => null) : null,
      curQ.length >= 2 && window.nx.pubSearch ? window.nx.pubSearch(curQ.replace(/^@/, '')).catch(() => null) : null,
    ]);
    if (searchFilter.trim() !== curQ) return;
    searchMsgHits = (mr && mr.ok && Array.isArray(mr.data)) ? mr.data : [];
    const rem = [];
    const seen = new Set((st.chats || []).map((c) => c.id));
    if (pr && pr.ok && Array.isArray(pr.data)) {
      for (const u of pr.data) {
        if (!u || seen.has(u.id)) continue;
        seen.add(u.id);
        rem.push({ kind: 'user', id: u.id, name: u.name || u.nick || '', nick: u.nick || u.username || '', raw: u });
      }
    }
    if (pbr && pbr.ok && Array.isArray(pbr.data)) {
      for (const g of pbr.data) {
        if (!g || seen.has(g.id)) continue;
        seen.add(g.id);
        rem.push({ kind: 'pub', id: g.id, name: g.name || '', nick: g.nick || '', raw: g });
      }
    }
    searchRemoteHits = rem;
    renderChatList();
  }, 180);
  renderChatList();
});

// ---------------- WebRTC Audio & Video Calls ----------------
let currentCall = null;
let audioCtx = null;
let toneInterval = null;

function getAudioContext() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function stopTone() {
  if (toneInterval) { clearInterval(toneInterval); toneInterval = null; }
}

function playDialTone() {
  stopTone();
  try {
    const ctx = getAudioContext();
    const playBeep = () => {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(425, ctx.currentTime);
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 1.2);
      } catch (e) {}
    };
    playBeep();
    toneInterval = setInterval(playBeep, 4000);
  } catch (e) {}
}

function playRingTone() {
  stopTone();
  try {
    const ctx = getAudioContext();
    const playDual = () => {
      try {
        const o1 = ctx.createOscillator();
        const o2 = ctx.createOscillator();
        const g = ctx.createGain();
        o1.type = 'sine'; o1.frequency.setValueAtTime(440, ctx.currentTime);
        o2.type = 'sine'; o2.frequency.setValueAtTime(480, ctx.currentTime);
        g.gain.setValueAtTime(0.15, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.6);
        o1.connect(g); o2.connect(g);
        g.connect(ctx.destination);
        o1.start(); o2.start();
        o1.stop(ctx.currentTime + 1.6); o2.stop(ctx.currentTime + 1.6);
      } catch (e) {}
    };
    playDual();
    toneInterval = setInterval(playDual, 3000);
  } catch (e) {}
}

// Call servers are loaded from the user's server.json (ice_servers) via the main process; no credentials are bundled in source.
function tuneOpusSdp(sdp) {
  try {
    let opusPt = null;
    for (const l of sdp.split('\r\n')) {
      if (l.startsWith('a=rtpmap:') && l.toLowerCase().includes('opus/48000')) {
        opusPt = l.substring(9, l.indexOf(' '));
        break;
      }
    }
    if (!opusPt) return sdp;
    const fp = `a=fmtp:${opusPt} `;
    const par = `${fp}minptime=10;ptime=20;useinbandfec=1;usedtx=0;stereo=0;sprop-stereo=0;maxaveragebitrate=96000;maxplaybackrate=48000;cbr=0`;
    const has = sdp.includes(fp);
    const lines = sdp.split('\r\n');
    const out = [];
    for (const l of lines) {
      if (l.startsWith(fp)) {
        out.push(par);
      } else {
        out.push(l);
        if (!has && l.startsWith(`a=rtpmap:${opusPt} `)) {
          out.push(par);
        }
      }
    }
    return out.join('\r\n');
  } catch (e) {
    return sdp;
  }
}

function preferVp8Sdp(sdp) {
  try {
    let vp8Pt = null;
    for (const l of sdp.split('\r\n')) {
      if (l.startsWith('a=rtpmap:') && l.toUpperCase().includes('VP8/90000')) {
        vp8Pt = l.substring(9, l.indexOf(' '));
        break;
      }
    }
    if (!vp8Pt) return sdp;
    const lines = sdp.split('\r\n');
    return lines.map(line => {
      if (line.startsWith('m=video ')) {
        const parts = line.split(' ');
        if (parts.length > 4) {
          const header = parts.slice(0, 3);
          const pts = parts.slice(3).filter(p => p !== vp8Pt);
          return [...header, vp8Pt, ...pts].join(' ');
        }
      }
      return line;
    }).join('\r\n');
  } catch (e) {
    return sdp;
  }
}

function preferVp8Transceivers(pc) {
  try {
    const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
    for (const tc of transceivers) {
      if (tc.sender && tc.sender.track && tc.sender.track.kind === 'video' && tc.setCodecPreferences) {
        const codecs = RTCRtpSender.getCapabilities('video').codecs;
        const vp8 = codecs.filter(c => c.mimeType === 'video/VP8');
        const rest = codecs.filter(c => c.mimeType !== 'video/VP8');
        tc.setCodecPreferences([...vp8, ...rest]);
      }
    }
  } catch (e) {}
}

async function tuneDesktopSenders(pc) {
  if (!pc || !pc.getSenders) return;
  for (const sn of pc.getSenders()) {
    try {
      if (!sn.track) continue;
      const p = sn.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      if (sn.track.kind === 'audio') {
        p.encodings[0].maxBitrate = 96000;
      } else if (sn.track.kind === 'video') {
        p.encodings[0].minBitrate = 500000;
        p.encodings[0].maxBitrate = 3500000;
        p.encodings[0].maxFramerate = 30;
        p.degradationPreference = 'maintain-resolution';
      }
      await sn.setParameters(p);
    } catch (e) {}
  }
}

function updateCallUi() {
  if (!currentCall) {
    $('#call-overlay').classList.add('hidden');
    return;
  }
  const ov = $('#call-overlay');
  ov.classList.remove('hidden');

  const contact = (st.contacts || []).find((c) => c.id === currentCall.peer);
  const name = contact ? contact.name : currentCall.peer.slice(0, 8);
  $('#call-peer-name').textContent = name;

  // Avatar
  const av = $('#call-avatar');
  av.textContent = name.charAt(0).toUpperCase();
  if (contact && contact.hasAvatar) {
    window.nx.avatar(currentCall.peer).then((r) => {
      if (r && r.ok && r.data) {
        av.textContent = '';
        const im = el('img'); im.src = r.data; av.appendChild(im);
      }
    });
  }

  // Video or Audio display
  $('#call-avatar-wrap').classList.toggle('hidden', currentCall.isVideo && currentCall.connectedOnce);
  $('#call-videos').classList.toggle('hidden', !(currentCall.isVideo && currentCall.connectedOnce));

  // Controls visibility
  const incomingRinging = currentCall.incoming && !currentCall.accepted;
  $('#call-incoming-controls').classList.toggle('hidden', !incomingRinging);
  $('#call-active-controls').classList.toggle('hidden', incomingRinging);
  if ($('#call-btn-flip')) $('#call-btn-flip').classList.toggle('hidden', !currentCall.isVideo);
  applySpeakerMode(currentCall.spkMode || 'loud');

  // Status text
  if (incomingRinging) {
    $('#call-status').textContent = currentCall.isVideo ? t('call_in_vid') : t('call_in');
  } else if (!currentCall.connectedOnce) {
    $('#call-status').textContent = currentCall.isVideo ? t('call_out_vid') : t('call_out');
  }
}

function startCallTimer() {
  if (currentCall && currentCall.timer) clearInterval(currentCall.timer);
  if (!currentCall) return;
  currentCall.connT = Date.now();
  currentCall.timer = setInterval(() => {
    if (!currentCall || !currentCall.connT) return;
    const sec = Math.floor((Date.now() - currentCall.connT) / 1000);
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, '0');
    setRich($('#call-status'), `🔒 ${m}:${s}`);
  }, 1000);
}

function startCallStats() {
  if (currentCall && currentCall.statsTimer) clearInterval(currentCall.statsTimer);
  if (!currentCall || !currentCall.pc) return;
  currentCall.statsTimer = setInterval(async () => {
    if (!currentCall || !currentCall.pc) return;
    try {
      const stats = await currentCall.pc.getStats();
      let inB = 0, outB = 0, inV = 0, outV = 0;
      let rtt = null;
      stats.forEach((r) => {
        if (r.type === 'inbound-rtp' && r.kind === 'audio') inB = r.bytesReceived || 0;
        if (r.type === 'outbound-rtp' && r.kind === 'audio') outB = r.bytesSent || 0;
        if (r.type === 'inbound-rtp' && r.kind === 'video') inV = r.bytesReceived || 0;
        if (r.type === 'outbound-rtp' && r.kind === 'video') outV = r.bytesSent || 0;
        if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number') {
          rtt = Math.round(r.currentRoundTripTime * 1000);
        }
      });
      const q = $('#call-quality');
      if (q) {
        const inTot = Math.round((inB + inV) / 1024);
        const outTot = Math.round((outB + outV) / 1024);
        q.textContent = `↓ ${inTot} KB  ↑ ${outTot} KB ${rtt !== null ? '· ' + rtt + 'ms' : ''}`;
      }
    } catch (e) {}
  }, 1200);
}

async function startCall(peerId, isVideo = false) {
  if (currentCall && !currentCall.ended) return;
  try {
    const localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
        channelCount: 1,
      },
      video: isVideo ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } : false,
    });

    const useWorld = !!(st && st.serverConnected && (!st.settings || st.settings.wcalls !== false));
    const relayOnly = !st.settings || st.settings.wrelay !== false;
    let iceServers = [];
    if (useWorld) {
      const r = await window.nx.iceServers(relayOnly).catch(() => null);
      if (r && r.ok && Array.isArray(r.data)) iceServers = r.data;
    }
    const pc = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: useWorld && relayOnly ? 'relay' : 'all',
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });

    const remoteStream = new MediaStream();

    currentCall = {
      peer: peerId,
      isVideo,
      incoming: false,
      accepted: true,
      connectedOnce: false,
      ended: false,
      pc,
      localStream,
      remoteStream,
      pendingIce: [],
      camOn: isVideo,
      micOn: true,
      spkMode: 'loud',
      camIndex: 0,
      camRot: 0,
    };

    if (isVideo) {
      const localVid = $('#call-local-vid');
      if (localVid) {
        localVid.srcObject = localStream;
        localVid.muted = true;
        localVid.play().catch(() => {});
      }
    }

    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    if (isVideo) preferVp8Transceivers(pc);
    tuneDesktopSenders(pc);

    pc.ontrack = (event) => {
      remoteStream.addTrack(event.track);
      if (event.track.kind === 'audio') {
        const aud = $('#call-remote-aud');
        if (aud) {
          aud.srcObject = remoteStream;
          aud.volume = 1.0;
          aud.play().catch(e => console.warn('Remote audio play failed:', e));
        }
      } else if (event.track.kind === 'video') {
        const vid = $('#call-remote-vid');
        if (vid) {
          vid.srcObject = remoteStream;
          vid.play().catch(e => console.warn('Remote video play failed:', e));
        }
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && currentCall) {
        window.nx.callSignal(peerId, {
          t: 'c_ice',
          mid: event.candidate.sdpMid,
          idx: event.candidate.sdpMLineIndex,
          sdp: event.candidate.candidate,
        });
      }
    };

    const checkConnected = () => {
      if (!currentCall) return;
      const s = pc.iceConnectionState;
      const cs = pc.connectionState;
      if (s === 'connected' || s === 'completed' || cs === 'connected') {
        stopTone();
        if (!currentCall.connectedOnce) {
          currentCall.connectedOnce = true;
          tuneDesktopSenders(pc);
          startCallTimer();
          startCallStats();
          updateCallUi();
          const aud = $('#call-remote-aud');
          if (aud && aud.srcObject) aud.play().catch(() => {});
          const vid = $('#call-remote-vid');
          if (vid && vid.srcObject) vid.play().catch(() => {});
        }
      } else if (s === 'failed' || cs === 'failed') {
        if (!currentCall.connectedOnce) {
          endCall(true);
        }
      }
    };

    pc.oniceconnectionstatechange = checkConnected;
    pc.onconnectionstatechange = checkConnected;

    updateCallUi();
    playDialTone();

    const offer = await pc.createOffer();
    const tunedSdp = preferVp8Sdp(tuneOpusSdp(offer.sdp));
    currentCall.localSdp = tunedSdp;
    await pc.setLocalDescription(new RTCSessionDescription({ type: 'offer', sdp: tunedSdp }));
    refreshDesktopCallCode();
    await window.nx.callSignal(peerId, { t: 'c_offer', sdp: tunedSdp, vid: isVideo ? 1 : 0 });

    currentCall.timeout = setTimeout(() => {
      if (currentCall && !currentCall.connectedOnce) {
        endCall(true);
      }
    }, 45000);
  } catch (err) {
    console.error('call media error:', (err && err.name) || '?', (err && err.message) || err);
    toast(t('call_media_err') + ' · ' + ((err && err.message) || ''));
    if (currentCall) endCall(false);
  }
}

async function handleCallSignal(data) {
  if (!data || !data.signal) return;
  const from = data.from;
  const sig = data.signal;
  const t = sig.t;

  if (t === 'c_offer') {
    if (currentCall && !currentCall.ended) {
      if (from !== currentCall.peer) {
        window.nx.callSignal(from, { t: 'c_bye' });
        return;
      }
      return;
    }
    const isVid = sig.vid === 1;
    currentCall = {
      peer: from,
      isVideo: isVid,
      incoming: true,
      accepted: false,
      connectedOnce: false,
      ended: false,
      offer: sig.sdp,
      pendingIce: [],
      camOn: isVid,
      micOn: true,
      spkMode: 'loud',
      camIndex: 0,
      camRot: 0,
    };
    updateCallUi();
    playRingTone();

    currentCall.timeout = setTimeout(() => {
      if (currentCall && !currentCall.accepted) {
        endCall(true, 'missed');
      }
    }, 45000);
    return;
  }

  if (!currentCall || currentCall.peer !== from || currentCall.ended) return;

  if (t === 'c_answer' && currentCall.pc) {
    stopTone();
    if (currentCall.timeout) clearTimeout(currentCall.timeout);
    currentCall.remoteSdp = sig.sdp;
    await currentCall.pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: sig.sdp }));
    refreshDesktopCallCode();
    drainIceCandidates();
  } else if (t === 'c_re' && currentCall.pc) {
    currentCall.remoteSdp = sig.sdp;
    await currentCall.pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: sig.sdp }));
    drainIceCandidates();
    const ans = await currentCall.pc.createAnswer();
    const tunedAns = preferVp8Sdp(tuneOpusSdp(ans.sdp));
    currentCall.localSdp = tunedAns;
    await currentCall.pc.setLocalDescription(new RTCSessionDescription({ type: 'answer', sdp: tunedAns }));
    refreshDesktopCallCode();
    await window.nx.callSignal(currentCall.peer, { t: 'c_reans', sdp: tunedAns });
  } else if (t === 'c_reans' && currentCall.pc) {
    currentCall.remoteSdp = sig.sdp;
    await currentCall.pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: sig.sdp }));
    refreshDesktopCallCode();
    drainIceCandidates();
  } else if (t === 'c_rq' && currentCall.pc && !currentCall.incoming) {
    const reOffer = await currentCall.pc.createOffer({ iceRestart: true });
    const tunedRe = preferVp8Sdp(tuneOpusSdp(reOffer.sdp));
    currentCall.localSdp = tunedRe;
    await currentCall.pc.setLocalDescription(new RTCSessionDescription({ type: 'offer', sdp: tunedRe }));
    refreshDesktopCallCode();
    await window.nx.callSignal(currentCall.peer, { t: 'c_re', sdp: tunedRe, vid: currentCall.isVideo ? 1 : 0 });
  } else if (t === 'c_ice') {
    if (currentCall.pc && currentCall.pc.remoteDescription) {
      try {
        await currentCall.pc.addIceCandidate(new RTCIceCandidate({ sdpMid: sig.mid, sdpMLineIndex: sig.idx, candidate: sig.sdp }));
      } catch (e) {}
    } else {
      currentCall.pendingIce.push(sig);
    }
  } else if (t === 'c_bye') {
    endCall(false);
  }
}

function drainIceCandidates() {
  if (!currentCall || !currentCall.pc || !currentCall.pc.remoteDescription) return;
  for (const c of currentCall.pendingIce || []) {
    try {
      currentCall.pc.addIceCandidate(new RTCIceCandidate({ sdpMid: c.mid, sdpMLineIndex: c.idx, candidate: c.sdp }));
    } catch (e) {}
  }
  currentCall.pendingIce = [];
}

async function acceptIncomingCall() {
  if (!currentCall || !currentCall.incoming || currentCall.accepted) return;
  stopTone();
  if (currentCall.timeout) clearTimeout(currentCall.timeout);
  currentCall.accepted = true;
  updateCallUi();

  try {
    const isVideo = currentCall.isVideo;
    const localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
        channelCount: 1,
      },
      video: isVideo ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } : false,
    });
    currentCall.localStream = localStream;
    if (isVideo) {
      const localVid = $('#call-local-vid');
      if (localVid) {
        localVid.srcObject = localStream;
        localVid.muted = true;
        localVid.play().catch(() => {});
      }
    }

    const useWorld = !!(st && st.serverConnected && (!st.settings || st.settings.wcalls !== false));
    const relayOnly = !st.settings || st.settings.wrelay !== false;
    let iceServers = [];
    if (useWorld) {
      const r = await window.nx.iceServers(relayOnly).catch(() => null);
      if (r && r.ok && Array.isArray(r.data)) iceServers = r.data;
    }
    const pc = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: useWorld && relayOnly ? 'relay' : 'all',
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    currentCall.pc = pc;

    const remoteStream = new MediaStream();
    currentCall.remoteStream = remoteStream;

    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    if (isVideo) preferVp8Transceivers(pc);
    tuneDesktopSenders(pc);

    pc.ontrack = (event) => {
      remoteStream.addTrack(event.track);
      if (event.track.kind === 'audio') {
        const aud = $('#call-remote-aud');
        if (aud) {
          aud.srcObject = remoteStream;
          aud.volume = 1.0;
          aud.play().catch(e => console.warn('Remote audio play failed:', e));
        }
      } else if (event.track.kind === 'video') {
        const vid = $('#call-remote-vid');
        if (vid) {
          vid.srcObject = remoteStream;
          vid.play().catch(e => console.warn('Remote video play failed:', e));
        }
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && currentCall) {
        window.nx.callSignal(currentCall.peer, {
          t: 'c_ice',
          mid: event.candidate.sdpMid,
          idx: event.candidate.sdpMLineIndex,
          sdp: event.candidate.candidate,
        });
      }
    };

    const checkConnected = () => {
      if (!currentCall) return;
      const s = pc.iceConnectionState;
      const cs = pc.connectionState;
      if (s === 'connected' || s === 'completed' || cs === 'connected') {
        stopTone();
        if (!currentCall.connectedOnce) {
          currentCall.connectedOnce = true;
          tuneDesktopSenders(pc);
          startCallTimer();
          startCallStats();
          updateCallUi();
          const aud = $('#call-remote-aud');
          if (aud && aud.srcObject) aud.play().catch(() => {});
          const vid = $('#call-remote-vid');
          if (vid && vid.srcObject) vid.play().catch(() => {});
        }
      } else if (s === 'failed' || cs === 'failed') {
        if (!currentCall.connectedOnce) endCall(true);
      }
    };

    pc.oniceconnectionstatechange = checkConnected;
    pc.onconnectionstatechange = checkConnected;

    currentCall.remoteSdp = currentCall.offer;
    await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: currentCall.offer }));
    drainIceCandidates();

    if (isVideo) preferVp8Transceivers(pc);

    const answer = await pc.createAnswer();
    const tunedSdp = preferVp8Sdp(tuneOpusSdp(answer.sdp));
    currentCall.localSdp = tunedSdp;
    await pc.setLocalDescription(new RTCSessionDescription({ type: 'answer', sdp: tunedSdp }));
    refreshDesktopCallCode();
    await window.nx.callSignal(currentCall.peer, { t: 'c_answer', sdp: tunedSdp });
  } catch (err) {
    console.error('call media error:', (err && err.name) || '?', (err && err.message) || err);
    toast(t('call_media_err') + ' · ' + ((err && err.message) || ''));
    endCall(true);
  }
}

function endCall(notifyPeer = true, overrideCode = null) {
  if (!currentCall) return;
  const call = currentCall;
  call.ended = true;
  stopTone();
  if (call.timeout) clearTimeout(call.timeout);
  if (call.timer) clearInterval(call.timer);
  if (call.statsTimer) clearInterval(call.statsTimer);

  if (notifyPeer) {
    window.nx.callSignal(call.peer, { t: 'c_bye' }).catch(() => {});
  }

  // Calculate log code
  let code = overrideCode;
  if (!code) {
    if (call.connectedOnce && call.connT) {
      const sec = Math.max(1, Math.floor((Date.now() - call.connT) / 1000));
      code = (call.isVideo ? 'vcall:' : 'call:') + sec;
    } else if (call.incoming && !call.accepted) {
      code = 'missed';
    } else {
      code = 'noans';
    }
  }

  window.nx.callLog(call.peer, code).catch(() => {});

  if (call.localStream) {
    try { call.localStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
  }
  if (call.pc) {
    try { call.pc.close(); } catch (e) {}
  }
  if ($('#call-remote-aud')) $('#call-remote-aud').srcObject = null;
  if ($('#call-remote-vid')) $('#call-remote-vid').srcObject = null;
  if ($('#call-local-vid')) $('#call-local-vid').srcObject = null;
  $('#call-overlay').classList.add('hidden');
  $('#call-overlay').classList.remove('minimized');
  currentCall = null;
}

// Call Control Button Handlers
$('#btn-call-aud').addEventListener('click', () => {
  if (curChatData && curChatData.id) startCall(curChatData.secret ? curChatData.secPeer : curChatData.id, false);
});
$('#btn-call-vid').addEventListener('click', () => {
  if (curChatData && curChatData.id) startCall(curChatData.secret ? curChatData.secPeer : curChatData.id, true);
});
$('#call-btn-mini').addEventListener('click', () => {
  const ov = $('#call-overlay');
  if (ov.classList.contains('minimized')) {
    ov.classList.remove('minimized');
    ov.style.left = ov.style.top = ov.style.right = ov.style.bottom = '';
  } else {
    ov.style.left = ov.style.top = ov.style.right = ov.style.bottom = '';
    ov.classList.add('minimized');
  }
});
(function () {
  const ov = $('#call-overlay');
  if (!ov) return;
  ov.addEventListener('pointerdown', (e) => {
    if (!ov.classList.contains('minimized')) return;
    if (e.target.closest('button')) return;
    const rect = ov.getBoundingClientRect();
    const offX = e.clientX - rect.left, offY = e.clientY - rect.top;
    const move = (ev) => {
      ov.style.left = (ev.clientX - offX) + 'px';
      ov.style.top = (ev.clientY - offY) + 'px';
      ov.style.right = 'auto';
      ov.style.bottom = 'auto';
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
  ov.addEventListener('click', (e) => {
    if (ov.classList.contains('minimized') && !e.target.closest('button')) {
      ov.classList.remove('minimized');
    }
  });
})();
$('#call-btn-hangup').addEventListener('click', () => endCall(true));
$('#call-btn-decline').addEventListener('click', () => endCall(true, 'missed'));
$('#call-btn-accept').addEventListener('click', () => acceptIncomingCall());
$('#call-btn-mute').addEventListener('click', () => {
  if (!currentCall || !currentCall.localStream) return;
  currentCall.micOn = !currentCall.micOn;
  currentCall.localStream.getAudioTracks().forEach((t) => { t.enabled = currentCall.micOn; });
  $('#call-btn-mute').classList.toggle('active', !currentCall.micOn);
  $('#call-ic-mic').classList.toggle('hidden', !currentCall.micOn);
  $('#call-ic-mic-off').classList.toggle('hidden', currentCall.micOn);
});
$('#call-btn-cam').addEventListener('click', () => {
  if (!currentCall || !currentCall.localStream) return;
  currentCall.camOn = !currentCall.camOn;
  currentCall.localStream.getVideoTracks().forEach((t) => { t.enabled = currentCall.camOn; });
  $('#call-btn-cam').classList.toggle('active', !currentCall.camOn);
  $('#call-ic-cam').classList.toggle('hidden', !currentCall.camOn);
  $('#call-ic-cam-off').classList.toggle('hidden', currentCall.camOn);
});

function applySpeakerMode(mode) {
  const aud = $('#call-remote-aud');
  const vid = $('#call-remote-vid');
  const vol = mode === 'loud' ? 1.0 : (mode === 'quiet' ? 0.25 : 0);
  const mut = mode === 'off';
  if (aud) { aud.volume = vol; aud.muted = mut; }
  if (vid) { vid.volume = vol; vid.muted = mut; }
  const btn = $('#call-btn-spk');
  if (btn) {
    btn.classList.toggle('active', mode === 'loud');
    btn.classList.toggle('quiet', mode === 'quiet');
    btn.title = mode === 'loud' ? 'Динамік: Гучно' : (mode === 'quiet' ? 'Динамік: Тихо' : 'Динамік: Вимкнено');
  }
  if ($('#call-ic-spk-loud')) $('#call-ic-spk-loud').classList.toggle('hidden', mode !== 'loud');
  if ($('#call-ic-spk-quiet')) $('#call-ic-spk-quiet').classList.toggle('hidden', mode !== 'quiet');
  if ($('#call-ic-spk-off')) $('#call-ic-spk-off').classList.toggle('hidden', mode !== 'off');
}

if ($('#call-btn-spk')) $('#call-btn-spk').addEventListener('click', () => {
  if (!currentCall) return;
  const order = ['loud', 'quiet', 'off'];
  const next = order[(order.indexOf(currentCall.spkMode || 'loud') + 1) % order.length];
  currentCall.spkMode = next;
  applySpeakerMode(next);
  toast(next === 'loud' ? '🔊 Динамік: Гучно' : (next === 'quiet' ? '🔉 Динамік: Тихо' : '🔇 Динамік: Вимкнено'));
});

if ($('#call-btn-screen')) $('#call-btn-screen').addEventListener('click', async () => {
  if (!currentCall || !currentCall.pc) return;
  const btn = $('#call-btn-screen');
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    const sender = currentCall.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) await sender.replaceTrack(track);
    else currentCall.pc.addTrack(track, stream);
    currentCall.screenTrack = track;
    currentCall.sharing = true;
    btn.classList.add('active');
    track.onended = async () => {
      currentCall.sharing = false;
      btn.classList.remove('active');
      const camTrack = currentCall.localStream && currentCall.localStream.getVideoTracks()[0];
      const s2 = currentCall.pc && currentCall.pc.getSenders().find((x) => x.track && x.track.kind === 'video');
      if (camTrack && s2) { try { await s2.replaceTrack(camTrack); } catch (e) {} }
    };
  } catch (e) { toast(t('call_media_err')); }
});

if ($('#call-btn-flip')) $('#call-btn-flip').addEventListener('click', async () => {
  if (!currentCall || !currentCall.localStream) return;
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    if (devs.length > 1) {
      currentCall.camIndex = ((currentCall.camIndex || 0) + 1) % devs.length;
      const ns = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: devs[currentCall.camIndex].deviceId } } });
      const nt = ns.getVideoTracks()[0];
      if (nt) {
        nt.enabled = currentCall.camOn;
        currentCall.localStream.getVideoTracks().forEach((old) => { currentCall.localStream.removeTrack(old); old.stop(); });
        currentCall.localStream.addTrack(nt);
        if (currentCall.pc) {
          const sender = currentCall.pc.getSenders().find((x) => x.track && x.track.kind === 'video');
          if (sender) await sender.replaceTrack(nt);
        }
        const lv = $('#call-local-vid');
        if (lv) lv.srcObject = currentCall.localStream;
        toast('📷 Камеру перемкнено');
        return;
      }
    }
  } catch (e) {}
  currentCall.camRot = ((currentCall.camRot || 0) + 90) % 360;
  const lv = $('#call-local-vid');
  if (lv) lv.style.transform = currentCall.camRot ? `rotate(${currentCall.camRot}deg)` : '';
  toast('🔄 Поворот камери: ' + currentCall.camRot + '°');
});

// ---------------- Global Events & Init ----------------
$('#auth').addEventListener('submit', (e) => { e.preventDefault(); onAuthSubmit(); });
$('#auth-back').addEventListener('click', onAuthBack);
$('#btn-approve-cancel').addEventListener('click', () => window.nx.signOut());

async function refreshState() {
  const r = await window.nx.state();
  if (r && r.ok) {
    st = r.data;
    renderState();
  }
}

window.nx.on('state', (s) => {
  st = s;
  renderState();
});
window.nx.on('chat-changed', async (id) => {
  if (id === cur) {
    const r = await window.nx.chat(id);
    if (r && r.ok) {
      curChatData = r.data;
      renderMessages(r.data.msgs || []);
    }
  }
});
window.nx.on('open-chat', (id) => openChat(id));
window.nx.on('call:signal', (data) => handleCallSignal(data));
window.nx.on('error', (m) => {
  if (st && st.screen === 'login') setAuthStatus(m, true);
  else toast(m);
});

const CALL_SAS_ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!@#$%&*+-=?^~';
function extractSdpFp(sdp) {
  if (!sdp) return '';
  for (const line of String(sdp).split(/\r?\n/)) {
    const t = line.trim();
    if (t.toLowerCase().startsWith('a=fingerprint:sha-256 ')) {
      return t.slice(22).trim().toUpperCase();
    }
  }
  return '';
}
async function deriveDesktopCallCode(sdpA, sdpB, spA, spB) {
  const fpA = extractSdpFp(sdpA), fpB = extractSdpFp(sdpB);
  if (!fpA || !fpB) return null;
  const loFp = fpA <= fpB ? fpA : fpB;
  const hiFp = fpA <= fpB ? fpB : fpA;
  // Signal-style SAS: bound to the long-term identity keys AND the DTLS-SRTP media fingerprints.
  let seed;
  if (spA && spB) {
    const loSp = spA <= spB ? spA : spB;
    const hiSp = spA <= spB ? spB : spA;
    seed = `nortix-call-sas-v2|${loSp}|${hiSp}|${loFp}|${hiFp}`;
  } else {
    seed = `nortix-call-sas-v1|${loFp}|${hiFp}`;
  }
  const enc = new TextEncoder();
  const pool = new Uint8Array(96);
  for (let c = 0; c < 3; c++) {
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(`${seed}|${c}`));
    pool.set(new Uint8Array(buf), c * 32);
  }
  let out = '';
  const n = CALL_SAS_ALPHA.length;
  for (let i = 0; i < 75; i++) out += CALL_SAS_ALPHA[pool[i] % n];
  return out;
}
function formatCallCode75(code) {
  if (!code) return '';
  let out = '';
  for (let i = 0; i < code.length; i++) {
    if (i > 0) { if (i % 15 === 0) out += '\n'; else if (i % 5 === 0) out += ' '; }
    out += code[i];
  }
  return out;
}
async function refreshDesktopCallCode() {
  if (!currentCall) return;
  const mySp = (st && st.account && st.account.sp) || '';
  const peerSp = ((st && st.contacts || []).find((c) => c.id === currentCall.peer) || {}).sp || '';
  const code = await deriveDesktopCallCode(currentCall.localSdp, currentCall.remoteSdp, mySp, peerSp);
  if (!currentCall) return;
  currentCall.callCode = code;
  const el = document.getElementById('call-enc-live-code');
  if (el) el.textContent = code ? formatCallCode75(code) : t('call_enc_wait');
}
const callEncBtnEl = document.getElementById('call-enc-btn');
if (callEncBtnEl) {
  callEncBtnEl.addEventListener('click', () => {
    openModal((box, close) => {
      const code = currentCall && currentCall.callCode;
      box.appendChild(el('h3', null, t('call_enc_title')));
      const wrap = el('div');
      wrap.style.textAlign = 'center';
      const desc = el('div', null, t('call_enc_desc'));
      desc.style.cssText = 'color:#ccc;font-size:13px;line-height:1.45;';
      const pre = el('div', 'call-enc-code-box', code ? formatCallCode75(code) : t('call_enc_wait'));
      pre.id = 'call-enc-live-code';
      const sub = el('div', null, t('call_enc_chars'));
      sub.style.cssText = 'color:#8a929a;font-size:12px;';
      wrap.append(desc, pre, sub);
      box.appendChild(wrap);
      const acts = el('div', 'modal-actions');
      const cpBtn = el('button', 'modal-btn', t('copy'));
      cpBtn.addEventListener('click', () => {
        if (currentCall && currentCall.callCode && navigator.clipboard) {
          navigator.clipboard.writeText(currentCall.callCode).then(() => toast(t('copied'))).catch(() => {});
        }
      });
      const okBtn = el('button', 'modal-btn primary', t('ok'));
      okBtn.addEventListener('click', close);
      acts.append(cpBtn, okBtn);
      box.appendChild(acts);
    });
  });
}

refreshState();




// Drag-and-drop files into the open chat (Telegram/Claude style). Any extension, incl .apk/.aab/.zip/.pure/office.
window.addEventListener('dragover', (e) => {
  try {
    if (!cur || !e.dataTransfer) return;
    const types = Array.from(e.dataTransfer.types || []);
    if (types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  } catch (_) {}
});
window.addEventListener('drop', async (e) => {
  try {
    if (!cur || !e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    const out = [];
    for (const f of Array.from(e.dataTransfer.files)) {
      let p = '';
      try { p = window.nx.pathForFile(f); } catch (_) {}
      if (p) out.push({ path: p, name: f.name, size: f.size });
      if (out.length >= 10) break;
    }
    if (out.length) await window.nx.sendPickedFiles(cur, out, '', '');
  } catch (err) { try { console.warn('drop failed', err); } catch (_) {} }
});
