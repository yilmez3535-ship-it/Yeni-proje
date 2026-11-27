// ARAMIZDA KALSIN — oyun motoru ve akıllı yönetmen.
// Yalnızca o anki yönetici (host) cihazda çalışır. Gizli cevaplar this.P içinde tutulur ve
// açıklama anına kadar ortak duruma (S) hiçbir şekilde yazılmaz.
import * as C from './content.js';
import { sha } from './net.js';

export const DEFAULT_SETTINGS = { dur: 60, sure: 60, korku: 2, mizah: 2, duygu: 2, tartisma: 1, ses: true, bonus: true };
const LIVE_KEYS = ['sure', 'korku', 'mizah', 'duygu', 'tartisma', 'ses', 'bonus', 'dur'];

const FAST = (() => { try { return new URLSearchParams(location.search).has('fast'); } catch { return false; } })();
const T = (ms) => (FAST ? Math.max(800, Math.round(ms / 4)) : ms);
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const fill = (t, m) => t.replace(/\{(\w+)\}/g, (_, k) => (m[k] !== undefined ? m[k] : ''));
const norm = (s) => String(s || '').toLocaleLowerCase('tr')
  .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
  .replace(/[^a-z0-9]/g, '');
const STAT_KEYS = ['laugh', 'detect', 'know', 'star', 'fooled', 'hearts', 'story', 'solve', 'major', 'beraat', 'unity', 'spot', 'sent', 'knownBy', 'react', 'warm', 'answers', 'focus'];
const emptyStats = () => Object.fromEntries(STAT_KEYS.map((k) => [k, 0]));

export function newState(code, settings) {
  return {
    v: 1, code, created: Date.now(), mod: null, ep: 1, seq: 0, now: Date.now(),
    settings: { ...DEFAULT_SETTINGS, ...(settings || {}) },
    players: {}, order: [], phase: 'lobby', round: null, queue: [], used: [],
    stats: {}, scores: {}, started: 0, paused: 0, pauseAcc: 0, acks: [], rn: 0,
    line: 'Oda hazır. Herkes katılınca moderatör oyunu başlatacak.', awards: null, story: null,
    bonusCount: 0, nextDouble: false, finale: false, msgCount: 0, hearted: [], closed: false, full: [],
  };
}

const COLLECT = ['answer', 'guess', 'vote', 'jury', 'node', 'puzzle', 'write', 'defense'];
const REVEAL = ['reveal', 'verdict', 'ending', 'done', 'discuss', 'awards'];

export class Engine {
  constructor(room, S, P, { takeover = false, onSave } = {}) {
    this.room = room;
    this.S = S;
    this.P = P || { ans: {}, authors: {} };
    this.onSave = onSave || (() => {});
    this.th = new Map();
    this.stopped = false;
    if (takeover && S.phase === 'game' && S.round && COLLECT.includes(S.round.phase)) {
      // Yeni yönetici gizli cevapları bilmiyor: oyuncular cevaplarını yeniden gönderecek.
      S.round.answered = [];
      if (S.round.until) S.round.until = Math.max(S.round.until, Date.now() + 20000);
    }
    if (takeover) S.line = 'Bağlantı yenilendi, oyun kaldığı yerden devam ediyor.';
    this.timer = setInterval(() => this.tick(), 400);
    this.commit();
  }
  stop() { this.stopped = true; clearInterval(this.timer); clearTimeout(this._pending); clearTimeout(this._lazy); }

  // ---------- yayın ----------
  commit() {
    if (this._pending || this.stopped) return;
    this._pending = setTimeout(() => { this._pending = null; this.flush(); }, 60);
  }
  commitLazy() {
    if (this._lazy || this.stopped) return;
    this._lazy = setTimeout(() => { this._lazy = null; this.commit(); }, 1500);
  }
  flush() {
    if (this.stopped) return;
    const S = this.S;
    S.seq++; S.now = Date.now(); S.ep = this.room.host ? this.room.host.ep : S.ep;
    this.room.publishState(JSON.parse(JSON.stringify(S)));
    this.onSave(this.P);
  }

  // ---------- yardımcılar ----------
  name(id) { const p = this.S.players[id]; return p ? p.name : 'Biri'; }
  ids() { return this.S.order.filter((id) => this.S.players[id] && !this.S.players[id].left); }
  active() { return this.ids().filter((id) => !this.S.players[id].away); }
  add(id, n) { if (this.S.scores[id] === undefined) this.S.scores[id] = 0; this.S.scores[id] += n; const d = this.S.round && this.S.round.result; if (d) { d.deltas = d.deltas || {}; d.deltas[id] = (d.deltas[id] || 0) + n; } }
  stat(id, k, n = 1) { const s = this.S.stats[id] || (this.S.stats[id] = emptyStats()); s[k] = (s[k] || 0) + n; }
  mult() { return this.S.round && this.S.round.double ? 2 : 1; }
  ansMs() { return (this.S.settings.sure || 0) * 1000; }
  quickMs() { const s = this.S.settings.sure; return s ? Math.min(s, 40) * 1000 : 0; }
  discussMs() { return [0, 45000, 90000][this.S.settings.tartisma] || 0; }
  lowSpot(cands) {
    const S = this.S;
    return [...cands].sort((a, b) => ((S.stats[a] || {}).spot || 0) - ((S.stats[b] || {}).spot || 0) || Math.random() - 0.5);
  }
  pick(pool, levelKey) {
    const S = this.S;
    const lim = levelKey ? S.settings[levelKey] || 2 : 9;
    const globalUsed = new Set(this.room.usedHistory ? this.room.usedHistory() : []);
    let c = pool.filter((q) => (q.l || 1) <= lim && !S.used.includes(q.id));
    const fresh = c.filter((q) => !globalUsed.has(q.id));
    if (fresh.length) c = fresh;
    if (!c.length) { const ids = new Set(pool.map((q) => q.id)); S.used = S.used.filter((x) => !ids.has(x)); c = pool.filter((q) => (q.l || 1) <= lim); }
    const q = rnd(c);
    S.used.push(q.id);
    return q;
  }
  ack(mid) { const a = this.S.acks; a.push(mid); if (a.length > 90) a.splice(0, a.length - 90); }
  async auth(m) {
    const p = this.S.players[m.from];
    if (!p || !m.tok) return false;
    if (this.th.get(m.tok) === m.from) return true;
    if ((await sha(m.tok)) === p.th) { this.th.set(m.tok, m.from); return true; }
    return false;
  }

  // ---------- gelen mesajlar ----------
  async inbox(m) {
    if (this.stopped) return;
    const S = this.S;
    if (m.type === 'join') return this.join(m);
    if (!(await this.auth(m))) return;
    this.ack(m.mid);
    const d = m.data || {};
    const isMod = m.from === S.mod;
    switch (m.type) {
      case 'ready': if (S.players[m.from]) S.players[m.from].ready = !!d.v; break;
      case 'settings': if (isMod) this.settings(d); break;
      case 'start': if (isMod && S.phase === 'lobby' && this.ids().length >= 3) this.startGame(); break;
      case 'ans': this.answer(m.from, d); break;
      case 'next': this.nextVote(m.from, d, isMod); break;
      case 'claim': this.claim(m.from, d); break;
      case 'msgSent': if (S.players[d.to] && d.to !== m.from) { this.stat(m.from, 'sent'); S.msgCount++; if (S.round && S.round.k === 'mesaj') S.round.sent = (S.round.sent || 0) + 1; } break;
      case 'msgHeart': if (d.mid && !S.hearted.includes(d.mid) && S.players[d.from] && d.from !== m.from) { S.hearted.push(d.mid); this.stat(d.from, 'hearts'); } break;
      case 'claimMod': if (!this.room.online(S.mod, 30000) || !S.players[S.mod] || S.players[S.mod].left) S.mod = m.from; break;
      case 'leave': if (S.players[m.from]) { S.players[m.from].left = true; if (S.mod === m.from) S.mod = this.ids()[0] || null; } break;
      case 'mod': if (isMod) this.modCmd(d); break;
      default: break;
    }
    this.commit();
  }
  join(m) {
    const S = this.S;
    const d = m.data || {};
    const id = m.from;
    let p = S.players[id];
    if (p && p.th !== d.th) return;
    if (!p) {
      if (this.ids().length >= 12) { if (!S.full.includes(id)) S.full.push(id); this.ack(m.mid); this.commit(); return; }
      p = S.players[id] = { id, th: d.th, joined: Date.now(), ready: false };
      S.order.push(id);
      S.scores[id] = S.scores[id] || 0;
      S.stats[id] = S.stats[id] || emptyStats();
      if (!S.mod || !S.players[S.mod]) S.mod = id;
    }
    p.left = false;
    p.away = false;
    let nm = String(d.name || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Oyuncu';
    const taken = (x) => Object.values(S.players).some((q) => q.id !== id && !q.left && q.name && q.name.toLocaleLowerCase('tr') === x.toLocaleLowerCase('tr'));
    if (taken(nm)) { let k = 2; while (taken(nm + ' ' + k)) k++; nm = nm + ' ' + k; }
    p.name = nm;
    p.av = String(d.av || '🙂').slice(0, 4);
    p.col = /^#[0-9a-f]{6}$/i.test(d.col || '') ? d.col : '#9b5cff';
    p.pub = d.pub;
    this.th.set(m.tok, id);
    this.ack(m.mid);
    if (S.phase === 'lobby') S.line = p.name + ' odaya katıldı. ' + (this.ids().length >= 3 ? 'Herkes hazır olunca başlıyoruz.' : 'En az 3 kişi gerekiyor.');
    this.commit();
  }
  settings(d) {
    const S = this.S;
    for (const k of LIVE_KEYS) if (d[k] !== undefined) S.settings[k] = d[k];
  }
  fx(obj) {
    // tepki emojileri: istatistik için yöneticide sayılır
    const S = this.S;
    if (!obj || !S.players[obj.from] || S.phase !== 'game') return;
    this.stat(obj.from, 'react');
    const tg = obj.tg || {};
    let target = null;
    if (tg.rid && tg.i !== undefined) { const a = (this.P.authors[tg.rid] || [])[tg.i]; if (a) target = a.pid; }
    else if (tg.pid && S.players[tg.pid]) target = tg.pid;
    if (target && target !== obj.from) {
      if (obj.e === '😂' || obj.e === '🤣') this.stat(target, 'laugh');
      else if (obj.e === '❤️' || obj.e === '🥹') this.stat(target, 'warm');
      else if (obj.e === '👏' || obj.e === '🔥') this.stat(target, 'star', 0);
    }
    this.commitLazy();
  }

  // ---------- oyun akışı ----------
  startGame() {
    const S = this.S;
    S.phase = 'game';
    S.started = Date.now();
    S.pauseAcc = 0;
    S.queue = this.buildQueue();
    S.round = null;
    this.nextRound();
  }
  buildQueue() {
    const s = this.S.settings;
    const n = this.ids().length;
    const plans = {
      30: { cogunluk: 2, itiraf: 1, mahkeme: 1, ortalik: 1, tanir: Math.min(n, 3), icimde: 1 },
      60: { cogunluk: 3, itiraf: 2, mahkeme: 2, ortalik: 2, tanir: Math.min(n, 6), icimde: 2 },
      90: { cogunluk: 4, itiraf: 3, mahkeme: 3, ortalik: 3, tanir: Math.min(n, 8), icimde: 3 },
    };
    const p = { ...(plans[s.dur] || plans[60]) };
    p.icimde = Math.max(1, p.icimde + ((s.duygu || 2) - 2));
    const q = [{ k: 'section', sec: 'acilis' }];
    const sec = (k, cnt, extra = {}) => { if (cnt <= 0) return; q.push({ k: 'section', sec: k, ...extra }); for (let i = 0; i < cnt; i++) q.push({ k, ...extra }); };
    sec('cogunluk', p.cogunluk);
    sec('itiraf', p.itiraf);
    sec('mahkeme', p.mahkeme);
    sec('ortalik', p.ortalik);
    sec('tanir', p.tanir);
    if ((s.korku || 0) > 0) sec('hikaye', 1);
    if (s.dur === 0) { q.push({ k: 'loop' }); return q; }
    return q.concat(this.finaleQueue(p.icimde));
  }
  finaleQueue(ic) {
    const q = [];
    q.push({ k: 'section', sec: 'icimde', fin: true });
    for (let i = 0; i < ic; i++) q.push({ k: 'icimde', fin: true });
    q.push({ k: 'section', sec: 'mesaj', fin: true }, { k: 'mesaj', fin: true });
    q.push({ k: 'section', sec: 'odul', fin: true }, { k: 'odul', fin: true });
    return q;
  }
  loopQueue() {
    const n = this.ids().length;
    const q = [{ k: 'section', sec: 'devre' }];
    const pick = shuffle(['cogunluk', 'itiraf', 'mahkeme', 'ortalik', 'tanir']).slice(0, 4);
    for (const k of pick) { q.push({ k: 'section', sec: k }); const c = k === 'tanir' ? Math.min(n, 4) : k === 'cogunluk' ? 2 : 1; for (let i = 0; i < c; i++) q.push({ k }); }
    q.push({ k: 'loop' });
    return q;
  }
  afterRound(r) {
    const S = this.S;
    if (!r || !S.settings.bonus || S.finale) return;
    if (['cogunluk', 'itiraf', 'mahkeme', 'ortalik', 'tanir'].includes(r.k)) {
      if (S.bonusCount < 3 && Math.random() < (FAST ? 0.5 : 0.18)) { S.queue.unshift({ k: 'simsek' }); S.bonusCount++; }
      else if (!S.nextDouble && Math.random() < 0.12) S.nextDouble = true;
    }
  }
  nextRound() {
    const S = this.S;
    if (S.round) this.afterRound(S.round);
    if (S.settings.dur && !S.finale && S.started) {
      const el = Date.now() - S.started - S.pauseAcc;
      if (el > S.settings.dur * 60000 - 7 * 60000) {
        const fin = S.queue.filter((x) => x.fin);
        if (fin.length && fin.length < S.queue.length) { S.queue = fin; }
      }
    }
    let spec = S.queue.shift();
    while (spec && spec.k === 'loop') {
      if (S.finale) { spec = S.queue.shift(); continue; }
      S.queue = this.loopQueue();
      spec = S.queue.shift();
    }
    if (!spec) spec = { k: 'odul', fin: true };
    if (spec.fin) S.finale = true;
    this.begin(spec);
  }
  enter(ph, ms = 0) {
    const r = this.S.round;
    r.phase = ph;
    r.step = (r.step || 0) + 1;
    r.answered = [];
    r.ready = [];
    r.pt = Date.now();
    r.until = ms ? Date.now() + ms : 0;
    if (REVEAL.includes(ph) && !ms && ph !== 'awards') r.until = Date.now() + (FAST ? 30000 : 150000);
  }
  begin(spec) {
    const S = this.S;
    const r = { id: 'r' + (++S.rn), k: spec.k, step: 0, answered: [], ready: [], double: false };
    S.round = r;
    if (['itiraf', 'mahkeme', 'ortalik', 'tanir', 'cogunluk'].includes(spec.k) && S.nextDouble) { r.double = true; S.nextDouble = false; }
    const A = this.lowSpot(this.active());
    const nm = { a: A[0] ? this.name(A[0]) : '', b: A[1] ? this.name(A[1]) : '', all: C.tr.list(this.ids().map((i) => this.name(i))) };
    switch (spec.k) {
      case 'section': {
        r.sec = spec.sec;
        const lines = C.INTRO_LINES[spec.sec] || [''];
        S.line = fill(rnd(lines), nm);
        this.enter('intro', T(spec.sec === 'acilis' ? 8000 : 6500));
        break;
      }
      case 'itiraf': r.q = this.pick(C.ITIRAF, 'mizah'); S.line = r.double ? 'Altın soru! Bu turda puanlar ikiye katlanıyor.' : rnd(['Yaz bakalım. Kimse görmüyor.', 'Cevabın şu an sadece sende.', 'İstersen ismin sonunda da gizli kalabilir.']); this.enter('answer', this.ansMs()); break;
      case 'mahkeme': r.q = this.pick(C.MAHKEME, 'mizah'); S.line = rnd(['Sanık sandalyesi boş. Şimdilik.', 'Unutmayın: olay tamamen kurgusal, tahminler gerçek.', 'Jüri üyeleri, vicdanınızla oylayın.']); this.enter('vote', this.quickMs() || this.ansMs()); break;
      case 'ortalik': r.q = this.pick(C.ORTALIK, 'mizah'); S.line = rnd(['Oylar gizli. Sonuçlar aynı anda açılacak.', 'Kendine oy vermek serbest. Cesaret ister.', 'Bakalım bu grup kendini ne kadar iyi tanıyor.']); this.enter('vote', this.ansMs()); break;
      case 'tanir': {
        const act = this.active();
        const fc = (id) => (S.stats[id] || {}).focus || 0;
        const f = [...act].sort((a, b) => fc(a) - fc(b) || Math.random() - 0.5)[0];
        r.f = f; this.stat(f, 'focus'); this.stat(f, 'spot');
        r.q = this.pick(C.TANIR);
        S.line = 'Spot ışığı ' + C.tr.dat(this.name(f)) + ' döndü. Gerisi tahmin etsin.';
        this.enter('answer', this.ansMs());
        break;
      }
      case 'cogunluk': r.q = this.pick(C.COGUNLUK); S.line = rnd(['Sen ne seçersin? Peki ya grup?', 'Çoğunluğu doğru tahmin eden kazanır.', 'Kalbin bir yana, tahminin bir yana.']); this.enter('vote', this.quickMs()); break;
      case 'simsek': r.q = this.pick(C.SIMSEK); r.double = true; S.line = 'Şimşek turu! 12 saniye, çift puan. Düşünmek yasak.'; this.enter('vote', FAST ? 6000 : 12000); break;
      case 'hikaye': {
        const cast = shuffle(this.active());
        S.story = { cast, node: null, flags: [], path: [], chosen: [] };
        r.cast = cast;
        this.node(C.STORY.start);
        break;
      }
      case 'icimde': r.q = this.pick(C.ICIMDE, 'duygu'); S.line = rnd(['Puan yok, acele yok. Sadece içinden geleni yaz.', 'İsimsiz kalabilirsin; istersen sonra sahiplenirsin.', 'Bazı sözler yazınca daha kolay söylenir.']); this.enter('answer', this.ansMs() ? this.ansMs() + 30000 : 0); break;
      case 'mesaj': r.sent = 0; S.line = 'Bir veya birkaç kişiye özel not bırak. Yalnızca o kişi görecek.'; this.enter('write', this.ansMs() ? Math.max(150000, this.ansMs() * 3) : 0); break;
      case 'odul': S.awards = this.computeAwards(); S.line = 'Ve gecenin ödülleri… Herkes bir şey kazandı. Alkışlar sizden!'; this.enter('awards'); break;
      default: this.nextRound(); return;
    }
    this.commit();
  }
  // Hikâye düğümü
  node(id) {
    const S = this.S, r = S.round;
    const n = C.STORY.nodes[id];
    if (!n) { this.nextRound(); return; }
    S.story.node = id;
    S.story.path.push(id);
    r.tally = null; r.solver = null; r.tries = {}; r.hint = null;
    if (n.end) {
      const endings = Object.keys(C.STORY.nodes).filter((k) => C.STORY.nodes[k].end);
      r.ending = { title: n.end, i: endings.indexOf(id) + 1, of: endings.length };
      S.line = 'Final ' + r.ending.i + ': ' + n.end + '.';
      this.enter('ending');
    } else if (n.p) {
      const ms = this.ansMs() ? Math.max(90000, this.ansMs() * 1.5) : 0;
      this.enter('puzzle', FAST ? 15000 : ms);
      r.hintAt = Date.now() + (ms ? ms / 2 : 60000) * (FAST ? 0.3 : 1);
      S.line = rnd(['Bir bulmaca! Birlikte düşünün; ilk çözen hikâyenin kahramanı olur.', 'Ev bir cevap bekliyor. Telefonlarınıza yazın.', 'Konuşun, tartışın, deneyin. Yanlış cevap cezasız.']);
    } else {
      this.enter('node', this.ansMs() ? Math.max(45000, this.ansMs()) : 0);
      S.line = rnd(['Karar çoğunluğun.', 'Fısıldaşın, sonra oylayın.', 'Ev sizi izliyor. Seçin.']);
    }
  }

  isCollect(r) { return COLLECT.includes(r.phase); }
  need(r) {
    const act = this.active();
    if (r.phase === 'defense') return [r.def];
    if (r.phase === 'jury') return act.filter((x) => x !== r.def);
    return act;
  }
  allIn(r) {
    const need = this.need(r);
    if (!need.length) return false;
    return need.every((id) => r.answered.includes(id));
  }
  mark(id) { const r = this.S.round; if (!r.answered.includes(id)) r.answered.push(id); }

  tick() {
    if (this.stopped) return;
    const S = this.S, now = Date.now();
    if (now - (this._awayAt || 0) > 2500) {
      this._awayAt = now;
      let ch = false;
      for (const id of this.ids()) {
        const away = !this.room.online(id, 45000);
        if (!!S.players[id].away !== away) { S.players[id].away = away; ch = true; }
      }
      if (ch) this.commit();
    }
    if (S.phase !== 'game' || S.paused || !S.round) return;
    const r = S.round;
    if (r.phase === 'puzzle' && !r.hint && r.hintAt && now >= r.hintAt) {
      r.hint = C.STORY.nodes[S.story.node].p.h; S.line = 'İpucu geldi!'; this.commit();
    }
    if (this.isCollect(r) && this.allIn(r)) { this.close(); return; }
    if (r.until && now >= r.until) { this.close(true); return; }
    if (REVEAL.includes(r.phase) && r.phase !== 'awards') {
      const act = this.active();
      const needR = Math.max(1, Math.ceil(act.length * 0.5));
      if (r.ready.filter((x) => act.includes(x)).length >= needR) this.close();
    }
  }
  nextVote(from, d, isMod) {
    const r = this.S.round;
    if (!r || d.rid !== r.id || d.step !== r.step) return;
    if (isMod) { this.close(); return; }
    if (!r.ready.includes(from)) r.ready.push(from);
  }

  // ---------- cevaplar ----------
  answer(from, d) {
    const S = this.S, r = S.round;
    if (!r || d.rid !== r.id || S.phase !== 'game') return;
    if (d.step !== r.step) { this.rebuild(from, d); return; }
    if (!this.isCollect(r)) return;
    const key = r.id + ':' + r.step;
    const A = this.P.ans[key] || (this.P.ans[key] = {});
    const v = d.v || {};
    if (A[from] && r.phase !== 'puzzle') { this.mark(from); return; } // her oyuncunun tek cevabı: ilk gelen geçerli
    if (v.pass) { A[from] = { pass: true }; this.mark(from); return; }
    const valid = this.validate(r, from, v);
    if (!valid) return;
    if (r.phase === 'puzzle') { this.attempt(from, v); return; }
    this.stat(from, 'answers');
    A[from] = valid;
    this.mark(from);
  }
  // Yönetici değiştiyse eski aşamadaki cevaplardan yazar listesini yeniden kur.
  rebuild(from, d) {
    const r = this.S.round;
    if (!r.items || !d.v || !d.v.text || !['itiraf', 'icimde'].includes(r.k)) return;
    const au = this.P.authors[r.id] || (this.P.authors[r.id] = []);
    const t = String(d.v.text).trim().slice(0, 280);
    const i = r.items.findIndex((it, idx) => it.text === t && !au[idx]);
    if (i >= 0 && !au.some((a) => a && a.pid === from)) au[i] = { pid: from, anon: !!d.v.anon };
  }
  validate(r, from, v) {
    const S = this.S;
    const pid = (x) => (S.players[x] ? x : null);
    switch (r.k + ':' + r.phase) {
      case 'itiraf:answer': { const t = String(v.text || '').trim().slice(0, 280); return t ? { text: t, anon: !!v.anon } : null; }
      case 'icimde:answer': { const t = String(v.text || '').trim().slice(0, 280); return t ? { text: t, sign: !!v.sign } : null; }
      case 'itiraf:guess': {
        const au = this.P.authors[r.id] || [];
        const g = {};
        for (const [k, x] of Object.entries(v.g || {})) { const i = +k; if (r.items[i] && pid(x) && x !== from && !(au[i] && au[i].pid === from)) g[i] = x; }
        const star = Number.isInteger(v.star) && r.items[v.star] && !(au[v.star] && au[v.star].pid === from) ? v.star : null;
        return { g, star };
      }
      case 'mahkeme:vote': return pid(v.p) && v.p !== from ? { p: v.p } : null;
      case 'mahkeme:jury': return ['beraat', 'sevimli', 'suclu'].includes(v.v) && from !== r.def ? { v: v.v } : null;
      case 'mahkeme:defense': return from === r.def ? { done: true } : null;
      case 'ortalik:vote': {
        if (r.q.roles) { const o = {}; for (const [k, x] of Object.entries(v.roles || {})) if (r.q.roles[+k] !== undefined && pid(x)) o[+k] = x; return Object.keys(o).length ? { roles: o } : null; }
        return pid(v.p) ? { p: v.p } : null;
      }
      case 'tanir:answer': return Number.isInteger(v.o) && v.o >= 0 && v.o < r.q.o.length ? { o: v.o } : null;
      case 'cogunluk:vote': case 'simsek:vote': return ['a', 'b'].includes(v.me) && ['a', 'b'].includes(v.maj) ? { me: v.me, maj: v.maj } : null;
      case 'hikaye:node': { const n = C.STORY.nodes[S.story.node]; return n.c && Number.isInteger(v.c) && n.c[v.c] ? { c: v.c } : null; }
      case 'hikaye:puzzle': return v.a ? { a: String(v.a).slice(0, 60) } : null;
      case 'mesaj:write': return { done: true };
      default: return null;
    }
  }
  attempt(from, v) {
    const S = this.S, r = S.round;
    if (r.solver) return;
    const n = C.STORY.nodes[S.story.node];
    const a = norm(v.a);
    const ok = a && n.p.a.some((x) => a.includes(norm(x)));
    if (ok) {
      r.solver = from;
      r.solvedText = v.a;
      this.add(from, 150); this.stat(from, 'solve'); this.stat(from, 'story', 150);
      S.line = this.name(from) + ' bulmacayı çözdü! Ev bir sırrını daha açıyor.';
      this.enter('solved', T(6000));
    } else {
      r.tries[from] = (r.tries[from] || 0) + 1;
      r.wrong = (r.wrong || 0) + 1;
    }
  }
  claim(from, d) {
    const r = this.S.round;
    if (!r || d.rid !== r.id || !r.result || !r.result.items) return;
    const au = (this.P.authors[r.id] || [])[d.i];
    const it = r.result.items[d.i];
    if (au && it && au.pid === from) { it.author = from; it.claimed = true; this.S.line = this.name(from) + ' cevabını sahiplendi. Alkışlar!'; }
  }

  // ---------- aşama kapanışları ----------
  close(timeout = false) {
    const r = this.S.round;
    const f = this['x_' + r.k];
    if (r.k === 'section') this.nextRound();
    else if (f) f.call(this, r, timeout);
    else this.nextRound();
    this.commit();
  }
  discuss(prompt, ms) {
    const S = this.S;
    const d = ms || this.discussMs();
    if (!d) { this.nextRound(); return; }
    S.round.prompt = prompt;
    S.line = prompt;
    this.enter('discuss', T(d));
  }
  x_itiraf(r) {
    const S = this.S;
    if (r.phase === 'answer') {
      const A = this.P.ans[r.id + ':' + r.step] || {};
      const items = shuffle(Object.entries(A).filter(([, v]) => !v.pass && v.text).map(([pid, v]) => ({ pid, text: v.text, anon: v.anon })));
      this.P.authors[r.id] = items.map((x) => ({ pid: x.pid, anon: x.anon }));
      r.items = items.map((x, i) => ({ i, text: x.text }));
      if (items.length < 2) { r.result = { items: r.items.map((x) => ({ ...x, author: null, tally: {}, correct: [], stars: 0 })), deltas: {} }; S.line = items.length ? 'Tek bir cevap geldi; sırrı kendisinde kalsın.' : 'Bu soruya herkes pas geçti. Sorun değil!'; this.enter('reveal'); return; }
      S.line = 'Şimdi dedektiflik zamanı: hangi cevap kimin? Bir de en sevdiğine yıldız ver.';
      this.enter('guess', this.ansMs());
    } else if (r.phase === 'guess') {
      const G = this.P.ans[r.id + ':' + r.step] || {};
      const au = this.P.authors[r.id] || [];
      const m = this.mult();
      r.result = { items: [], deltas: {} };
      let best = null;
      r.items.forEach((it, i) => {
        const a = au[i];
        const tally = {}; const correct = []; let stars = 0; let wrong = 0;
        for (const [g, v] of Object.entries(G)) {
          if (v.pass) continue;
          const pk = v.g && v.g[i];
          if (pk) { tally[pk] = (tally[pk] || 0) + 1; if (a && pk === a.pid) correct.push(g); else wrong++; }
          if (v.star === i) stars++;
        }
        const reveal = a && !a.anon;
        if (a) { this.stat(a.pid, 'star', stars); this.stat(a.pid, 'fooled', wrong); }
        if (reveal) {
          for (const g of correct) { this.add(g, 100 * m); this.stat(g, 'detect'); }
          if (wrong) this.add(a.pid, 50 * wrong * m);
          if (!best || wrong > best.wrong) best = { pid: a.pid, wrong };
        }
        r.result.items.push({ i, text: it.text, author: reveal ? a.pid : null, hidden: !!(a && a.anon), tally, correct: reveal ? correct : [], stars });
      });
      S.line = best && best.wrong ? this.name(best.pid) + ' tam ' + best.wrong + ' kişiyi yanılttı. Bu grupta poker oynanmaz!' : 'Dedektifler iş başında. Sonuçlar ortada!';
      this.enter('reveal');
    } else if (r.phase === 'reveal') {
      const items = (r.result && r.result.items) || [];
      const top = [...items].sort((a, b) => b.stars - a.stars)[0];
      if (top && top.author) this.discuss(this.name(top.author) + ', en çok yıldız alan cevap seninki. Arkasındaki hikâyeyi anlatır mısın?');
      else if (top) this.discuss('En çok yıldız alan cevap: “' + top.text.slice(0, 80) + '”. Sahibi isterse hikâyesini anlatabilir; istemezse sır olarak kalır.');
      else this.nextRound();
    } else this.nextRound();
  }
  x_mahkeme(r) {
    const S = this.S, m = this.mult();
    if (r.phase === 'vote') {
      const V = this.P.ans[r.id + ':' + r.step] || {};
      const tally = {};
      for (const v of Object.values(V)) if (!v.pass && v.p && S.players[v.p]) tally[v.p] = (tally[v.p] || 0) + 1;
      const max = Math.max(0, ...Object.values(tally));
      r.result = { tally, deltas: {} };
      if (!max) { r.result.none = true; S.line = 'Mahkeme bugün tatil: kimse kimseyi suçlamadı. Ne kadar centilmen bir grup!'; this.enter('verdict'); return; }
      const c = this.lowSpot(Object.keys(tally).filter((p) => tally[p] === max));
      r.def = c[0];
      r.result.def = r.def;
      r.result.tie = c.length > 1;
      for (const [pid, v] of Object.entries(V)) if (v.p === r.def) { this.add(pid, 30 * m); this.stat(pid, 'unity'); }
      this.stat(r.def, 'spot');
      S.line = (r.result.tie ? 'Oylar eşit çıktı ama mahkeme kararını verdi. ' : '') + 'Sanık sandalyesine… ' + this.name(r.def) + '!';
      this.enter('accused', T(7500));
    } else if (r.phase === 'accused') {
      S.line = 'Söz sanıkta. ' + this.name(r.def) + ', 30 saniyen var. Ayağa kalk ve kendini savun!';
      this.enter('defense', T(30000));
    } else if (r.phase === 'defense') {
      S.line = 'Jüri, kararınızı verin.';
      this.enter('jury', this.quickMs() || 30000);
    } else if (r.phase === 'jury') {
      const J = this.P.ans[r.id + ':' + r.step] || {};
      const t = { beraat: 0, sevimli: 0, suclu: 0 };
      for (const v of Object.values(J)) if (!v.pass && t[v.v] !== undefined) t[v.v]++;
      const order = ['beraat', 'sevimli', 'suclu'];
      let v = order.reduce((best, k) => (t[k] > t[best] ? k : best), 'sevimli');
      if (t.beraat === t.suclu && t.beraat > t.sevimli) v = 'sevimli';
      r.result.jury = t;
      r.result.v = v;
      this.add(r.def, (40 * t.beraat + 20 * t.sevimli) * m);
      this.stat(r.def, 'beraat', t.beraat);
      S.line = fill(rnd(C.VERDICTS[v]), { d: this.name(r.def) });
      this.enter('verdict');
    } else if (r.phase === 'verdict') {
      if (r.def && S.settings.tartisma >= 2) this.discuss('Takip sorusu: ' + this.name(r.def) + ', bu gerçekten başına gelse ilk kimi arardın?', 45000);
      else this.nextRound();
    } else this.nextRound();
  }
  x_ortalik(r) {
    const S = this.S, m = this.mult();
    if (r.phase === 'vote') {
      const V = this.P.ans[r.id + ':' + r.step] || {};
      const roles = r.q.roles || [null];
      r.result = { roles: [], deltas: {} };
      const winners = [];
      roles.forEach((label, ri) => {
        const tally = {};
        for (const v of Object.values(V)) {
          if (v.pass) continue;
          const pk = r.q.roles ? v.roles && v.roles[ri] : v.p;
          if (pk && S.players[pk]) tally[pk] = (tally[pk] || 0) + 1;
        }
        const max = Math.max(0, ...Object.values(tally));
        const win = max ? Object.keys(tally).filter((p) => tally[p] === max) : [];
        r.result.roles.push({ label, tally, win });
        if (win[0]) { this.stat(win[0], 'spot'); winners.push(win[0]); }
        for (const [pid, v] of Object.entries(V)) {
          const pk = r.q.roles ? v.roles && v.roles[ri] : v.p;
          if (pk && win.includes(pk)) { this.add(pid, 50 * m); this.stat(pid, 'unity'); }
        }
      });
      r.result.focus = this.lowSpot([...new Set(winners)])[0] || null;
      S.line = winners.length ? 'Oylar açıldı! ' + C.tr.list([...new Set(winners)].map((w) => this.name(w))) + ' sahnede.' : 'Kimse oy vermedi. Gizemli bir grup!';
      this.enter('reveal');
    } else if (r.phase === 'reveal') {
      const f = r.result && r.result.focus;
      if (f) this.discuss(this.name(f) + ', herkes neden seni seçti sence? Savun ya da gururla kabul et!');
      else this.nextRound();
    } else this.nextRound();
  }
  x_tanir(r) {
    const S = this.S, m = this.mult();
    if (r.phase === 'answer') {
      const A = this.P.ans[r.id + ':' + r.step] || {};
      const fa = A[r.f];
      const real = fa && !fa.pass ? fa.o : null;
      const tally = r.q.o.map(() => 0);
      const correct = [];
      for (const [pid, v] of Object.entries(A)) {
        if (pid === r.f || v.pass) continue;
        tally[v.o]++;
        if (real !== null && v.o === real) correct.push(pid);
      }
      r.result = { real, tally, correct, deltas: {} };
      if (real !== null) {
        for (const g of correct) { this.add(g, 100 * m); this.stat(g, 'know'); }
        if (correct.length) { this.add(r.f, 25 * correct.length * m); this.stat(r.f, 'knownBy', correct.length); }
        S.line = correct.length === 0 ? 'Kimse bilemedi! ' + this.name(r.f) + ' tam bir sürpriz kutusu.'
          : correct.length >= this.active().length - 1 ? 'Herkes bildi! ' + this.name(r.f) + ' açık bir kitap.'
            : C.tr.list(correct.map((c) => this.name(c))) + ' ' + C.tr.acc(this.name(r.f)) + ' çok iyi tanıyor.';
      } else S.line = this.name(r.f) + ' bu soruda gizemini korudu. Hakkı!';
      this.enter('reveal');
    } else if (r.phase === 'reveal') {
      const res = r.result || {};
      if (S.settings.tartisma > 0 && res.real !== null && res.real !== undefined && (res.correct.length === 0 || Math.random() < 0.35))
        this.discuss(this.name(r.f) + ', neden “' + r.q.o[res.real] + '”? Hikâyesini 30 saniyede anlat!', 30000);
      else this.nextRound();
    } else this.nextRound();
  }
  x_cogunluk(r) {
    const S = this.S, m = r.k === 'simsek' ? 2 : this.mult();
    if (r.phase === 'vote') {
      const V = this.P.ans[r.id + ':' + r.step] || {};
      const sides = { a: [], b: [] };
      for (const [pid, v] of Object.entries(V)) if (!v.pass) sides[v.me].push(pid);
      const maj = sides.a.length > sides.b.length ? 'a' : sides.b.length > sides.a.length ? 'b' : 'tie';
      const correct = [];
      for (const [pid, v] of Object.entries(V)) {
        if (v.pass) continue;
        if (maj === 'tie' || v.maj === maj) { correct.push(pid); this.add(pid, (maj === 'tie' ? 50 : 100) * m); this.stat(pid, 'major'); }
      }
      r.result = { sides, maj, correct, deltas: r.result ? r.result.deltas : {} };
      // add() deltas'ı result oluşmadan önce yazamadı; yeniden hesapla
      r.result.deltas = {}; for (const pid of correct) r.result.deltas[pid] = (maj === 'tie' ? 50 : 100) * m;
      const lone = sides.a.length === 1 && sides.b.length >= 2 ? ['a', sides.a[0]] : sides.b.length === 1 && sides.a.length >= 2 ? ['b', sides.b[0]] : null;
      r.lone = lone ? lone[1] : null;
      S.line = maj === 'tie' ? 'Berabere! Grup ikiye bölündü.' : lone ? this.name(lone[1]) + ' tek başına “' + r.q[lone[0]] + '” dedi. Cesur!' : 'Çoğunluk “' + r.q[maj] + '” dedi.';
      this.enter('reveal');
    } else if (r.phase === 'reveal') {
      if (r.lone && S.settings.tartisma > 0) this.discuss(this.name(r.lone) + ', 20 saniyede herkesi ikna et!', 20000);
      else this.nextRound();
    } else this.nextRound();
  }
  x_simsek(r) { this.x_cogunluk(r); }
  x_hikaye(r) {
    const S = this.S;
    const n = C.STORY.nodes[S.story.node];
    if (r.phase === 'node') {
      const V = this.P.ans[r.id + ':' + r.step] || {};
      const tally = n.c.map(() => 0);
      for (const v of Object.values(V)) if (!v.pass) tally[v.c]++;
      const max = Math.max(...tally);
      const best = tally.map((x, i) => [x, i]).filter((x) => x[0] === max).map((x) => x[1]);
      const ch = rnd(best);
      for (const [pid, v] of Object.entries(V)) if (!v.pass && v.c === ch) { this.add(pid, 20); this.stat(pid, 'story', 20); }
      r.tally = tally; r.chosen = ch;
      S.story.chosen.push(n.c[ch].t);
      S.line = (best.length > 1 && max > 0 ? 'Oylar eşit; kararı ev verdi: ' : max === 0 ? 'Kimse seçmedi; ev kendi kararını verdi: ' : 'Çoğunluk kararını verdi: ') + '“' + n.c[ch].t + '”';
      this.enter('chosen', T(5000));
    } else if (r.phase === 'chosen') {
      const c = n.c[r.chosen];
      if (c.set && !S.story.flags.includes(c.set)) S.story.flags.push(c.set);
      const to = c.alt && S.story.flags.includes(c.alt.flag) ? c.alt.to : c.to;
      this.node(to);
    } else if (r.phase === 'puzzle') {
      S.line = 'Süre doldu… Ev sırrını şimdilik korudu.';
      this.enter('failed', T(5500));
    } else if (r.phase === 'solved') this.node(n.p.ok);
    else if (r.phase === 'failed') this.node(n.p.no);
    else this.nextRound();
  }
  x_icimde(r) {
    const S = this.S;
    if (r.phase === 'answer') {
      const A = this.P.ans[r.id + ':' + r.step] || {};
      const items = shuffle(Object.entries(A).filter(([, v]) => !v.pass && v.text).map(([pid, v]) => ({ pid, text: v.text, sign: v.sign })));
      this.P.authors[r.id] = items.map((x) => ({ pid: x.pid, anon: !x.sign }));
      for (const x of items) this.stat(x.pid, 'warm');
      r.items = items.map((x, i) => ({ i, text: x.text }));
      r.result = { items: items.map((x, i) => ({ i, text: x.text, author: x.sign ? x.pid : null })), deltas: {} };
      S.line = items.length ? 'Okurken acele etmeyin. Bu cevaplar bu odanın.' : 'Bu soruda herkes sessiz kalmayı seçti. Sessizlik de bir cevap.';
      this.enter('reveal');
    } else this.nextRound();
  }
  x_mesaj(r) {
    const S = this.S;
    if (r.phase === 'write') { S.line = (r.sent || 0) + ' mesaj yola çıktı. Gelen kutunuza bakın!'; this.enter('done'); }
    else this.nextRound();
  }
  x_odul() { /* ödül ekranı moderatör komutuyla kapanır */ }

  // ---------- moderatör ----------
  modCmd(d) {
    const S = this.S, now = Date.now();
    const r = S.round;
    switch (d.cmd) {
      case 'pause': if (!S.paused) { S.paused = now; S.line = 'Oyun duraklatıldı.'; } break;
      case 'resume': if (S.paused) {
        const dt = now - S.paused;
        if (r) { if (r.until) r.until += dt; if (r.hintAt) r.hintAt += dt; }
        S.pauseAcc += dt; S.paused = 0; S.line = 'Devam ediyoruz!';
      } break;
      case 'skipRound': if (S.phase === 'game') { S.paused = 0; this.nextRound(); } break;
      case 'skipSection': if (S.phase === 'game') {
        S.paused = 0;
        while (S.queue.length && S.queue[0].k !== 'section' && S.queue[0].k !== 'loop') S.queue.shift();
        this.nextRound();
      } break;
      case 'force': if (S.phase === 'game' && r && r.phase !== 'awards') this.close(true); break;
      case 'final': if (S.phase === 'game' && !S.finale) {
        S.paused = 0;
        const ic = Math.max(1, (S.settings.duygu || 2) - 1);
        S.queue = this.finaleQueue(ic);
        this.nextRound();
      } else if (S.phase === 'game' && r && r.k !== 'odul') { S.queue = [{ k: 'odul', fin: true }]; this.nextRound(); } break;
      case 'newgame': {
        S.phase = 'lobby'; S.round = null; S.queue = []; S.awards = null; S.story = null; S.finale = false;
        S.bonusCount = 0; S.nextDouble = false; S.paused = 0; S.msgCount = 0; S.hearted = [];
        for (const id of Object.keys(S.players)) { S.scores[id] = 0; S.stats[id] = emptyStats(); S.players[id].ready = false; }
        this.P = { ans: {}, authors: {} };
        S.line = 'Yeni oyun! Herkes hazır olunca başlıyoruz.';
        break;
      }
      case 'close': S.closed = true; S.line = 'Oda kapatıldı.'; this.flush(); setTimeout(() => this.room.clearRoom(), 2500); break;
      default: break;
    }
  }

  // ---------- ödüller ----------
  computeAwards() {
    const S = this.S;
    const ids = this.ids();
    const st = (id) => S.stats[id] || emptyStats();
    const pairs = [];
    for (const a of C.AWARDS) {
      const max = Math.max(0, ...ids.map((id) => st(id)[a.k] || 0));
      if (!max) continue;
      for (const id of ids) { const v = st(id)[a.k] || 0; if (v > 0) pairs.push({ id, a, v, s: v / max + Math.min(v, 50) * 0.002 + Math.random() * 0.001 }); }
    }
    pairs.sort((x, y) => y.s - x.s);
    const by = {}; const used = new Set();
    for (const p of pairs) {
      if (by[p.id] || used.has(p.a.k)) continue;
      by[p.id] = { k: p.a.k, e: p.a.e, title: p.a.title, line: p.a.line.replace('{n}', p.v) };
      used.add(p.a.k);
    }
    const fb = shuffle([...C.FALLBACK_AWARDS]);
    let fi = 0;
    for (const id of ids) if (!by[id]) { const f = fb[fi++ % fb.length]; by[id] = { k: f.k, e: f.e, title: f.title, line: f.line }; }
    const rank = [...ids].sort((a, b) => (S.scores[b] || 0) - (S.scores[a] || 0));
    const show = [['laugh', '😂', 'kahkaha'], ['star', '⭐', 'yıldız'], ['detect', '🕵️', 'doğru tahmin'], ['know', '🔮', 'tanıma'], ['major', '🧭', 'çoğunluk'], ['hearts', '💌', 'kalp'], ['solve', '🗝️', 'bulmaca'], ['sent', '💗', 'mesaj']];
    for (const id of ids) {
      const s = st(id);
      by[id].extra = show.filter(([k]) => s[k] > 0 && k !== by[id].k).slice(0, 3).map(([k, e, l]) => e + ' ' + s[k] + ' ' + l);
      by[id].rank = rank.indexOf(id) + 1;
      by[id].score = S.scores[id] || 0;
    }
    return { by, rank, champ: rank[0] || null, at: Date.now() };
  }
}
