// ARAMIZDA KALSIN — ağ katmanı
// MQTT 3.1.1 (WebSocket) istemcisi + oda şifrelemesi + yönetici (host) seçimi.
// Tüm mesajlar oda kodundan türetilen anahtarla AES-GCM ile şifrelenir.
// Oyuncudan yöneticiye giden cevaplar ayrıca yöneticinin ECDH anahtarına mühürlenir:
// diğer oyuncular (ve TV) açıklama anına kadar kimsenin cevabını göremez.

const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = globalThis.crypto && crypto.subtle;

export const DEFAULT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

export function brokerList() {
  try {
    const q = new URLSearchParams(location.search).get('broker');
    if (q) return q.split(',').filter(Boolean);
  } catch {}
  return DEFAULT_BROKERS;
}

export const rid = (n = 10) => {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(n));
  let s = '';
  for (const x of r) s += a[x % a.length];
  return s;
};

export function newRoomCode() {
  const a = 'ABCDEFGHJKLMNPRSTUVYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(5));
  let s = '';
  for (const x of r) s += a[x % a.length];
  return s;
}

// ---------- byte helpers ----------
function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const u = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { u.set(p, o); o += p.length; }
  return u;
}
const u16 = (n) => Uint8Array.of((n >> 8) & 255, n & 255);
const mstr = (s) => { const b = enc.encode(s); return concat([u16(b.length), b]); };
function remLen(n) {
  const out = [];
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; out.push(d); } while (n > 0);
  return Uint8Array.from(out);
}
const packet = (h, body) => concat([Uint8Array.of(h), remLen(body.length), body]);

// ---------- MQTT ----------
export class MiniMQTT {
  constructor(url, { onMessage, onStatus } = {}) {
    this.url = url;
    this.cid = 'ak-' + rid(12);
    this.onMessage = onMessage || (() => {});
    this.onStatus = onStatus || (() => {});
    this.subs = new Map();
    this.inflight = new Map();
    this.pid = 1;
    this.connected = false;
    this.closed = false;
    this.auto = false;
    this.backoff = 600;
    this.lastRx = 0;
    this.buf = new Uint8Array(0);
  }
  connect(timeout = 7000) {
    return new Promise((res, rej) => {
      let done = false;
      const t = setTimeout(() => {
        if (done) return; done = true;
        try { this.ws && this.ws.close(); } catch {}
        rej(new Error('timeout'));
      }, timeout);
      this._open((ok) => {
        if (done) return; done = true; clearTimeout(t);
        if (ok) { this.auto = true; res(); } else rej(new Error('refused'));
      });
    });
  }
  _nextId() { this.pid = (this.pid % 65535) + 1; return this.pid; }
  _open(cb) {
    let ws;
    this._cb = cb || null;
    try { ws = new WebSocket(this.url, ['mqtt']); } catch (e) { this._fail(); return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.buf = new Uint8Array(0);
    ws.onopen = () => {
      const vh = concat([mstr('MQTT'), Uint8Array.of(4, 0x02), u16(40)]);
      ws.send(packet(0x10, concat([vh, mstr(this.cid)])));
    };
    ws.onmessage = (ev) => {
      this.lastRx = Date.now();
      this._data(new Uint8Array(ev.data));
    };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (this.ws !== ws) return;
      const was = this.connected;
      this.connected = false;
      clearInterval(this._ka);
      this._fail();
      if (was) this.onStatus('offline');
    };
  }
  _fail() {
    if (this._cb) { const c = this._cb; this._cb = null; c(false); }
    if (this.auto && !this.closed) this._schedule();
  }
  _schedule() {
    if (this.closed || this._rt) return;
    const d = this.backoff;
    this.backoff = Math.min(6000, this.backoff * 1.6);
    this.onStatus('reconnecting');
    this._rt = setTimeout(() => { this._rt = null; this._open(null); }, d);
  }
  _data(chunk) {
    const b = this.buf.length ? concat([this.buf, chunk]) : chunk;
    let o = 0;
    for (;;) {
      if (b.length - o < 2) break;
      let mul = 1, len = 0, i = o + 1, byte = 0, ok = true;
      do {
        if (i >= b.length) { ok = false; break; }
        byte = b[i++]; len += (byte & 127) * mul; mul *= 128;
      } while (byte & 128);
      if (!ok || i + len > b.length) break;
      this._packet(b[o], b.subarray(i, i + len));
      o = i + len;
    }
    this.buf = b.slice(o);
  }
  _packet(h, p) {
    const type = h >> 4;
    if (type === 2) {
      if (p[1] === 0) {
        this.connected = true;
        this.backoff = 600;
        this._ka && clearInterval(this._ka);
        this._ka = setInterval(() => this._keepAlive(), 12000);
        for (const [f, q] of this.subs) this._sendSub(f, q);
        for (const [, pk] of this.inflight) this._raw(pk);
        if (this._cb) { const c = this._cb; this._cb = null; c(true); }
        this.onStatus('online');
      } else {
        try { this.ws.close(); } catch {}
      }
    } else if (type === 3) {
      const qos = (h >> 1) & 3;
      const retain = (h & 1) === 1;
      const tl = (p[0] << 8) | p[1];
      const topic = dec.decode(p.subarray(2, 2 + tl));
      let o = 2 + tl;
      if (qos > 0) {
        const id = (p[o] << 8) | p[o + 1];
        o += 2;
        this._raw(packet(0x40, u16(id)));
      }
      try { this.onMessage(topic, p.slice(o), retain); } catch (e) { console.error(e); }
    } else if (type === 4) {
      this.inflight.delete((p[0] << 8) | p[1]);
    }
  }
  _raw(u) { try { if (this.ws && this.ws.readyState === 1) this.ws.send(u); } catch {} }
  _keepAlive() {
    if (!this.connected) return;
    if (Date.now() - this.lastRx > 40000) { try { this.ws.close(); } catch {} return; }
    this._raw(Uint8Array.of(0xc0, 0));
  }
  // Telefon uykudan uyanınca bağlantının gerçekten canlı olup olmadığını yokla.
  probe() {
    if (this.closed) return;
    if (!this.connected) { if (!this._rt && this.auto) this._open(null); return; }
    const sent = Date.now();
    this._raw(Uint8Array.of(0xc0, 0));
    setTimeout(() => {
      if (this.connected && this.lastRx < sent) { try { this.ws.close(); } catch {} }
    }, 3500);
  }
  _sendSub(f, q) { this._raw(packet(0x82, concat([u16(this._nextId()), mstr(f), Uint8Array.of(q)]))); }
  subscribe(filter, qos = 1) {
    this.subs.set(filter, qos);
    if (this.connected) this._sendSub(filter, qos);
  }
  publish(topic, payload, { qos = 1, retain = false } = {}) {
    const parts = [mstr(topic)];
    let id = 0;
    if (qos > 0) { id = this._nextId(); parts.push(u16(id)); }
    parts.push(payload);
    const body = concat(parts);
    const h = 0x30 | (qos << 1) | (retain ? 1 : 0);
    if (qos > 0) {
      this.inflight.set(id, packet(h | 8, body));
      if (this.inflight.size > 150) this.inflight.delete(this.inflight.keys().next().value);
    }
    if (this.connected) this._raw(packet(h, body));
  }
  close() {
    this.closed = true;
    clearTimeout(this._rt);
    clearInterval(this._ka);
    this._raw(Uint8Array.of(0xe0, 0));
    try { this.ws && this.ws.close(); } catch {}
  }
}

// ---------- kripto ----------
export const b64 = {
  enc(u) { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); },
  dec(s) { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); },
};
export async function deriveRoom(code) {
  const base = await subtle.importKey('raw', enc.encode(code.toUpperCase()), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode('aramizda-kalsin/v1'), iterations: 60000, hash: 'SHA-256' }, base, 384));
  const key = await subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const tid = [...bits.slice(32, 44)].map((x) => x.toString(16).padStart(2, '0')).join('');
  return { key, tid };
}
export async function aesEnc(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
  return concat([iv, ct]);
}
export async function aesDec(key, u) {
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, key, u.subarray(12));
  return JSON.parse(dec.decode(pt));
}
const EC = { name: 'ECDH', namedCurve: 'P-256' };
export async function genKeys() {
  const kp = await subtle.generateKey(EC, true, ['deriveKey']);
  const pub = await subtle.exportKey('jwk', kp.publicKey);
  const priv = await subtle.exportKey('jwk', kp.privateKey);
  return { pub: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y }, priv };
}
const importPub = (j) => subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: j.x, y: j.y }, EC, false, []);
export const importPriv = (j) => subtle.importKey('jwk', j, EC, false, ['deriveKey']);
export async function sealTo(pubJwk, obj) {
  const eph = await subtle.generateKey(EC, true, ['deriveKey']);
  const k = await subtle.deriveKey({ name: 'ECDH', public: await importPub(pubJwk) }, eph.privateKey,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const e = await subtle.exportKey('jwk', eph.publicKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(obj))));
  return { e: { x: e.x, y: e.y }, c: b64.enc(concat([iv, ct])) };
}
export async function openSealed(privKey, sealed) {
  const k = await subtle.deriveKey({ name: 'ECDH', public: await importPub(sealed.e) }, privKey,
    { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const u = b64.dec(sealed.c);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, k, u.subarray(12));
  return JSON.parse(dec.decode(pt));
}
export async function sha(s) {
  const h = new Uint8Array(await subtle.digest('SHA-256', enc.encode(s)));
  return [...h.slice(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---------- yerel kayıt ----------
export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

// ---------- oda ----------
// prio: TV 3, moderatör 2, oyuncu 1. Yönetici kopunca en yüksek öncelikli çevrimiçi cihaz devralır.
const HOST_STALE = 15000;
const PEER_FRESH = 13000;

export class Room {
  constructor({ code, me, role, creating, onState, onPrivate, onFx, onStatus, onHost }) {
    this.code = code.toUpperCase();
    this.me = me;               // {id, token, keys:{pub,priv}, ...profil}
    this.role = role;           // 'player' | 'tv'
    this.creating = creating;
    this.onState = onState || (() => {});
    this.onPrivate = onPrivate || (() => {});
    this.onFx = onFx || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onHost = onHost || (() => {});
    this.state = null;
    this.host = null;           // {id, ep, pub}
    this.hostSeen = 0;
    this.isHost = false;
    this.hostKeys = null;
    this.hostPriv = null;
    this.engine = null;         // yönetici olunca dışarıdan atanır
    this.peers = new Map();
    this.out = new Map();
    this.kept = new Map();      // devralmada tekrar gönderilecek cevaplar
    this.status = 'connecting';
    this.prio = role === 'tv' ? 3 : 1;
    this.seenMsgs = new Set();
  }
  get base() { return 'ak1/' + this.R.tid; }
  async open() {
    this.R = await deriveRoom(this.code);
    this.myPriv = this.me.keys ? await importPriv(this.me.keys.priv) : null;
    const list = brokerList();
    let lastErr = 'Sunucuya bağlanılamadı';
    for (const url of list) {
      const mq = new MiniMQTT(url, {
        onMessage: (t, p, r) => this._msg(t, p, r),
        onStatus: (s) => { this.status = s; this.onStatus(s); if (s === 'online') this._presence(true); },
      });
      try { await mq.connect(7000); } catch { lastErr = 'Sunucuya bağlanılamadı'; continue; }
      this.mq = mq;
      const b = this.base;
      mq.subscribe(b + '/s'); mq.subscribe(b + '/h'); mq.subscribe(b + '/x', 0);
      mq.subscribe(b + '/pr', 0); mq.subscribe(b + '/i');
      if (this.role === 'player') mq.subscribe(b + '/m/' + this.me.id + '/#');
      if (this.creating) { this.broker = url; break; }
      const found = await new Promise((res) => {
        const t0 = Date.now();
        const iv = setInterval(() => {
          if (this.state || this.host) { clearInterval(iv); res(true); }
          else if (Date.now() - t0 > 4500) { clearInterval(iv); res(false); }
        }, 120);
      });
      if (found) { this.broker = url; break; }
      mq.close(); this.mq = null; lastErr = 'Bu kodla açık bir oda bulunamadı';
    }
    if (!this.mq) throw new Error(lastErr);
    this.status = 'online';
    this._timer = setInterval(() => this._tick(), 1000);
    this._presence(true);
    return this.broker;
  }
  async _pub(sub, obj, opts) {
    if (!this.mq) return;
    this.mq.publish(this.base + sub, await aesEnc(this.R.key, obj), opts);
  }
  async _msg(topic, payload, retained) {
    const b = this.base;
    if (!topic.startsWith(b)) return;
    const sub = topic.slice(b.length);
    if (!payload.length) {
      if (sub === '/s' && this.state) { this.state = { ...this.state, closed: true }; this.onState(this.state); }
      return;
    }
    let obj;
    try { obj = await aesDec(this.R.key, payload); } catch { return; }
    if (sub === '/s') this._gotState(obj);
    else if (sub === '/h') this._gotHost(obj, retained);
    else if (sub === '/pr') {
      if (obj.id === this.me.id) return;
      const old = this.peers.get(obj.id);
      this.peers.set(obj.id, { ...obj, last: Date.now(), firstSeen: old ? old.firstSeen : Date.now() });
    }
    else if (sub === '/x') this.onFx(obj);
    else if (sub === '/i') {
      if (!this.isHost || !obj.s) return;
      try { const m = await openSealed(this.hostPriv, obj.s); this._deliver(m); } catch {}
    } else if (sub.startsWith('/m/')) {
      if (!obj.s || !this.myPriv) return;
      try { const m = await openSealed(this.myPriv, obj.s); m.topic = topic; this.onPrivate(m); } catch {}
    }
  }
  _deliver(m) {
    if (!m || !m.mid || this.seenMsgs.has(m.mid)) return;
    this.seenMsgs.add(m.mid);
    if (this.seenMsgs.size > 2000) this.seenMsgs = new Set([...this.seenMsgs].slice(-800));
    this.engine && this.engine.inbox(m);
  }
  _gotState(s) {
    const c = this.state;
    if (c && s.ep === c.ep && s.seq === c.seq && !s.closed) return;
    if (c && !c.closed) {
      if ((s.ep || 0) < (c.ep || 0)) return;
      if ((s.ep || 0) === (c.ep || 0) && (s.seq || 0) < (c.seq || 0)) return;
    }
    this.state = s;
    this.offset = (s.now || Date.now()) - Date.now();
    if (s.acks) for (const a of s.acks) this.out.delete(a);
    this.onState(s);
  }
  _gotHost(h, retained) {
    const cur = this.host;
    if (h.id === this.me.id && !this.isHost) {
      // bu cihaz yöneticiydi ve sayfa yeniden açıldı: kaldığı yerden devam et
      const saved = store.get('ak:host:' + this.code);
      if (saved && saved.ep === h.ep) { this.host = h; this._becomeHost(h.ep, saved, true); return; }
    }
    if (cur && (h.ep < cur.ep || (h.ep === cur.ep && h.id > cur.id && cur.id !== h.id))) return;
    if (this.isHost && (h.ep > this.host.ep || (h.ep === this.host.ep && h.id < this.me.id))) {
      this._stepDown();
    }
    const changed = !cur || cur.ep !== h.ep || cur.id !== h.id;
    this.host = h;
    this.hostSeen = retained ? Date.now() - 9000 : Date.now();
    if (h.yield === this.me.id && !this.isHost && this.canHost()) { this._claim(); return; }
    if (h.yield) this.hostSeen = Date.now() - HOST_STALE + 2500;
    if (changed && !this.isHost) { this.onHost(h); this._resendAll(true); }
  }
  canHost() { return this.role === 'tv' || this.role === 'player'; }
  _presence(force) {
    const now = Date.now();
    if (!force && now - (this._lastPr || 0) < 4500) return;
    this._lastPr = now;
    this._pub('/pr', { id: this.me.id, role: this.role, prio: this.prio }, { qos: 0 });
  }
  _tick() {
    const now = Date.now();
    if (this._lastTick && now - this._lastTick > 6000) this._hold(); // cihaz uykudan döndü
    this._lastTick = now;
    this._presence(false);
    if (this.isHost) {
      if (now - (this._lastHb || 0) > 4000) this._heartbeat();
      this._maybeYield();
    } else if (this.canHost() && this.status === 'online' && this.state) {
      if (now - this.hostSeen > HOST_STALE && !(this.state && this.state.closed)) {
        const c = [{ id: this.me.id, prio: this.prio }];
        for (const p of this.peers.values()) if (now - p.last < PEER_FRESH && p.prio > 0) c.push(p);
        c.sort((a, b) => b.prio - a.prio || (a.id < b.id ? -1 : 1));
        if (c[0].id === this.me.id) this._claim();
      }
    }
    // güvenilir gönderim: yönetici onaylayana kadar tekrar dene
    for (const [mid, o] of this.out) {
      if (now - o.at > 2600) {
        o.at = now; o.tries++;
        if (o.tries > 40) this.out.delete(mid); else this._push(o.msg);
      }
    }
  }
  _maybeYield() {
    const now = Date.now();
    for (const p of this.peers.values()) {
      if (p.prio > this.prio && now - p.last < 6000 && now - p.firstSeen > 7000) {
        this._pub('/h', { id: this.host.id, ep: this.host.ep, pub: this.host.pub, ts: now, yield: p.id }, { qos: 1, retain: true });
        this._stepDown();
        return;
      }
    }
  }
  online(id, ms = 45000) {
    if (id === this.me.id) return true;
    const p = this.peers.get(id);
    return !!p && Date.now() - p.last < ms;
  }
  async startAsHost() {
    const keys = await genKeys();
    await this._becomeHost(1, { ep: 1, keys }, false);
  }
  async _claim() {
    if (this._claiming) return;
    this._claiming = true;
    const ep = Math.max(this.host ? this.host.ep : 0, this.state ? this.state.ep || 0 : 0) + 1;
    const keys = await genKeys();
    await this._becomeHost(ep, { ep, keys }, false);
    this._claiming = false;
  }
  async _becomeHost(ep, saved, resumed) {
    this.hostKeys = saved.keys;
    this.hostPriv = await importPriv(saved.keys.priv);
    this.isHost = true;
    this.host = { id: this.me.id, ep, pub: saved.keys.pub };
    store.set('ak:host:' + this.code, { ep, keys: saved.keys });
    this._heartbeat();
    this.onHost(this.host, { resumed, takeover: !resumed });
  }
  _stepDown() {
    if (!this.isHost) return;
    this.isHost = false;
    this.engine && this.engine.stop();
    this.engine = null;
    this.hostPriv = null;
    store.del('ak:host:' + this.code);
    this.hostSeen = Date.now();
  }
  // Uykudan dönen yönetici, başkası devralmış olabilir: kısa süre yayın yapmadan dinle.
  _hold() {
    if (!this.isHost) return;
    this.holdUntil = Date.now() + 3500;
    clearTimeout(this._holdT);
    this._holdT = setTimeout(() => { if (this.isHost && this.engine) { this._heartbeat(); this.engine.commit(); } }, 3700);
  }
  _heartbeat() {
    if (Date.now() < (this.holdUntil || 0) || this.ended || (this.state && this.state.closed)) return;
    this._lastHb = Date.now();
    this._pub('/h', { id: this.me.id, ep: this.host.ep, pub: this.host.pub, ts: Date.now() }, { qos: 1, retain: true });
  }
  async publishState(s) {
    if (Date.now() < (this.holdUntil || 0)) return;
    this.state = s;
    this.offset = 0;
    this.onState(s);
    await this._pub('/s', s, { qos: 1, retain: true });
  }
  // Oyuncudan yöneticiye mühürlü mesaj. keepKey verilirse yönetici değişince tekrar gönderilir.
  send(type, data, keepKey) {
    const msg = { mid: rid(12), type, data, from: this.me.id, tok: this.me.token, t: Date.now() };
    this.out.set(msg.mid, { msg, at: Date.now(), tries: 0 });
    if (keepKey) this.kept.set(keepKey, { type, data });
    this._push(msg);
    return msg.mid;
  }
  async _push(msg) {
    if (this.isHost) { this._deliver(msg); return; }
    if (!this.host || !this.host.pub || !this.mq) return;
    try {
      const sealed = await sealTo(this.host.pub, msg);
      await this._pub('/i', { s: sealed }, { qos: 1 });
    } catch {}
  }
  _resendAll(newHost) {
    for (const [, o] of this.out) { o.at = Date.now(); this._push(o.msg); }
    if (newHost && this.kept.size) {
      setTimeout(() => {
        const s = this.state;
        for (const [k, v] of this.kept) {
          if (s && s.round && k.startsWith(s.round.id + ':')) this.send(v.type, v.data);
        }
      }, 1500);
    }
  }
  forgetKept(prefix) { for (const k of [...this.kept.keys()]) if (!k.startsWith(prefix)) this.kept.delete(k); }
  fx(obj) { this._pub('/x', { ...obj, from: this.me.id, t: Date.now() }, { qos: 0 }); this.onFx({ ...obj, from: this.me.id, self: true }); }
  async sendPrivate(toId, toPub, obj) {
    const mid = rid(12);
    const sealed = await sealTo(toPub, { ...obj, mid, from: this.me.id, t: Date.now() });
    const topic = '/m/' + toId + '/' + mid;
    await this._pub(topic, { s: sealed }, { qos: 1, retain: true });
    const sent = store.get('ak:sent:' + this.code, []); sent.push(this.base + topic); store.set('ak:sent:' + this.code, sent);
    return mid;
  }
  clearTopic(fullTopic) { this.mq && this.mq.publish(fullTopic, new Uint8Array(0), { qos: 1, retain: true }); }
  clearRoom() {
    this.ended = true;
    const b = this.base;
    for (const t of ['/s', '/h']) this.clearTopic(b + t);
  }
  wake() { this._hold(); this.mq && this.mq.probe(); this._presence(true); }
  close() { clearInterval(this._timer); this.mq && this.mq.close(); this.engine && this.engine.stop(); }
}
