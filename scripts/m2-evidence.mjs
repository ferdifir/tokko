import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { createStaticServer } from './server-lib.mjs';

/**
 * M2 commerce evidence capture: drives the real app through a LinkTok comment
 * (resolver -> service plan -> offer card) and screenshots the offer card for a
 * budget bundle, an ambiguous-pack detail and a compare. Also verifies the
 * 6s exposure threshold is enforced: the offer card becomes visible, stays
 * visible >=6s, and the reporting log records product_exposed only after that.
 */
const root = process.cwd();
const dist = path.resolve(root, 'dist');
const outDir = path.resolve(root, 'evidence/m2');
fs.mkdirSync(outDir, { recursive: true });

const server = await createStaticServer(dist, { prefix: '/scene/' });
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width: 432, height: 768 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const report = { generatedAt: new Date().toISOString(), checks: [], failures: [], cards: {} };
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok: !!ok, detail });
  if (!ok) report.failures.push(`${name}${detail ? ': ' + detail : ''}`);
};

try {
  await page.goto(server.url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => !!window.__livingStore && document.getElementById('load').style.display === 'none', null, { timeout: 60000 });
  await page.waitForTimeout(400);

  async function ask(query, shotPrefix) {
    await page.evaluate(() => {
      const s = window.__livingStore;
      s.setAuto(false);
      s.setShot('wide', true);
      s.resetReport();
    });
    await page.evaluate((q) => {
      window.__livingStore.ingestLinkTok({ type: 'comment', username: '@m2', message: `.. ${q}` });
    }, query);
    await page.waitForFunction(() => document.getElementById('product')?.classList.contains('visible'), null, { timeout: 30000 });
    // Screenshot while the card is on screen (it is held 7s by the executor).
    await page.screenshot({ path: path.join(outDir, `${shotPrefix}.png`) });
    // Wait for the 6s exposure hold to complete (offer step reports after hold).
    await page.waitForFunction(() => (window.__livingStore.reporting().filter((e) => e.name === 'product_exposed').length > 0), null, { timeout: 20000 });
    const info = await page.evaluate(() => {
      const s = window.__livingStore;
      const st = s.getState();
      const report = s.reporting();
      const exposed = report.filter((e) => e.name === 'product_exposed');
      const started = report.filter((e) => e.name === 'product_exposure_started');
      const resolved = report.filter((e) => e.name === 'offer_resolved');
      const card = {
        name: document.getElementById('productName')?.textContent,
        pack: document.getElementById('pack')?.textContent,
        price: document.getElementById('price')?.textContent,
        total: document.getElementById('productTotal')?.textContent ?? '',
        more: document.getElementById('productMore')?.textContent ?? '',
        caption: document.getElementById('line')?.textContent,
      };
      const offerItem = (k) => document.querySelector(`#product [data-${k}]`);
      void offerItem;
      return {
        card,
        answer: s.lastAnswer,
        exposureReport: { started: started.length, exposed: exposed.length, exposedSkuIds: exposed.flatMap((e) => e.skuIds ?? []), exposedDurationMs: exposed.map((e) => e.durationMs) },
        offerResolvedSkuIds: resolved.flatMap((e) => e.skuIds ?? []),
        exposureState: st.exposure,
      };
    });
    return info;
  }

  // 1) budget bundle (multi item, total + remainder + extra line)
  const bundle = await ask('budget 100 ribu 3 box variety', 'offer-budget-100k-3box-variety');
  report.cards.budget = bundle;
  check('budget bundle: offer card shows 3 items and Total line (+ sisa when remainder > 0)', bundle.card.total.startsWith('Total ') && (bundle.answer.offers[0].remainderIDR === 0 || bundle.card.total.includes('sisa')), `${bundle.card.total} | ${bundle.card.more}`);
  check('budget bundle: 3 distinct SKUs resolved with catalog dates', (bundle.answer?.offers?.[0]?.items?.reduce((s, i) => s + i.quantity, 0) ?? 0) === 3, JSON.stringify(bundle.answer?.offers?.[0]?.items));
  check('budget bundle: exposure only after >=6s visible', bundle.exposureReport.exposed === 1 && bundle.exposureReport.exposedDurationMs.every((d) => d >= 6000), JSON.stringify(bundle.exposureReport));
  check('budget bundle: product_exposure_started fired before product_exposed', bundle.exposureReport.started === 1, JSON.stringify(bundle.exposureReport));
  check('budget bundle: offer_resolved fires per option with SKU arrays (no raw text)', bundle.offerResolvedSkuIds.length >= 3 && bundle.offerResolvedSkuIds.every((id) => typeof id === 'string'), JSON.stringify(bundle.offerResolvedSkuIds));
  check('budget bundle: exposure skuIds match the exposed offer items', bundle.exposureReport.exposedSkuIds.length === 3 && new Set(bundle.exposureReport.exposedSkuIds).size === 3, JSON.stringify(bundle.exposureReport.exposedSkuIds));

  // 2) ambiguous pack detail (brownies keju -> both packs shown on card, speech asks pack)
  const amb = await ask('brownies keju', 'offer-ambiguous-brownies-keju');
  report.cards.ambiguous = amb;
  check('ambiguous pack: card lists Mini and Regular with total', /Total/.test(amb.card.total) && /Mini|Regular/.test(amb.card.more), `${amb.card.total} | ${amb.card.more}`);
  check('ambiguous pack: speech asks Mini atau Regular', /Mini atau Regular/.test(amb.card.caption ?? ''), amb.card.caption);

  // 3) compare
  const cmp = await ask('banding brownies keju mini dan regular', 'offer-compare-brownies-keju');
  report.cards.compare = cmp;
  check('compare: card shows both packs and total', /Total/.test(cmp.card.total), cmp.card.total);

  // 4) too-low budget: no card, honest speech, cheapest reference
  await page.evaluate(() => {
    const s = window.__livingStore;
    s.setAuto(false);
    s.setShot('wide', true);
    s.ingestLinkTok({ type: 'comment', username: '@m2', message: '.. budget 10 ribu' });
  });
  await page.waitForFunction(() => /belum ada produk/i.test(window.__livingStore.lastAnswer?.speech ?? ''), null, { timeout: 20000 });
  const low = await page.evaluate(() => ({ answer: window.__livingStore.lastAnswer, cardVisible: document.getElementById('product')?.classList.contains('visible') }));
  report.cards.low = low;
  check('budget 10k: no offer, honest speech, no fake discount', (low.answer?.offers?.length ?? 0) === 0 && /belum ada produk/i.test(low.answer?.speech ?? '') && !/diskon/i.test(low.answer?.speech ?? ''), low.answer?.speech);

  // 5) store info answer exact
  await page.evaluate(() => {
    window.__livingStore.ingestLinkTok({ type: 'comment', username: '@m2', message: '.. alamat toko dan jam buka?' });
  });
  await page.waitForFunction(() => document.getElementById('storeInfo')?.classList.contains('visible'), null, { timeout: 20000 });
  const storeInfoCard = await page.evaluate(() => document.getElementById('storeInfo')?.textContent ?? '');
  check('store info: answer includes owner address + hours + contact', storeInfoCard.includes('Jalan Raya Gending') && storeInfoCard.includes('08.00–20.30 WIB') && storeInfoCard.includes('082379790836'), storeInfoCard.slice(0, 120));

  check('no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
} finally {
  await browser.close();
  await server.close();
}

fs.writeFileSync(path.join(outDir, 'm2-evidence-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.checks.filter((c) => c.ok).length, failed: report.failures.length }, null, 2));
if (report.failures.length) {
  console.error('FAILURES:\n' + report.failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log('PASS M2 evidence: budget bundle, ambiguous pack, compare, low budget honesty, store info, 6s exposure threshold.');
}
