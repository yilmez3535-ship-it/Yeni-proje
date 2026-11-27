// Test sunucusu: statik dosyalar + MQTT 3.1.1 over WebSocket broker (bağımlılıksız).
// Kullanım: node test/server.mjs <kök klasör> <port>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(process.argv[2] || '.');
const PORT = +(process.argv[3] || 8787);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const stats = { connects: 0, publishes: 0, retained: () => retained.size };

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__stats') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ connects: stats.connects, publishes: stats.publishes, retained: retained.size, clients: clients.size, topics: [...retained.keys()] })); return; }
  if (u.pathname === '/__retained') { const t = u.searchParams.get('t'); const v = retained.get(t); res.writeHead(200); res.end(v ? Buffer.from(v).toString('base64') : ''); return; }
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(d);
  });
});

const retained = new Map();
const clients = new Set();

function match(filter, topic) {
  const f = filter.split('/'), t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}
const remLen = (n) => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0); return Buffer.from(o); };
const pkt = (h, body) => Buffer.concat([Buffer.from([h]), remLen(body.length), body]);
const mstr = (s) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };

class Client {
  constructor(sock) {
    this.sock = sock; this.wbuf = Buffer.alloc(0); this.mbuf = Buffer.alloc(0); this.subs = new Map(); this.pid = 1; this.alive = true;
    clients.add(this);
    sock.on('data', (d) => this.ws(d));
    sock.on('close', () => this.gone());
    sock.on('error', () => this.gone());
  }
  gone() { this.alive = false; clients.delete(this); }
  ws(d) {
    this.wbuf = Buffer.concat([this.wbuf, d]);
    for (;;) {
      const b = this.wbuf;
      if (b.length < 2) return;
      const op = b[0] & 15; const masked = (b[1] & 128) !== 0; let len = b[1] & 127; let o = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); o = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); o = 10; }
      const mk = masked ? b.subarray(o, o + 4) : null; if (masked) o += 4;
      if (b.length < o + len) return;
      const p = Buffer.from(b.subarray(o, o + len));
      if (mk) for (let i = 0; i < p.length; i++) p[i] ^= mk[i & 3];
      this.wbuf = b.subarray(o + len);
      if (op === 8) { try { this.sock.end(); } catch {} this.gone(); return; }
      if (op === 9) { this.frame(p, 10); continue; }
      if (op === 2 || op === 0 || op === 1) this.mqtt(p);
    }
  }
  frame(p, op = 2) {
    if (!this.alive) return;
    let h;
    if (p.length < 126) h = Buffer.from([0x80 | op, p.length]);
    else if (p.length < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(p.length, 2); }
    else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(p.length), 2); }
    try { this.sock.write(Buffer.concat([h, p])); } catch {}
  }
  mqtt(d) {
    this.mbuf = Buffer.concat([this.mbuf, d]);
    for (;;) {
      const b = this.mbuf;
      if (b.length < 2) return;
      let mul = 1, len = 0, i = 1, byte;
      do { if (i >= b.length) return; byte = b[i++]; len += (byte & 127) * mul; mul *= 128; } while (byte & 128);
      if (i + len > b.length) return;
      this.packet(b[0], b.subarray(i, i + len));
      this.mbuf = b.subarray(i + len);
    }
  }
  packet(h, p) {
    const type = h >> 4;
    if (type === 1) { stats.connects++; this.frame(Buffer.from([0x20, 2, 0, 0])); }
    else if (type === 8) {
      const id = p.readUInt16BE(0); let o = 2; const granted = [];
      while (o < p.length) { const l = p.readUInt16BE(o); const f = p.subarray(o + 2, o + 2 + l).toString(); const q = p[o + 2 + l]; o += 3 + l; this.subs.set(f, q); granted.push(Math.min(q, 1)); }
      this.frame(pkt(0x90, Buffer.concat([Buffer.from([id >> 8, id & 255]), Buffer.from(granted)])));
      for (const [t, v] of retained) for (const [f, q] of this.subs) if (granted.length && match(f, t)) { this.deliver(t, v, Math.min(q, 1), true); break; }
    } else if (type === 3) {
      stats.publishes++;
      const qos = (h >> 1) & 3, ret = h & 1; const tl = p.readUInt16BE(0); const topic = p.subarray(2, 2 + tl).toString(); let o = 2 + tl;
      if (qos > 0) { const id = p.readUInt16BE(o); o += 2; this.frame(pkt(0x40, Buffer.from([id >> 8, id & 255]))); }
      const payload = Buffer.from(p.subarray(o));
      if (ret) { if (payload.length) retained.set(topic, payload); else retained.delete(topic); }
      for (const c of clients) for (const [f, q] of c.subs) if (match(f, topic)) { c.deliver(topic, payload, Math.min(q, qos), false); break; }
    } else if (type === 12) this.frame(Buffer.from([0xd0, 0]));
    else if (type === 14) { try { this.sock.end(); } catch {} this.gone(); }
  }
  deliver(topic, payload, qos, retain) {
    const parts = [mstr(topic)];
    if (qos > 0) { this.pid = (this.pid % 65535) + 1; parts.push(Buffer.from([this.pid >> 8, this.pid & 255])); }
    parts.push(payload);
    this.frame(pkt(0x30 | (qos << 1) | (retain ? 1 : 0), Buffer.concat(parts)));
  }
}

server.on('upgrade', (req, sock) => {
  const key = req.headers['sec-websocket-key'];
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  const wants = (req.headers['sec-websocket-protocol'] || '').split(',').map((s) => s.trim());
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n' + (wants.includes('mqtt') ? 'Sec-WebSocket-Protocol: mqtt\r\n' : '') + '\r\n');
  sock.setNoDelay(true);
  new Client(sock);
});
server.listen(PORT, () => console.log('test server on http://localhost:' + PORT));
