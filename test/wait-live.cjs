// Canlı adreslerin bu commit'in dosyalarını sunmasını bekler; uyan ilk adresi LIVE_URL olarak dışa aktarır.
const fs = require('fs');
const urls = [
  ['pages', 'https://yilmez3535-ship-it.github.io/Yeni-proje/'],
  ['githack', 'https://raw.githack.com/yilmez3535-ship-it/Yeni-proje/main/index.html'],
];
const files = ['index.html', 'js/app.js', 'js/engine.js', 'js/net.js'];
const local = Object.fromEntries(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const status = {};
  const end = Date.now() + 10 * 60 * 1000;
  let chosen = null;
  while (Date.now() < end && !chosen) {
    for (const [name, u] of urls) {
      if (name === 'githack' && Date.now() < end - 4 * 60 * 1000) continue; // önce Pages'i bekle
      const st = { url: u, files: {} };
      try {
        let all = true;
        for (const f of files) {
          const fu = f === 'index.html' ? u : new URL(f, u).href;
          const r = await fetch(fu + (fu.includes('?') ? '&' : '?') + 'v=' + Date.now(), { cache: 'no-store' });
          const t = await r.text();
          const same = r.status === 200 && t === local[f];
          st.files[f] = { http: r.status, type: r.headers.get('content-type'), same };
          if (!same) all = false;
        }
        st.ok = all;
        if (all && !chosen) chosen = u;
      } catch (e) { st.error = String(e.message || e); }
      status[name] = st;
    }
    console.log(new Date().toISOString(), JSON.stringify(status));
    if (!chosen) await sleep(15000);
  }
  fs.mkdirSync('sonuc', { recursive: true });
  fs.writeFileSync('sonuc/adresler.json', JSON.stringify({ chosen, status }, null, 1));
  if (!chosen) process.exit(1);
  fs.appendFileSync(process.env.GITHUB_ENV, 'LIVE_URL=' + chosen + '\n');
})();
