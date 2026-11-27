// 5 telefon + 1 TV ile uçtan uca oyun simülasyonu.
// Çalıştırma: node test/server.mjs . 8787 &  ve  node test/e2e.cjs
const { chromium } = require(process.env.PW || '/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const LIVE = process.env.LIVE_URL || '';
const BASE = LIVE || 'http://localhost:8787/index.html';
const SPEED = process.env.NORMAL ? '' : 'fast=1&';
const Q = LIVE ? SPEED + 'nosw=1' : 'broker=ws://localhost:8787/mqtt&' + SPEED + 'nosw=1';
const NAMES = ['Ayşe', 'Burak', 'Can', 'Deniz', 'Ece'];
const SHOTS = process.env.SHOTS || '/tmp/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, detail = '') => { results.push({ name, ok: !!cond, detail }); log((cond ? 'PASS' : 'FAIL') + ' · ' + name + (detail ? ' · ' + detail : '')); };
async function waitFor(fn, ms, label) { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch {} await sleep(250); } throw new Error('timeout: ' + label); }
const rnd = (a) => a[Math.floor(Math.random() * a.length)];

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const mk = async (o) => { const c = await browser.newContext(o); await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort()); return c; };
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true, deviceScaleFactor: 2 };
  const consoleLog = [];
  global.__dump = async () => { try { fs.writeFileSync(SHOTS + '/konsol.log', consoleLog.join('\n')); } catch {} };
  const watch = (p, n) => {
    p.on('pageerror', (e) => { errors.push(n + ': ' + e.message); consoleLog.push(n + ' PAGEERROR ' + e.message); });
    p.on('console', (m) => { consoleLog.push(n + ' ' + m.type() + ' ' + m.text()); if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) errors.push(n + ' console: ' + m.text()); });
    p.on('requestfailed', (r) => consoleLog.push(n + ' REQFAIL ' + r.url() + ' ' + (r.failure() || {}).errorText));
  };
  const P = [];
  // ---- giriş ve oda kurma ----
  const c0 = await mk(phone); const p0 = await c0.newPage(); watch(p0, NAMES[0]);
  await p0.goto(BASE + '?' + Q);
  await p0.click('[data-t=create]'); await p0.fill('[data-t=name]', NAMES[0]); await p0.click('[data-t=go]');
  await p0.waitForSelector('[data-t=roomcode]', { timeout: 15000 });
  const code = (await p0.textContent('[data-t=roomcode]')).trim();
  ok('Oda kuruldu ve kod üretildi', /^[A-Z0-9]{5}$/.test(code), code);
  P.push({ p: p0, name: NAMES[0], c: c0 });
  for (let i = 1; i < 5; i++) {
    const c = await mk(phone); const p = await c.newPage(); watch(p, NAMES[i]);
    await p.goto(BASE + '?r=' + code + '&' + Q); // QR bağlantısıyla gelen oyuncu
    await p.fill('[data-t=name]', NAMES[i]); await p.click('[data-t=go]');
    P.push({ p, name: NAMES[i], c });
  }
  const ctv = await mk({ viewport: { width: 1920, height: 1080 } });
  let tv = await ctv.newPage(); watch(tv, 'TV');
  await tv.goto(BASE + '?tv=' + code + '&' + Q);
  await waitFor(async () => (await p0.evaluate(() => Object.keys(__ak.S.players).length)) === 5, 25000, 'herkes katıldı');
  ok('5 oyuncu QR bağlantısıyla, üyeliksiz katıldı', true);
  const ids = {};
  for (const x of P) { x.id = await x.p.evaluate(() => __ak.me.id); ids[x.name] = x.id; }
  await p0.screenshot({ path: SHOTS + '/01-lobby-mod.png', fullPage: true });
  await tv.screenshot({ path: SHOTS + '/01-lobby-tv.png' });
  ok('Başlat düğmesi herkes hazır olmadan pasif', await p0.$eval('[data-t=start]', (b) => b.disabled));
  for (let i = 1; i < 5; i++) await P[i].p.click('[data-t=ready]');
  await waitFor(async () => p0.evaluate(() => Object.values(__ak.S.players).filter((p) => p.ready).length === 4), 15000, 'hazır');
  // ayarlar
  await p0.click('.set-details summary');
  for (const s of ['set-dur-30', 'set-sure-30', 'set-korku-3', 'set-tartisma-1', 'set-bonus-true', 'set-mizah-3']) await p0.click('[data-t=' + s + ']');
  await waitFor(async () => p0.evaluate(() => __ak.S.settings.dur === 30 && __ak.S.settings.korku === 3 && __ak.S.settings.mizah === 3), 8000, 'ayarlar');
  ok('Moderatör ayarları tüm cihazlara yayıldı', await P[3].p.evaluate(() => __ak.S.settings.dur === 30 && __ak.S.settings.sure === 30));
  // TV yöneticiliği devralmalı (öncelik)
  await waitFor(async () => tv.evaluate(() => __ak.room.isHost), 25000, 'TV yönetici');
  ok('Oyun motoru TV ekranına devredildi', true);
  await waitFor(async () => p0.evaluate(() => !__ak.S.round && !!__ak.room.host && __ak.room.host.id.startsWith('tv')), 10000, 'host bilgisi');
  await sleep(800);
  await p0.click('[data-t=start]');
  await waitFor(async () => p0.evaluate(() => __ak.S.phase === 'game'), 10000, 'başladı');
  ok('Oyun başlatıldı', true);

  // ---- bot döngüsü ----
  const typed = {}; // rid -> {name:text}
  const shot = new Set();
  const flags = {};
  const seenKinds = new Set();
  let secrecyChecks = 0, secrecyFails = 0;
  const PUZ = { saat: 'saat', kapilar: 'kiler', piyano: 'ayna', bodrum: '13' };
  const tvState = async () => { try { return await tv.evaluate(() => __ak.S && { k: __ak.S.round && __ak.S.round.k, ph: __ak.S.round && __ak.S.round.phase }); } catch { return null; } };

  async function step(x, i) {
    const pg = x.p;
    const st = await pg.evaluate(() => {
      const S = __ak.S; if (!S || !S.round) return S ? { phase: S.phase } : null; const r = S.round;
      return { phase: S.phase, k: r.k, ph: r.phase, rid: r.id, step: r.step, me: __ak.me.id, def: r.def, f: r.f, node: S.story && S.story.node, sub: !!__ak.sub[r.id + ':' + r.step] || r.answered.includes(__ak.me.id), ready: !!__ak.ready[r.id + ':' + r.step], paused: !!S.paused, roles: !!(r.q && r.q.roles), sec: r.sec };
    }).catch(() => null);
    if (!st || st.phase !== 'game' || st.paused) return st;
    const key = st.k + '-' + st.ph;
    seenKinds.add(key);
    if (i === 1 && !shot.has(key)) { shot.add(key); await sleep(st.ph === 'reveal' ? 2500 : 600); await pg.screenshot({ path: SHOTS + '/p-' + key + '.png', fullPage: true }).catch(() => {}); }
    const click = async (sel) => { const el = await pg.$(sel); if (el && await el.isEnabled().catch(() => false)) { await el.click().catch(() => {}); return true; } return false; };
    const clickRandomIn = async (scope) => { const els = await pg.$$(scope + ' .pick'); if (els.length) await rnd(els).click().catch(() => {}); };
    if (Math.random() < 0.15) await click('.react-bar .react:nth-child(' + (1 + Math.floor(Math.random() * 6)) + ')');
    if (st.sub && !['puzzle', 'write'].includes(st.ph)) { if (await pg.$('[data-t=next]')) await click('[data-t=next]'); return st; }
    switch (st.ph) {
      case 'answer':
        if (await pg.$('[data-t=answer]')) {
          if (Math.random() < 0.12 && i !== 0) { await click('[data-t=pass]'); break; }
          const text = st.k + ' cevabı ' + x.name + ' ' + st.rid + ' #' + Math.floor(Math.random() * 1e6);
          (typed[st.rid] = typed[st.rid] || {})[x.name] = text;
          await pg.fill('[data-t=answer]', text); await click('[data-t=send]');
        } else if (await pg.$('[data-t=opt-0]')) { await click('[data-t=opt-' + Math.floor(Math.random() * 4) + ']'); await click('[data-t=send]'); }
        break;
      case 'guess': {
        const cards = await pg.$$('.acard:not(.own)');
        for (const c of cards) { const picks = await c.$$('.pick'); if (picks.length) await rnd(picks).click().catch(() => {}); }
        const stars = await pg.$$('.acard:not(.own) .star'); if (stars.length) await rnd(stars).click().catch(() => {});
        await click('[data-t=send]');
        break;
      }
      case 'vote':
        if (st.k === 'cogunluk' || st.k === 'simsek') {
          await click('[data-t=me-' + rnd(['a', 'b']) + ']'); await click('[data-t=maj-' + rnd(['a', 'b']) + ']'); await click('[data-t=send]');
        } else if (st.roles) { const rows = await pg.$$('.role-row'); for (const r of rows) { const ps = await r.$$('.pick'); if (ps.length) await rnd(ps).click().catch(() => {}); } await click('[data-t=send]'); }
        else { await clickRandomIn('.act'); await click('[data-t=send]'); }
        break;
      case 'jury': await click('[data-t=jury-' + rnd(['beraat', 'sevimli', 'suclu']) + ']'); break;
      case 'defense': if (st.def === st.me && Math.random() < 0.3) await click('[data-t=send]'); break;
      case 'node': await click('[data-t=choice-' + Math.floor(Math.random() * 2) + ']'); break;
      case 'puzzle': {
        if (!(await pg.$('[data-t=puzzle]'))) break;
        const solver = ['saat', 'kapilar', 'bodrum'].includes(st.node) ? (st.node.length % 5) : -1;
        if (i === solver) {
          flags['try-' + st.rid + st.step] = (flags['try-' + st.rid + st.step] || 0) + 1;
          const n = flags['try-' + st.rid + st.step];
          await pg.fill('[data-t=puzzle]', n < 3 ? 'yanlış tahmin' : PUZ[st.node]); await click('[data-t=try]');
        } else if (Math.random() < 0.1) { await pg.fill('[data-t=puzzle]', 'bilmiyorum'); await click('[data-t=try]'); }
        break;
      }
      case 'write': {
        const fk = 'msg-' + st.rid + '-' + x.name;
        if (!flags[fk]) {
          flags[fk] = 1;
          const to = P[(i + 1) % 5];
          await pg.click('.picker [data-pid="' + to.id + '"]').catch(() => {});
          await pg.fill('[data-t=msgtext]', 'not-' + x.name + '-icin-' + to.name);
          await click('[data-t=msgsend]');
          await sleep(300);
        } else if (!st.sub) await click('[data-t=send]');
        break;
      }
      default:
        if (st.ph === 'reveal' && st.k === 'icimde' && !flags.claim && await pg.$('[data-t=claim]')) { flags.claim = { name: x.name, id: x.id, rid: st.rid }; await click('[data-t=claim]'); await sleep(1500); break; }
        if (await pg.$('[data-t=next]')) { if (Math.random() < 0.7) await click('[data-t=next]'); }
    }
    return st;
  }

  let done = false; let it = 0; let lastKey = '';
  const deadline = Date.now() + (process.env.NORMAL ? 25 : 12) * 60 * 1000;
  while (!done && Date.now() < deadline) {
    it++;
    const sts = await Promise.all(P.map((x, i) => step(x, i)));
    const s0 = sts.find((s) => s && s.k) || sts[0] || {};
    const key = s0.k + '-' + s0.ph;
    if (key !== lastKey) { lastKey = key; log('→', key, s0.node || s0.sec || ''); }
    // TV ekran görüntüsü
    const ts = await tvState();
    if (ts && ts.k && !shot.has('tv-' + ts.k + '-' + ts.ph)) { shot.add('tv-' + ts.k + '-' + ts.ph); await sleep(ts.ph === 'reveal' ? 2000 : 400); await tv.screenshot({ path: SHOTS + '/tv-' + ts.k + '-' + ts.ph + '.png' }).catch(() => {}); }

    // ---- GİZLİLİK: cevap aşamasında hiçbir başka cihaz (TV dahil) cevap metnini görmemeli ----
    if (s0.ph === 'answer' && typed[s0.rid]) {
      for (const [author, text] of Object.entries(typed[s0.rid])) {
        for (const y of P.concat([{ p: tv, name: 'TV' }])) {
          if (y.name === author) continue;
          const leak = await y.p.evaluate(([t, rid]) => { const r = __ak.S.round; return r && r.id === rid && r.phase === 'answer' && JSON.stringify(__ak.S).includes(t); }, [text, s0.rid]).catch(() => false);
          secrecyChecks++; if (leak) { secrecyFails++; log('SIZINTI', author, '->', y.name); }
        }
      }
      // sunucudaki kalıcı durum mesajı şifreli mi?
      if (!flags.brokerCheck && !LIVE) {
        flags.brokerCheck = 1;
        const stats = await (await fetch('http://localhost:8787/__stats')).json();
        let plain = false;
        for (const t of stats.topics) { const b64 = await (await fetch('http://localhost:8787/__retained?t=' + encodeURIComponent(t))).text(); const raw = Buffer.from(b64, 'base64').toString('latin1'); if (NAMES.some((n) => raw.includes(Buffer.from(n).toString('latin1'))) || raw.includes('players')) plain = true; }
        ok('Sunucudaki kayıtlar şifreli (isim/cevap düz metin değil)', !plain, stats.topics.length + ' kalıcı konu');
        ok('Sunucu konu adları oda kodunu açık etmiyor', !stats.topics.some((t) => t.includes(code)));
      }
    }
    if (s0.k === 'itiraf' && s0.ph === 'guess' && !flags.guessCheck) {
      flags.guessCheck = 1;
      const leak = await P[2].p.evaluate(() => { const r = __ak.S.round; return r.phase !== 'guess' ? null : JSON.stringify({ res: r.result || null, items: r.items }); });
      ok('Tahmin aşamasında cevaplar anonim (yazar bilgisi yok)', leak === null || (!leak.includes('author') && leak.includes('"res":null')), String(leak).slice(0, 200));
    }
    // ---- yeniden bağlanma: soket kopar ----
    if (s0.k === 'mahkeme' && !flags.ws) {
      flags.ws = 1;
      await P[3].p.evaluate(() => __ak.room.mq.ws.close());
      await waitFor(async () => P[3].p.evaluate(() => __ak.room.mq.connected), 15000, 'yeniden bağlan').then(() => ok('İnternet kesintisi sonrası otomatik yeniden bağlandı', true), () => ok('İnternet kesintisi sonrası otomatik yeniden bağlandı', false));
    }
    // ---- ekran kapanıp açılınca kaldığı yerden devam ----
    if (s0.k === 'ortalik' && !flags.reload) {
      flags.reload = 1;
      const before = P[2].id;
      await P[2].p.reload();
      await waitFor(async () => P[2].p.evaluate(() => __ak.view === 'room' && __ak.S && __ak.S.phase === 'game'), 20000, 'yenileme').catch(() => {});
      const after = await P[2].p.evaluate(() => __ak.me && __ak.me.id).catch(() => null);
      ok('Sayfa yenilenince aynı kimlikle kaldığı yerden devam etti', before === after, before + ' / ' + after);
    }
    // ---- moderatör: duraklat / devam ----
    if (s0.k === 'tanir' && !flags.pause && s0.ph === 'answer') {
      flags.pause = 1;
      await p0.click('[data-t=fab]'); await p0.click('[data-t=pause]');
      const paused = await waitFor(async () => P[4].p.evaluate(() => !!__ak.S.paused && !document.querySelector('#paused').hidden), 8000, 'duraklat').catch(() => false);
      ok('Duraklat tüm telefonlarda göründü', paused);
      await sleep(1500);
      await p0.click('#paused .btn');
      const resumed = await waitFor(async () => P[4].p.evaluate(() => !__ak.S.paused), 8000, 'devam').catch(() => false);
      ok('Devam et çalıştı', resumed);
    }
    // ---- moderatör: turu geç ----
    if (s0.k === 'cogunluk' && s0.ph === 'vote' && !flags.skip && it > 3) {
      flags.skip = 1;
      const rid = s0.rid;
      await p0.click('[data-t=fab]'); await p0.click('[data-t=skip-round]');
      const moved = await waitFor(async () => P[2].p.evaluate((r) => __ak.S.round.id !== r, rid), 8000, 'tur geç').catch(() => false);
      ok('Moderatör "Bu turu geç" çalıştı', moved);
    }
    if (flags.claim && !flags.claimChecked) {
      const c = await P[0].p.evaluate((cl) => { const r = __ak.S.round; return r && r.id === cl.rid && r.result && r.result.items ? r.result.items.some((it) => it.author === cl.id && it.claimed) : null; }, flags.claim).catch(() => null);
      if (c !== null) { flags.claimChecked = 1; ok('Oyuncu anonim cevabını gönüllü sahiplendi (herkes gördü)', c, flags.claim.name); }
    }
    // ---- yönetici (TV) kapanırsa oyun sürmeli ----
    if (s0.k === 'tanir' && flags.pause && !flags.failover && it > 5) {
      flags.failover = 1;
      const before = await p0.evaluate(() => __ak.S.seq);
      await tv.close();
      log('TV kapatıldı; yönetici devri bekleniyor');
      const took = await waitFor(async () => P.some((x) => 0) || (await Promise.all(P.map((x) => x.p.evaluate(() => __ak.room.isHost).catch(() => false)))).some(Boolean), 30000, 'devir').catch(() => false);
      const who = (await Promise.all(P.map((x) => x.p.evaluate(() => __ak.room.isHost).catch(() => false)))).findIndex(Boolean);
      ok('TV kapanınca oyun motorunu moderatör telefonu devraldı', took && who === 0, 'yeni yönetici: ' + (who >= 0 ? NAMES[who] : 'yok'));
      await waitFor(async () => (await p0.evaluate(() => __ak.S.seq)) > before, 10000, 'devam').catch(() => {});
      ok('Devirden sonra oyun durumu ilerlemeye devam etti', (await p0.evaluate(() => __ak.S.seq)) > before);
    }
    if (s0.k === 'hikaye' && flags.failover && !flags.tvback) {
      flags.tvback = 1;
      tv = await ctv.newPage(); watch(tv, 'TV2');
      await tv.goto(BASE + '?tv=' + code + '&' + Q);
      const back = await waitFor(async () => tv.evaluate(() => __ak.room && __ak.room.isHost), 30000, 'TV geri').catch(() => false);
      ok('TV yeniden açılınca kaldığı yerden bağlandı ve yönetimi geri aldı', back);
    }
    const all = await Promise.all(P.map((x) => x.p.evaluate(() => __ak.S && __ak.S.round && __ak.S.round.k === 'odul').catch(() => false)));
    if (all.every(Boolean)) done = true;
    await sleep(350);
  }
  ok('Oyun finale (Gecenin Ödülleri) ulaştı', done, ((Date.now() - t0) / 1000).toFixed(0) + ' sn');
  ok('Gizlilik kontrolleri', secrecyChecks > 0 && secrecyFails === 0, secrecyChecks + ' kontrol, ' + secrecyFails + ' sızıntı');
  log('Görülen aşamalar:', [...seenKinds].sort().join(', '));
  for (const need of ['cogunluk-vote', 'cogunluk-reveal', 'itiraf-answer', 'itiraf-guess', 'itiraf-reveal', 'mahkeme-vote', 'mahkeme-accused', 'mahkeme-defense', 'mahkeme-jury', 'mahkeme-verdict', 'ortalik-vote', 'ortalik-reveal', 'tanir-answer', 'tanir-reveal', 'hikaye-node', 'hikaye-chosen', 'hikaye-ending', 'icimde-answer', 'icimde-reveal', 'mesaj-write', 'mesaj-done', 'odul-awards']) ok('Aşama oynandı: ' + need, seenKinds.has(need));

  // ---- final kontrolleri ----
  await sleep(2500);
  const finals = await Promise.all(P.map((x) => x.p.evaluate(() => ({ seq: __ak.S.seq, scores: __ak.S.scores, awards: __ak.S.awards, inbox: __ak.inbox.map((m) => m.text), card: !!document.querySelector('.award-card') }))));
  ok('Tüm telefonlar aynı puan tablosunu görüyor', finals.every((f) => JSON.stringify(f.scores) === JSON.stringify(finals[0].scores)), JSON.stringify(Object.fromEntries(Object.entries(finals[0].scores).map(([k, v]) => [NAMES[P.findIndex((x) => x.id === k)], v]))));
  const titles = Object.values(finals[0].awards.by).map((a) => a.title);
  ok('Her oyuncuya farklı, olumlu bir ödül', titles.length === 5 && new Set(titles).size === 5, titles.join(' | '));
  ok('Her telefonda kişisel ödül kartı görünüyor', finals.every((f) => f.card));
  // puan hesabı: sıralama puanlarla tutarlı
  const rk = finals[0].awards.rank; const sc = finals[0].scores;
  ok('Sıralama puanlarla tutarlı', rk.every((id, i) => i === 0 || sc[rk[i - 1]] >= sc[id]));
  // özel mesajlar yalnızca alıcıda
  let msgOk = true, msgCount = 0;
  for (let i = 0; i < 5; i++) {
    const to = P[(i + 1) % 5];
    const txt = 'not-' + NAMES[i] + '-icin-' + to.name;
    for (let j = 0; j < 5; j++) {
      const has = finals[j].inbox.includes(txt);
      if (j === (i + 1) % 5) { if (has) msgCount++; else msgOk = false; } else if (has) msgOk = false;
    }
    const tvLeak = await tv.evaluate((t) => JSON.stringify(__ak.S).includes(t) || JSON.stringify(__ak.inbox).includes(t), txt).catch(() => false);
    if (tvLeak) msgOk = false;
  }
  ok('Özel mesajlar yalnızca alıcısına ulaştı', msgOk && msgCount === 5, msgCount + '/5 teslim');
  const ov = await P[1].p.evaluate(() => { const W = document.documentElement.clientWidth; const out = []; for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.right > W + 1 && getComputedStyle(el).position !== 'fixed') out.push(el.tagName + '.' + el.className + ' ' + Math.round(r.right)); } return { W, sw: document.documentElement.scrollWidth, out: out.slice(0, 8) }; });
  ok('Ödül ekranında yatay taşma yok', ov.sw <= ov.W + 1, JSON.stringify(ov));
  await P[1].p.screenshot({ path: SHOTS + '/p-odul-final.png', fullPage: true });
  await tv.screenshot({ path: SHOTS + '/tv-odul-final.png' }).catch(() => {});
  // hatıra kartı indirme
  const [dl] = await Promise.all([P[1].p.waitForEvent('download', { timeout: 10000 }), P[1].p.click('[data-t=dl-card]')]);
  const fp = SHOTS + '/kart.png'; await dl.saveAs(fp);
  ok('Hatıra kartı indirildi', fs.statSync(fp).size > 20000, (fs.statSync(fp).size / 1024).toFixed(0) + ' KB');
  const [dl2] = await Promise.all([P[2].p.waitForEvent('download', { timeout: 10000 }), P[2].p.click('[data-t=dl-group]')]);
  const fp2 = SHOTS + '/grup.png'; await dl2.saveAs(fp2);
  ok('Grup hatıra kartı indirildi', fs.statSync(fp2).size > 20000);
  // gelen kutusu
  await P[1].p.click('[data-t=inbox]'); await sleep(500);
  await P[1].p.screenshot({ path: SHOTS + '/p-inbox.png' });
  const hb = await P[1].p.$('[data-t=heart]'); if (hb) { await hb.click({ timeout: 5000 }).catch(async (e) => { ok('Kalp düğmesi tıklanabilir', false, e.message.split('\n')[0]); }); }
  await P[1].p.click('[data-t=sheet-close]');
  // odayı kapat ve sil
  await p0.click('[data-t=close-room]'); await p0.click('[data-t=confirm-close]');
  const closed = await waitFor(async () => (await Promise.all(P.map((x) => x.p.evaluate(() => __ak.view)))).every((v) => v === 'closed'), 15000, 'kapandı').catch(() => false);
  ok('Oda kapatıldı; herkes kapanış ekranında', closed);
  await sleep(3500);
  if (!LIVE) {
    const st2 = await (await fetch('http://localhost:8787/__stats')).json();
    ok('Sunucudaki oda kayıtları (durum + özel mesajlar) silindi', st2.topics.length === 0, st2.topics.length + ' konu kaldı');
  } else {
    // canlıda: aynı kodla yeni bir cihaz odayı bulamamalı
    const cz = await mk(phone); const pz = await cz.newPage();
    await pz.goto(BASE + '?tv=' + code + '&' + Q);
    const gone = await waitFor(async () => pz.evaluate(() => __ak.view === 'error' || __ak.view === 'closed'), 40000, 'silindi').catch(() => false);
    ok('Kapatılan oda sunucuda bulunamıyor (veriler silindi)', gone);
  }
  const local = await P[3].p.evaluate((c) => Object.keys(localStorage).filter((k) => k.includes(c)), code);
  ok('Telefondaki oda verileri silindi', local.length === 0, local.join(','));
  ok('Hiçbir sayfada JavaScript hatası yok', errors.length === 0, errors.slice(0, 5).join(' || '));
  const failed = results.filter((r) => !r.ok);
  log('SONUÇ: ' + (results.length - failed.length) + '/' + results.length + ' başarılı');
  fs.writeFileSync(SHOTS + '/results.json', JSON.stringify({ results, errors }, null, 1));
  await global.__dump();
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch(async (e) => { console.error('TEST HATASI', e); if (global.__dump) await global.__dump(); console.error(fs.existsSync(SHOTS + '/konsol.log') ? fs.readFileSync(SHOTS + '/konsol.log', 'utf8').slice(-4000) : ''); process.exit(2); });
