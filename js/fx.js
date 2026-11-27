// Ses efektleri (WebAudio ile üretilir, dosya yok), konfeti, uçan tepkiler ve hatıra kartları.
let ctx = null;
let localOn = true;
let globalOn = true;
let drone = null;

function ac() {
  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; } }
  return ctx;
}
function tone(freq, dur, { type = 'sine', vol = 0.18, at = 0, glide = 0, attack = 0.005 } = {}) {
  const c = ac(); if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(30, glide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
}
function noise(dur, { vol = 0.15, at = 0, freq = 1200, q = 0.8, sweep = 0 } = {}) {
  const c = ac(); if (!c) return;
  const t = c.currentTime + at;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate); const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(); s.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(c.destination); s.start(t); s.stop(t + dur + 0.05);
}

const SOUNDS = {
  tick: () => tone(1046, 0.05, { vol: 0.08 }),
  tock: () => { tone(740, 0.09, { type: 'square', vol: 0.07 }); },
  whoosh: () => noise(0.45, { vol: 0.2, freq: 400, sweep: 3200, q: 1.2 }),
  submit: () => { tone(660, 0.08, { type: 'triangle' }); tone(990, 0.12, { type: 'triangle', at: 0.07 }); },
  reveal: () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.28, { type: 'triangle', vol: 0.16, at: i * 0.09 })); },
  drum: () => { for (let i = 0; i < 26; i++) noise(0.06, { vol: 0.05 + i * 0.006, at: i * 0.085, freq: 180, q: 0.6 }); tone(70, 0.6, { type: 'sine', vol: 0.4, at: 2.3, glide: 40 }); },
  gavel: () => { tone(140, 0.25, { type: 'sine', vol: 0.45, glide: 60 }); noise(0.08, { vol: 0.3, freq: 2500 }); },
  pop: () => tone(1300, 0.06, { type: 'sine', vol: 0.06, glide: 1800 }),
  heart: () => { tone(1046, 0.6, { vol: 0.1 }); tone(1318, 0.6, { vol: 0.08, at: 0.12 }); tone(1568, 0.8, { vol: 0.07, at: 0.24 }); },
  fanfare: () => { [[392, 0], [523, 0.15], [659, 0.3], [784, 0.45], [1046, 0.62]].forEach(([f, t]) => { tone(f, 0.5, { type: 'sawtooth', vol: 0.07, at: t }); tone(f / 2, 0.5, { type: 'triangle', vol: 0.08, at: t }); }); },
  buzz: () => tone(150, 0.25, { type: 'sawtooth', vol: 0.1 }),
  success: () => { [660, 880, 1320].forEach((f, i) => tone(f, 0.22, { type: 'triangle', vol: 0.14, at: i * 0.1 })); },
  creak: () => { tone(90, 1.4, { type: 'sawtooth', vol: 0.05, glide: 55 }); noise(1.2, { vol: 0.04, freq: 300, sweep: 120 }); },
  chime: () => { tone(880, 1.1, { vol: 0.08 }); tone(1174, 1.2, { vol: 0.06, at: 0.2 }); },
};

export const sfx = {
  unlock() { const c = ac(); if (c && c.state === 'suspended') c.resume(); },
  setLocal(v) { localOn = v; if (!v) this.drone(false); },
  setGlobal(v) { globalOn = v; if (!v) this.drone(false); },
  get on() { return localOn && globalOn; },
  play(n) { if (!localOn || !globalOn || !SOUNDS[n]) return; try { SOUNDS[n](); } catch {} },
  drone(on, level = 2) {
    const c = ac();
    if (!on || !localOn || !globalOn || !c) { if (drone) { const d = drone; drone = null; try { d.g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 1.5); setTimeout(() => d.nodes.forEach((n) => { try { n.stop(); } catch {} }), 1700); } catch {} } return; }
    if (drone) return;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.03 * level, c.currentTime + 3);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
    const nodes = [];
    for (const f of [55, 58.3, 82.4]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(); nodes.push(o); }
    const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.08; lg.gain.value = 160; lfo.connect(lg).connect(lp.frequency); lfo.start(); nodes.push(lfo);
    lp.connect(g).connect(c.destination);
    drone = { g, nodes };
  },
};

export function vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch {} }

// ---------- konfeti ----------
export function confetti(n = 120) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = document.createElement('canvas');
  cv.className = 'confetti';
  document.body.appendChild(cv);
  const W = (cv.width = innerWidth * devicePixelRatio), H = (cv.height = innerHeight * devicePixelRatio);
  const g = cv.getContext('2d');
  const cols = ['#ff3d9a', '#9b5cff', '#3df2ff', '#ffd23d', '#ffffff', '#ff4d6d'];
  const P = Array.from({ length: n }, () => ({ x: Math.random() * W, y: -Math.random() * H * 0.5, vx: (Math.random() - 0.5) * 6, vy: 4 + Math.random() * 7, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3, s: (6 + Math.random() * 10) * devicePixelRatio, c: cols[Math.floor(Math.random() * cols.length)] }));
  const t0 = performance.now();
  const step = (t) => {
    g.clearRect(0, 0, W, H);
    for (const p of P) { p.x += p.vx; p.y += p.vy; p.vy += 0.08; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore(); }
    if (t - t0 < 3800) requestAnimationFrame(step); else cv.remove();
  };
  requestAnimationFrame(step);
}

// ---------- uçan tepkiler ----------
export function floatEmoji(e, big = false) {
  const layer = document.getElementById('floaters');
  if (!layer) return;
  if (layer.childElementCount > 40) return;
  const s = document.createElement('span');
  s.className = 'floater' + (big ? ' big' : '');
  s.textContent = e;
  s.style.left = 8 + Math.random() * 84 + '%';
  s.style.setProperty('--drift', (Math.random() * 80 - 40).toFixed(0) + 'px');
  s.style.animationDuration = (2.4 + Math.random() * 1.4).toFixed(2) + 's';
  layer.appendChild(s);
  setTimeout(() => s.remove(), 4200);
}

// ---------- hatıra kartları ----------
function wrap(g, text, x, y, maxW, lh, maxLines = 4) {
  const words = String(text).split(/\s+/); let line = ''; let n = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + ' ' + words[i] : words[i];
    if (g.measureText(test).width > maxW && line) {
      g.fillText(line, x, y); y += lh; line = words[i]; n++;
      if (n >= maxLines - 1) { const rest = words.slice(i).join(' '); let t = rest; while (g.measureText(t + '…').width > maxW && t.length) t = t.slice(0, -1); g.fillText(t + (t.length < rest.length ? '…' : ''), x, y); return y + lh; }
    } else line = test;
  }
  if (line) { g.fillText(line, x, y); y += lh; }
  return y;
}
function bg(g, W, H, accent) {
  g.fillStyle = '#07040c'; g.fillRect(0, 0, W, H);
  let r = g.createRadialGradient(W * 0.2, H * 0.1, 0, W * 0.2, H * 0.1, W * 0.9); r.addColorStop(0, 'rgba(155,92,255,.55)'); r.addColorStop(1, 'rgba(155,92,255,0)'); g.fillStyle = r; g.fillRect(0, 0, W, H);
  r = g.createRadialGradient(W * 0.9, H * 0.95, 0, W * 0.9, H * 0.95, W * 0.9); r.addColorStop(0, 'rgba(140,10,50,.7)'); r.addColorStop(1, 'rgba(140,10,50,0)'); g.fillStyle = r; g.fillRect(0, 0, W, H);
  g.strokeStyle = accent; g.lineWidth = 6; g.shadowColor = accent; g.shadowBlur = 30;
  rr(g, 40, 40, W - 80, H - 80, 48); g.stroke(); g.shadowBlur = 0;
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
const FONT = (w, s) => `${w} ${s}px Unbounded, Manrope, system-ui, sans-serif`;
const BODY = (w, s) => `${w} ${s}px Manrope, system-ui, sans-serif`;
const today = () => new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

export function playerCard(p, aw, code) {
  const W = 1080, H = 1350;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  bg(g, W, H, p.col || '#ff3d9a');
  g.textAlign = 'center'; g.fillStyle = '#fff';
  g.font = FONT(800, 44); g.fillText('ARAMIZDA KALSIN', W / 2, 140);
  g.font = BODY(600, 28); g.fillStyle = 'rgba(255,255,255,.65)'; g.fillText(today() + '  ·  Gecenin hatırası', W / 2, 188);
  g.beginPath(); g.arc(W / 2, 400, 150, 0, Math.PI * 2); g.fillStyle = 'rgba(255,255,255,.06)'; g.fill();
  g.lineWidth = 8; g.strokeStyle = p.col || '#9b5cff'; g.shadowColor = p.col || '#9b5cff'; g.shadowBlur = 40; g.stroke(); g.shadowBlur = 0;
  g.fillStyle = '#fff'; g.font = '170px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.textBaseline = 'middle'; g.fillText(p.av || '🙂', W / 2, 410); g.textBaseline = 'alphabetic';
  g.fillStyle = '#fff'; g.font = FONT(800, 76); g.fillText(p.name, W / 2, 650);
  g.font = '96px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.fillText(aw.e, W / 2, 790);
  g.fillStyle = '#ffd23d'; g.font = FONT(800, 58); wrap(g, aw.title, W / 2, 880, W - 200, 68, 2);
  g.fillStyle = 'rgba(255,255,255,.88)'; g.font = BODY(500, 36); let y = wrap(g, aw.line, W / 2, 980, W - 240, 50, 3);
  if (aw.extra && aw.extra.length) { g.font = BODY(700, 32); g.fillStyle = '#3df2ff'; g.fillText(aw.extra.join('   '), W / 2, Math.max(y + 30, 1130)); }
  g.fillStyle = 'rgba(255,255,255,.55)'; g.font = BODY(600, 28);
  g.fillText(aw.score + ' puan  ·  ' + aw.rank + '. sıra  ·  Oda ' + code, W / 2, 1230);
  g.fillText('Cevaplar gizli. Tepkiler gerçek.', W / 2, 1272);
  return cv;
}

export function groupCard(S) {
  const ids = S.awards.rank;
  const W = 1080, rowH = 112, H = Math.max(1350, 420 + ids.length * rowH);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  bg(g, W, H, '#ffd23d');
  g.textAlign = 'center'; g.fillStyle = '#fff';
  g.font = FONT(800, 58); g.fillText('Gecenin Hatırası', W / 2, 160);
  g.font = BODY(600, 30); g.fillStyle = 'rgba(255,255,255,.65)'; g.fillText('ARAMIZDA KALSIN  ·  ' + today(), W / 2, 210);
  let y = 300;
  ids.forEach((id, i) => {
    const p = S.players[id]; const a = S.awards.by[id];
    g.fillStyle = i === 0 ? 'rgba(255,210,61,.14)' : 'rgba(255,255,255,.05)'; rr(g, 90, y, W - 180, rowH - 16, 26); g.fill();
    g.textAlign = 'left'; g.fillStyle = '#fff'; g.font = '54px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; g.textBaseline = 'middle';
    g.fillText(p.av, 120, y + (rowH - 16) / 2 + 2);
    g.fillStyle = '#fff'; g.font = FONT(700, 34); g.fillText(p.name, 200, y + 34);
    g.fillStyle = '#ffd23d'; g.font = BODY(700, 28); g.fillText(a.e + ' ' + a.title, 200, y + 72);
    g.textAlign = 'right'; g.fillStyle = 'rgba(255,255,255,.8)'; g.font = FONT(700, 32); g.fillText((S.scores[id] || 0) + '', W - 120, y + (rowH - 16) / 2);
    g.textBaseline = 'alphabetic';
    y += rowH;
  });
  g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,.55)'; g.font = BODY(600, 28); g.fillText('Cevaplar gizli. Tepkiler gerçek.', W / 2, H - 90);
  return cv;
}

export async function saveCanvas(cv, filename, share = false) {
  const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
  if (!blob) return false;
  if (share) {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Aramızda Kalsın' }); return true; }
    } catch (e) { if (e && e.name === 'AbortError') return true; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}
