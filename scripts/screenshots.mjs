import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createStaticServer } from './server-lib.mjs';

const VIEWPORTS = [
  { name: '432x768', width: 432, height: 768 },
  { name: '390x844', width: 390, height: 844 },
];
const SHOTS = ['wide', 'cctv', 'cashier', 'shelf', 'door', 'storage', 'product'];
const CANDIDATE_EXTRA = ['dialogue'];

const root = process.cwd();
const refUrl = pathToFileURL(path.resolve(root, 'assets/reference/approved-v2/Tugu-Malang-Living-Store-3D-Prototype.html')).href;
fs.mkdirSync('evidence/reference', { recursive: true });
fs.mkdirSync('evidence/candidate', { recursive: true });

const server = await createStaticServer(path.resolve(root, 'dist'), { prefix: '/scene/' });
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

const report = { generatedAt: new Date().toISOString(), candidateUrl: server.url, viewports: {}, externalRequests: [], consoleErrors: [], checks: [] };

async function capture(target, viewport, prefix, shots) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('request', (req) => requests.push(req.url()));

  await page.goto(target, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => !!window.__livingStore && document.getElementById('load').style.display === 'none', null, { timeout: 60000 });
  await page.waitForTimeout(300);

  const box = await page.evaluate(() => {
    const stage = document.getElementById('stage').getBoundingClientRect();
    const canvas = document.querySelector('#world canvas')?.getBoundingClientRect();
    return {
      stage: { x: stage.x, y: stage.y, w: stage.width, h: stage.height },
      canvas: canvas ? { x: canvas.x, y: canvas.y, w: canvas.width, h: canvas.height } : null,
      inner: { w: window.innerWidth, h: window.innerHeight },
    };
  });
  const boxOk = !!box.canvas && Math.abs(box.canvas.w - box.stage.w) < 1 && Math.abs(box.canvas.h - box.stage.h) < 1
    && Math.abs(box.stage.w - viewport.width) < 1 && Math.abs(box.stage.h - viewport.height) < 1;
  report.checks.push({ target: prefix, viewport: viewport.name, box, boxOk });
  if (!boxOk) throw new Error(`Stage/canvas does not fill portrait viewport for ${prefix} ${viewport.name}: ${JSON.stringify(box)}`);

  for (const shot of shots) {
    await page.evaluate((id) => {
      const s = window.__livingStore;
      s.pause(true);
      s.setShot(id, true);
      document.getElementById('controls')?.classList.add('hide');
      document.getElementById('menuPanel')?.setAttribute('hidden', '');
      const hint = document.getElementById('startHint');
      if (hint) hint.style.opacity = '0';
    }, shot);
    await page.waitForTimeout(220);
    const file = `evidence/${prefix}/${prefix === 'reference' ? 'ref' : 'cand'}-${viewport.name}-${shot}.png`;
    await page.screenshot({ path: file });
  }

  for (const url of requests) {
    if (url.startsWith('data:') || url.startsWith('blob:')) continue;
    if (target.startsWith('file://') && url.startsWith('file://')) continue;
    if (target.startsWith('http://127.0.0.1') && url.startsWith(server.url)) continue;
    report.externalRequests.push({ target: prefix, viewport: viewport.name, url });
  }
  if (errors.length) report.consoleErrors.push({ target: prefix, viewport: viewport.name, errors });
  await context.close();
  return { errors, requests };
}

try {
  for (const viewport of VIEWPORTS) {
    await capture(refUrl, viewport, 'reference', SHOTS);
    await capture(server.url, viewport, 'candidate', [...SHOTS, ...CANDIDATE_EXTRA]);
    report.viewports[viewport.name] = { width: viewport.width, height: viewport.height, shots: [...SHOTS, ...CANDIDATE_EXTRA] };
  }
} finally {
  await browser.close();
  await server.close();
}

fs.writeFileSync('evidence/screenshot-report.json', JSON.stringify(report, null, 2));
console.log(`Captured ${VIEWPORTS.length} viewports × ${SHOTS.length} V2 shots (+dialogue candidate).`);
if (report.externalRequests.length) {
  console.error('External requests detected:', report.externalRequests);
  process.exitCode = 1;
}
if (report.consoleErrors.length) {
  console.error('Console errors detected:', JSON.stringify(report.consoleErrors, null, 2));
  process.exitCode = 1;
}
if (!process.exitCode) console.log('PASS: full-bleed canvas, no external asset fetch, no console errors.');
