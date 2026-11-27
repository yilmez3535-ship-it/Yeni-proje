// Canlı adreslerin yayına girmesini bekler; çalışan ilk adresi LIVE_URL olarak dışa aktarır.
const fs = require('fs');
const urls = [
  ['pages', 'https://yilmez3535-ship-it.github.io/Yeni-proje/'],
  ['githack', 'https://raw.githack.com/yilmez3535-ship-it/Yeni-proje/main/index.html'],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const status = {};
  const end = Date.now() + 8 * 60 * 1000;
  let chosen = null;
  while (Date.now() < end && !chosen) {
    for (const [name, u] of urls) {
      try {
        const r = await fetch(u, { cache: 'no-store' });
        const t = await r.text();
        const okHtml = r.status === 200 && t.includes('ARAMIZDA KALSIN');
        let okJs = false;
        if (okHtml) { const j = await fetch(new URL('js/app.js', u)); okJs = j.status === 200 && /javascript/.test(j.headers.get('content-type') || ''); }
        status[name] = { url: u, http: r.status, html: okHtml, js: okJs };
        if (okHtml && okJs && !chosen) chosen = u;
      } catch (e) { status[name] = { url: u, error: String(e.message || e) }; }
    }
    if (!chosen) await sleep(15000);
  }
  fs.mkdirSync('sonuc', { recursive: true });
  fs.writeFileSync('sonuc/adresler.json', JSON.stringify({ chosen, status }, null, 1));
  console.log(JSON.stringify({ chosen, status }, null, 1));
  if (!chosen) process.exit(1);
  fs.appendFileSync(process.env.GITHUB_ENV, 'LIVE_URL=' + chosen + '\n');
})();
