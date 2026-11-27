// ARAMIZDA KALSIN — arayüz (telefon, moderatör, TV)
import { Room, rid, newRoomCode, genKeys, sha, store } from './net.js';
import { Engine, newState, DEFAULT_SETTINGS } from './engine.js';
import * as C from './content.js';
import { qrSVG } from './qr.js';
import { sfx, vibrate, confetti, floatEmoji, playerCard, groupCard, saveCanvas } from './fx.js';

// ---------------- yardımcılar ----------------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'svg') el.innerHTML = v; // yalnızca yerelde üretilen QR SVG'si
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(3)) { if (c === null || c === undefined || c === false) continue; el.append(c instanceof Node ? c : document.createTextNode(String(c))); }
  return el;
}
const $ = (s, el = document) => el.querySelector(s);
const clone = (o) => JSON.parse(JSON.stringify(o));
const params = new URLSearchParams(location.search);
const KEEP = ['broker', 'fast'].filter((k) => params.has(k)).map((k) => k + '=' + encodeURIComponent(params.get(k) || '')).join('&');
const BASE = location.origin + location.pathname;
const joinUrl = (c) => BASE + '?r=' + c + (KEEP ? '&' + KEEP : '');
const tvUrl = (c) => BASE + '?tv=' + c + (KEEP ? '&' + KEEP : '');
const prettyUrl = (u) => u.replace(/^https?:\/\//, '');

const A = {
  view: 'home', code: null, role: 'player', creating: false, room: null, S: null, me: null,
  sub: {}, ready: {}, mine: {}, inbox: [], err: '', cur: null, key: '', offset: 0,
  draft: {}, ui: { startConfirm: false }, lastFx: 0, installEvt: null,
};
const now = () => Date.now() + (A.offset || 0);
const S = () => A.S;
const R = () => (A.S && A.S.round) || null;
const P = (id) => (A.S && A.S.players[id]) || null;
const pname = (id) => (P(id) ? P(id).name : 'Biri');
const isMod = () => A.S && A.me && A.S.mod === A.me.id;
const amPlayer = () => A.role === 'player' && A.S && A.me && !!A.S.players[A.me.id];
const isTV = () => A.role === 'tv';
const sk = (r) => r.id + ':' + r.step;
const submitted = (r) => !!A.sub[sk(r)] || (A.me && r.answered.includes(A.me.id));
const activeIds = () => (A.S ? A.S.order.filter((id) => A.S.players[id] && !A.S.players[id].left && !A.S.players[id].away) : []);
const allIds = () => (A.S ? A.S.order.filter((id) => A.S.players[id] && !A.S.players[id].left) : []);
function castName(i) { const c = (A.S.story && A.S.story.cast) || []; return c.length ? pname(c[i % c.length]) : '?'; }
const storyText = (t) => t.replace(/\{([A-E])\}/g, (_, k) => castName('ABCDE'.indexOf(k)));

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function chip(id, extra) {
  const p = P(id);
  if (!p) return h('span', { class: 'chip' }, '❔');
  return h('span', { class: 'chip', style: '--pc:' + p.col }, h('span', { class: 'av' }, p.av), h('span', { class: 'nm' }, p.name), extra || null);
}
function avatar(id, big) {
  const p = P(id);
  return h('span', { class: 'avatar' + (big ? ' big' : ''), style: '--pc:' + (p ? p.col : '#888') }, p ? p.av : '❔');
}
function btn(label, on, cls = '', attrs = {}) { return h('button', { class: 'btn ' + cls, type: 'button', on: { click: (e) => { sfx.unlock(); on(e); } }, ...attrs }, label); }

// ---------------- kimlik ve bağlantı ----------------
async function identity(code, profile) {
  let me = store.get('ak:me:' + code);
  if (!me) me = { id: rid(10), token: rid(24), keys: await genKeys() };
  if (profile) Object.assign(me, profile);
  store.set('ak:me:' + code, me);
  return me;
}
function tvIdentity(code) {
  let me = store.get('ak:tv:' + code);
  if (!me) { me = { id: 'tv' + rid(8), token: rid(24) }; store.set('ak:tv:' + code, me); }
  return me;
}

async function connect(code, role, creating) {
  code = code.toUpperCase();
  A.view = 'connecting'; A.code = code; A.role = role; A.creating = creating; A.S = null; A.err = '';
  A.mine = store.get('ak:mine:' + code, {});
  A.inbox = store.get('ak:inbox:' + code, []);
  render();
  const me = role === 'tv' ? tvIdentity(code) : await identity(code);
  A.me = me;
  const room = new Room({ code, me, role, creating, onState, onPrivate, onFx, onStatus, onHost });
  A.room = room;
  room.usedHistory = () => store.get('ak:used', []);
  try { await room.open(); } catch (e) {
    A.view = 'error'; A.err = e.message || 'Bağlantı kurulamadı'; render(); return;
  }
  if (creating) await room.startAsHost();
  if (role === 'player') {
    const th = await sha(me.token);
    room.send('join', { name: me.name, av: me.av, col: me.col, pub: me.keys.pub, th });
    store.set('ak:last', { code, t: Date.now() });
  }
  if (role === 'tv') { try { history.replaceState(null, '', tvUrl(code)); } catch {} }
  else { try { history.replaceState(null, '', joinUrl(code)); } catch {} }
  A.view = 'room';
  render();
  keepAwake();
}

function onHost(host, info = {}) {
  const room = A.room;
  if (!room || !room.isHost) { return; }
  let st; let priv = null; let takeover = false;
  if (!room.state) st = newState(A.code, store.get('ak:settings', null));
  else if (info.resumed) { st = clone(room.state); priv = store.get('ak:priv:' + A.code); }
  else { st = clone(room.state); takeover = true; }
  if (st.closed) return;
  room.engine = new Engine(room, st, priv, { takeover, onSave: (Pv) => store.set('ak:priv:' + A.code, Pv) });
}

function onStatus(s) { const d = $('#conn'); if (d) d.dataset.s = s; if (s === 'online' && A.room) A.room.wake(); }

function onState(st) {
  A.S = st;
  A.offset = A.room ? A.room.offset || 0 : 0;
  if (st.closed) {
    if (A.view === 'closed') return;
    wipeServer(); cleanup(A.code); A.view = 'closed'; sfx.drone(false); render();
    const room = A.room;
    setTimeout(() => { if (room) { if (room.isHost) room.clearRoom(); room.close(); } if (A.room === room) A.room = null; }, room && room.isHost ? 4000 : 2000);
    return;
  }
  if (A.role === 'player' && A.room) A.room.prio = st.mod === A.me.id ? 2 : 1;
  sfx.setGlobal(st.settings.ses !== false);
  if (A.room && A.room.isHost) {
    const u = store.get('ak:used', []);
    const merged = [...new Set([...u, ...st.used])].slice(-500);
    if (merged.length !== u.length) store.set('ak:used', merged);
    if (isMod()) store.set('ak:settings', st.settings);
  }
  if (st.round && A.room) A.room.forgetKept(st.round.id + ':');
  render();
}

function onPrivate(m) {
  if (!m || m.kind !== 'note' || A.inbox.some((x) => x.mid === m.mid)) return;
  A.inbox.push({ mid: m.mid, from: m.from, fromName: m.fromName, fromAv: m.fromAv, text: String(m.text || '').slice(0, 500), t: m.t, topic: m.topic, hearted: false });
  store.set('ak:inbox:' + A.code, A.inbox);
  if (A.view === 'room') { toast('💌 Sana özel bir mesaj geldi!'); sfx.play('heart'); vibrate([30, 60, 30]); }
  updateBadge();
}

function onFx(o) {
  if (!o || !o.e) return;
  floatEmoji(o.e, isTV());
  const t = Date.now();
  if (!o.self && t - A.lastFx > 250) { A.lastFx = t; sfx.play('pop'); }
  if (A.room && A.room.isHost && A.room.engine) A.room.engine.fx(o);
}

// Bu cihazın sunucuda bıraktığı özel mesaj kayıtlarını (gönderilen ve alınan) sil.
function wipeServer() {
  if (!A.room || !A.code) return;
  const topics = new Set([...store.get('ak:sent:' + A.code, []), ...A.inbox.map((m) => m.topic).filter(Boolean)]);
  for (const t of topics) A.room.clearTopic(t);
}
function cleanup(code) {
  for (const k of ['ak:me:', 'ak:tv:', 'ak:priv:', 'ak:host:', 'ak:mine:', 'ak:inbox:', 'ak:sent:']) store.del(k + code);
  const last = store.get('ak:last');
  if (last && last.code === code) store.del('ak:last');
}

// ---------------- gönderim ----------------
function submit(v) {
  const r = R(); if (!r) return;
  A.sub[sk(r)] = v;
  A.room.send('ans', { rid: r.id, step: r.step, v }, sk(r));
  sfx.play('submit'); vibrate(20);
  render();
}
function readyNext() {
  const r = R(); if (!r) return;
  A.ready[sk(r)] = true;
  A.room.send('next', { rid: r.id, step: r.step });
  render();
}
function react(e, tg) {
  const t = Date.now();
  if (t - (react._t || 0) < 220) return;
  react._t = t;
  A.room.fx({ e, tg });
}
function modCmd(cmd) { A.room.send('mod', { cmd }); }

// ---------------- ekran anahtarı ----------------
function viewKey() {
  if (A.view !== 'room') return A.view;
  const st = S();
  if (!st) return 'room:wait';
  if (A.role === 'player' && !amPlayer()) return 'room:joining:' + (st.full && st.full.includes(A.me.id));
  if (st.phase === 'lobby') return 'lobby:' + st.seq;
  const r = R();
  if (!r) return 'game:none';
  const extra = r.k === 'hikaye' ? st.story && st.story.node : '';
  return ['g', r.id, r.step, r.phase, extra, isTV() ? 'tv' : submitted(r) ? 's' : 'o', isMod() ? 'm' : '', A.ready[sk(r)] ? 'r' : ''].join('|');
}

function render() {
  const app = $('#app');
  document.body.classList.toggle('tv', isTV());
  const st = S(); const r = R();
  document.body.dataset.sec = (A.view === 'room' && st && st.phase === 'game' && r) ? (r.k === 'section' ? r.sec : r.k) : (A.view === 'room' && st && st.phase === 'lobby' ? 'lobby' : 'home');
  document.body.dataset.korku = st ? String(st.settings.korku || 0) : '0';
  const key = viewKey();
  if (key !== A.key) {
    const prevKey = A.key;
    A.key = key;
    let view;
    try { view = build(); } catch (e) { console.error(e); view = { el: h('div', { class: 'pad' }, 'Bir şeyler ters gitti: ' + e.message) }; }
    app.replaceChildren(view.el);
    A.cur = view;
    if (A.view === 'room') enterEffects(prevKey);
  }
  if (A.cur && A.cur.update) { try { A.cur.update(); } catch (e) { console.error(e); } }
  updateChrome();
}

function enterEffects() {
  const st = S(), r = R();
  if (!st || st.phase !== 'game' || !r) { sfx.drone(false); return; }
  const korku = st.settings.korku || 0;
  if (r.k === 'hikaye' && korku >= 2) sfx.drone(true, korku - 1); else sfx.drone(false);
  const ph = r.phase;
  if (ph === 'intro') sfx.play('whoosh');
  else if (['answer', 'vote', 'guess', 'node', 'write', 'jury'].includes(ph) && !submitted(r)) { sfx.play(r.k === 'hikaye' && korku >= 2 ? 'creak' : 'whoosh'); if (!isTV()) vibrate(35); }
  else if (ph === 'puzzle') sfx.play('chime');
  else if (['reveal', 'verdict', 'chosen'].includes(ph)) sfx.play('reveal');
  else if (ph === 'accused') sfx.play('drum');
  else if (ph === 'defense') sfx.play('gavel');
  else if (ph === 'solved') { sfx.play('success'); confetti(70); }
  else if (ph === 'failed') sfx.play('buzz');
  else if (ph === 'ending' || ph === 'discuss') sfx.play('chime');
  else if (ph === 'awards') { sfx.play('fanfare'); confetti(160); }
}

// ---------------- ana kurucu ----------------
function build() {
  switch (A.view) {
    case 'home': return homeView();
    case 'profile': return profileView();
    case 'connecting': return { el: h('main', { class: 'center pad' }, h('div', { class: 'spinner' }), h('p', { class: 'lead' }, 'Odaya bağlanılıyor…'), h('p', { class: 'muted' }, 'Şifreli bağlantı kuruluyor. Birkaç saniye sürebilir.')) };
    case 'error': return { el: h('main', { class: 'center pad' }, h('div', { class: 'big-emoji' }, '🔌'), h('h2', null, A.err || 'Bağlantı kurulamadı'), h('p', { class: 'muted' }, 'Kodu kontrol edip tekrar deneyin. İnternet bağlantınızın açık olduğundan emin olun.'), btn('Tekrar dene', () => connect(A.code, A.role, false), 'primary'), btn('Ana sayfa', goHome, 'ghost')) };
    case 'closed': return { el: h('main', { class: 'center pad' }, h('div', { class: 'big-emoji' }, '🌙'), h('h2', null, 'Oda kapatıldı'), h('p', { class: 'muted' }, 'Bu odanın oyun verileri sunucudan ve bu cihazdan silindi. Güzel bir geceydi!'), btn('Ana sayfa', goHome, 'primary')) };
    case 'room': return roomView();
    default: return homeView();
  }
}
function goHome() {
  if (A.room) { A.room.close(); A.room = null; }
  sfx.drone(false);
  A.view = 'home'; A.S = null; A.key = '';
  try { history.replaceState(null, '', BASE + (KEEP ? '?' + KEEP : '')); } catch {}
  render();
}

// ---------------- ana sayfa ----------------
function homeView() {
  const last = store.get('ak:last');
  const codeIn = h('input', { class: 'code-input', maxlength: '5', placeholder: 'KOD', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Oda kodu', 'data-t': 'code' });
  codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  const join = () => { const c = codeIn.value.trim(); if (c.length !== 5) { toast('Oda kodu 5 karakter.'); codeIn.focus(); return; } A.code = c; A.creating = false; A.role = 'player'; A.view = store.get('ak:me:' + c) ? 'connecting' : 'profile'; if (A.view === 'connecting') connect(c, 'player', false); else render(); };
  codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  const el = h('main', { class: 'home' },
    h('div', { class: 'hero' },
      h('div', { class: 'keyhole', 'aria-hidden': 'true', svg: '<svg viewBox="0 0 120 160" fill="none" stroke="currentColor" stroke-width="9" stroke-linejoin="round"><circle cx="60" cy="50" r="34"/><path d="M47 80 L34 146 H86 L73 80"/></svg>' }),
      h('h1', { class: 'logo' }, h('span', null, 'ARAMIZDA'), h('span', null, 'KALSIN')),
      h('p', { class: 'slogan' }, 'Cevaplar gizli. Tepkiler gerçek.')),
    h('div', { class: 'panel home-actions' },
      btn('Oda kur', () => { A.creating = true; A.role = 'player'; A.view = 'profile'; render(); }, 'primary xl', { 'data-t': 'create' }),
      h('div', { class: 'or' }, 'ya da koda katıl'),
      h('div', { class: 'join-row' }, codeIn, btn('Katıl', join, 'accent', { 'data-t': 'join' })),
      last && last.code ? btn('Kaldığın yerden devam et · ' + last.code, () => connect(last.code, 'player', false), 'ghost') : null,
      btn('📺 Ortak ekran (TV) olarak aç', () => { const c = codeIn.value.trim(); if (c.length !== 5) { toast('Önce oda kodunu yaz, sonra TV ekranını aç.'); codeIn.focus(); return; } connect(c, 'tv', false); }, 'link')),
    h('ul', { class: 'facts' }, h('li', null, '3–12 kişi'), h('li', null, 'Üyelik yok'), h('li', null, 'Cevaplar uçtan uca şifreli')));
  return { el };
}

function profileView() {
  const prof = store.get('ak:profile', { name: '', av: C.AVATARS[Math.floor(Math.random() * C.AVATARS.length)], col: C.COLORS[Math.floor(Math.random() * C.COLORS.length)] });
  const d = A.draft.profile = A.draft.profile || { ...prof };
  const nameIn = h('input', { class: 'text-input', maxlength: '16', placeholder: 'Adın', value: d.name, autocomplete: 'off', 'aria-label': 'Adın', 'data-t': 'name' });
  nameIn.addEventListener('input', () => { d.name = nameIn.value; preview(); });
  const pv = h('div', { class: 'profile-preview' });
  const preview = () => { pv.replaceChildren(h('span', { class: 'avatar big', style: '--pc:' + d.col }, d.av), h('span', { class: 'pv-name' }, d.name.trim() || 'Adın')); };
  preview();
  const avGrid = h('div', { class: 'av-grid', role: 'radiogroup', 'aria-label': 'Avatar' }, C.AVATARS.map((a) => h('button', { type: 'button', class: 'av-opt' + (a === d.av ? ' on' : ''), 'aria-pressed': a === d.av ? 'true' : 'false', on: { click: (e) => { d.av = a; avGrid.querySelectorAll('.av-opt').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); }); e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true'); preview(); } } }, a)));
  const colRow = h('div', { class: 'col-row', role: 'radiogroup', 'aria-label': 'Renk' }, C.COLORS.map((c) => h('button', { type: 'button', class: 'col-opt' + (c === d.col ? ' on' : ''), style: '--c:' + c, 'aria-label': 'Renk', on: { click: (e) => { d.col = c; colRow.querySelectorAll('.col-opt').forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); preview(); } } })));
  const go = async () => {
    const name = d.name.replace(/\s+/g, ' ').trim();
    if (!name) { toast('Önce adını yaz.'); nameIn.focus(); return; }
    const profile = { name: name.slice(0, 16), av: d.av, col: d.col };
    store.set('ak:profile', profile);
    const code = A.creating ? newRoomCode() : A.code;
    await identity(code, profile);
    connect(code, 'player', A.creating);
  };
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const el = h('main', { class: 'profile pad' },
    h('h2', null, A.creating ? 'Odayı kuruyorsun' : 'Odaya katılıyorsun' + (A.code ? ' · ' + A.code : '')),
    h('p', { class: 'muted' }, A.creating ? 'Moderatör sensin: ayarları sen yönetirsin ama sen de oynarsın.' : 'Sadece bir isim ve avatar. Üyelik yok.'),
    pv, nameIn, h('div', { class: 'label' }, 'Avatarını seç'), avGrid, h('div', { class: 'label' }, 'Rengin'), colRow,
    btn(A.creating ? 'Odayı kur' : 'Odaya gir', go, 'primary xl', { 'data-t': 'go' }),
    btn('Geri', goHome, 'ghost'));
  setTimeout(() => { if (!d.name) nameIn.focus(); }, 50);
  return { el };
}

// ---------------- oda ----------------
function header() {
  const me = A.me && P(A.me.id);
  return h('header', { class: 'bar' },
    h('button', { class: 'code-chip', type: 'button', 'aria-label': 'Katılım bilgisi', on: { click: showJoinSheet } }, h('span', null, 'ODA'), h('b', null, A.code)),
    h('span', { id: 'conn', class: 'conn', 'data-s': A.room ? A.room.status : 'connecting', title: 'Bağlantı' }),
    h('div', { class: 'bar-sp' }),
    me ? h('span', { class: 'me-chip', id: 'mescore', style: '--pc:' + me.col }, me.av, ' ', h('b', null, String(A.S.scores[A.me.id] || 0))) : null,
    A.role === 'player' ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mesajlarım', on: { click: showInbox }, 'data-t': 'inbox' }, '💌', h('span', { class: 'badge', id: 'badge' })) : null,
    isTV() ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Tam ekran', on: { click: fullscreen } }, '⛶') : null,
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Menü', on: { click: showMenu }, 'data-t': 'menu' }, '⋯'));
}
function updateChrome() {
  updateBadge();
  const sc = $('#mescore b'); if (sc && A.S && A.me) sc.textContent = String(A.S.scores[A.me.id] || 0);
  const nar = $('#narrator'); if (nar && A.S) nar.textContent = A.S.line || '';
  const pz = $('#paused'); if (pz) pz.hidden = !(A.S && A.S.paused);
  const fab = $('#fab'); if (fab) fab.hidden = !(isMod() && A.S && A.S.phase === 'game');
}
function updateBadge() { const b = $('#badge'); if (!b) return; const n = A.inbox.filter((m) => !m.seen).length; b.textContent = n ? String(n) : ''; b.hidden = !n; }

function roomView() {
  const st = S();
  if (!st) return { el: h('main', { class: 'center pad' }, h('div', { class: 'spinner' }), h('p', null, 'Oda bilgisi alınıyor…')) };
  if (A.role === 'player' && !amPlayer()) {
    const full = st.full && st.full.includes(A.me.id);
    return { el: h('main', { class: 'center pad' }, full ? [h('div', { class: 'big-emoji' }, '🙈'), h('h2', null, 'Oda dolu'), h('p', { class: 'muted' }, 'Bu odada 12 kişi var. Bir sonraki oyunda görüşürüz!'), btn('Ana sayfa', goHome, 'ghost')] : [h('div', { class: 'spinner' }), h('p', null, 'Odaya giriliyor…')]) };
  }
  const wrap = h('div', { class: 'room' });
  wrap.append(header());
  let inner;
  if (st.phase === 'lobby') inner = isTV() ? tvLobby() : lobby();
  else inner = gameView();
  wrap.append(h('div', { class: 'narrator-row' }, h('span', { class: 'mic', 'aria-hidden': 'true' }, '🎙️'), h('p', { id: 'narrator', class: 'narrator', 'aria-live': 'polite' }, st.line || '')));
  wrap.append(inner.el);
  wrap.append(h('div', { id: 'paused', class: 'paused', hidden: !st.paused }, h('div', null, h('div', { class: 'big-emoji' }, '⏸️'), h('h2', null, 'Oyun duraklatıldı'), h('p', { class: 'muted' }, isMod() ? 'Hazır olunca devam et.' : 'Moderatör devam ettirecek.'), isMod() ? btn('Devam et', () => modCmd('resume'), 'primary') : null)));
  if (A.role === 'player') wrap.append(h('button', { id: 'fab', class: 'fab', type: 'button', hidden: !(isMod() && st.phase === 'game'), on: { click: showModSheet }, 'data-t': 'fab' }, '🎛️ Yönet'));
  return { el: wrap, update: inner.update, tick: inner.tick };
}

// ---------------- lobi ----------------
function playerList(withReady = true) {
  return h('div', { class: 'plist' }, allIds().map((id) => {
    const p = P(id);
    return h('div', { class: 'pcard' + (p.ready ? ' ready' : '') + (p.away ? ' away' : ''), style: '--pc:' + p.col },
      h('span', { class: 'av' }, p.av), h('span', { class: 'nm' }, p.name),
      id === A.S.mod ? h('span', { class: 'tag', title: 'Moderatör' }, '👑') : null,
      p.away ? h('span', { class: 'tag' }, 'uzakta') : withReady && id !== A.S.mod ? h('span', { class: 'tag ok' }, p.ready ? 'hazır' : '…') : null);
  }));
}
function seg(label, key, opts) {
  const st = S();
  const row = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, opts.map(([v, t]) => h('button', {
    type: 'button', class: 'seg-opt' + (st.settings[key] === v ? ' on' : ''), 'aria-pressed': st.settings[key] === v ? 'true' : 'false', 'data-t': 'set-' + key + '-' + v,
    on: { click: (e) => { A.room.send('settings', { [key]: v }); row.querySelectorAll('.seg-opt').forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); } },
  }, t)));
  return h('div', { class: 'set-row' }, h('div', { class: 'set-label' }, label), row);
}
function settingsPanel() {
  return h('div', { class: 'settings' },
    seg('Oyun süresi', 'dur', [[30, '30 dk'], [60, '60 dk'], [90, '90 dk'], [0, 'Sınırsız']]),
    seg('Cevap süresi', 'sure', [[30, '30 sn'], [60, '60 sn'], [90, '90 sn'], [0, 'Sınırsız']]),
    seg('Korku', 'korku', [[0, 'Kapalı'], [1, 'Hafif'], [2, 'Orta'], [3, 'Yoğun']]),
    seg('Mizah', 'mizah', [[1, 'Tatlı'], [2, 'Esprili'], [3, 'Çılgın']]),
    seg('Duygusallık', 'duygu', [[1, 'Az'], [2, 'Orta'], [3, 'Çok']]),
    seg('Tartışma', 'tartisma', [[0, 'Kapalı'], [1, 'Kısa'], [2, 'Uzun']]),
    seg('Ses efektleri', 'ses', [[true, 'Açık'], [false, 'Kapalı']]),
    seg('Rastgele bonus tur', 'bonus', [[true, 'Açık'], [false, 'Kapalı']]));
}
function lobby() {
  const st = S();
  const me = P(A.me.id);
  const ids = allIds();
  const others = ids.filter((id) => id !== st.mod);
  const allReady = others.every((id) => P(id).ready);
  const enough = ids.length >= 3;
  const url = joinUrl(A.code);
  const el = h('main', { class: 'lobby pad' },
    h('section', { class: 'room-hero' },
      h('div', { class: 'qr-box', svg: qrSVG(url) }),
      h('div', { class: 'hero-txt' },
        h('div', { class: 'label' }, 'Oda kodu'),
        h('div', { class: 'code-big', 'data-t': 'roomcode' }, A.code),
        h('p', { class: 'muted small' }, 'Arkadaşların QR kodu okutsun ya da kodu girsin.'),
        h('div', { class: 'link-row' }, h('code', null, prettyUrl(url)), btn('Kopyala', () => copy(url), 'mini')))),
    h('h3', { class: 'sec-h' }, 'Oyuncular ', h('span', { class: 'muted' }, ids.length + ' / 12')),
    playerList(true),
    !enough ? h('p', { class: 'hint' }, 'Başlamak için en az 3 kişi gerekiyor.') : null,
    isMod() ? null : btn(me.ready ? '✓ Hazırım' : 'Hazırım', () => { A.room.send('ready', { v: !me.ready }); }, me.ready ? 'success xl' : 'primary xl', { 'data-t': 'ready' }),
    isMod() ? h('div', { class: 'mod-box' },
      h('details', { class: 'set-details', open: !!A.ui.setOpen, on: { toggle: (e) => { A.ui.setOpen = e.currentTarget.open; } } }, h('summary', null, '⚙️ Oyun ayarları'), settingsPanel()),
      btn(enough && allReady ? 'Oyunu başlat' : enough ? 'Herkes hazır olunca başlat' : 'Oyuncular bekleniyor', () => { if (enough) A.room.send('start', {}); }, 'primary xl', { disabled: !(enough && allReady), 'data-t': 'start' }),
      enough && !allReady ? (A.ui.startConfirm
        ? btn('Evet, beklemeden başlat', () => { A.ui.startConfirm = false; A.room.send('start', {}); }, 'accent', { 'data-t': 'force-start' })
        : btn('Hazır olmayanları bekleme', () => { A.ui.startConfirm = true; A.key = ''; render(); }, 'link')) : null,
      btn('📺 TV ekranı bağlantısı', showJoinSheet, 'ghost'))
      : h('p', { class: 'muted center-t' }, '👑 ' + pname(st.mod) + ' oyunu başlatacak.'));
  return { el };
}
function tvLobby() {
  const url = joinUrl(A.code);
  const el = h('main', { class: 'tv-lobby' },
    h('div', { class: 'tv-join' },
      h('div', { class: 'qr-box xl', svg: qrSVG(url) }),
      h('div', { class: 'label' }, 'Telefonunla okut ya da kodu gir'),
      h('div', { class: 'code-big xl' }, A.code),
      h('code', { class: 'url' }, prettyUrl(url))),
    h('div', { class: 'tv-side' },
      h('h1', { class: 'logo sm' }, h('span', null, 'ARAMIZDA'), h('span', null, 'KALSIN')),
      h('p', { class: 'slogan' }, 'Cevaplar gizli. Tepkiler gerçek.'),
      h('h3', { class: 'sec-h' }, 'Odadakiler'), h('div', { id: 'tvplist' }, playerList(true)),
      h('p', { class: 'muted' }, A.S.mod ? '👑 ' + pname(A.S.mod) + ' oyunu başlatacak.' : 'Moderatör bekleniyor.')));
  return { el };
}

// ---------------- oyun ----------------
function badgeRow(r) {
  const sec = C.SECTIONS[r.k === 'section' ? r.sec : r.k === 'simsek' ? 'cogunluk' : r.k] || {};
  const label = r.k === 'simsek' ? '⚡ Şimşek Turu' : (sec.e || '') + ' ' + (sec.title || '');
  return h('div', { class: 'badges' }, h('span', { class: 'sec-badge' }, label), r.double ? h('span', { class: 'gold-badge' }, '🏆 Çift puan') : null, h('span', { class: 'sp' }), h('span', { class: 'timer', id: 'timer', hidden: true }, h('span', { class: 't-num' }), h('span', { class: 't-bar' }, h('i'))));
}
function statusRow(r, needFn) {
  const row = h('div', { class: 'status-row', 'aria-label': 'Cevap durumu' });
  const upd = () => {
    const rr = R(); if (!rr) return;
    const need = needFn ? needFn(rr) : activeIds();
    row.replaceChildren(...need.map((id) => h('span', { class: 'st-av' + (rr.answered.includes(id) ? ' done' : ''), style: '--pc:' + (P(id) ? P(id).col : '#888'), title: pname(id) }, P(id) ? P(id).av : '?')));
  };
  upd();
  return { el: row, upd };
}
function readyBar(r, label = 'Devam →') {
  const done = !!A.ready[sk(r)];
  const cnt = h('span', { class: 'muted small', id: 'readycnt' });
  const upd = () => { const rr = R(); if (!rr) return; const need = Math.max(1, Math.ceil(activeIds().length * 0.5)); cnt.textContent = rr.ready.length + '/' + need + ' kişi hazır'; };
  upd();
  if (isTV()) return { el: h('div', { class: 'ready-bar' }, cnt), upd };
  return { el: h('div', { class: 'ready-bar' }, isMod() ? btn(label, readyNext, 'primary', { 'data-t': 'next' }) : btn(done ? 'Bekleniyor…' : label, readyNext, done ? 'ghost' : 'primary', { disabled: done, 'data-t': 'next' }), cnt), upd };
}
const EMOJIS = ['😂', '😮', '❤️', '👏', '🔥', '🤯'];
function reactBar(tg) {
  return h('div', { class: 'react-bar', role: 'group', 'aria-label': 'Tepkiler' }, EMOJIS.map((e) => h('button', { type: 'button', class: 'react', 'aria-label': 'Tepki ' + e, on: { click: () => react(e, tg && tg()) } }, e)));
}
function waiting(r, msg = 'Cevabın kilitlendi 🔒') {
  return h('div', { class: 'waiting' }, h('div', { class: 'lock' }, '✓'), h('p', { class: 'lead' }, msg), h('p', { class: 'muted' }, 'Herkes cevap verince sonuçlar aynı anda açılacak.'));
}
function passBtn() { return btn('Pas geç', () => submit({ pass: true }), 'ghost', { 'data-t': 'pass' }); }
function textAnswer(r, { placeholder, toggleLabel, toggleDefault, toggleKey, onSend }) {
  const ta = h('textarea', { class: 'text-area', maxlength: '280', placeholder, rows: '4', 'aria-label': 'Cevabın', 'data-t': 'answer' });
  const dk = 'ta:' + sk(r);
  ta.value = A.draft[dk] || '';
  ta.addEventListener('input', () => { A.draft[dk] = ta.value; cc.textContent = ta.value.length + '/280'; });
  const cc = h('span', { class: 'muted small' }, ta.value.length + '/280');
  let tog = toggleDefault;
  const tb = h('button', { type: 'button', class: 'toggle' + (tog ? ' on' : ''), 'aria-pressed': tog ? 'true' : 'false', on: { click: () => { tog = !tog; tb.classList.toggle('on', tog); tb.setAttribute('aria-pressed', tog ? 'true' : 'false'); } } }, h('i'), toggleLabel);
  const send = () => { const t = ta.value.trim(); if (!t) { toast('Bir şey yaz ya da pas geç.'); ta.focus(); return; } onSend(t, tog); };
  return h('div', { class: 'act' }, ta, h('div', { class: 'row-between' }, tb, cc), h('div', { class: 'act-btns' }, btn('Gönder', send, 'primary xl', { 'data-t': 'send' }), passBtn()));
}
function picker(ids, sel, onPick, opts = {}) {
  const box = h('div', { class: 'picker' + (opts.small ? ' small' : ''), role: 'radiogroup' }, ids.map((id) => {
    const p = P(id);
    return h('button', { type: 'button', class: 'pick' + (sel === id ? ' on' : ''), style: '--pc:' + p.col, 'aria-pressed': sel === id ? 'true' : 'false', 'data-pid': id, on: { click: (e) => { box.querySelectorAll('.pick').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); }); e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true'); onPick(id); } } }, h('span', { class: 'av' }, p.av), h('span', { class: 'nm' }, id === (A.me && A.me.id) ? p.name + ' (sen)' : p.name));
  }));
  return box;
}
function bars(tally, ids) {
  const max = Math.max(1, ...Object.values(tally));
  const list = (ids || Object.keys(tally)).filter((id) => tally[id]).sort((a, b) => tally[b] - tally[a]);
  if (!list.length) return h('p', { class: 'muted' }, 'Oy yok.');
  return h('div', { class: 'bars' }, list.map((id, i) => h('div', { class: 'bar-row', style: '--i:' + i },
    h('span', { class: 'bar-lbl' }, chip(id)), h('span', { class: 'bar-track' }, h('i', { style: 'width:' + Math.round((tally[id] / max) * 100) + '%;--pc:' + (P(id) ? P(id).col : '#888') })), h('b', { class: 'bar-n' }, String(tally[id])))));
}
function myDelta(r) {
  if (!A.me || !r.result || !r.result.deltas) return null;
  const d = r.result.deltas[A.me.id];
  return d ? h('div', { class: 'delta' }, '+' + d + ' puan') : null;
}

function gameView() {
  const r = R();
  const fn = VIEWS[r.k + ':' + r.phase] || VIEWS[r.k] || VIEWS._;
  const parts = fn(r) || {};
  const tvMode = isTV();
  const status = parts.status === false ? null : parts.status || (COLLECT_PH.includes(r.phase) ? statusRow(r, parts.need) : null);
  const ready = parts.ready === false ? null : (READY_PH.includes(r.phase) ? readyBar(r, parts.readyLabel) : null);
  const el = h('main', { class: 'game' + (tvMode ? ' tv-game' : '') + ' ph-' + r.phase },
    badgeRow(r),
    h('section', { class: 'stage' }, parts.stage || null),
    status ? status.el : null,
    !tvMode && parts.act ? h('section', { class: 'action' }, parts.act) : null,
    ready ? ready.el : null);
  const update = () => {
    status && status.upd();
    ready && ready.upd();
    parts.update && parts.update();
  };
  return { el, update, tick: parts.tick };
}
const COLLECT_PH = ['answer', 'guess', 'vote', 'jury', 'node', 'puzzle', 'write'];
const READY_PH = ['reveal', 'verdict', 'ending', 'done', 'discuss'];

const VIEWS = {
  _: (r) => ({ stage: h('p', { class: 'lead' }, 'Hazırlanıyor…') }),
  section: (r) => {
    const s = C.SECTIONS[r.sec] || {};
    return {
      status: false,
      stage: h('div', { class: 'section-card' }, h('div', { class: 'sec-emoji' }, s.e), h('h1', { class: 'sec-title' }, s.title), h('p', { class: 'sec-sub' }, s.sub),
        r.sec === 'acilis' ? h('div', { class: 'cast' }, allIds().map((id) => chip(id))) : null),
    };
  },
  // ---- İtiraflar ----
  'itiraf:answer': (r) => ({
    stage: h('h2', { class: 'q' }, r.q.t),
    act: submitted(r) ? waiting(r) : textAnswer(r, {
      placeholder: 'Cevabını yaz… Kimse görmeyecek.', toggleLabel: 'Sonunda ismim açıklanabilir', toggleDefault: true,
      onSend: (t, tog) => { A.mine[r.id] = t; store.set('ak:mine:' + A.code, A.mine); submit({ text: t, anon: !tog }); },
    }),
  }),
  'itiraf:guess': (r) => {
    const mine = A.mine[r.id];
    const d = A.draft['g:' + sk(r)] = A.draft['g:' + sk(r)] || { g: {}, star: null };
    const others = allIds().filter((id) => id !== A.me?.id);
    const cards = r.items.map((it) => {
      const own = mine && it.text === mine;
      const starB = own ? null : h('button', { type: 'button', class: 'star' + (d.star === it.i ? ' on' : ''), 'aria-label': 'Yıldız ver', on: { click: (e) => { d.star = d.star === it.i ? null : it.i; document.querySelectorAll('.star').forEach((b) => b.classList.remove('on')); if (d.star === it.i) e.currentTarget.classList.add('on'); } } }, '⭐');
      return h('div', { class: 'acard' + (own ? ' own' : ''), style: '--i:' + it.i },
        h('div', { class: 'acard-top' }, h('span', { class: 'num' }, '#' + (it.i + 1)), starB),
        h('p', { class: 'atext' }, '“' + it.text + '”'),
        isTV() ? null : own ? h('p', { class: 'own-lbl' }, 'Bu senin cevabın 🤫') : picker(others, d.g[it.i], (id) => { d.g[it.i] = id; }, { small: true }));
    });
    return {
      stage: h('div', null, h('h2', { class: 'q sm' }, r.q.t), h('p', { class: 'muted' }, isTV() ? 'Telefonlarınızdan hangi cevabın kime ait olduğunu tahmin edin.' : 'Her cevabın sahibini tahmin et. En sevdiğine ⭐ ver.'), submitted(r) && !isTV() ? null : h('div', { class: 'acards' }, cards)),
      act: submitted(r) ? waiting(r, 'Tahminlerin kilitlendi 🔍') : h('div', { class: 'act-btns' }, btn('Tahminleri gönder', () => submit({ g: d.g, star: d.star }), 'primary xl', { 'data-t': 'send' }), passBtn()),
    };
  },
  'itiraf:reveal': (r) => revealCards(r, false),
  'itiraf:discuss': (r) => discussView(r),
  // ---- Mahkeme ----
  'mahkeme:vote': (r) => {
    const d = A.draft['v:' + sk(r)] = A.draft['v:' + sk(r)] || {};
    return {
      stage: h('div', { class: 'case' }, h('div', { class: 'case-lbl' }, 'OLAY'), h('h2', { class: 'q' }, r.q.t), h('p', { class: 'muted' }, 'Bu, en çok kimin başına gelir?')),
      act: submitted(r) ? waiting(r, 'Oyun mühürlendi ⚖️') : h('div', { class: 'act' }, picker(allIds().filter((id) => id !== A.me.id), d.p, (id) => { d.p = id; }),
        h('div', { class: 'act-btns' }, btn('Oyla', () => { if (!d.p) { toast('Birini seç ya da pas geç.'); return; } submit({ p: d.p }); }, 'primary xl', { 'data-t': 'send' }), passBtn())),
    };
  },
  'mahkeme:accused': (r) => {
    const big = h('div', { class: 'countdown' }, '3');
    const rev = h('div', { class: 'accused', hidden: true }, h('div', { class: 'case-lbl' }, 'SANIK'), avatar(r.def, true), h('h1', { class: 'acc-name' }, pname(r.def)), r.result.tie ? h('p', { class: 'muted' }, 'Oylar eşitti; mahkeme kararını verdi.') : null, bars(r.result.tally, allIds()));
    let revealed = false;
    return {
      status: false,
      stage: h('div', { class: 'acc-wrap' }, h('p', { class: 'muted' }, r.q.t), big, rev),
      tick: () => {
        const e = now() - r.pt;
        if (e < 2700) { big.textContent = String(3 - Math.floor(e / 900)); }
        else if (!revealed) { revealed = true; big.hidden = true; rev.hidden = false; sfx.play('gavel'); vibrate(80); }
      },
    };
  },
  'mahkeme:defense': (r) => {
    const me = A.me && r.def === A.me.id;
    return {
      status: false,
      stage: h('div', { class: 'defense' }, h('div', { class: 'case-lbl' }, 'SAVUNMA'), avatar(r.def, true), h('h1', { class: 'acc-name' }, pname(r.def)), h('p', { class: 'muted' }, r.q.t), h('div', { class: 'big-timer', id: 'bigtimer' })),
      act: me ? h('div', { class: 'act' }, h('p', { class: 'lead' }, 'Söz sende! Ayağa kalk ve kendini savun. 🎤'), submitted(r) ? h('p', { class: 'muted' }, 'Savunman tamamlandı.') : h('div', { class: 'act-btns' }, btn('Savunmamı bitirdim', () => submit({ done: true }), 'primary xl', { 'data-t': 'send' }), btn('Savunma yapmadan geç', () => submit({ pass: true }), 'ghost', { 'data-t': 'pass' })))
        : h('div', { class: 'act' }, h('p', { class: 'muted' }, 'Dinle, gül, tepki ver!'), reactBar(() => ({ pid: r.def }))),
    };
  },
  'mahkeme:jury': (r) => {
    const me = A.me && r.def === A.me.id;
    const opt = (v, e, t) => btn(h('span', null, h('span', { class: 'jemoji' }, e), ' ', t), () => submit({ v }), 'jury-btn', { 'data-t': 'jury-' + v });
    return {
      need: (rr) => activeIds().filter((x) => x !== rr.def),
      stage: h('div', { class: 'jury' }, h('div', { class: 'case-lbl' }, 'JÜRİ KARARI'), avatar(r.def, true), h('h2', { class: 'q sm' }, pname(r.def) + ' için kararınız?')),
      act: me ? h('p', { class: 'lead center-t' }, 'Jüri seni değerlendiriyor… 😅') : submitted(r) ? waiting(r, 'Kararın mühürlendi 🔨') : h('div', { class: 'act jury-opts' }, opt('beraat', '😇', 'Beraat'), opt('sevimli', '😏', 'Suçlu ama sevimli'), opt('suclu', '🔨', 'Suçlu'), passBtn()),
    };
  },
  'mahkeme:verdict': (r) => {
    const res = r.result || {};
    if (res.none) return { stage: h('div', { class: 'verdict' }, h('div', { class: 'big-emoji' }, '🕊️'), h('h1', { class: 'sec-title' }, 'Mahkeme tatil'), h('p', { class: 'lead' }, S().line)) };
    const t = res.jury || {};
    const title = { beraat: 'BERAAT!', sevimli: 'SUÇLU AMA SEVİMLİ', suclu: 'SUÇLU!' }[res.v] || 'KARAR';
    return {
      stage: h('div', { class: 'verdict v-' + res.v }, avatar(res.def, true), h('h1', { class: 'verdict-title' }, title), h('p', { class: 'lead' }, S().line),
        h('div', { class: 'jury-tally' }, h('span', null, '😇 ' + (t.beraat || 0)), h('span', null, '😏 ' + (t.sevimli || 0)), h('span', null, '🔨 ' + (t.suclu || 0))), myDelta(r)),
      act: reactBar(() => ({ pid: res.def })),
    };
  },
  'mahkeme:discuss': (r) => discussView(r, r.def),
  // ---- Ortalık Karışsın ----
  'ortalik:vote': (r) => {
    const d = A.draft['o:' + sk(r)] = A.draft['o:' + sk(r)] || { roles: {} };
    const ids = allIds();
    const act = submitted(r) ? waiting(r, 'Oyların kilitlendi 🌀') : r.q.roles
      ? h('div', { class: 'act' }, r.q.roles.map((label, i) => h('div', { class: 'role-row' }, h('div', { class: 'role-lbl' }, label), picker(ids, d.roles[i], (id) => { d.roles[i] = id; }, { small: true }))),
        h('div', { class: 'act-btns' }, btn('Gönder', () => { if (!Object.keys(d.roles).length) { toast('En az bir rol için seçim yap.'); return; } submit({ roles: d.roles }); }, 'primary xl', { 'data-t': 'send' }), passBtn()))
      : h('div', { class: 'act' }, picker(ids, d.p, (id) => { d.p = id; }), h('div', { class: 'act-btns' }, btn('Gönder', () => { if (!d.p) { toast('Birini seç ya da pas geç.'); return; } submit({ p: d.p }); }, 'primary xl', { 'data-t': 'send' }), passBtn()));
    return { stage: h('div', null, h('h2', { class: 'q' }, r.q.t), r.q.roles ? h('div', { class: 'roles-preview' }, r.q.roles.map((x) => h('span', { class: 'pill' }, x))) : null), act };
  },
  'ortalik:reveal': (r) => {
    const res = r.result;
    return {
      stage: h('div', null, h('h2', { class: 'q sm' }, r.q.t), h('div', { class: 'role-results' }, res.roles.map((x, i) => h('div', { class: 'role-res', style: '--i:' + i },
        x.label ? h('div', { class: 'role-lbl' }, x.label) : null,
        x.win.length ? h('div', { class: 'winners' }, x.win.map((w) => h('span', { class: 'winner' }, avatar(w, true), h('b', null, pname(w))))) : h('p', { class: 'muted' }, 'Oy yok'),
        bars(x.tally, allIds())))), myDelta(r)),
      act: reactBar(() => (res.focus ? { pid: res.focus } : null)),
    };
  },
  'ortalik:discuss': (r) => discussView(r, r.result && r.result.focus),
  // ---- Beni Ne Kadar Tanıyorsun ----
  'tanir:answer': (r) => {
    const focus = A.me && r.f === A.me.id;
    const d = A.draft['t:' + sk(r)] = A.draft['t:' + sk(r)] || {};
    const opts = h('div', { class: 'opts' }, r.q.o.map((o, i) => h('button', { type: 'button', class: 'opt' + (d.o === i ? ' on' : ''), 'data-t': 'opt-' + i, on: { click: (e) => { d.o = i; opts.querySelectorAll('.opt').forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); } } }, h('span', { class: 'opt-k' }, 'ABCD'[i]), o)));
    return {
      stage: h('div', { class: 'focus' }, avatar(r.f, true), h('div', { class: 'focus-lbl' }, focus ? 'Bu soru senin için' : C.tr.dat(pname(r.f)) + ' sorduk'), h('h2', { class: 'q' }, r.q.t),
        isTV() ? h('div', { class: 'opts tv' }, r.q.o.map((o, i) => h('div', { class: 'opt' }, h('span', { class: 'opt-k' }, 'ABCD'[i]), o))) : h('p', { class: 'muted' }, focus ? 'Gerçek cevabını seç. Diğerleri tahmin edecek.' : 'Sence ' + pname(r.f) + ' ne seçti?')),
      act: submitted(r) ? waiting(r, focus ? 'Cevabın gizli 🔒' : 'Tahminin kilitlendi 🔮') : h('div', { class: 'act' }, opts, h('div', { class: 'act-btns' }, btn('Gönder', () => { if (d.o === undefined) { toast('Bir seçenek seç.'); return; } submit({ o: d.o }); }, 'primary xl', { 'data-t': 'send' }), passBtn())),
    };
  },
  'tanir:reveal': (r) => {
    const res = r.result;
    return {
      stage: h('div', { class: 'focus' }, avatar(r.f, true), h('h2', { class: 'q sm' }, r.q.t),
        res.real === null ? h('p', { class: 'lead' }, pname(r.f) + ' gizemini korudu 🤫') : null,
        h('div', { class: 'opts reveal' }, r.q.o.map((o, i) => h('div', { class: 'opt' + (i === res.real ? ' real' : ''), style: '--i:' + i }, h('span', { class: 'opt-k' }, i === res.real ? '✓' : 'ABCD'[i]), h('span', { class: 'opt-t' }, o), h('b', { class: 'opt-n' }, res.tally[i] ? res.tally[i] + ' tahmin' : '')))),
        res.correct.length ? h('div', { class: 'correct' }, h('span', { class: 'muted' }, 'Bilenler: '), res.correct.map((id) => chip(id))) : res.real !== null ? h('p', { class: 'muted' }, 'Kimse bilemedi!') : null,
        myDelta(r)),
      act: reactBar(() => ({ pid: r.f })),
    };
  },
  'tanir:discuss': (r) => discussView(r, r.f),
  // ---- Çoğunluğa Karşı ----
  'cogunluk:vote': (r) => dilemmaVote(r),
  'simsek:vote': (r) => dilemmaVote(r, true),
  'cogunluk:reveal': (r) => dilemmaReveal(r),
  'simsek:reveal': (r) => dilemmaReveal(r),
  'cogunluk:discuss': (r) => discussView(r, r.lone),
  'simsek:discuss': (r) => discussView(r, r.lone),
  // ---- Korku Gecesi ----
  'hikaye:node': (r) => {
    const n = C.STORY.nodes[S().story.node];
    return {
      stage: storyStage(n),
      act: submitted(r) ? waiting(r, 'Kararın verildi. Ev bekliyor…') : h('div', { class: 'act choices' }, n.c.map((c, i) => btn(c.t, () => submit({ c: i }), 'choice', { 'data-t': 'choice-' + i }))),
    };
  },
  'hikaye:chosen': (r) => {
    const n = C.STORY.nodes[S().story.node];
    const total = r.tally.reduce((a, b) => a + b, 0) || 1;
    return {
      status: false,
      stage: h('div', { class: 'story' }, h('div', { class: 'case-lbl' }, 'KARAR'), h('h2', { class: 'q' }, '“' + n.c[r.chosen].t + '”'),
        h('div', { class: 'choice-bars' }, n.c.map((c, i) => h('div', { class: 'cb' + (i === r.chosen ? ' on' : '') }, h('span', null, c.t), h('span', { class: 'bar-track' }, h('i', { style: 'width:' + Math.round((r.tally[i] / total) * 100) + '%' })), h('b', null, String(r.tally[i])))))),
    };
  },
  'hikaye:puzzle': (r) => {
    const n = C.STORY.nodes[S().story.node];
    const hint = h('div', { class: 'hint-box', hidden: !r.hint }, '💡 İpucu: ', h('span', { id: 'hinttxt' }, r.hint || ''));
    const fb = h('p', { class: 'fb', id: 'fb' });
    let myTries = (r.tries && A.me && r.tries[A.me.id]) || 0;
    const inp = h('input', { class: 'text-input', maxlength: '40', placeholder: 'Cevabınız…', autocomplete: 'off', 'aria-label': 'Bulmaca cevabı', 'data-t': 'puzzle' });
    const tryIt = () => { const v = inp.value.trim(); if (!v) return; A.room.send('ans', { rid: r.id, step: r.step, v: { a: v } }); inp.value = ''; fb.textContent = 'Kontrol ediliyor…'; fb.className = 'fb'; sfx.play('tick'); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryIt(); });
    return {
      stage: h('div', null, storyStage(n, true), h('div', { class: 'puzzle-q' }, '🧩 ', n.p.q), hint),
      act: submitted(r) ? h('p', { class: 'muted center-t' }, 'Pes ettin; diğerleri hâlâ deniyor olabilir.') : h('div', { class: 'act' }, h('div', { class: 'join-row' }, inp, btn('Dene', tryIt, 'accent', { 'data-t': 'try' })), fb, btn('Pes ediyorum', () => submit({ pass: true }), 'ghost', { 'data-t': 'pass' })),
      update: () => {
        const rr = R(); if (!rr) return;
        if (rr.hint) { hint.hidden = false; $('#hinttxt', hint).textContent = rr.hint; }
        const t = (rr.tries && A.me && rr.tries[A.me.id]) || 0;
        if (t > myTries) { myTries = t; fb.textContent = '✗ Olmadı. Tekrar dene! (' + t + ' deneme)'; fb.className = 'fb bad'; sfx.play('buzz'); vibrate(60); }
      },
    };
  },
  'hikaye:solved': (r) => ({ status: false, stage: h('div', { class: 'story center-t' }, h('div', { class: 'big-emoji' }, '🗝️'), h('h1', { class: 'sec-title' }, pname(r.solver) + ' çözdü!'), h('p', { class: 'lead' }, 'Cevap: “' + (r.solvedText || '') + '”'), h('p', { class: 'muted' }, '+150 puan · Ev bir kapı daha açıyor…')) }),
  'hikaye:failed': () => ({ status: false, stage: h('div', { class: 'story center-t' }, h('div', { class: 'big-emoji' }, '⌛'), h('h1', { class: 'sec-title' }, 'Süre doldu'), h('p', { class: 'lead' }, 'Ev sırrını şimdilik korudu. Hikâye başka bir yoldan devam ediyor…')) }),
  'hikaye:ending': (r) => {
    const n = C.STORY.nodes[S().story.node];
    return {
      stage: h('div', { class: 'story ending' }, h('div', { class: 'case-lbl' }, 'FİNAL ' + r.ending.i + ' / ' + r.ending.of), h('h1', { class: 'sec-title' }, n.end), h('p', { class: 'story-text' }, storyText(n.t)),
        h('p', { class: 'muted small' }, 'Bu gece ' + r.ending.of + ' farklı finalden birini yaşadınız. Diğerleri başka kararların ardında saklı.')),
      act: reactBar(),
      readyLabel: 'Hikâyeyi kapat →',
    };
  },
  // ---- İçimde Kalmıştı ----
  'icimde:answer': (r) => ({
    stage: h('h2', { class: 'q soft' }, r.q.t),
    act: submitted(r) ? waiting(r, 'Sözlerin emanette 🌙') : textAnswer(r, {
      placeholder: 'İçinden geldiği gibi yaz…', toggleLabel: 'İsmimle paylaş', toggleDefault: false,
      onSend: (t, sign) => { A.mine[r.id] = t; store.set('ak:mine:' + A.code, A.mine); submit({ text: t, sign }); },
    }),
  }),
  'icimde:reveal': (r) => revealCards(r, true),
  // ---- Mesaj Postası ----
  'mesaj:write': (r) => mesajView(r),
  'mesaj:done': (r) => ({
    stage: h('div', { class: 'center-t' }, h('div', { class: 'big-emoji' }, '💌'), h('h1', { class: 'sec-title' }, (r.sent || 0) + ' mesaj yola çıktı'), h('p', { class: 'lead' }, 'Mesajlar yalnızca alıcılarının telefonunda açılır.'), isTV() ? null : btn('💌 Mesajlarımı aç' + (A.inbox.length ? ' (' + A.inbox.length + ')' : ''), showInbox, 'accent', { 'data-t': 'open-inbox' })),
  }),
  // ---- Ödüller ----
  'odul:awards': () => awardsView(),
};

function discussView(r, pid) {
  return {
    stage: h('div', { class: 'discuss' }, h('div', { class: 'case-lbl' }, '💬 TARTIŞMA ZAMANI'), pid ? avatar(pid, true) : null, h('h2', { class: 'q' }, r.prompt || ''), h('div', { class: 'big-timer', id: 'bigtimer' }), h('p', { class: 'muted' }, 'Telefonları bırakın, birbirinize bakın 👀')),
    act: reactBar(() => (pid ? { pid } : null)),
    readyLabel: 'Tartışmayı bitir →',
  };
}
function revealCards(r, soft) {
  const res = r.result || { items: [] };
  const mine = A.mine[r.id];
  const cards = res.items.map((it, i) => {
    const own = mine && it.text === mine;
    return h('div', { class: 'acard reveal' + (soft ? ' soft' : '') + (own ? ' own' : ''), style: '--i:' + i, 'data-i': i },
      h('p', { class: 'atext' }, '“' + it.text + '”'),
      h('div', { class: 'who' }, it.author ? h('span', null, avatar(it.author), ' ', h('b', null, pname(it.author)), it.claimed ? h('span', { class: 'muted small' }, ' · sahiplendi') : null)
        : h('span', { class: 'muted' }, soft ? '🌙 İsimsiz' : '🔒 Gizli kaldı')),
      !soft && it.author ? h('div', { class: 'guess-sum' }, it.correct.length ? '✓ ' + it.correct.length + ' kişi bildi' : '✗ Kimse bilemedi', it.stars ? ' · ⭐ ' + it.stars : '') : !soft && it.stars ? h('div', { class: 'guess-sum' }, '⭐ ' + it.stars) : null,
      !soft && Object.keys(it.tally || {}).length ? h('div', { class: 'tally-mini' }, Object.entries(it.tally).sort((a, b) => b[1] - a[1]).map(([id, n]) => h('span', { class: 'tm' }, (P(id) ? P(id).av : '?') + ' ' + n))) : null,
      isTV() ? null : h('div', { class: 'card-acts' },
        h('button', { type: 'button', class: 'mini-react', 'aria-label': 'Güldü', on: { click: () => react('😂', { rid: r.id, i }) } }, '😂'),
        h('button', { type: 'button', class: 'mini-react', 'aria-label': 'Sevdi', on: { click: () => react('❤️', { rid: r.id, i }) } }, '❤️'),
        own && !it.author ? btn('Bu benimdi', (e) => { A.room.send('claim', { rid: r.id, i }); e.currentTarget.disabled = true; e.currentTarget.textContent = 'Sahiplendin ✓'; }, 'mini accent', { 'data-t': 'claim' }) : null));
  });
  return {
    stage: h('div', null, h('h2', { class: 'q sm' + (soft ? ' soft' : '') }, r.q.t), cards.length ? h('div', { class: 'acards' }, cards) : h('p', { class: 'lead' }, 'Bu soruda kimse cevap yazmadı. O da bir cevap.'), myDelta(r)),
    act: soft ? null : reactBar(),
  };
}
function dilemmaVote(r, quick) {
  const d = A.draft['d:' + sk(r)] = A.draft['d:' + sk(r)] || {};
  const side = (k) => h('div', { class: 'dside s-' + k }, h('span', { class: 'dk' }, k.toUpperCase()), h('span', { class: 'dt' }, r.q[k]));
  const choose = (field, k, row) => { d[field] = k; row.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === k)); if (d.me && d.maj) { sendB.disabled = false; if (quick) submit({ me: d.me, maj: d.maj }); } };
  const mkRow = (field) => { const row = h('div', { class: 'dbtns' }); for (const k of ['a', 'b']) row.append(h('button', { type: 'button', class: 'dbtn s-' + k, 'data-k': k, 'data-t': field + '-' + k, on: { click: () => choose(field, k, row) } }, h('b', null, k.toUpperCase()), ' ', r.q[k])); return row; };
  const sendB = btn('Gönder', () => submit({ me: d.me, maj: d.maj }), 'primary xl', { disabled: !(d.me && d.maj), 'data-t': 'send' });
  return {
    stage: h('div', { class: 'dilemma' + (quick ? ' quick' : '') }, quick ? h('div', { class: 'quick-lbl' }, '⚡ 12 saniye · çift puan') : null, side('a'), h('div', { class: 'vs' }, 'VS'), side('b')),
    act: submitted(r) ? waiting(r, 'Seçimin kilitlendi ⚖️') : h('div', { class: 'act' }, h('div', { class: 'label' }, '1 · Sen hangisini seçerdin?'), mkRow('me'), h('div', { class: 'label' }, '2 · Çoğunluk hangisini seçer?'), mkRow('maj'), quick ? null : h('div', { class: 'act-btns' }, sendB, passBtn())),
  };
}
function dilemmaReveal(r) {
  const res = r.result;
  const na = res.sides.a.length, nb = res.sides.b.length, tot = na + nb || 1;
  const pa = Math.round((na / tot) * 100);
  return {
    stage: h('div', { class: 'dreveal' },
      h('div', { class: 'split' }, h('div', { class: 'sa', style: 'flex:' + Math.max(na, 0.0001) }, h('b', null, pa + '%')), h('div', { class: 'sb', style: 'flex:' + Math.max(nb, 0.0001) }, h('b', null, (100 - pa) + '%'))),
      h('div', { class: 'sides' },
        h('div', { class: 'side-col' + (res.maj === 'a' ? ' maj' : '') }, h('div', { class: 'dk' }, 'A'), h('p', null, r.q.a), h('div', { class: 'avs' }, res.sides.a.map((id) => avatar(id)))),
        h('div', { class: 'side-col' + (res.maj === 'b' ? ' maj' : '') }, h('div', { class: 'dk' }, 'B'), h('p', null, r.q.b), h('div', { class: 'avs' }, res.sides.b.map((id) => avatar(id))))),
      h('p', { class: 'lead center-t' }, res.maj === 'tie' ? 'Berabere! Doğru tahmin eden herkes yarım puan aldı.' : 'Çoğunluk: ' + res.maj.toUpperCase()),
      res.correct.length ? h('div', { class: 'correct' }, h('span', { class: 'muted' }, 'Çoğunluğu bilenler: '), res.correct.map((id) => chip(id))) : null,
      myDelta(r)),
    act: reactBar(() => (r.lone ? { pid: r.lone } : null)),
  };
}
function storyStage(n, compact) {
  const text = storyText(n.t);
  const el = h('div', { class: 'story' + (compact ? ' compact' : '') }, h('div', { class: 'case-lbl' }, '🕯️ ' + C.STORY_TITLE), h('p', { class: 'story-text' }, text));
  if (!compact && !isTV()) {
    const c = S().story.cast;
    if (S().story.path.length === 1) el.append(h('p', { class: 'muted small' }, 'Başrollerde: ' + C.tr.list(c.map((id) => pname(id)))));
  }
  if (!compact && isTV()) el.append(h('div', { class: 'tv-choices' }, n.c.map((c, i) => h('div', { class: 'tvc' }, h('b', null, i + 1), ' ', c.t))));
  return el;
}
function mesajView(r) {
  const others = allIds().filter((id) => id !== A.me?.id);
  const d = A.draft.msg = A.draft.msg || { to: null, sent: [] };
  const list = h('div', { class: 'sent-list' });
  const renderSent = () => list.replaceChildren(...d.sent.map((x) => h('span', { class: 'pill ok' }, '✓ ' + C.tr.dat(pname(x)))));
  renderSent();
  const ta = h('textarea', { class: 'text-area', maxlength: '400', rows: '4', placeholder: 'Güzel bir not yaz… Yalnızca o görecek.', 'aria-label': 'Mesaj', 'data-t': 'msgtext' });
  const send = async () => {
    const t = ta.value.trim();
    if (!d.to) { toast('Önce kime yazdığını seç.'); return; }
    if (!t) { toast('Mesaj boş olamaz.'); return; }
    const p = P(d.to); if (!p || !p.pub) { toast('Bu kişiye şu an mesaj gönderilemiyor.'); return; }
    const me = P(A.me.id);
    await A.room.sendPrivate(d.to, p.pub, { kind: 'note', text: t, fromName: me.name, fromAv: me.av });
    A.room.send('msgSent', { to: d.to });
    d.sent.push(d.to); ta.value = ''; renderSent(); sfx.play('heart'); toast('💌 ' + C.tr.dat(p.name) + ' gönderildi');
  };
  return {
    stage: h('div', { class: 'center-t' }, h('h2', { class: 'q soft' }, 'Birine yalnızca onun okuyabileceği güzel bir not bırak.'), h('p', { class: 'muted' }, isTV() ? 'Telefonlarınızdan yazın. Mesajlar yalnızca alıcıda açılır.' : 'İstediğin kadar kişiye yazabilirsin. Bitince “Bitirdim” de.')),
    act: h('div', { class: 'act' },
      h('div', { class: 'label' }, 'Kime?'), picker(others, d.to, (id) => { d.to = id; }, { small: true }),
      ta, h('div', { class: 'act-btns' }, btn('Gönder 💌', send, 'accent xl', { 'data-t': 'msgsend' })), list,
      submitted(r) ? h('p', { class: 'muted center-t' }, '✓ Bitirdin. Diğerleri yazıyor olabilir.') : btn('Bitirdim', () => submit({ done: true }), 'primary', { 'data-t': 'send' })),
  };
}
function awardsView() {
  const st = S();
  const aw = st.awards;
  const meA = A.me && aw.by[A.me.id];
  const rank = h('ol', { class: 'rank' }, aw.rank.map((id, i) => h('li', { class: i === 0 ? 'champ' : '' }, h('span', { class: 'rk' }, i === 0 ? '👑' : String(i + 1)), chip(id), h('span', { class: 'aw-t' }, aw.by[id].e + ' ' + aw.by[id].title), h('b', { class: 'sc' }, String(st.scores[id] || 0)))));
  if (isTV()) {
    const stageBox = h('div', { class: 'tv-award' });
    let idx = -1;
    return {
      status: false, ready: false,
      stage: h('div', null, stageBox, rank),
      tick: () => {
        const n = aw.rank.length;
        const i = Math.floor((now() - R().pt) / 6500) % (n + 1);
        if (i === idx) return; idx = i;
        if (i === n) { stageBox.replaceChildren(h('div', { class: 'award-card big' }, h('div', { class: 'aw-emoji' }, '🏆'), h('h1', { class: 'sec-title' }, 'Gecenin Şampiyonu'), avatar(aw.champ, true), h('h2', null, pname(aw.champ)), h('p', { class: 'lead' }, (st.scores[aw.champ] || 0) + ' puan'))); confetti(80); }
        else { const id = aw.rank[n - 1 - i]; stageBox.replaceChildren(awardCard(id, true)); sfx.play('reveal'); }
      },
    };
  }
  return {
    status: false, ready: false,
    stage: h('div', null,
      meA ? awardCard(A.me.id, true) : null,
      h('div', { class: 'act-btns' },
        meA ? btn('⬇️ Kartımı indir', () => saveCanvas(playerCard(P(A.me.id), meA, A.code), 'aramizda-kalsin-' + P(A.me.id).name + '.png'), 'accent', { 'data-t': 'dl-card' }) : null,
        meA && navigator.share ? btn('Paylaş', () => saveCanvas(playerCard(P(A.me.id), meA, A.code), 'aramizda-kalsin.png', true), 'ghost') : null,
        btn('🖼️ Gecenin hatırası (grup)', () => saveCanvas(groupCard(st), 'gecenin-hatirasi.png'), 'ghost', { 'data-t': 'dl-group' })),
      h('h3', { class: 'sec-h' }, 'Gecenin sıralaması'), rank,
      isMod() ? h('div', { class: 'mod-box' }, btn('🔁 Aynı ekiple yeni oyun', () => modCmd('newgame'), 'primary', { 'data-t': 'newgame' }), btn('🗑️ Odayı kapat ve verileri sil', confirmClose, 'danger', { 'data-t': 'close-room' })) : null),
  };
}
function awardCard(id, big) {
  const st = S(); const a = st.awards.by[id]; const p = P(id);
  return h('div', { class: 'award-card' + (big ? ' big' : ''), style: '--pc:' + p.col },
    h('div', { class: 'aw-emoji' }, a.e), h('div', { class: 'aw-title' }, a.title), avatar(id, true), h('h2', { class: 'aw-name' }, p.name),
    h('p', { class: 'aw-line' }, a.line), a.extra && a.extra.length ? h('div', { class: 'aw-extra' }, a.extra.map((x) => h('span', { class: 'pill' }, x))) : null,
    h('div', { class: 'aw-foot' }, a.score + ' puan · ' + a.rank + '. sıra'));
}

// ---------------- katmanlar ----------------
function sheet(title, ...content) {
  const ov = $('#overlay');
  const close = () => { ov.classList.remove('open'); ov.replaceChildren(); };
  const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-head' }, h('h3', null, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Kapat', on: { click: close }, 'data-t': 'sheet-close' }, '✕')),
    h('div', { class: 'sheet-body' }, ...content));
  ov.replaceChildren(h('div', { class: 'scrim', on: { click: close } }), box);
  ov.classList.add('open');
  return close;
}
function showJoinSheet() {
  if (!A.code) return;
  const url = joinUrl(A.code), tv = tvUrl(A.code);
  sheet('Katılım',
    h('div', { class: 'qr-box', svg: qrSVG(url) }),
    h('p', { class: 'center-t' }, 'Oda kodu: ', h('b', { class: 'code-inline' }, A.code)),
    h('div', { class: 'link-row' }, h('code', null, prettyUrl(url)), btn('Kopyala', () => copy(url), 'mini')),
    h('h4', null, '📺 TV / ortak ekran'),
    h('p', { class: 'muted small' }, 'Bu bağlantıyı televizyona bağlı bilgisayarda ya da akıllı TV tarayıcısında aç. Sorular ve sonuçlar büyük ekranda görünür; cevaplar yine telefonlarda gizli kalır.'),
    h('div', { class: 'link-row' }, h('code', null, prettyUrl(tv)), btn('Kopyala', () => copy(tv), 'mini')));
}
function showInbox() {
  for (const m of A.inbox) m.seen = true;
  store.set('ak:inbox:' + A.code, A.inbox);
  updateBadge();
  const items = A.inbox.length ? A.inbox.slice().reverse().map((m) => h('div', { class: 'note' },
    h('div', { class: 'note-from' }, h('span', { class: 'av' }, m.fromAv || '💌'), h('b', null, m.fromName || pname(m.from))),
    h('p', { class: 'note-text' }, m.text),
    h('button', { type: 'button', class: 'heart' + (m.hearted ? ' on' : ''), 'aria-label': 'Kalp gönder', 'data-t': 'heart', on: { click: (e) => { if (m.hearted) return; m.hearted = true; store.set('ak:inbox:' + A.code, A.inbox); A.room.send('msgHeart', { mid: m.mid, from: m.from }); e.currentTarget.classList.add('on'); sfx.play('heart'); } } }, m.hearted ? '❤️ Kalp gönderildi' : '🤍 Kalp gönder')))
    : [h('p', { class: 'muted center-t' }, 'Henüz mesajın yok. Mesaj Postası bölümünde arkadaşların sana not bırakabilir.')];
  sheet('💌 Mesajlarım', h('p', { class: 'muted small' }, 'Bu mesajları yalnızca sen görebilirsin.'), ...items);
}
function showMenu() {
  const st = S();
  const modAway = st && st.mod && (!P(st.mod) || P(st.mod).away) && !isMod() && A.role === 'player';
  const muted = store.get('ak:mute', false);
  const close = sheet('Menü',
    btn(muted ? '🔇 Sesler kapalı (bu cihaz)' : '🔊 Sesler açık (bu cihaz)', () => { const m = !store.get('ak:mute', false); store.set('ak:mute', m); sfx.setLocal(!m); close(); toast(m ? 'Sesler kapatıldı' : 'Sesler açıldı'); }, 'ghost wide'),
    btn('⛶ Tam ekran', () => { fullscreen(); close(); }, 'ghost wide'),
    btn('📲 Ana ekrana ekle', () => { close(); install(); }, 'ghost wide'),
    btn('🔗 Katılım bağlantısı / QR', () => { close(); showJoinSheet(); }, 'ghost wide'),
    modAway ? btn('👑 Moderatörlüğü devral', () => { A.room.send('claimMod', {}); close(); toast('İstek gönderildi'); }, 'accent wide', { 'data-t': 'claim-mod' }) : null,
    A.role === 'player' ? btn('🚪 Odadan çık', () => { A.room.send('leave', {}); close(); setTimeout(goHome, 600); }, 'ghost wide') : btn('🚪 TV ekranını kapat', () => { close(); goHome(); }, 'ghost wide'),
    btn('🧹 Bu cihazdaki oyun verilerimi sil', () => { const c = A.code; wipeServer(); cleanup(c); A.inbox = []; if (A.role === 'player') A.room.send('leave', {}); close(); toast('Bu cihazdaki veriler silindi'); setTimeout(goHome, 900); }, 'danger wide', { 'data-t': 'wipe' }),
    h('p', { class: 'muted small' }, 'Cevaplar oda koduyla şifrelenir ve yalnızca oyunu yöneten cihazda açılır. Odayı moderatör kapattığında sunucudaki kayıtlar silinir.'));
}
function showModSheet() {
  const st = S();
  const close = sheet('🎛️ Moderatör',
    st.paused ? btn('▶️ Devam et', () => { modCmd('resume'); close(); }, 'primary wide', { 'data-t': 'resume' }) : btn('⏸️ Duraklat', () => { modCmd('pause'); close(); }, 'ghost wide', { 'data-t': 'pause' }),
    btn('⏩ Beklemeden ilerle', () => { modCmd('force'); close(); }, 'ghost wide', { 'data-t': 'force' }),
    btn('⏭️ Bu turu geç', () => { modCmd('skipRound'); close(); }, 'ghost wide', { 'data-t': 'skip-round' }),
    btn('⏭️ Bölümü atla', () => { modCmd('skipSection'); close(); }, 'ghost wide', { 'data-t': 'skip-section' }),
    btn('🏁 Finale geç', () => { modCmd('final'); close(); }, 'ghost wide', { 'data-t': 'final' }),
    h('details', { class: 'set-details' }, h('summary', null, '⚙️ Ayarlar (canlı)'), settingsPanel()),
    btn('🗑️ Odayı kapat ve verileri sil', () => { close(); confirmClose(); }, 'danger wide'));
}
function confirmClose() {
  const close = sheet('Odayı kapat',
    h('p', null, 'Oyun herkes için bitecek ve sunucudaki oda kayıtları silinecek. Emin misin?'),
    btn('Evet, kapat ve sil', () => { modCmd('close'); close(); }, 'danger wide', { 'data-t': 'confirm-close' }),
    btn('Vazgeç', () => close(), 'ghost wide'));
}
async function copy(t) {
  try { await navigator.clipboard.writeText(t); toast('Kopyalandı'); }
  catch { toast(t, 5000); }
}
function fullscreen() {
  const d = document.documentElement;
  try { if (document.fullscreenElement) document.exitFullscreen(); else (d.requestFullscreen || d.webkitRequestFullscreen).call(d); } catch { toast('Bu tarayıcı tam ekranı desteklemiyor'); }
}
function install() {
  if (A.installEvt) { A.installEvt.prompt(); A.installEvt = null; return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  toast(ios ? 'Safari’de Paylaş ⬆️ → “Ana Ekrana Ekle”' : 'Tarayıcı menüsünden “Ana ekrana ekle”yi seç', 5000);
}
async function keepAwake() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') A.wl = await navigator.wakeLock.request('screen'); } catch {}
}

// ---------------- zamanlayıcı ----------------
let lastSec = -1;
setInterval(() => {
  if (A.view !== 'room' || !A.S) return;
  const r = R();
  const t = $('#timer'); const bt = $('#bigtimer');
  if (r && r.until && A.S.phase === 'game') {
    const left = Math.max(0, r.until - now());
    const sec = Math.ceil(left / 1000);
    const tot = Math.max(1, r.until - r.pt);
    if (t) { t.hidden = false; $('.t-num', t).textContent = sec + ' sn'; $('.t-bar i', t).style.width = Math.max(0, Math.min(100, (left / tot) * 100)) + '%'; t.classList.toggle('urgent', sec <= 5); }
    if (bt) { bt.textContent = String(sec); bt.classList.toggle('urgent', sec <= 5); }
    if (sec !== lastSec) {
      lastSec = sec;
      if (!A.S.paused && sec <= 5 && sec > 0 && COLLECT_PH.concat(['defense', 'discuss']).includes(r.phase) && (isTV() || !submitted(r) || r.phase === 'defense')) { sfx.play(sec <= 3 ? 'tock' : 'tick'); if (!isTV() && sec <= 3) vibrate(25); }
    }
  } else if (t) t.hidden = true;
  if (A.cur && A.cur.tick) A.cur.tick();
}, 200);

// ---------------- açılış ----------------
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { A.room && A.room.wake(); keepAwake(); } });
addEventListener('online', () => A.room && A.room.wake());
addEventListener('pointerdown', () => { sfx.unlock(); if (A.view === 'room' && (!A.wl || A.wl.released)) keepAwake(); }, { passive: true });
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); A.installEvt = e; });
sfx.setLocal(!store.get('ak:mute', false));
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !params.has('nosw')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
window.__ak = A; // hata ayıklama

(function boot() {
  if (!globalThis.crypto || !crypto.subtle) {
    A.view = 'error'; A.err = 'Bu tarayıcı güvenli bağlantıyı desteklemiyor (https gerekli).'; render(); return;
  }
  const r = (params.get('r') || '').toUpperCase();
  const tv = (params.get('tv') || '').toUpperCase();
  if (tv.length === 5) { connect(tv, 'tv', false); return; }
  if (r.length === 5) {
    A.code = r; A.creating = false; A.role = 'player';
    if (store.get('ak:me:' + r)) { connect(r, 'player', false); return; }
    A.view = 'profile'; render(); return;
  }
  render();
})();
