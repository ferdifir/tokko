import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { Catalog, Product, ScenePlan, StoreConfig } from '../../src/config/types';
import { CatalogService, type StoreInfoAnswer } from '../../src/commerce/catalog';
import { ActionExecutor, type ExecutorHost } from '../../src/scene/actionExecutor';
import type { ActorController } from '../../src/world/actorController';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const store = read<StoreConfig>('data/store.json');
const catalog = read<Catalog>('data/catalog.json');

function makeHost(options: { abortAtSleepCall?: number; controller?: AbortController; hangAtSleepCall?: number; hangSpeech?: boolean } = {}) {
  const log: string[] = [];
  const rigs = new Map<string, { pose: string; talkUntil: number }>();
  for (const id of ['kasir', 'pramuniaga', 'npc-1', 'npc-4', 'kurir', 'bos']) rigs.set(id, { pose: 'idle', talkUntil: 0 });
  const actors = {
    get: (id: string) => rigs.get(id),
    moveTo: async (id: string, target: string) => {
      log.push(`move:${id}:${target}`);
    },
    enter: async (id: string, target: string) => {
      log.push(`enter:${id}:${target}`);
    },
    exit: async (id: string) => {
      log.push(`exit:${id}`);
    },
    faceTarget: (id: string, target: string) => {
      log.push(`face:${id}:${target}`);
    },
    animate: (id: string, anim: string) => {
      log.push(`animate:${id}:${anim}`);
    },
    emote: (id: string, emotion: string) => {
      log.push(`emote:${id}:${emotion}`);
    },
    pose: (id: string, pose: string) => {
      const r = rigs.get(id);
      if (r) r.pose = pose;
      log.push(`pose:${id}:${pose}`);
    },
    cancelMovement: (id: string) => {
      log.push(`cancel:${id}`);
    },
  } as unknown as ActorController;

  let sleepCall = 0;
  const captions: Array<{ speaker: string; text: string }> = [];
  const products: Product[] = [];
  const offersShown: Array<import('../../src/config/types').ResolvedOffer | null> = [];
  const infoCards: Array<{ answer: StoreInfoAnswer; topic: string }> = [];
  const propPatches: Array<{ propId: string; state: string; owner?: string }> = [];
  const exposures: Array<{ skuIds: string[]; visibleMs: number }> = [];
  const speechCalls: Array<{ speaker: string; text: string }> = [];
  let speechCancelled = 0;
  const shots: string[] = [];
  const labels: string[] = [];

  const host: ExecutorHost = {
    actors,
    camera: {
      setShot: (shot) => {
        shots.push(shot);
      },
      activeShot: 'wide',
    },
    ui: {
      setShotLabel: (shot) => labels.push(shot),
      showCaption: (speaker, text) => captions.push({ speaker, text }),
      hideCaption: () => {
        captions.length = 0;
      },
      showProduct: (p, offer) => {
        products.push(p);
        offersShown.push(offer ?? null);
      },
      clearProduct: () => undefined,
      showStoreInfo: (answer, topic) => infoCards.push({ answer, topic }),
      clearStoreInfo: () => undefined,
    },
    speech: {
      speak: (req: { speaker: string; text: string }) => {
        speechCalls.push({ speaker: req.speaker, text: req.text });
        return options.hangSpeech ? new Promise<void>(() => undefined) : Promise.resolve();
      },
      cancel: () => {
        speechCancelled += 1;
      },
    } as never,
    catalog: new CatalogService(catalog),
    store,
    getSimTime: () => 10,
    characterNames: { kasir: 'Mbak Nara', pramuniaga: 'Mas Dimas' },
    characterPitch: { kasir: { pitch: 1.1, rate: 1.02 } },
    onPropPatch: (propId, state, owner) => propPatches.push({ propId, state, owner }),
    onExposure: (skuIds, visibleMs) => exposures.push({ skuIds, visibleMs }),
    sleep: (_ms, signal) => {
      sleepCall += 1;
      if (options.hangAtSleepCall === sleepCall) return new Promise<void>(() => undefined);
      if (options.abortAtSleepCall === sleepCall) {
        options.controller?.abort();
        return new Promise<void>(() => undefined);
      }
      if (signal.aborted) return Promise.reject(new Error('aborted'));
      return Promise.resolve();
    },
  };
  return { host, log, captions, products, offersShown, infoCards, propPatches, exposures, speechCalls, shots, labels, get speechCancelled() { return speechCancelled; } };
}

describe('ActionExecutor seams', () => {
  it('executes phone scene plan end to end with prop lifecycle and product exposure', async () => {
    const plan = read<ScenePlan>('fixtures/scene-valid-phone.json');
    const h = makeHost();
    const executor = new ActionExecutor(h.host);
    const outcome = await executor.execute(plan, new AbortController().signal);
    expect(outcome).toMatchObject({ sceneId: 'sc-phone-1', status: 'completed' });
    expect(h.propPatches).toEqual([
      { propId: 'phone', state: 'held', owner: 'kasir' },
      { propId: 'phone', state: 'home', owner: undefined },
    ]);
    expect(h.speechCalls.map((s) => s.text)).toContain('Nara, bagaimana penjualan hari ini? Etalase sudah rapi?');
    expect(h.products[0]?.id).toBe('regular-avocado');
    expect(h.exposures[0]).toEqual({ skuIds: ['regular-avocado'], visibleMs: 6000 });
    expect(h.shots).toEqual(['cashier', 'product']);
  });

  it('releases held phone prop and cancels on abort mid-scene', async () => {
    const plan = read<ScenePlan>('fixtures/scene-valid-phone.json');
    const controller = new AbortController();
    const h = makeHost({ abortAtSleepCall: 3, controller });
    const executor = new ActionExecutor(h.host);
    const outcome = await executor.execute(plan, controller.signal);
    expect(outcome.status).toBe('cancelled');
    expect(h.propPatches).toEqual([{ propId: 'phone', state: 'held', owner: 'kasir' }, { propId: 'phone', state: 'home', owner: undefined }]);
    expect(h.host.actors.get('kasir')?.pose).toBe('idle');
  });

  it('fails a step on timeout and cleans up speech', async () => {
    const plan: ScenePlan = {
      schemaVersion: 2,
      sceneId: 'timeout-test',
      requestId: 'r-timeout',
      worldRevision: 1,
      planKind: 'service',
      title: 'Timeout test',
      storySummary: 'Uji timeout langkah.',
      threadId: null,
      steps: [
        { action: 'camera', timeoutMs: 200, shot: 'wide', durationMs: 200 },
        { action: 'speak', timeoutMs: 250, actorId: 'kasir', text: 'Halo semua.', tone: 'friendly' },
      ],
      actorGenerations: { kasir: 1 },
    };
    const h = makeHost({ hangSpeech: true });
    const executor = new ActionExecutor(h.host);
    const outcome = await executor.execute(plan, new AbortController().signal);
    expect(outcome.status).toBe('failed');
    expect(outcome.reason).toBe('step timeout');
  });

  it('renders exact store info from owner data', async () => {
    const plan = read<ScenePlan>('fixtures/scene-valid-store-info.json');
    const h = makeHost();
    const executor = new ActionExecutor(h.host);
    const outcome = await executor.execute(plan, new AbortController().signal);
    expect(outcome.status).toBe('completed');
    expect(h.infoCards).toHaveLength(1);
    const answer = h.infoCards[0]!.answer;
    expect(answer.lines.join(' ')).toContain(store.storeInfo.address);
    expect(answer.lines.join(' ')).toContain(store.storeInfo.hoursDisplay);
    expect(answer.lines.join(' ')).toContain(store.storeInfo.contact);
    expect(h.speechCalls.some((s) => s.text.includes(store.storeInfo.address))).toBe(true);
    expect(h.speechCalls.some((s) => s.text.includes(store.storeInfo.hoursDisplay))).toBe(true);
    expect(h.speechCalls.some((s) => s.text.includes(store.storeInfo.contact))).toBe(true);
  });

  it('keeps multi-item bundle offers on the card and counts exposure for every SKU', async () => {
    const plan: ScenePlan = {
      schemaVersion: 2,
      sceneId: 'bundle-offer-test',
      requestId: 'r-bundle',
      worldRevision: 1,
      planKind: 'service',
      title: 'Saran budget',
      storySummary: 'Kartu menampilkan dua kotak sesuai budget.',
      threadId: null,
      actorGenerations: { kasir: 1 },
      steps: [
        { action: 'camera', timeoutMs: 200, shot: 'product', targetId: 'promo_table', durationMs: 200 },
        {
          action: 'offer',
          timeoutMs: 12000,
          actorId: 'kasir',
          skuIds: ['mini-brownies-keju', 'bakpia-keju'],
          style: 'bundle',
        },
      ],
    };
    const h = makeHost();
    const executor = new ActionExecutor(h.host);
    const outcome = await executor.execute(plan, new AbortController().signal);
    expect(outcome.status).toBe('completed');
    expect(h.products).toHaveLength(1);
    expect(h.offersShown[0]?.items.map((i) => i.skuId)).toEqual(['mini-brownies-keju', 'bakpia-keju']);
    expect(h.offersShown[0]?.totalIDR).toBe(22000 + 30000);
    expect(h.exposures).toEqual([{ skuIds: ['mini-brownies-keju', 'bakpia-keju'], visibleMs: 6000 }]);
  });

  it('does not count exposure when the offer is cancelled before the 6s threshold', async () => {
    const plan: ScenePlan = {
      schemaVersion: 2,
      sceneId: 'bundle-cancel-test',
      requestId: 'r-bundle-cancel',
      worldRevision: 1,
      planKind: 'service',
      title: 'Saran budget',
      storySummary: 'Kartu dibatalkan sebelum 6 detik.',
      threadId: null,
      actorGenerations: { kasir: 1 },
      steps: [
        { action: 'camera', timeoutMs: 200, shot: 'product', targetId: 'promo_table', durationMs: 200 },
        {
          action: 'offer',
          timeoutMs: 12000,
          actorId: 'kasir',
          skuIds: ['mini-brownies-keju'],
          style: 'detail',
        },
      ],
    };
    const controller = new AbortController();
    // sleep call 1: camera duration, call 2: offer hold (abort before it finishes)
    const h = makeHost({ abortAtSleepCall: 2, controller });
    const executor = new ActionExecutor(h.host);
    const outcome = await executor.execute(plan, controller.signal);
    expect(outcome.status).toBe('cancelled');
    expect(h.exposures).toEqual([]);
  });

  it('handles enter/exit lifecycle for boss fixture', async () => {
    const plan = read<ScenePlan>('fixtures/scene-valid-boss-enter-exit.json');
    const h = makeHost();
    const executor = new ActionExecutor(h.host);
    const outcome = await executor.execute(plan, new AbortController().signal);
    expect(outcome.status).toBe('completed');
    expect(h.log).toContain('enter:bos:counter_customer');
    expect(h.log).toContain('exit:bos');
    expect(h.speechCalls.map((s) => s.text)).toContain('Belum ada data transaksi di layar, Pak. Kita bantu orang kenal produk dulu.');
  });
});
