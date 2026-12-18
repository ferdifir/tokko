import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { createStaticServer } from './server-lib.mjs';

const root = process.cwd();
const dist = path.resolve(root, 'dist');
const store = JSON.parse(fs.readFileSync('data/store.json', 'utf8'));
const report = { generatedAt: new Date().toISOString(), checks: [], failures: [], stats: null, timings: {} };

function check(name, cond, detail = '') {
  report.checks.push({ name, ok: !!cond, detail });
  if (!cond) report.failures.push(`${name}${detail ? ': ' + detail : ''}`);
}

// Static artifact checks
const indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
check('dist index.html exists and <5MB', Buffer.byteLength(indexHtml) < 5 * 1024 * 1024, `${Buffer.byteLength(indexHtml)} bytes`);
check('dist has 35 product webp', fs.readdirSync(path.join(dist, 'assets/products')).filter((f) => f.endsWith('.webp')).length === 35);
for (const f of ['store.json', 'catalog.json', 'characters.json', 'scene-seeds.json']) {
  check(`dist data/${f} exists`, fs.existsSync(path.join(dist, 'data', f)));
}
const scriptMatch = indexHtml.match(/src="\.\/(assets\/build\/[^"]+\.js)"/);
check('dist script referenced relatively', !!scriptMatch, scriptMatch?.[1] ?? 'missing');
check('no inline huge base64 product payload in index.html', !indexHtml.includes('data:image/webp;base64'));

const server = await createStaticServer(dist, { prefix: '/scene/' });
const base = server.url;
const timings = report.timings;

try {
  // MIME checks with actual HTTP responses under /scene/
  const mimeChecks = [
    ['index', base, /^text\/html/],
    ['script', base + (scriptMatch?.[1] ?? 'assets/build/missing.js'), /^text\/javascript/],
    ['data', base + 'data/store.json', /^application\/json/],
    ['webp', base + 'assets/products/regular-brownies-keju.webp', /^image\/webp/],
  ];
  for (const [name, url, re] of mimeChecks) {
    const res = await fetch(url);
    const ct = res.headers.get('content-type') ?? '';
    check(`MIME ${name}`, res.ok && re.test(ct), `${res.status} ${ct}`);
  }

  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 432, height: 768 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith('data:') || u.startsWith('blob:') || u.startsWith(base)) return;
    externalRequests.push(u);
  });

  const t0 = Date.now();
  await page.goto(base, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => !!window.__livingStore && document.getElementById('load').style.display === 'none', null, { timeout: 60000 });
  timings.loadMs = Date.now() - t0;
  await page.waitForTimeout(400);

  // Full-bleed portrait canvas + store info DOM exactness
  const layout = await page.evaluate(() => {
    const stage = document.getElementById('stage').getBoundingClientRect();
    const canvas = document.querySelector('#world canvas')?.getBoundingClientRect();
    return {
      stage: { w: stage.width, h: stage.height },
      canvas: canvas ? { w: canvas.width, h: canvas.height } : null,
      inner: { w: window.innerWidth, h: window.innerHeight },
      infoAddr: document.querySelector('#storeInfo .infoAddr')?.textContent,
      infoDesc: document.querySelector('#storeInfo .infoDesc')?.textContent,
      infoTime: document.querySelector('#storeInfo .infoTime')?.textContent,
      infoPhone: document.querySelector('#storeInfo .infoPhone')?.textContent,
    };
  });
  check('canvas fills portrait viewport', layout.canvas && Math.abs(layout.canvas.w - 432) < 1 && Math.abs(layout.canvas.h - 768) < 1 && Math.abs(layout.stage.w - layout.canvas.w) < 1 && Math.abs(layout.stage.h - layout.canvas.h) < 1, JSON.stringify(layout));
  const addrParts = store.storeInfo.address.split(',').map((s) => s.trim());
  check('storeInfo card address exact', layout.infoAddr === addrParts[0] && addrParts.slice(1).every((p) => layout.infoDesc.includes(p)), `${layout.infoAddr} | ${layout.infoDesc}`);
  check('storeInfo card hours exact', layout.infoTime.replace(/\s+/g, ' ').includes(store.storeInfo.hoursDisplay.replace(/\s+/g, ' ')), layout.infoTime);
  check('storeInfo card contact exact', layout.infoPhone === store.storeInfo.contact, layout.infoPhone);

  // Demo event: promo brownies keju -> product card with catalog price + source image
  const tPromo = Date.now();
  await page.evaluate(() => {
    const s = window.__livingStore;
    s.setAuto(false);
    s.setShot('wide', true);
    s.startPromo('brownies keju');
  });
  await page.waitForFunction(() => {
    const el = document.getElementById('product');
    return el?.classList.contains('visible') && document.getElementById('productName')?.textContent === 'Brownies Keju';
  }, null, { timeout: 20000 });
  timings.promoCardMs = Date.now() - tPromo;
  const promo = await page.evaluate(() => {
    const img = document.getElementById('productImage');
    return {
      name: document.getElementById('productName')?.textContent,
      pack: document.getElementById('pack')?.textContent,
      price: document.getElementById('price')?.textContent,
      src: img?.getAttribute('src'),
      loaded: img?.complete && img.naturalWidth > 0,
      captionVisible: document.getElementById('caption')?.classList.contains('visible'),
    };
  });
  check('promo shows Brownies Keju Regular Pack Rp42.000', promo.name === 'Brownies Keju' && promo.pack === 'Regular Pack' && promo.price.includes('42.000'), JSON.stringify(promo));
  check('promo image uses local product asset and loads', promo.src?.includes('assets/products/regular-brownies-keju.webp') && promo.loaded, promo.src);

  // Store info service via LinkTok comment path (same parser/reducer/executor)
  const tInfo = Date.now();
  const parsed = await page.evaluate(() => {
    const res = window.__livingStore.ingestLinkTok({ type: 'comment', username: '@smoke', message: '.. alamat toko dan jam buka?' });
    return res.ok;
  });
  check('comment event parsed', parsed === true);
  await page.waitForFunction(() => document.getElementById('storeInfo')?.classList.contains('visible'), null, { timeout: 20000 });
  timings.storeInfoCardMs = Date.now() - tInfo;
  const infoCard = await page.evaluate(() => document.getElementById('storeInfo')?.textContent ?? '');
  check('comment store_info shows exact owner data', infoCard.includes(addrParts[0]) && infoCard.includes(store.storeInfo.contact) && infoCard.replace(/\s+/g, ' ').includes('08.00–20.30 WIB'), infoCard.slice(0, 160));

  // Pause/resume control
  await page.evaluate(() => window.__livingStore.pause(true));
  const pausedUi = await page.evaluate(() => ({
    btn: document.getElementById('pauseBtn')?.textContent,
    mode: window.__livingStore.getState().mode,
  }));
  check('pause sets PAUSED and button label', pausedUi.btn === 'Lanjut scene' && pausedUi.mode === 'PAUSED', JSON.stringify(pausedUi));
  await page.evaluate(() => window.__livingStore.pause(false));

  // TTS unlock baseline + sound toggle (tap scene to reveal hidden operator controls)
  await page.mouse.click(216, 384);
  await page.waitForTimeout(120);
  const soundBefore = await page.evaluate(() => document.getElementById('soundBtn')?.textContent);
  await page.click('#soundBtn');
  await page.waitForTimeout(150);
  const soundAfter = await page.evaluate(() => ({
    btn: document.getElementById('soundBtn')?.textContent,
    caption: document.getElementById('line')?.textContent,
    visible: document.getElementById('caption')?.classList.contains('visible'),
  }));
  check('sound unlock toggles TTS baseline + caption', soundBefore === 'Suara mati' && soundAfter.btn === 'Suara aktif' && soundAfter.caption.includes('Selamat datang'), JSON.stringify(soundAfter));
  await page.click('#soundBtn');

  // LinkTok events through parser/reducer
  const ingest = await page.evaluate(() => {
    const s = window.__livingStore;
    const r1 = s.ingestLinkTok({ type: 'room', count: 5 });
    const r2 = s.ingestLinkTok({ type: 'join', username: '@smoke_join' });
    const r3 = s.ingestLinkTok({ type: 'gift', username: '@smoke_gift', giftName: 'Rose', count: 2, coins: 2 });
    const r4 = s.ingestLinkTok('{"type":"unknown","x":1}');
    const r5 = s.ingestLinkTok('{bad json');
    return { ok: [r1.ok, r2.ok, r3.ok, r4.ok, r5.ok], state: s.getState() };
  });
  check('LinkTok room/join/gift accepted, unknown/malformed rejected', ingest.ok.join(',') === 'true,true,true,false,false', JSON.stringify(ingest.ok));
  check('room count updates world state', ingest.state.audience.roomCount === 5 && ingest.state.mode === 'OBSERVE', JSON.stringify({ room: ingest.state.audience.roomCount, mode: ingest.state.mode }));

  // Camera manual control via UI panel button
  await page.mouse.click(216, 384);
  await page.waitForTimeout(120);
  await page.click('#menuBtn');
  await page.click('[data-shot="cctv"]');
  await page.waitForTimeout(100);
  const camUi = await page.evaluate(() => ({
    label: document.getElementById('shotLabel')?.textContent,
    activeShot: window.__livingStore.activeShot,
    auto: document.getElementById('autoBtn')?.textContent,
  }));
  check('manual camera button switches shot and clears AUTO', camUi.activeShot === 'cctv' && camUi.label === 'CAM 02 · CCTV' && camUi.auto === 'MANUAL', JSON.stringify(camUi));

  // Renderer stats snapshot
  await page.waitForTimeout(300);
  report.stats = await page.evaluate(() => {
    const s = window.__livingStore;
    const st = s.stats;
    return { calls: st.calls, triangles: st.triangles, lines: st.lines, points: st.points, actors: s.actors instanceof Map ? s.actors.size : Object.keys(s.actors).length };
  });
  check('renderer draws scene (non-zero triangles)', report.stats.triangles > 1000 && report.stats.calls > 0, JSON.stringify(report.stats));

  // Replay full supplied fixture through same parser (no crash, final upstream disconnected)
  const fixtureLines = fs.readFileSync('fixtures/linktok-events.jsonl', 'utf8').split('\n').filter(Boolean);
  const replayOk = await page.evaluate((lines) => {
    try {
      window.__livingStore.replayFixture(lines);
      return true;
    } catch {
      return false;
    }
  }, fixtureLines);
  await page.waitForTimeout(200);
  check('fixture replay through same handler does not throw', replayOk === true);
  const afterReplay = await page.evaluate(() => window.__livingStore.getState());
  check('fixture replay ends disconnected with no room claim', afterReplay.connection.upstream === 'disconnected' && afterReplay.audience.roomCount === null, JSON.stringify({ upstream: afterReplay.connection.upstream, room: afterReplay.audience.roomCount }));

  // M2: budget bundle through the resolver (comment -> service -> offer card with total/remainder)
  const bundle = await page.evaluate(() => {
    const s = window.__livingStore;
    s.setAuto(false);
    s.setShot('wide', true);
    s.ingestLinkTok({ type: 'comment', username: '@smoke', message: '.. budget 50 ribu buat 3 orang' });
    return true;
  });
  const bundleSeen = await page.waitForFunction(() => {
    const el = document.getElementById('product');
    return el?.classList.contains('visible') && (document.getElementById('productTotal')?.textContent ?? '').length > 0;
  }, null, { timeout: 30000 }).then(() => true).catch(() => false);
  const bundleCard = await page.evaluate(() => ({
    name: document.getElementById('productName')?.textContent,
    pack: document.getElementById('pack')?.textContent,
    price: document.getElementById('price')?.textContent,
    total: document.getElementById('productTotal')?.textContent,
    more: document.getElementById('productMore')?.textContent,
    caption: document.getElementById('line')?.textContent,
    answer: window.__livingStore.lastAnswer,
  }));
  check('M2 budget bundle renders offer card with total/remainder lines', bundleSeen && /Sisa|Total/.test(bundleCard.total ?? ''), JSON.stringify({ total: bundleCard.total, more: bundleCard.more }).slice(0, 200));
  check('M2 clarification for "untuk 3 orang" appears in speech', /kotak|orang/i.test(bundleCard.caption ?? ''), bundleCard.caption);
  check('M2 resolver answer has no price notation in speech', bundleCard.answer ? !bundleCard.answer.speech.match(/\brp\s*\.?\s*\d|\b\d+\s*(ribu|rb|k)\b/i) : true, bundleCard.answer?.speech);
  const reportAfter = await page.evaluate(() => window.__livingStore.reportAggregate());
  check('M2 reporting recorded offer_resolved + exposure events', (reportAfter.byName.offer_resolved ?? 0) >= 1 && (reportAfter.byName.product_exposure_started ?? 0) >= 1, JSON.stringify(reportAfter.byName));

  check('no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
  check('no external/remote asset fetch', externalRequests.length === 0, externalRequests.join(' | '));

  await browser.close();
} finally {
  await server.close();
}

fs.mkdirSync('evidence', { recursive: true });
fs.writeFileSync('evidence/smoke-report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.checks.filter((c) => c.ok).length, failed: report.failures.length, timings: report.timings, stats: report.stats }, null, 2));
if (report.failures.length) {
  console.error('FAILURES:\n' + report.failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('PASS /scene/ smoke: MIME, full-bleed canvas, storeInfo exact, promo card, comment service, pause, TTS unlock, LinkTok events, fixture replay, no remote fetch.');
}
