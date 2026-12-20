import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import type { Catalog, CharactersConfig, ScenePlan, StoreConfig, ValidationContext, WorldState } from '../../src/config/types';
import { AliasRegistry, createInitialState, reduce } from '../../src/core/reducer';
import { KiosApiGateway } from '../../src/director/kiosGateway';
import { AiDirector } from '../../src/director/aiDirector';
import { GatewayError, HttpsSceneGateway, parseGatewayUrl } from '../../src/director/aiGateway';
import { buildDirectorInput, DirectorMemory } from '../../src/director/aiStory';
import { inspectAiPlan } from '../../src/director/aiValidation';
import { commentSignal, localCommentDecision } from '../../src/director/commentReview';
import { buildIntent } from '../../src/security/sanitize';
import { NavGraph } from '../../src/world/nav';

const read = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;
const store = read<StoreConfig>('data/store.json');
const catalog = read<Catalog>('data/catalog.json');
const characters = read<CharactersConfig>('data/characters.json');
const nav = new NavGraph(store);

function context(state: WorldState): ValidationContext {
  const entries = Object.entries(state.actors);
  return {
    worldRevision: state.revision,
    actors: Object.keys(state.actors),
    actorRoles: Object.fromEntries(entries.map(([id, actor]) => [id, actor.role])),
    actorState: Object.fromEntries(entries.map(([id, actor]) => [id, actor.lifecycle])),
    actorGenerations: Object.fromEntries(entries.map(([id, actor]) => [id, actor.generation])),
    propIds: store.props.map((prop) => prop.id),
    propHome: Object.fromEntries(store.props.map((prop) => [prop.id, prop.home])),
    offerIds: [],
    maxActors: state.population.cap,
    cameraIds: store.cameras.map((camera) => camera.id),
    waypoints: store.waypoints.map((waypoint) => waypoint.id),
    zoneIds: store.zones.map((zone) => zone.id),
    soundIds: ['phone_ring'],
    enterableActorIds: entries.filter(([, actor]) => actor.lifecycle === 'inactive' && actor.role.startsWith('fictional')).map(([id]) => id),
    skuIds: catalog.products.map((product) => product.id),
    catalog,
    storeInfo: store.storeInfo,
  };
}

function setup() {
  const state = createInitialState(store, characters, catalog, 'ai-test', 'high');
  const snapshot = context(state);
  const memory = new DirectorMemory();
  const input = buildDirectorInput('director-request', state, snapshot, memory.snapshot(0), null);
  const plan: ScenePlan = {
    schemaVersion: 2, sceneId: 'rak-bercerita', requestId: input.requestId,
    worldRevision: input.worldRevision, planKind: 'story',
    title: 'Rak bercerita', storySummary: 'Manajer mengajak staf menata etalase seperti buku cerita.',
    threadId: 'rak-buku',
    actorGenerations: { bos: state.actors.bos.generation, kasir: state.actors.kasir.generation },
    steps: [
      { action: 'enter', actorId: 'bos', targetId: 'junction', timeoutMs: 7500 },
      { action: 'face', actorId: 'bos', targetId: 'kasir', timeoutMs: 700 },
      { action: 'speak', actorId: 'bos', text: 'Bagaimana kalau etalase ini menceritakan perjalanan rasa?', tone: 'curious', timeoutMs: 7000 },
      { action: 'offer', actorId: 'kasir', skuIds: ['regular-avocado'], style: 'detail', timeoutMs: 8000 },
      { action: 'exit', actorId: 'bos', timeoutMs: 8000 },
    ],
  };
  const inspect = (value: unknown, current = state) => inspectAiPlan(value, input, current, context(current), store, nav);
  return { state, input, plan, inspect, memory };
}

describe('AI scene projection and validation', () => {
  it('builds distinct contexts without viewer identity, raw message, or store contacts', () => {
    const { state, input, plan, memory } = setup();
    memory.record(plan, 1000, true);
    memory.noteViewer({ kind: 'store_info', topic: 'hours', skuIds: [] }, 1000);
    const next = {
      ...state, mode: 'OBSERVE' as const, revision: 5,
      pendingComments: [{ kind: 'social' as const, id: 'raw-session-id', query: 'viewer private query', viewerAlias: '@private', receivedAt: 2000 }],
    };
    const contextual = buildDirectorInput('second', next, context(next), memory.snapshot(2000), memory.viewerContext(2000));
    expect(contextual.mode).toBe('OBSERVE');
    expect(contextual.story.threads).toEqual([{ id: 'rak-buku', summary: plan.storySummary }]);
    expect(contextual.viewer).toEqual({ kind: 'store_info', topic: 'hours', skuIds: [] });
    for (const privateValue of ['@private', 'viewer private query', 'raw-session-id', store.storeInfo.contact, store.storeInfo.address]) {
      expect(JSON.stringify(contextual)).not.toContain(privateValue);
    }
    expect(contextual.actors.every((actor) => actor.role !== 'viewer_proxy')).toBe(true);
    expect(input.story.threads).toEqual([]);
    expect(memory.snapshot(601_001).threads).toEqual([]);
    expect(memory.viewerContext(91_001)).toBeNull();
  });

  it('accepts composed cast and prop scenes, rejects stale generations and fabricated claims', () => {
    const { state, plan, inspect } = setup();
    expect(inspect(plan).kind).toBe('valid');
    const phone: ScenePlan = {
      ...plan, planKind: 'phone', actorGenerations: { kasir: state.actors.kasir.generation },
      steps: [
        { action: 'prop', actorId: 'kasir', propId: 'phone', verb: 'pick', timeoutMs: 1500 },
        { action: 'phone_voice', actorId: 'kasir', callerRole: 'fictional_manager', text: 'Susun warna kemasan seperti pelangi, ya.', tone: 'friendly', timeoutMs: 6000 },
        { action: 'prop', actorId: 'kasir', propId: 'phone', verb: 'place', timeoutMs: 1500 },
        { action: 'store_info', actorId: 'kasir', topic: 'hours', timeoutMs: 15000 },
      ],
    };
    expect(inspect(phone).kind).toBe('valid');
    expect(inspect({ ...phone, steps: phone.steps.slice(1) }).kind).toBe('invalid');
    expect(inspect({ ...plan, requestId: 'wrong' }).kind).toBe('invalid');
    expect(inspect({ ...plan, worldRevision: state.revision + 1 }).kind).toBe('invalid');
    expect(inspect(plan, { ...state, revision: state.revision + 1 }).kind).toBe('valid');
    expect(inspect(plan, { ...state, actors: { ...state.actors, bos: { ...state.actors.bos, generation: 2 } } }).kind).toBe('invalid');
    expect(inspect({ ...plan, storySummary: 'Hubungi www.example.com ya' }).kind).toBe('invalid');
    expect(inspect({ ...plan, title: '<img>' }).kind).toBe('invalid');
    expect(inspect({
      ...plan, steps: plan.steps.map((step) => step.action === 'speak' ? { ...step, text: 'Diskon harga Rp10.000.' } : step),
    }).kind).toBe('invalid');
    expect(inspect({
      ...plan, steps: plan.steps.map((step) => step.action === 'enter' ? { ...step, targetId: 'counter_staff' } : step),
    }).kind).toBe('invalid');
  });

  it('keeps the cashier available while a population actor is moving', () => {
    const { state } = setup();
    const moving = { ...state, population: {
      ...state.population, moving: { actorId: 'npc-1', generation: state.actors['npc-1']!.generation },
    } };
    const input = buildDirectorInput('moving', moving, context(moving), new DirectorMemory().snapshot(0), null);
    expect(input.actors.some((actor) => actor.id === 'kasir')).toBe(true);
    expect(input.actors.some((actor) => actor.id === 'npc-1')).toBe(false);
  });

  it('carries an AI viewer move through Kios normalization and enforces available browsing spots', async () => {
    const { state, plan } = setup();
    state.actors['visitor-1'] = {
      ...state.actors['visitor-1']!, lifecycle: 'active_browse', waypoint: 'left_front', viewerAlias: 'private-viewer',
    };
    const memory = new DirectorMemory();
    const input = buildDirectorInput(plan.requestId, state, context(state), memory.snapshot(0), null);
    expect(JSON.stringify(input)).not.toContain('private-viewer');
    const targetId = input.capabilities.viewerBrowseWaypoints[0]!;
    const step = { action: 'move' as const, actorId: 'visitor-1', targetId, timeoutMs: 12000 };
    const scene = { ...plan, actorGenerations: { 'visitor-1': state.actors['visitor-1'].generation }, steps: [step] };
    const inspect = (raw: unknown) => inspectAiPlan(raw, input, state, context(state), store, nav);
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ message: { content: JSON.stringify({ ...scene, planKind: 'browse' }) } }],
    }));
    const gateway = new KiosApiGateway('https://provider.example/complete', 'ephemeral.fixture', 'model-fixture', request);
    const normalized = await gateway.plan(input, false, new AbortController().signal);
    expect(normalized).toMatchObject({ steps: [step], actorGenerations: scene.actorGenerations });
    expect(inspect(normalized).kind).toBe('valid');
    expect(inspect({ ...scene, steps: [{ ...step, targetId: state.actors['npc-1']!.waypoint }] }).kind).toBe('invalid');
    expect(inspect({ ...scene, steps: [{ action: 'speak', actorId: 'visitor-1', timeoutMs: 1000, text: 'Halo', tone: 'friendly' }] }).kind).toBe('invalid');
  });

  it.each([['like', 'wave'], ['gift', 'nod']] as const)(
    'requires a visible gesture for aggregate %s cues and validates the moving camera', (kind, animation) => {
      const { state, plan } = setup();
      const memory = new DirectorMemory();
      const input = buildDirectorInput(plan.requestId, state, context(state), memory.snapshot(0), null, { kind, count: 17 });
      expect(input.audience).toEqual({ kind, count: 17 });
      const frame = { action: 'frame' as const, actorId: 'kasir', azimuth: -35, sweep: 47, elevation: 20, distance: 2.8, fov: 36, durationMs: 1600, timeoutMs: 2200 };
      const reaction: ScenePlan = {
        ...plan, planKind: 'social', actorGenerations: { kasir: state.actors.kasir.generation },
        steps: [frame, { action: 'animate', actorId: 'kasir', animation, durationMs: 1200, timeoutMs: 1500 }],
      };
      const inspect = (raw: unknown) => inspectAiPlan(raw, input, state, context(state), store, nav);
      expect(inspect(reaction).kind).toBe('valid');
      expect(inspect({ ...reaction, steps: [{ ...frame, sweep: 90 }, reaction.steps[1]] }).kind).toBe('invalid');
      expect(inspect({ ...reaction, steps: [
        frame, { action: 'speak', actorId: 'kasir', text: 'Terima kasih sudah menemani!', tone: 'friendly', timeoutMs: 4000 },
      ] }).kind).toBe('invalid');
      expect(inspect({ ...reaction, actorGenerations: { kasir: state.actors.kasir.generation + 1 } }).kind).toBe('invalid');
    },
  );

  it('suppresses recent repeated dialogue and leaves later or fresh lines available', () => {
    const memory = new DirectorMemory();
    memory.noteLine('Warna di rak ini tampak seperti halaman buku cerita.', 1000);
    expect(memory.repeatsLine('Warna di rak ini tampak seperti halaman buku dongeng!', 4000)).toBe(true);
    expect(memory.repeatsLine('Mari pindahkan pita ke meja.', 4000)).toBe(false);
    expect(memory.repeatsLine('Warna di rak ini tampak seperti halaman buku cerita.', 301001)).toBe(false);
  });

  it('reserves cast slots atomically and retires unused leases on cancellation', () => {
    const { state, plan } = setup();
    const env = { store, characters, aliasRegistry: new AliasRegistry(300, 90_000, 4), paused: false };
    const action = { type: 'start_scene', sceneId: plan.sceneId, deadlineMs: 20000, reserveActors: ['bos'] } as const;
    const started = reduce(state, { ...action, reserveActors: [...action.reserveActors] }, env).state;
    expect(started.actors.bos.lifecycle).toBe('reserved');
    const ticked = reduce(started, { type: 'tick', nowMs: 25000, simTimeMs: 25000 }, env);
    expect(ticked.events).toEqual([]);
    const ended = reduce(ticked.state, { type: 'finish_scene', sceneId: plan.sceneId }, env).state;
    expect(ended.actors.bos.lifecycle).toBe('inactive');
    expect(ended.actors.bos.generation).toBe(state.actors.bos.generation + 1);
    expect(reduce({ ...state, population: { ...state.population, cap: 6 } }, {
      ...action, reserveActors: ['bos'],
    }, env).state.active).toBeNull();
  });
});

describe('AI request admission and fallback', () => {
  afterEach(() => vi.useRealTimers());

  it('repairs once, counts both calls, and respects the session cap', async () => {
    const { input, plan, inspect } = setup();
    let now = 0;
    const gateway = { plan: vi.fn().mockResolvedValueOnce({ invalid: true }).mockResolvedValueOnce(plan) };
    const director = new AiDirector(() => now);
    expect(director.tryPlan(input, inspect)).toBeNull();
    director.enable(gateway, 2);
    const result = director.tryPlan(input, inspect);
    expect(director.tryPlan(input, inspect)).toBeNull();
    expect(await result).toEqual(plan);
    expect(gateway.plan.mock.calls.map((args) => args[1])).toEqual([false, true]);
    expect(director.status()).toMatchObject({ sessionCalls: 2, callsHour: 2, limited: true, health: 'ready' });
    now = 20_000;
    expect(director.tryPlan(input, inspect)).toBeNull();
  });

  it('times out and opens a circuit after three failures, then probes after cooldown', async () => {
    vi.useFakeTimers();
    const { input, inspect } = setup();
    const gateway = { plan: vi.fn((_input, _repair, signal: AbortSignal) => new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })) };
    const director = new AiDirector(() => Date.now());
    director.enable(gateway, 10);
    for (let i = 0; i < 3; i++) {
      const pending = director.tryPlan(input, inspect);
      expect(pending).not.toBeNull();
      await vi.advanceTimersByTimeAsync(8000);
      expect(await pending).toBeNull();
      if (i < 2) await vi.advanceTimersByTimeAsync(7000);
    }
    expect(gateway.plan).toHaveBeenCalledTimes(3);
    expect(director.status()).toMatchObject({ health: 'degraded', pending: false });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(director.tryPlan(input, inspect)).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    const probe = director.tryPlan(input, inspect);
    expect(probe).not.toBeNull();
    director.cancel();
    expect(await probe).toBeNull();
    expect(gateway.plan).toHaveBeenCalledTimes(4);
  });

  it('counts rolling failures across successful requests until a recovery probe succeeds', async () => {
    const { input, plan, inspect } = setup();
    let now = 0;
    const gateway = { plan: vi.fn()
      .mockRejectedValueOnce(new GatewayError('network')).mockResolvedValueOnce(plan)
      .mockRejectedValueOnce(new GatewayError('network')).mockResolvedValueOnce(plan)
      .mockRejectedValueOnce(new GatewayError('network')).mockResolvedValueOnce(plan) };
    const director = new AiDirector(() => now);
    director.enable(gateway, 10);
    for (let i = 0; i < 5; i++) {
      expect(await director.tryPlan(input, inspect)).toEqual(i % 2 === 0 ? null : plan);
      now += 15_000;
    }
    expect(director.tryPlan(input, inspect)).toBeNull();
    now += 45_000;
    expect(await director.tryPlan(input, inspect)).toEqual(plan);
    expect(director.status()).toMatchObject({ pausedUntil: null, health: 'ready' });
  });

  it('backs off on rate limit, refuses an invalid session token and discards cancelled results', async () => {
    const { input, plan, inspect } = setup();
    let now = 0;
    const gateway = { plan: vi.fn()
      .mockRejectedValueOnce(new GatewayError('rate', 70_000))
      .mockRejectedValueOnce(new GatewayError('auth')) };
    const director = new AiDirector(() => now);
    director.enable(gateway, 10);
    expect(await director.tryPlan(input, inspect)).toBeNull();
    now = 69_999;
    expect(director.tryPlan(input, inspect)).toBeNull();
    now++;
    expect(await director.tryPlan(input, inspect)).toBeNull();
    now += 20_000;
    expect(director.tryPlan(input, inspect)).toBeNull();
    director.enable({ plan: async () => plan }, 10);
    const pending = director.tryPlan(input, inspect);
    expect(pending).not.toBeNull();
    director.cancel();
    expect(await pending).toBeNull();
  });
});

describe('comment heartbeat review', () => {
  const comment = (message: string, index: number) =>
    commentSignal(buildIntent(message, 'private-alias', 'private-id', 0)!, index, catalog);

  it('batches only derived signals and honors one decision per comment under the shared cap', async () => {
    const comments = [comment('alamat toko?', 0), comment('😂😂', 1)];
    const response = { decisions: [
      { index: 1, decision: 'respond', line: 'Hai, Kak!', frame: { azimuth: 0, sweep: 150, elevation: 15, distance: 2, fov: 40 } },
      { index: 0, decision: 'skip', line: 'Jangan dibaca' },
    ] };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(response));
    const director = new AiDirector(() => 0);
    director.enable(new HttpsSceneGateway('https://gateway.example/plan', 'ephemeral.test', fetchMock), 1);
    expect(await director.tryReview(comments)).toEqual([{ decision: 'skip' }, { decision: 'respond', line: 'Hai, Kak!' }]);
    const body = String(fetchMock.mock.calls[0]?.[1]?.body);
    expect(JSON.parse(body)).toMatchObject({
      protocol: 'tokko-director-v1', operation: 'review_comments',
      input: { comments: [
        { index: 0, kind: 'store_info', topic: 'address', mentionsProduct: false, readsAsQuestion: true, hasWords: true },
        { index: 1, kind: 'product_detail', mentionsProduct: false, readsAsQuestion: false, hasWords: false },
      ] },
    });
    expect(body).not.toMatch(/alamat toko|private-|😂/);
    expect(director.tryReview(comments)).toBeNull();
    expect(director.status()).toMatchObject({ limited: true, sessionCalls: 1 });
  });

  it('carries a grounded reply through the direct Kios provider and the decision parser', async () => {
    const reply = 'Buat yang tadi tanya, {{hours}}, Kak.';
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      choices: [{ message: { content: JSON.stringify({ decisions: [{ index: 0, decision: 'respond', reply }] }) } }],
    }));
    const director = new AiDirector(() => 0);
    director.enable(new KiosApiGateway('https://provider.example/complete', 'ephemeral.fixture', 'model-fixture', fetchMock), 1);
    const facts = { hours: store.storeInfo.hoursDisplay };
    expect(await director.tryReview([{ ...comment('Jam berapa tutup?', 0), facts }]))
      .toEqual([{ decision: 'respond', reply }]);
    const messages = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).messages;
    expect(messages[0].content).toContain('{{hours}}');
    expect(JSON.parse(messages[1].content).comments[0]).toMatchObject({ facts });
    expect(messages[1].content).not.toMatch(/Jam berapa tutup|private-/);
  });

  it('leaves unsupported responses to local review and preserves autonomous scene requests', async () => {
    const { input, plan, inspect } = setup();
    const comments = [comment('brownies keju', 0), comment('😂😂', 1)];
    const gateway = { plan: vi.fn().mockResolvedValue(plan),
      reviewComments: vi.fn().mockResolvedValue({ decisions: [{ index: 0, decision: 'skip' }, { index: 0, decision: 'respond' }] }) };
    let now = 0;
    const director = new AiDirector(() => now);
    director.enable(gateway, 3);
    expect(await director.tryReview(comments)).toBeNull();
    expect(comments.map(localCommentDecision)).toEqual(['respond', 'skip']);
    now += 15_000;
    expect(director.tryReview(comments)).toBeNull();
    expect(await director.tryPlan(input, inspect)).toEqual(plan);
  });
});

describe('HTTPS ScenePlan gateway', () => {
  it('forbids credential-bearing URLs and redirects, and parses only bounded JSON', async () => {
    const { input, plan } = setup();
    expect(parseGatewayUrl('http://gateway.example/plan')).toBeNull();
    expect(parseGatewayUrl('https://user:pass@gateway.example/plan')).toBeNull();
    expect(parseGatewayUrl('https://gateway.example/plan?token=example')).toBeNull();
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(plan))
      .mockResolvedValueOnce(new Response(JSON.stringify({ huge: 'x'.repeat(20_000) }), { headers: { 'content-type': 'application/json' } }));
    const gateway = new HttpsSceneGateway('https://gateway.example/plan', 'ephemeral.test', request);
    expect(await gateway.plan(input, false, new AbortController().signal)).toEqual(plan);
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      headers: { Authorization: 'Bearer ephemeral.test' },
    });
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({
      protocol: 'tokko-director-v1', limits: { maxInputTokens: 2500, maxOutputTokens: 1000 }, input,
    });
    await expect(gateway.plan(input, false, new AbortController().signal)).rejects.toMatchObject({ kind: 'invalid' });
  });
});
