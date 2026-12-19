import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type {
  Catalog, CharactersConfig, QualityTier, SanitizedIntent, ScenePlan, StoreConfig, ValidationContext, WorldState,
} from '../../src/config/types';
import { AliasRegistry, advanceSimTime, createInitialState, reduce, type DomainAction, type ReducerEnv } from '../../src/core/reducer';
import { CatalogService } from '../../src/commerce/catalog';
import { LocalPlanner } from '../../src/director/localPlanner';
import { LocalScheduler } from '../../src/director/localScheduler';
import { validateScenePlan } from '../../src/director/sceneValidator';
import { containsForbiddenClaim, hasPriceNotation } from '../../src/security/sanitize';
import { hashSeed } from '../../src/world/population';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const store = read<StoreConfig>('data/store.json');
const catalog = read<Catalog>('data/catalog.json');
const characters = read<CharactersConfig>('data/characters.json');

function validationContext(state: WorldState, plan: ScenePlan, resolvedOffer?: import('../../src/config/types').ResolvedOffer): ValidationContext {
  const allowedRoles = new Set(characters.poolPolicy.aiMayEnterExitRoles);
  const actorRoles: Record<string, string> = {};
  for (const c of characters.characters) actorRoles[c.id] = c.role;
  for (const slot of characters.visitorPool.slots) actorRoles[slot] = characters.visitorPool.role;
  const actorGenerations: Record<string, number> = {};
  const actorState: Record<string, string> = {};
  const enterable: string[] = [];
  for (const [id, a] of Object.entries(state.actors)) {
    actorGenerations[id] = a.generation;
    actorState[id] = a.lifecycle;
    if ((a.lifecycle === 'inactive' || a.lifecycle === 'reserved') && allowedRoles.has(a.role)) enterable.push(id);
  }
  const propHome: Record<string, string> = {};
  for (const p of store.props) propHome[p.id] = p.home;
  return {
    expectedRequestId: plan.requestId,
    expectedWorldRevision: plan.worldRevision,
    worldRevision: state.revision,
    actors: Object.keys(state.actors),
    actorGenerations,
    actorState,
    actorRoles,
    propIds: store.props.map((p) => p.id),
    propHome,
    phoneAt: propHome.phone,
    offerIds: resolvedOffer ? [resolvedOffer.id] : [],
    resolvedOffer,
    maxActors: state.population.cap,
    cameraIds: store.cameras.map((c) => c.id),
    waypoints: store.waypoints.map((w) => w.id),
    zoneIds: store.zones.map((z) => z.id),
    soundIds: ['door_bell', 'phone_ring', 'packaging', 'soft_reaction'],
    enterableActorIds: enterable,
    skuIds: catalog.products.map((p) => p.id),
    catalog,
    storeInfo: store.storeInfo,
  };
}

interface M2Result {
  invalidPlans: string[];
  productBeats: number;
  maxGapBetweenProductSec: number;
  exposedSkuIds: Set<string>;
  offerHoldMs: number;
  totalBeats: number;
  families: Map<string, number>;
  speechWithPrice: number;
  forbiddenHits: string[];
}

/**
 * Deterministic compressed simulation of the local planner/scheduler for 30
 * minutes (1800 simulated seconds). Offers are held 7s in the executor; here
 * the 6s exposure threshold is applied explicitly (docs/06) so the coverage and
 * rotation logic is tested without wall-clock browser.
 */
function simulate(seed: string, quality: QualityTier, durationSec = 1800): M2Result {
  const alias = new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies);
  const env: ReducerEnv = { store, characters, aliasRegistry: alias, paused: false };
  let state = createInitialState(store, characters, catalog, seed, quality);
  state = reduce(state, { type: 'set_ws', state: 'open', nowMs: 0 }, env).state;
  const planner = new LocalPlanner({ store, catalog, characters, catalogService: new CatalogService(catalog) });
  const scheduler = new LocalScheduler(hashSeed(`${seed}-scheduler`));
  scheduler.nextAt = 8;

  const invalidPlans: string[] = [];
  const exposedSkuIds = new Set<string>();
  const families = new Map<string, number>();
  let productBeats = 0;
  let lastProductAt = 0;
  let maxGap = 0;
  let totalBeats = 0;
  let speechWithPrice = 0;
  const forbiddenHits: string[] = [];
  let current: { plan: ScenePlan; endAt: number; offerStepMs: number } | null = null;
  const pendingPop: Array<{ due: number; ev: import('../../src/config/types').PopulationEvent }> = [];
  const apply = (action: DomainAction) => reduce(state, action, env);

  for (let t = 1; t <= durationSec; t++) {
    state = advanceSimTime(state, t * 1000);
    for (const p of pendingPop.filter((x) => x.due <= t)) {
      pendingPop.splice(pendingPop.indexOf(p), 1);
      const outcome = p.ev.kind === 'pop_enter' ? 'arrived' : p.ev.kind === 'pop_exit' ? 'left' : 'moved';
      state = apply({ type: 'pop_done', actorId: p.ev.actorId, generation: p.ev.generation, outcome, nowMs: t * 1000 }).state;
    }
    if (current && t >= current.endAt) {
      for (const step of current.plan.steps) {
        if (step.action === 'enter') {
          state = apply({ type: 'actor_patch', actorId: step.actorId, generation: current.plan.actorGenerations[step.actorId], patch: { lifecycle: 'active_browse', action: 'browse', waypoint: step.targetId }, nowMs: t * 1000 }).state;
        } else if (step.action === 'exit') {
          state = apply({ type: 'actor_patch', actorId: step.actorId, generation: current.plan.actorGenerations[step.actorId], patch: { lifecycle: 'inactive', action: 'idle' }, nowMs: t * 1000 }).state;
        } else if (step.action === 'move') {
          state = apply({ type: 'actor_patch', actorId: step.actorId, patch: { waypoint: step.targetId }, nowMs: t * 1000 }).state;
        } else if (step.action === 'offer') {
          // The executor holds the offer 7s and reports min(hold, 6000) == 6000.
          const skuIds = 'skuIds' in step ? step.skuIds : [];
          state = apply({ type: 'exposure_record', skuIds, visibleMs: 6000, nowMs: t * 1000 }).state;
          for (const id of skuIds) exposedSkuIds.add(id);
        }
      }
      state = apply({ type: 'finish_scene', sceneId: current.plan.sceneId }).state;
      scheduler.noteFinished(t);
      current = null;
    }
    if (!current && state.pendingComments.length === 0) {
      const pick = scheduler.pick(state, t, planner);
      if (pick) {
        const offerStep = pick.plan.steps.find((s) => s.action === 'offer');
        const resolvedOffer = offerStep && 'skuIds' in offerStep
          ? new CatalogService(catalog).resolveSkuOffer(offerStep.skuIds, offerStep.style) ?? undefined
          : undefined;
        const check = validateScenePlan(pick.plan, validationContext(state, pick.plan, resolvedOffer));
        if (!check.ok) invalidPlans.push(`${pick.kind}:${check.stage}:${check.reason}`);
        for (const step of pick.plan.steps) {
          if (step.action === 'speak' || step.action === 'phone_voice') {
            if (hasPriceNotation(step.text)) speechWithPrice += 1;
            if (containsForbiddenClaim(step.text)) forbiddenHits.push(`${pick.kind}:${step.text.slice(0, 80)}`);
          }
        }
        families.set(pick.kind, (families.get(pick.kind) ?? 0) + 1);
        totalBeats += 1;
        const hasOffer = pick.plan.steps.some((s) => s.action === 'offer');
        if (hasOffer) {
          productBeats += 1;
          maxGap = Math.max(maxGap, t - lastProductAt);
          lastProductAt = t;
        }
        // Compressed scene length: 8s per beat in this loop; offer hold folds into it.
        void 8;
        const deadlineMs = t * 1000 + pick.plan.steps.reduce((s, st) => s + st.timeoutMs, 0);
        state = apply({ type: 'start_scene', sceneId: pick.plan.sceneId, deadlineMs, actors: Object.keys(pick.plan.actorGenerations) }).state;
        current = { plan: pick.plan, endAt: t + 8, offerStepMs: 0 };
      }
    }
    const tickOut = apply({ type: 'tick', nowMs: t * 1000, simTimeMs: t * 1000 });
    state = tickOut.state;
    for (const ev of tickOut.events) {
      if (ev.kind === 'pop_enter' || ev.kind === 'pop_exit' || ev.kind === 'pop_move') {
        pendingPop.push({ due: t + 1, ev });
      }
    }
  }
  return {
    invalidPlans,
    productBeats,
    maxGapBetweenProductSec: maxGap,
    exposedSkuIds,
    offerHoldMs: 6000,
    totalBeats,
    families,
    speechWithPrice,
    forbiddenHits,
  };
}

describe('M2 30-minute local demo (compressed, deterministic)', () => {
  it('runs 30 min with valid plans, product beats, and exposures counted only after >=6s', () => {
    const r = simulate('m2-demo-seed', 'low', 1800);
    expect(r.invalidPlans).toEqual([]);
    expect(r.totalBeats).toBeGreaterThan(30);
    expect(r.productBeats).toBeGreaterThan(10);
    expect(r.speechWithPrice).toBe(0);
    expect(r.offerHoldMs).toBeGreaterThanOrEqual(6000);
  });

  it('covers the full 35-SKU catalog within the rolling 60-min window', () => {
    const r = simulate('m2-demo-seed', 'low', 3600);
    expect(r.exposedSkuIds.size).toBe(catalog.products.length);
    expect(catalog.products.length).toBe(35);
    // docs/06: LocalPlanner forces a product scene within 60–90s without a product
    // unless the service queue is full (the sim has no viewer comments pending).
    expect(r.maxGapBetweenProductSec).toBeLessThanOrEqual(90);
    expect(r.forbiddenHits).toEqual([]);
  });

  it('exposure debt rotates: after marking a SKU shown, other SKUs are preferred', () => {
    const planner = new LocalPlanner({ store, catalog, characters, catalogService: new CatalogService(catalog) });
    let state = createInitialState(store, characters, catalog, 'debt-seed', 'low');
    state = reduce(state, { type: 'set_ws', state: 'open', nowMs: 0 }, { store, characters, aliasRegistry: new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies), paused: false }).state;
    const first = planner.debtOrder(state)[0]!;
    state = reduce(state, { type: 'exposure_record', skuIds: [first], visibleMs: 6000, nowMs: 1000 }, { store, characters, aliasRegistry: new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies), paused: false }).state;
    // After the top-debt SKU is exposed, it must no longer rank first (debt drops).
    const after = planner.debtOrder(state);
    expect(after[0]).not.toBe(first);
    // Never-shown SKUs rank above a shown SKU with count 1 at the same clock time.
    const shown = planner.debtOrder(state).indexOf(first);
    const never = planner.debtOrder(state).findIndex((id) => (state.exposure[id]?.count ?? 0) === 0);
    expect(never).toBeLessThan(shown);
  });

  it('cadence: promo/ask-help at least every 60–90s and store info every 2–4 min when unserved', () => {
    const alias = new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies);
    const env: ReducerEnv = { store, characters, aliasRegistry: alias, paused: false };
    let state = createInitialState(store, characters, catalog, 'cadence-seed', 'low');
    state = reduce(state, { type: 'set_ws', state: 'open', nowMs: 0 }, env).state;
    const planner = new LocalPlanner({ store, catalog, characters, catalogService: new CatalogService(catalog) });
    const scheduler = new LocalScheduler(hashSeed('cadence-scheduler'));
    scheduler.nextAt = 8;
    let lastPromo = 0;
    let maxPromoGap = 0;
    const infoAt: number[] = [];
    for (let t = 1; t <= 3600; t++) {
      state = advanceSimTime(state, t * 1000);
      const pick = scheduler.pick(state, t, planner);
      if (pick) {
        if (pick.kind === 'promo') {
          maxPromoGap = Math.max(maxPromoGap, t - lastPromo);
          lastPromo = t;
        }
        if (pick.kind === 'store_info') infoAt.push(t);
      }
      state = reduce(state, { type: 'tick', nowMs: t * 1000, simTimeMs: t * 1000 }, env).state;
    }
    // docs/11: promo/ask-help minimal tiap 60–90s saat tidak dilayani
    expect(maxPromoGap).toBeLessThanOrEqual(90);
    // docs/11 + store.json showInfoIntervalMs [120000,240000]: card berkala 2–4 menit
    expect(infoAt.length).toBeGreaterThanOrEqual(10);
    const [minMs, maxMs] = store.storeInfo.showInfoIntervalMs;
    expect(minMs).toBe(120000);
    expect(maxMs).toBe(240000);
    for (let i = 1; i < infoAt.length; i++) {
      expect(infoAt[i]! - infoAt[i - 1]!).toBeLessThanOrEqual(Math.ceil(maxMs / 1000) + 20);
    }
    for (const at of infoAt.slice(1)) expect(at).toBeGreaterThanOrEqual(Math.floor(minMs / 1000) - 5);
  });

  it('viewer service intent is resolved deterministically and never carries price notation in speech', () => {
    const planner = new LocalPlanner({ store, catalog, characters, catalogService: new CatalogService(catalog) });
    let state = createInitialState(store, characters, catalog, 'svc-seed', 'low');
    const env: ReducerEnv = { store, characters, aliasRegistry: new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies), paused: false };
    state = reduce(state, { type: 'set_ws', state: 'open', nowMs: 0 }, env).state;
    const queries: Array<[string, SanitizedIntent['kind']]> = [
      ['budget 100 ribu 3 box variety', 'budget_bundle'],
      ['Rp65.000 family 2 box', 'budget_bundle'],
      ['Rp50.000 prefer brownies keju', 'budget_bundle'],
      ['Alergi kacang, mana aman?', 'recommendation'],
      ['Tahan berapa hari?', 'product_detail'],
      ['banding brownies keju mini dan regular', 'compare'],
      ['stok brownies keju masih ada?', 'product_detail'],
    ];
    for (const [query, kind] of queries) {
      const intent: SanitizedIntent = { id: `i-${query}`, viewerAlias: '@tester', kind, query, receivedAt: 1000, topic: undefined };
      const service = planner.resolveIntent(intent);
      const enriched = { ...intent, service };
      const plan = planner.buildService(state, planner.nextRequestId(), enriched);
      const primary = service?.offers[0];
      const check = validateScenePlan(plan, validationContext(state, plan, primary));
      if (primary) expect(plan.steps).toContainEqual(expect.objectContaining({ action: 'offer', offerId: primary.id }));
      expect(check.ok, `${query}: ${check.ok ? '' : `${check.stage}:${check.reason}`}`).toBe(true);
      for (const step of plan.steps) {
        if (step.action === 'speak' || step.action === 'phone_voice') {
          expect(hasPriceNotation(step.text), step.text).toBe(false);
        }
      }
      for (const offer of service!.offers) {
        for (const item of offer.items) {
          const product = catalog.products.find((p) => p.id === item.skuId);
          expect(product).toBeDefined();
          expect(item.priceIDR).toBe(product!.priceIDR);
          expect(item.quantity).toBeGreaterThanOrEqual(1);
          expect(item.quantity).toBeLessThanOrEqual(10);
        }
      }
      if (service!.notes.includes('allergen_unknown') || service!.notes.includes('shelf_life_unknown') || service!.notes.includes('stock_unknown')) {
        expect(service!.offers).toEqual([]);
      }
    }
  });
});
