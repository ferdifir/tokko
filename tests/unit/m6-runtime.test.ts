import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, CharactersConfig, LinkTokEvent, StoreConfig } from '../../src/config/types';
import { AliasRegistry, createInitialState, reduce } from '../../src/core/reducer';
import { AdaptiveQuality, CommentRate, FramePacer, PerformanceMonitor } from '../../src/runtime/performance';
import { SpeechService } from '../../src/audio/speech';

describe('M6 frame pacing and performance limits', () => {
  it.each([60, 90, 120])('paces near 30 FPS on a %d Hz display and skips missed frames', (hz) => {
    const pacer = new FramePacer();
    pacer.reset(0);
    let frames = 0;
    for (let i = 0; i < hz * 5; i++) if (pacer.take(i * 1000 / hz, 30) !== null) frames++;
    expect(frames).toBe(150);
    expect(pacer.take(15000, 30)).toBeGreaterThan(10_000);
    expect(pacer.take(15000, 30)).toBeNull();
    pacer.reset(15000);
    expect(pacer.take(15016, 30)).toBe(16);
  });

  it('drops auto quality after sustained slow rendering and keeps manual preferences', () => {
    const monitor = new PerformanceMonitor();
    const quality = new AdaptiveQuality();
    for (let i = 0; i < 199; i++) expect(monitor.frame(50)).toBeNull();
    const slowFps = monitor.frame(50)!;
    expect(slowFps).toBe(20);
    expect(quality.observe(slowFps)).toBe(true);
    expect(quality.tier).toBe('low');
    expect(quality.observe(45)).toBe(false);
    expect(quality.select('high')).toBe('high');
    expect(quality.observe(10)).toBe(false);
    expect(monitor.snapshot()).toMatchObject({ frames: 200, averageFps: 20, p95FrameMs: 50 });
  });

  it('limits burst comments separately from per-viewer cooldown', () => {
    const limit = new CommentRate();
    for (let i = 0; i < 30; i++) expect(limit.accept(i)).toBe(true);
    expect(limit.accept(999)).toBe(false);
    expect(limit.accept(1000)).toBe(true);
    expect(limit.accept(1000)).toBe(false);
    limit.reset();
    expect(limit.accept(1000)).toBe(true);
  });
});

describe('M6 simulated twelve-hour state rehearsal', () => {
  it('releases surplus viewer proxy slots after an adaptive cap reduction', () => {
    const store = JSON.parse(fs.readFileSync('data/store.json', 'utf8')) as StoreConfig;
    const characters = JSON.parse(fs.readFileSync('data/characters.json', 'utf8')) as CharactersConfig;
    const catalog = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8')) as Catalog;
    const env = { store, characters, aliasRegistry: new AliasRegistry(300, 90_000, 4), paused: false };
    let state = createInitialState(store, characters, catalog, 'm6-proxy-limit');
    for (const actor of Object.values(state.actors)) {
      if (actor.role === 'fictional_customer') actor.lifecycle = 'inactive';
    }
    for (let i = 1; i <= 4; i++) {
      const alias = env.aliasRegistry.touch(`@review-${i}`, 1000 + i, true);
      const slot = state.actors[`visitor-${i}`]!;
      slot.lifecycle = 'active_browse';
      slot.viewerAlias = alias.alias;
      slot.proxySeenAt = 1000 + i;
    }
    state = reduce(state, { type: 'set_quality', quality: 'low' }, env).state;
    for (const nowMs of [2000, 3000]) {
      const out = reduce(state, { type: 'tick', nowMs }, env);
      const exit = out.events.find((event) => event.kind === 'pop_exit');
      if (!exit || exit.kind !== 'pop_exit') throw new Error('missing controlled exit');
      expect(exit.actorId).toMatch(/^visitor-/);
      state = reduce(out.state, { type: 'pop_done', actorId: exit.actorId, generation: exit.generation, outcome: 'left', nowMs }, env).state;
    }
    expect(Object.values(state.actors).filter((actor) => actor.lifecycle !== 'inactive')).toHaveLength(4);
  });

  it('keeps transport burst, aliases, queue and actor pool bounded through a long session', () => {
    const store = JSON.parse(fs.readFileSync('data/store.json', 'utf8')) as StoreConfig;
    const characters = JSON.parse(fs.readFileSync('data/characters.json', 'utf8')) as CharactersConfig;
    const catalog = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8')) as Catalog;
    const env = { store, characters, aliasRegistry: new AliasRegistry(300, 90_000, 4), paused: false };
    let state = createInitialState(store, characters, catalog, 'm6-rehearsal');
    const rate = new CommentRate();
    let queuePeak = 0;
    let rejected = 0;
    const receive = (event: LinkTokEvent, now: number) => {
      if (event.type === 'comment' && !rate.accept(now)) {
        rejected++;
        return;
      }
      state = reduce(state, { type: 'linktok', event, receivedAt: now }, env).state;
      queuePeak = Math.max(queuePeak, state.pendingComments.length);
    };
    for (let second = 0; second < 60; second++) {
      for (let i = 0; i < 35; i++) receive({ type: 'comment', username: `@burst-${second}-${i}`, message: '.. alamat toko?' }, second * 1000);
      for (let i = 0; i < 100; i++) receive({ type: 'like', username: '@burst-like', count: 1 }, second * 1000);
      receive({ type: 'room', count: 5 }, second * 1000);
    }
    expect(rejected).toBe(300);
    expect(queuePeak).toBe(store.defaults.maxPendingComments);
    const rigs = Object.keys(state.actors).length;
    for (let now = 60_000; now <= 12 * 3_600_000; now += 1000) {
      if (now % 60_000 === 0) receive({ type: 'room', count: now % 120_000 === 0 ? 0 : 5 }, now);
      const tick = reduce(state, { type: 'tick', nowMs: now, simTimeMs: now }, env);
      state = tick.state;
      for (const event of tick.events) {
        if (event.kind !== 'pop_enter' && event.kind !== 'pop_move' && event.kind !== 'pop_exit') continue;
        const outcome = event.kind === 'pop_enter' ? 'arrived' : event.kind === 'pop_move' ? 'moved' : 'left';
        state = reduce(state, { type: 'pop_done', actorId: event.actorId, generation: event.generation, outcome, nowMs: now }, env).state;
      }
      if (now % 100_000 === 0) {
        expect(Object.keys(state.actors)).toHaveLength(rigs);
        expect(Object.values(state.actors).filter((actor) => actor.lifecycle !== 'inactive').length).toBeLessThanOrEqual(state.population.cap);
        expect(env.aliasRegistry.size).toBeLessThanOrEqual(300);
      }
    }
    expect(state.pendingComments).toHaveLength(0);
  });
});

describe('M6 native speech failure', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('cancels a stuck engine and detaches its listener on teardown', async () => {
    vi.useFakeTimers();
    const engine = {
      getVoices: () => [{ lang: 'id-ID' }],
      addEventListener: vi.fn(), removeEventListener: vi.fn(), speak: vi.fn(), cancel: vi.fn(),
    };
    vi.stubGlobal('window', { speechSynthesis: engine, setTimeout, clearTimeout });
    vi.stubGlobal('SpeechSynthesisUtterance', class {});
    const caption = vi.fn();
    const service = new SpeechService(caption);
    service.setEnabled(true);
    const pending = service.speak({ speaker: 'Nara', text: 'Selamat datang.' });
    expect(engine.speak).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    await pending;
    expect(engine.cancel).toHaveBeenCalledTimes(1);
    service.dispose();
    expect(engine.removeEventListener).toHaveBeenCalledWith('voiceschanged', engine.addEventListener.mock.calls[0]![1]);
    expect(caption).toHaveBeenLastCalledWith('', '');
  });

  it('holds a readable caption when no Indonesian voice is installed', async () => {
    vi.useFakeTimers();
    const engine = { getVoices: () => [{ lang: 'en-US' }], speak: vi.fn(), cancel: vi.fn() };
    vi.stubGlobal('window', { speechSynthesis: engine, setTimeout, clearTimeout });
    const caption = vi.fn();
    const service = new SpeechService(caption);
    service.setEnabled(true);
    const pending = service.speak({ speaker: 'Nara', text: 'Selamat datang.' });
    expect(engine.speak).not.toHaveBeenCalled();
    expect(caption).toHaveBeenCalledWith('Nara', 'Selamat datang.');
    await vi.advanceTimersByTimeAsync(1800);
    await pending;
    service.dispose();
  });
});
