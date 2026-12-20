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
    const res = window.__livingStore.ingestLinkTok({ type: 'comment', username: '@smoke', message: 'alamat toko dan jam buka?' });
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
    s.ingestLinkTok({ type: 'comment', username: '@smoke', message: 'budget 50 ribu buat 3 orang' });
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
  const resolvedBundle = bundleCard.answer?.offers[0];
  const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
  check('M2 budget bundle renders the resolved total and remainder',
    bundleSeen && resolvedBundle?.remainderIDR !== undefined
      && bundleCard.total === `Total ${rupiah.format(resolvedBundle.totalIDR)} · sisa ${rupiah.format(resolvedBundle.remainderIDR)}`,
    bundleCard.total);
  check('M2 clarification for "untuk 3 orang" appears in speech', /kotak|orang/i.test(bundleCard.caption ?? ''), bundleCard.caption);
  check('M2 resolver answer has no price notation in speech', bundleCard.answer ? !bundleCard.answer.speech.match(/\brp\s*\.?\s*\d|\b\d+\s*(ribu|rb|k)\b/i) : true, bundleCard.answer?.speech);
  const reportAfter = await page.evaluate(() => window.__livingStore.reportAggregate());
  check('M2 reporting recorded offer_resolved + exposure events', (reportAfter.byName.offer_resolved ?? 0) >= 1 && (reportAfter.byName.product_exposure_started ?? 0) >= 1, JSON.stringify(reportAfter.byName));

  check('no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
  check('no external/remote asset fetch', externalRequests.length === 0, externalRequests.join(' | '));

  // M3 uses a browser-level WebSocket simulation on the same /live path as LinkTok.
  await context.close();
  const live = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const sockets = [];
  const sentByApp = [];
  const liveErrors = [];
  live.on('pageerror', (error) => liveErrors.push(String(error)));
  live.on('console', (message) => {
    if (message.type() === 'error') liveErrors.push(message.text());
  });
  await live.routeWebSocket(/^ws:\/\/127\.0\.0\.1:808[0-9]\/live$/, (socket) => {
    sockets.push(socket);
    socket.onMessage((message) => sentByApp.push(message));
  });
  await live.goto(base, { waitUntil: 'load', timeout: 60000 });
  await live.waitForFunction(() => document.getElementById('load').style.display === 'none');
  await live.evaluate(() => {
    // The cast must have the same cap throughout the join test on software GPUs.
    window.__livingStore.setQuality('medium');
    window.__livingStore.setAuto(false);
  });
  await live.locator('#world canvas').click();
  await live.click('#menuBtn');
  await live.click('#wsBtn');
  await live.waitForFunction(() => window.__livingStore.getState().connection.ws === 'open');
  const state = () => live.evaluate(() => window.__livingStore.getState());
  const waitForRoom = (count) => live.waitForFunction((expected) =>
    window.__livingStore.getState().audience.roomCount === expected, count);
  const send = (event) => sockets.at(-1).send(JSON.stringify(event));
  check('M3 loopback /live opens with upstream and room unknown', (await state()).connection.upstream === 'unknown'
    && (await state()).audience.roomCount === null && sockets[0].url().endsWith(':8080/live'));
  send({ type: 'status', state: 'connected' });
  send({ type: 'room', count: 0 });
  await waitForRoom(0);
  check('M3 fresh zero and LinkTok live status are distinct', (await state()).mode === 'EMPTY'
    && (await live.locator('#status').textContent()).includes('LIVE LINKTOK'));
  await live.screenshot({ path: 'evidence/m3-operator-linktok.png' });
  await live.evaluate(() => window.__livingStore.setAuto(true));
  for (let i = 0; i < 100; i++) send({ type: 'join', username: `@burst${i}` });
  send({ type: 'room', count: 3 });
  await waitForRoom(3);
  check('M3 positive room stays passive and illustrative proxy slots are capped', (await state()).mode === 'OBSERVE'
    && Object.values((await state()).actors).filter((actor) => actor.role === 'viewer_proxy' && actor.viewerAlias).length <= 4);
  await live.waitForFunction(() => document.getElementById('line')?.textContent === 'Selamat datang, Kak!'
    && window.__livingStore.activeShot === 'cashier', null, { timeout: 90000 }).catch(async (error) => {
    const trace = await live.evaluate(() => ({
      simTime: window.__livingStore.simTime,
      quality: window.__livingStore.getState().quality,
      actors: Object.fromEntries(Object.entries(window.__livingStore.getState().actors)
        .map(([id, actor]) => [id, actor.lifecycle])),
    }));
    throw new Error(`Idle welcome did not appear: ${JSON.stringify(trace)}`, { cause: error });
  });
  await live.evaluate(() => window.__livingStore.setAuto(false));
  send({ type: 'join', username: '@burst0' });
  await live.waitForFunction(() => !window.__livingStore.getState().active);
  await live.locator('.viewer-label').filter({ hasText: /^@burst0$/ }).waitFor({ state: 'visible', timeout: 30000 });
  check('Viewer burst admits the first viewer through the door with a username HUD and idle welcome',
    ['entering', 'active_browse'].includes((await state()).actors['visitor-1'].lifecycle));
  if (await live.locator('#menuPanel').isVisible()) await live.click('#menuBtn');
  await live.screenshot({ path: 'evidence/viewer-username-hud.png' });
  send({ type: 'gift', username: '@fixture', giftName: 'Rose', count: 3, coins: 9 });
  send({ type: 'like', username: '@fixture', count: 4 });
  send({ type: 'follow', username: '@fixture' });
  send({ type: 'share', username: '@fixture' });
  sockets.at(-1).send('{malformed');
  send({ type: 'comment', username: '@burst0', message: 'alamat toko?' });
  await live.waitForFunction(() => window.__livingStore.activeShot === 'dialogue'
    && window.__livingStore.getState().active?.sceneId.startsWith('service-'));
  await live.waitForFunction(() => window.__livingStore.activeShot === 'cashier'
    && document.getElementById('line')?.textContent.includes('tunjukkan alamat'));
  check('Plain viewer question frames their avatar and then the speaking cashier', true);
  await live.waitForSelector('#storeInfo.visible');
  send({ type: 'comment', username: '@burst0', message: 'jam buka?' });
  for (let i = 0; i < 100; i++) send({ type: 'comment', username: `@queue${i}`, message: 'brownies keju' });
  await live.waitForFunction(() => window.__livingStore.getState().pendingComments.length === 20);
  const queued = await state();
  check('M3 service keeps the current answer and retains a follow-up within the 20-comment cap', queued.active?.sceneId.startsWith('service-')
    && queued.pendingComments.length === 20 && queued.pendingComments.some((item) => item.topic === 'hours'));
  check('Viewer questions do not show an acknowledgement notice',
    !(await live.locator('#interactionNotice').textContent())?.includes('Komentar diterima'));
  check('M3 live transport blocks local demo injection', await live.evaluate(() =>
    !window.__livingStore.ingestLinkTok({ type: 'room', count: 999 }).ok));
  await live.waitForFunction(() => document.getElementById('linkDetails').textContent.includes('Koin: 9'));
  check('M3 reaction diagnostics are aggregate and app sends no WebSocket commands',
    (await live.locator('#linkDetails').textContent()).includes('Suka: 4') && sentByApp.length === 0);
  if (!(await live.locator('#menuPanel').isVisible())) {
    await live.locator('#world canvas').click();
    await live.click('#menuBtn');
  }
  await live.click('#panicBtn');
  const paused = await state();
  check('M3 panic clears queued comments and active overlays', paused.mode === 'PAUSED' && paused.pendingComments.length === 0
    && !(await live.locator('#storeInfo').getAttribute('class'))?.includes('visible'));
  sockets.at(-1).close();
  await live.waitForFunction(() => window.__livingStore.getState().connection.ws === 'closed');
  check('M3 disconnect clears audience and upstream state', (await state()).audience.roomCount === null
    && (await state()).connection.upstream === 'unknown');
  await live.waitForFunction(() => window.__livingStore.getState().connection.ws === 'open');
  check('M3 reconnect opens a new socket with no stale room or queued service', sockets.length === 2
    && (await state()).audience.roomCount === null && (await state()).pendingComments.length === 0);
  await live.locator('#world canvas').click({ position: { x: 195, y: 300 } });
  await live.click('#menuBtn');
  await live.click('#pauseBtn');
  await live.selectOption('#skuSelect', 'mini-avocado');
  await live.click('#forceSkuBtn');
  await live.waitForFunction(() => document.getElementById('product').classList.contains('visible'));
  check('M3 operator forces an exact SKU using catalog data',
    (await live.locator('#pack').textContent()) === 'Mini Pack' && (await live.locator('#price').textContent()).includes('19.000'));
  check('M3 no console or page errors during the LinkTok flow', liveErrors.length === 0, liveErrors.join(' | '));
  await live.close();

  // A full shop can hold a conversation and answer a shared question once.
  const turns = await browser.newPage({ viewport: { width: 320, height: 648 } });
  await turns.goto(base);
  await turns.waitForFunction(() => document.getElementById('load').style.display === 'none');
  const firstScene = await turns.evaluate(() => {
    const app = window.__livingStore;
    app.setQuality('medium');
    app.setAuto(false);
    const state = app.getState();
    app.ingestLinkTok({ type: 'comment', username: '@first', message: 'Alamat toko?' });
    return Object.values(state.actors).filter((actor) => actor.lifecycle !== 'inactive').length === state.population.cap;
  });
  await turns.waitForFunction(() => window.__livingStore.activeShot === 'cashier'
    && document.getElementById('line')?.textContent.includes('tunjukkan alamat'));
  const looksAtCamera = await turns.evaluate(() => {
    const app = window.__livingStore;
    const actor = app.actors.get('kasir');
    const camera = app.camera.position;
    const yaw = Math.atan2(camera.x - actor.g.position.x, camera.z - actor.g.position.z);
    return Math.abs(actor.faceGoal - yaw) < 0.03 && !document.querySelector('.viewer-label');
  });
  check('Full shop answers a viewer without an avatar by looking at the camera', firstScene && looksAtCamera);

  const giftWaited = await turns.evaluate(() => {
    const app = window.__livingStore;
    const sceneId = app.getState().active?.sceneId;
    app.ingestLinkTok({ type: 'gift', username: '@supporter', giftName: 'Rose', count: 2, coins: 2 });
    return app.getState().active?.sceneId === sceneId &&
      document.getElementById('likePulse').textContent === '🎁' && document.getElementById('interactionNotice').hidden;
  });
  check('Gift feedback leaves the active cashier reply on screen without a text popup', giftWaited);
  await turns.evaluate(() => {
    const app = window.__livingStore;
    for (const [username, message] of [
      ['@second', 'Jam berapa tutup?'], ['@third', 'Jam buka hari ini?'], ['@first', 'Ada nomor WhatsApp?'],
    ]) app.ingestLinkTok({ type: 'comment', username, message });
  });
  const giftNod = turns.waitForFunction(() => window.__livingStore.actors.get('kasir')?.pose === 'nod'
    && window.__livingStore.actors.get('kasir').headPivot.rotation.x > 0.13
    && !window.__livingStore.getState().pendingComments.some((comment) => comment.topic === 'contact')
    && !document.getElementById('caption').classList.contains('visible'), null, { timeout: 45000 })
    .then(() => turns.screenshot({ path: 'evidence/live-gift-cashier-nod.png' }))
    .then(() => true, () => false);
  await turns.waitForFunction(() => {
    const queue = window.__livingStore.getState().pendingComments;
    return queue.length === 2 && queue.every((comment) => comment.topic === 'hours');
  }, null, { timeout: 30000 });
  check('The active viewer follow-up is served before the waiting audience', true);
  await turns.waitForFunction(() => document.getElementById('line')?.textContent.includes('sama-sama tanya')
    && window.__livingStore.getState().pendingComments.length === 0, null, { timeout: 30000 });
  check('Two store-hour questions are consumed by one cashier answer',
    !(await turns.locator('#interactionNotice').textContent())?.includes('Komentar diterima'));
  await turns.screenshot({ path: 'evidence/viewer-grouped-hours.png' });
  check('Queued gift produces a visible cashier nod once the active viewer finishes', await giftNod);
  await turns.close();

  // M4 runs through the shipped operator form and a mock HTTPS gateway.
  const director = await browser.newPage({ viewport: { width: 320, height: 648 } });
  const requests = [];
  const aiErrors = [];
  director.on('pageerror', (error) => aiErrors.push(String(error)));
  await director.route('https://director.example.test/scene', async (route) => {
    const request = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
    };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const payload = request.postDataJSON();
    requests.push(payload);
    if (payload.operation === 'review_comments') {
      const decisions = payload.input.comments.map(({ index, kind }) => ({
        index,
        decision: kind === 'greeting' ? 'respond' : 'skip',
        ...(kind === 'greeting' ? {
          line: 'Halo, semoga suasana toko ini menemani harimu.',
          frame: { azimuth: -40, sweep: 35, elevation: 18, distance: 2.1, fov: 38 },
        } : {}),
      }));
      await route.fulfill({ json: { decisions }, headers: cors });
      return;
    }
    const cashier = payload.input.actors.find((actor) => actor.id === 'kasir');
    const body = payload.repair ? {
      schemaVersion: 2, sceneId: 'mock-ai-etalase', requestId: payload.input.requestId,
      worldRevision: payload.input.worldRevision, planKind: 'phone', title: 'Etalase seperti cerita',
      storySummary: 'Kasir memberi warna baru pada cerita etalase.', threadId: 'etalase-cerita',
      actorGenerations: { kasir: cashier.generation },
      steps: [
        { action: 'prop', actorId: 'kasir', propId: 'phone', verb: 'pick', timeoutMs: 1500 },
        { action: 'phone_voice', actorId: 'kasir', callerRole: 'fictional_manager', timeoutMs: 12000, tone: 'friendly', text: 'Ayo jadikan warna etalase seperti halaman buku cerita. Nanti ceritakan bagaimana susunan warnanya.' },
        { action: 'prop', actorId: 'kasir', propId: 'phone', verb: 'place', timeoutMs: 1500 },
        { action: 'camera', shot: 'shelf', durationMs: 800, timeoutMs: 1000 },
      ],
    } : { invalid: 'not a ScenePlan' };
    await route.fulfill({ json: body, headers: cors });
  });
  await director.goto(base, { waitUntil: 'load' });
  await director.waitForFunction(() => document.getElementById('load').style.display === 'none');
  // Keep the gateway test independent of cast retirement on a software GPU.
  await director.evaluate(() => {
    window.__livingStore.setQuality('medium');
    window.__livingStore.setAuto(true);
  });
  // Let the mandatory local opening beat finish before introducing the viewer,
  // so context age is measured from service, not from stage initialization.
  await director.waitForFunction(() => window.__livingStore.schedulerHistory().length > 0);
  await director.evaluate(() => window.__livingStore.setAuto(false));
  await director.waitForFunction(() => !window.__livingStore.getState().active);
  check('M4 AI starts disabled with no gateway traffic', (await director.evaluate(() => window.__livingStore.getState())).ai.enabled === false
    && requests.length === 0);
  await director.locator('#world canvas').click();
  await director.click('#menuBtn');
  await director.locator('#aiSetup summary').click();
  await director.fill('#aiUrl', 'https://director.example.test/scene');
  await director.fill('#aiLimit', '3');
  await director.screenshot({ path: 'evidence/m4-director-setup.png' });
  await director.fill('#aiToken', 'mock-ephemeral-token');
  await director.locator('#aiForm button[type="submit"]').click();
  check('M4 enable clears the session token from the operator form', await director.locator('#aiToken').inputValue() === '');
  await director.evaluate(() => {
    window.__livingStore.ingestLinkTok({ type: 'comment', username: '@skip_fixture', message: 'alamat toko?' });
    window.__livingStore.ingestLinkTok({ type: 'comment', username: '@private_fixture', message: 'halo private fixture body' });
  });
  await director.waitForFunction(() => window.__livingStore.getState().active?.sceneId.startsWith('social-'));
  check('Comment heartbeat honors the gateway skip and respond decisions before local service',
    requests.length === 1 && requests[0].operation === 'review_comments'
      && requests[0].input.comments.map((item) => item.kind).join(',') === 'store_info,greeting'
      && (await director.evaluate(() => window.__livingStore.getState())).pendingComments.length === 0);
  await director.waitForFunction(() => document.getElementById('line')?.textContent === 'Halo, semoga suasana toko ini menemani harimu.'
    && document.getElementById('shotLabel')?.textContent.includes('TRACKING'));
  check('AI directs a comment reply with original dialogue and a tracking camera', true);
  await director.evaluate(() => window.__livingStore.setAuto(true));
  await director.waitForFunction(() => document.getElementById('line')?.textContent.includes('halaman buku cerita'),
    null, { timeout: 120_000 }).catch(async (error) => {
    const trace = await director.evaluate(() => ({
      simulationSeconds: window.__livingStore.simTime,
      quality: window.__livingStore.getState().quality,
      activeScene: window.__livingStore.getState().active?.sceneId ?? null,
      pending: window.__livingStore.getState().pendingComments.length,
    }));
    throw new Error(`Mock AI scene did not appear after ${requests.length} calls: ${JSON.stringify(trace)}`, { cause: error });
  });
  const posted = JSON.stringify(requests);
  check('M4 director repairs and stages a novel gateway plan within the session cap',
    requests.length === 3 && requests[1].repair === false && requests[2].repair === true
      && (await director.evaluate(() => window.__livingStore.getState())).ai.callsHour === 3
      && (await director.evaluate(() => window.__livingStore.getState())).props.phone.ownerActorId === 'kasir');
  check('M4 gateway receives intent category with no private viewer content',
    requests[1].input.viewer?.kind === 'greeting' && !posted.includes('private_fixture') && !posted.includes('skip_fixture')
      && !posted.includes('private fixture body') && !posted.includes('mock-ephemeral-token'));
  await director.locator('#world canvas').click({ position: { x: 195, y: 300 } });
  await director.click('#menuBtn');
  await director.click('#panicBtn');
  await director.waitForFunction(() => window.__livingStore.getState().props.phone.state === 'home');
  check('M4 panic stops AI, returns the phone, and clears the caption', await director.evaluate(() => {
    const state = window.__livingStore.getState();
    return state.mode === 'PAUSED' && state.ai.enabled === false && state.props.phone.state === 'home'
      && !document.getElementById('caption').classList.contains('visible');
  }) && aiErrors.length === 0);
  await director.close();

  // A real LinkTok-shaped like reaches the director after the idle cashier is available.
  const interaction = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let interactionSocket;
  let audienceInput;
  let groundedInput;
  await interaction.routeWebSocket(/^ws:\/\/127\.0\.0\.1:808[0-9]\/live$/, (socket) => { interactionSocket = socket; });
  await interaction.route('https://director.example.test/react', async (route) => {
    const headers = {
      'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const { input, operation } = route.request().postDataJSON();
    if (operation === 'review_comments') {
      groundedInput = input;
      return route.fulfill({ headers, json: { decisions: input.comments.map(({ index }) => ({
        index, decision: 'respond', reply: 'Buat yang tadi tanya, {{hours}}, Kak.',
      })) } });
    }
    audienceInput = input;
    const cashier = input.actors.find((actor) => actor.id === 'kasir');
    await route.fulfill({ headers, json: {
      schemaVersion: 2, sceneId: 'like-ai-overture', requestId: input.requestId, worldRevision: input.worldRevision,
      planKind: 'social', title: 'Senyum di kasir', storySummary: 'Kasir melambaikan tangan saat dukungan muncul.',
      threadId: null, actorGenerations: { kasir: cashier.generation },
      steps: [
        { action: 'frame', actorId: 'kasir', azimuth: -63, sweep: 55, elevation: 26, distance: 2.3, fov: 34, durationMs: 2800, timeoutMs: 3300 },
        { action: 'animate', actorId: 'kasir', animation: 'wave', durationMs: 1600, timeoutMs: 2000 },
        { action: 'speak', actorId: 'kasir', text: 'Lambaian dari meja kasir untuk kalian yang menemani!', tone: 'friendly', timeoutMs: 9000 },
      ],
    } });
  });
  await interaction.goto(base);
  await interaction.waitForFunction(() => document.getElementById('load').style.display === 'none');
  await interaction.evaluate(() => {
    window.__livingStore.setQuality('medium');
    window.__livingStore.setAuto(false);
  });
  await interaction.locator('#world canvas').click();
  await interaction.click('#menuBtn');
  await interaction.click('#wsBtn');
  await interaction.waitForFunction(() => window.__livingStore.getState().connection.ws === 'open');
  interactionSocket.send(JSON.stringify({ type: 'status', state: 'connected' }));
  await interaction.waitForFunction(() => window.__livingStore.getState().connection.upstream === 'connected');
  await interaction.locator('#aiSetup summary').click();
  await interaction.fill('#aiUrl', 'https://director.example.test/react');
  await interaction.fill('#aiToken', 'mock-reaction-token');
  await interaction.locator('#aiForm button[type="submit"]').click();
  interactionSocket.send(JSON.stringify({ type: 'like', username: '@private_tap', count: 17 }));
  await interaction.waitForFunction(() => document.getElementById('linkDetails').textContent.includes('Suka: 17')
    && document.getElementById('interactionNotice').hidden);
  await interaction.evaluate(() => window.__livingStore.setAuto(true));
  await interaction.waitForFunction(() => window.__livingStore.getState().active?.sceneId === 'like-ai-overture'
    && document.getElementById('shotLabel')?.textContent.includes('TRACKING'));
  const initialCamera = await interaction.evaluate(() => window.__livingStore.camera.position.toArray());
  await interaction.waitForFunction((start) => window.__livingStore.camera.position.toArray()
    .some((value, axis) => Math.abs(value - start[axis]) > 0.005), initialCamera);
  await interaction.waitForFunction(() => window.__livingStore.actors.get('kasir')?.pose === 'wave');
  await interaction.waitForFunction(() => document.getElementById('line')?.textContent.includes('Lambaian dari meja kasir'));
  check('Live like prompts a cashier gesture and an AI-directed moving camera', audienceInput?.audience?.kind === 'like'
    && audienceInput.audience.count === 17 && !JSON.stringify(audienceInput).includes('private_tap'));
  await interaction.screenshot({ path: 'evidence/live-like-ai-reaction.png' });
  await interaction.evaluate(() => window.__livingStore.setAuto(false));
  interactionSocket.send(JSON.stringify({ type: 'comment', username: '@private_hours', message: 'Jam berapa tutup?' }));
  await interaction.waitForFunction((hours) => document.getElementById('line')?.textContent ===
    `Buat yang tadi tanya, ${hours}, Kak.`, store.storeInfo.hoursDisplay);
  check('Cashier speaks a model-written reply filled with verified store hours', groundedInput?.comments[0]?.facts?.hours === store.storeInfo.hoursDisplay
    && !JSON.stringify(groundedInput).includes('private_hours') && !JSON.stringify(groundedInput).includes('Jam berapa tutup?'));
  await interaction.screenshot({ path: 'evidence/live-ai-store-hours.png' });
  await interaction.close();

  // M5 uses a synthetic owner-reviewed catalog and a simulated LinkTok socket.
  const commerce = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const commerceSockets = [];
  const commerceErrors = [];
  commerce.on('pageerror', (error) => commerceErrors.push(String(error)));
  commerce.on('dialog', (dialog) => dialog.accept());
  const demoCatalog = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8'));
  demoCatalog.priceStatus = 'owner_confirmed';
  demoCatalog.priceEffectiveDate = '2026-01-01';
  Object.assign(demoCatalog.products.find((product) => product.id === 'mini-avocado'), {
    priceIDR: 20000, available: true, productListingId: '123456789',
  });
  await commerce.route('**/data/catalog.json', (route) => route.fulfill({ json: demoCatalog }));
  await commerce.routeWebSocket(/^ws:\/\/127\.0\.0\.1:808[0-9]\/live$/, (socket) => commerceSockets.push(socket));
  await commerce.goto(base, { waitUntil: 'load' });
  await commerce.waitForFunction(() => document.getElementById('load').style.display === 'none');
  await commerce.evaluate(() => {
    window.__livingStore.setAuto(false);
    window.__livingStore.ingestLinkTok({ type: 'comment', username: '@basket_private_fixture', message: 'tambah mini avocado 2' });
  });
  await commerce.waitForSelector('#commerceCard:not([hidden])');
  const card = commerce.locator('#commerceCard');
  check('M5 normal comment flow shows a two-box simulation and exact reference subtotal',
    (await card.textContent()).includes('belum ada pesanan') && (await card.textContent()).includes('2 × Avocado')
      && (await commerce.locator('#basketSubtotal').textContent()).includes('40.000')
      && !(await card.textContent()).includes('basket_private_fixture'));
  await commerce.screenshot({ path: 'evidence/m5-basket-simulation.png' });

  const openCommerceMenu = async () => {
    await commerce.locator('#world canvas').click({ position: { x: 195, y: 300 } });
    await commerce.click('#menuBtn');
    if (await commerce.locator('#commerceSetup').getAttribute('open') === null) {
      await commerce.locator('#commerceSetup summary').click();
    }
  };
  await openCommerceMenu();
  check('M5 checkout guidance starts gated even with configured listing data',
    await commerce.locator('#pinBtn').isDisabled());
  await commerce.click('#priceReviewBtn');
  check('M5 owner price requires explicit operator review',
    (await commerce.locator('#priceReviewStatus').textContent()).includes('Harga ditinjau'));
  await commerce.evaluate(() => window.__livingStore.ingestLinkTok({
    type: 'comment', username: '@help_fixture', message: 'checkout',
  }));
  await commerce.waitForFunction(() => document.getElementById('commerceMessage').textContent.includes('admin toko'));
  check('M5 unverified checkout uses staff guidance with zero CTA displays',
    (await commerce.evaluate(() => window.__livingStore.reportAggregate().byName.cta_displayed ?? 0)) === 0);

  await commerce.selectOption('#skuSelect', 'mini-avocado');
  await commerce.click('#forceSkuBtn');
  await commerce.waitForFunction(() => document.getElementById('product').classList.contains('visible'));
  check('M5 changed price hides its price-list crop and displays the current reviewed price',
    await commerce.locator('#photoPlaceholder').isVisible()
      && await commerce.locator('#productImage').getAttribute('src') === null
      && (await commerce.locator('#price').textContent()).includes('20.000'));
  await openCommerceMenu();
  await commerce.click('#wsBtn');
  await commerce.waitForFunction(() => window.__livingStore.getState().connection.ws === 'open');
  check('M5 open LinkTok socket alone does not authorize checkout guidance', await commerce.locator('#pinBtn').isDisabled());
  commerceSockets.at(-1).send(JSON.stringify({ type: 'status', state: 'connected' }));
  await commerce.waitForFunction(() => !document.getElementById('pinBtn').disabled);
  await commerce.click('#pinBtn');
  commerceSockets.at(-1).send(JSON.stringify({ type: 'comment', username: '@shop_fixture', message: 'pesan' }));
  await commerce.waitForFunction(() => document.getElementById('commerceMessage').textContent.includes('fitur belanja LIVE'));
  check('M5 verified native guidance records one display with no checkout action',
    (await commerce.evaluate(() => window.__livingStore.reportAggregate().byName.cta_displayed)) === 1
      && await card.locator('a, button, form').count() === 0);

  await commerce.click('#reportSaveBtn');
  const [csv] = await Promise.all([commerce.waitForEvent('download'), commerce.click('#reportCsvBtn')]);
  const content = fs.readFileSync(await csv.path(), 'utf8');
  check('M5 consent stores aggregate reports and CSV carries no viewer identity',
    content.includes(',event,cta_displayed,1') && !content.includes('basket_private_fixture')
      && await commerce.evaluate(() => !!localStorage.getItem('tokko.m5.aggregate-reports')));
  await commerce.click('#takeoverBtn');
  check('M5 human takeover pauses, mutes and clears commerce',
    await commerce.evaluate(() => window.__livingStore.getState().mode === 'PAUSED'
      && document.body.classList.contains('clean') && document.getElementById('commerceCard').hidden
      && document.getElementById('soundBtn').textContent === 'Suara mati') && commerceErrors.length === 0);
  await commerce.close();

  const release = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const releaseSockets = [];
  await release.routeWebSocket(/^ws:\/\/127\.0\.0\.1:808[0-9]\/live$/, (socket) => releaseSockets.push(socket));
  await release.goto(base, { waitUntil: 'load', timeout: 60000 });
  await release.waitForFunction(() => window.__livingStore && document.getElementById('load').style.display === 'none');
  const diagnostics = () => release.evaluate(() => window.__livingStore.diagnostics());
  await release.evaluate(() => {
    window.__livingStore.setAuto(false);
    window.__livingStore.setQuality('high');
  });
  await release.waitForFunction(() => window.__livingStore.diagnostics().frames >= 4);
  const high = await diagnostics();
  await release.evaluate(() => window.__livingStore.setQuality('low'));
  await release.waitForFunction((frames) => window.__livingStore.diagnostics().frames >= frames + 3, high.frames);
  const low = await diagnostics();
  check('M6 manual low quality reduces render work and applies the configured actor cap',
    high.quality === 'high' && low.quality === 'low' && low.actorCap === 4 && low.triangles < high.triangles
      && low.frames > 0 && low.textures > 0 && low.rigPool === high.rigPool);

  await release.locator('#world canvas').click({ position: { x: 195, y: 300 } });
  await release.click('#menuBtn');
  await release.click('#wsBtn');
  await release.waitForFunction(() => window.__livingStore.getState().connection.ws === 'open');
  const sendRelease = (event) => releaseSockets.at(-1).send(JSON.stringify(event));
  for (let count = 0; count < 100; count++) sendRelease({ type: 'room', count });
  await release.waitForFunction(() => window.__livingStore.getState().audience.roomCount === 99);
  for (let i = 0; i < 100; i++) sendRelease({ type: 'comment', username: `@release-${i}`, message: 'alamat toko?' });
  await release.waitForFunction(() => window.__livingStore.diagnostics().throttledComments > 0);
  check('M6 ingress keeps the latest room snapshot and caps the viewer comment queue',
    (await diagnostics()).queuePeak <= 20 && (await diagnostics()).aliases <= 300);

  const freeze = await release.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const api = window.__livingStore;
    return api.simTime;
  });
  await release.waitForTimeout(400);
  check('M6 hidden stage stops frames, clears old work and closes the socket', await release.evaluate((simTime) => {
    const api = window.__livingStore;
    const state = api.getState();
    return api.simTime === simTime && api.diagnostics().loopActive === false && state.pendingComments.length === 0
      && state.audience.roomCount === null && state.connection.ws === 'closed';
  }, freeze));
  await release.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await release.waitForFunction(() => window.__livingStore.getState().connection.ws === 'open');
  check('M6 returning to the stage resumes rendering with a fresh socket',
    releaseSockets.length === 2 && (await diagnostics()).reconnects === 1 && (await diagnostics()).loopActive);

  await release.evaluate(() => {
    const extension = window.__livingStore.renderer.getContext().getExtension('WEBGL_lose_context');
    if (!extension) throw new Error('WEBGL_lose_context unavailable');
    window.__m6ContextExtension = extension;
    extension.loseContext();
  });
  await release.waitForSelector('#error', { state: 'visible' });
  check('M6 lost graphics switches to a readable offline catalog and stops reactions', await release.evaluate(() => {
    const api = window.__livingStore;
    return api.getState().mode === 'PAUSED' && api.diagnostics().contextLosses === 1
      && api.diagnostics().webgl === 'fallback' && !api.diagnostics().loopActive
      && document.getElementById('fallbackProduct').textContent.includes('19.000');
  }));
  await release.screenshot({ path: 'evidence/m6-webgl-fallback.png' });
  await release.evaluate(() => window.__m6ContextExtension.restoreContext());
  await release.waitForSelector('#error', { state: 'hidden' });
  check('M6 restores graphics once and leaves the stage paused for the operator',
    (await diagnostics()).contextRestores === 1 && (await diagnostics()).webgl === 'active'
      && (await release.evaluate(() => window.__livingStore.getState().mode)) === 'PAUSED');
  await release.evaluate(() => window.__livingStore.renderer.getContext().getExtension('WEBGL_lose_context').loseContext());
  await release.waitForSelector('#error', { state: 'visible' });
  const beforeProduct = await release.locator('#fallbackProduct').textContent();
  await release.click('#fallbackNext');
  check('M6 repeated graphics loss leaves catalog browsing and manual reload available',
    (await diagnostics()).contextLosses === 2 && (await diagnostics()).contextRestores === 1
      && (await release.locator('#fallbackProduct').textContent()) !== beforeProduct
      && await release.locator('#fallbackReload').isVisible());
  await release.close();

  const noWebgl = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await noWebgl.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...options) {
      return /webgl/.test(type) ? null : get.call(this, type, ...options);
    };
  });
  await noWebgl.goto(base, { waitUntil: 'load' });
  await noWebgl.waitForSelector('#fallbackCatalog', { state: 'visible' });
  check('M6 unavailable startup GPU keeps the store catalog and hours readable',
    (await noWebgl.locator('#fallbackProduct').textContent()).includes('Avocado')
      && (await noWebgl.locator('#fallbackStore').textContent()).includes('08.00'));
  await noWebgl.close();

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
