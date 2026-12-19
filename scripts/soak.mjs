import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createStaticServer } from './server-lib.mjs';

const { values } = parseArgs({
  options: {
    seconds: { type: 'string', default: '14400' },
    'sample-seconds': { type: 'string', default: '60' },
    output: { type: 'string', default: 'evidence/soak-report.json' },
    browser: { type: 'string' },
  },
});
const seconds = Number(values.seconds);
const interval = Number(values['sample-seconds']);
if (!Number.isInteger(seconds) || seconds < 15 || seconds > 86_400 || !Number.isInteger(interval) || interval < 5 || interval > seconds) {
  throw new Error('Use 15–86400 seconds and a sample interval between 5 seconds and the total duration.');
}
const chrome = values.browser ?? ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((file) => fs.existsSync(file));
if (!chrome) throw new Error('Pass --browser with the Chromium executable path.');
const server = await createStaticServer(path.resolve('dist'), { prefix: '/scene/' });
let browser;
const errors = [];
const samples = [];
let errorCount = 0;
const noteError = (message) => {
  errorCount++;
  if (errors.length < 20) errors.push(message);
};
let started;
try {
  browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (error) => noteError(String(error)));
  page.on('crash', () => noteError('Browser page crashed.'));
  page.on('console', (message) => {
    if (message.type() === 'error') noteError(message.text());
  });
  page.on('request', (request) => {
    if (!request.url().startsWith(server.url) && !/^(?:data|blob):/.test(request.url())) noteError('Unexpected network request.');
  });
  await page.goto(server.url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__livingStore && document.getElementById('load').style.display === 'none', null, { timeout: 60_000 });
  started = performance.now();
  const deadline = started + seconds * 1000;
  let nextSample = started;
  let nextEvent = started;
  let sequence = 0;
  do {
    const now = performance.now();
    if (now >= nextEvent && now < deadline) {
      await page.evaluate((n) => {
        const api = window.__livingStore;
        api.ingestLinkTok({ type: 'room', count: n % 3 === 0 ? 0 : 4 });
        api.ingestLinkTok({ type: 'join', username: `@soak-${n % 50}` });
        api.ingestLinkTok({ type: 'comment', username: `@soak-${n % 50}`, message: n % 2 ? '.. alamat toko?' : '.. budget 50 ribu' });
        for (let i = 0; i < 20; i++) api.ingestLinkTok({ type: 'like', count: 1, username: '@soak-like' });
      }, sequence++);
      nextEvent = now + 15_000;
    }
    if (now >= nextSample || now >= deadline) {
      const state = await page.evaluate(() => window.__livingStore.diagnostics());
      samples.push({ elapsedSeconds: Number(((now - started) / 1000).toFixed(2)), ...state });
      nextSample = now + interval * 1000;
      if (!state.loopActive || state.webgl !== 'active' || state.queuePeak > 20 || state.aliases > 300 || state.activeActors > state.rigPool) {
        noteError('Runtime exceeded a bound or stopped rendering.');
      }
      console.log(`${samples.at(-1).elapsedSeconds}s: ${state.recentFps ?? state.averageFps ?? '-'} FPS, ${state.activeActors} actors, ${state.textures} textures.`);
    }
    if (now >= deadline || errorCount > 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(nextEvent, nextSample, deadline) - performance.now())));
  } while (true);
} catch (error) {
  noteError(String(error));
} finally {
  try {
    await browser?.close();
  } finally {
    await server.close();
    const output = path.resolve(values.output);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify({
      target: 'Chromium software WebGL, synthetic LinkTok events, local TTS captions',
      durationRequestedSeconds: seconds,
      durationObservedSeconds: samples.at(-1)?.elapsedSeconds ?? 0,
      generatedAt: new Date().toISOString(), errorCount, errors, samples,
    }, null, 2) + '\n');
    if (errorCount || !samples.length || samples.at(-1).elapsedSeconds < seconds) process.exitCode = 1;
  }
}
