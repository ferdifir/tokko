import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type {
  Catalog, CharactersConfig, PopulationEvent, QualityTier, ScenePlan, StoreConfig, ValidationContext, WorldState,
} from '../../src/config/types';
import { AliasRegistry, advanceSimTime, createInitialState, reduce, type DomainAction, type ReducerEnv } from '../../src/core/reducer';
import { CatalogService } from '../../src/commerce/catalog';
import { LocalPlanner, type LocalKind } from '../../src/director/localPlanner';
import { LocalScheduler } from '../../src/director/localScheduler';
import { validateScenePlan } from '../../src/director/sceneValidator';
import { hashSeed } from '../../src/world/population';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const store = read<StoreConfig>('data/store.json');
const catalog = read<Catalog>('data/catalog.json');
const characters = read<CharactersConfig>('data/characters.json');

function validationContext(state: WorldState, plan: ScenePlan): ValidationContext {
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
    offerIds: [],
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

interface PlanTurn {
  turns: number;
  speakers: Set<string>;
  gestures: number;
  cameras: string[];
}

function analyzePlan(plan: ScenePlan): PlanTurn {
  let turns = 0;
  let lastSpeaker: string | null = null;
  const speakers = new Set<string>();
  let gestures = 0;
  const cameras: string[] = [];
  for (const step of plan.steps) {
    if (step.action === 'speak') {
      if (lastSpeaker !== step.actorId) turns++;
      lastSpeaker = step.actorId;
      speakers.add(step.actorId);
    } else if (step.action === 'phone_voice') {
      if (lastSpeaker !== `phone:${step.callerRole}`) turns++;
      lastSpeaker = `phone:${step.callerRole}`;
      speakers.add(`phone:${step.callerRole}`);
    } else if (step.action === 'animate' || step.action === 'emote') {
      gestures++;
    } else if (step.action === 'camera') {
      cameras.push(step.shot);
    }
  }
  return { turns, speakers, gestures, cameras };
}

interface SimResult {
  families: Map<LocalKind, number>;
  occupancySamples: number[];
  countChanges: number;
  distinctOccupancy: Set<number>;
  multiTurn: number;
  multiTurnExamples: Array<{ kind: LocalKind; title: string; turns: number; speakers: number }>;
  cameraShots: Set<string>;
  invalidPlans: string[];
  transitions: PopulationEvent[];
  capBreaches: number;
  duplicateSpots: number;
  teleports: number;
  finalState: WorldState;
  planCount: number;
}

function simulate(seed: string, quality: QualityTier, durationSec = 600): SimResult {
  const alias = new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies);
  const env: ReducerEnv = { store, characters, aliasRegistry: alias, paused: false };
  let state = createInitialState(store, characters, catalog, seed, quality);
  state = reduce(state, { type: 'set_ws', state: 'open', nowMs: 0 }, env).state;
  const planner = new LocalPlanner({ store, catalog, characters, catalogService: new CatalogService(catalog) });
  const scheduler = new LocalScheduler(hashSeed(`${seed}-scheduler`));
  scheduler.nextAt = 8;

  const families = new Map<LocalKind, number>();
  const occupancySamples: number[] = [];
  const distinctOccupancy = new Set<number>();
  let countChanges = 0;
  let multiTurn = 0;
  const multiTurnExamples: SimResult['multiTurnExamples'] = [];
  const cameraShots = new Set<string>();
  const invalidPlans: string[] = [];
  const transitions: PopulationEvent[] = [];
  let capBreaches = 0;
  let duplicateSpots = 0;
  let teleports = 0;
  let planCount = 0;
  let prevActive = -1;

  let current: { plan: ScenePlan; endAt: number } | null = null;
  const pendingPop: Array<{ due: number; ev: PopulationEvent }> = [];

  const activeLifecycle = (l: string): boolean => l.startsWith('active') || l === 'interacting';
  const apply = (action: DomainAction) => reduce(state, action, env);

  for (let t = 1; t <= durationSec; t++) {
    state = advanceSimTime(state, t * 1000);

    // complete due population transitions
    for (const p of pendingPop.filter((x) => x.due <= t)) {
      pendingPop.splice(pendingPop.indexOf(p), 1);
      const outcome = p.ev.kind === 'pop_enter' ? 'arrived' : p.ev.kind === 'pop_exit' ? 'left' : 'moved';
      state = apply({ type: 'pop_done', actorId: p.ev.actorId, generation: p.ev.generation, outcome, nowMs: t * 1000 }).state;
    }

    // finish active plan at safe boundary
    if (current && t >= current.endAt) {
      for (const step of current.plan.steps) {
        if (step.action === 'enter') {
          state = apply({
            type: 'actor_patch', actorId: step.actorId, generation: current.plan.actorGenerations[step.actorId],
            patch: { lifecycle: 'active_browse', action: 'browse', waypoint: step.targetId }, nowMs: t * 1000,
          }).state;
        } else if (step.action === 'exit') {
          state = apply({
            type: 'actor_patch', actorId: step.actorId, generation: current.plan.actorGenerations[step.actorId],
            patch: { lifecycle: 'inactive', action: 'idle' }, nowMs: t * 1000,
          }).state;
        } else if (step.action === 'move') {
          state = apply({
            type: 'actor_patch', actorId: step.actorId,
            patch: { waypoint: step.targetId }, nowMs: t * 1000,
          }).state;
        }
      }
      state = apply({ type: 'finish_scene', sceneId: current.plan.sceneId }).state;
      scheduler.noteFinished(t);
      current = null;
    }

    // start next scheduled event
    if (!current && state.pendingComments.length === 0) {
      const pick = scheduler.pick(state, t, planner);
      if (pick) {
        const check = validateScenePlan(pick.plan, validationContext(state, pick.plan));
        if (!check.ok) {
          invalidPlans.push(`${pick.kind}:${check.stage}:${check.reason}`);
        } else {
          families.set(pick.kind, (families.get(pick.kind) ?? 0) + 1);
          const info = analyzePlan(pick.plan);
          for (const shot of info.cameras) cameraShots.add(shot);
          if (info.turns >= 2 && info.gestures >= 1 && info.speakers.size >= 2) {
            multiTurn++;
            if (multiTurnExamples.length < 4) {
              multiTurnExamples.push({ kind: pick.kind, title: pick.plan.title, turns: info.turns, speakers: info.speakers.size });
            }
          }
          const deadlineMs = t * 1000 + pick.plan.steps.reduce((s, st) => s + st.timeoutMs, 0);
          state = apply({
            type: 'start_scene', sceneId: pick.plan.sceneId, deadlineMs,
            actors: Object.keys(pick.plan.actorGenerations),
          }).state;
          current = { plan: pick.plan, endAt: t + 8 };
          planCount++;
        }
      }
    }

    // population tick
    const tickOut = apply({ type: 'tick', nowMs: t * 1000, simTimeMs: t * 1000 });
    state = tickOut.state;
    for (const ev of tickOut.events) {
      if (ev.kind === 'pop_enter' || ev.kind === 'pop_exit' || ev.kind === 'pop_move') {
        transitions.push(ev);
        pendingPop.push({ due: t + 1, ev });
      }
    }

    // invariants sampled every second
    const actors = Object.values(state.actors);
    const occupied = actors.filter((a) => a.lifecycle !== 'inactive');
    if (occupied.length > state.population.cap) capBreaches++;
    const nonStaff = occupied.filter((a) => a.role !== 'cashier' && a.role !== 'sales_assistant');
    const spots = nonStaff.map((a) => a.waypoint);
    if (new Set(spots).size !== spots.length) duplicateSpots++;
    // teleport check: an actor can only become occupied via reserved/entering lifecycle
    if (state.actors.kasir.lifecycle !== 'active_task' || state.actors.pramuniaga.lifecycle !== 'active_task') {
      invalidPlans.push(`staff lifecycle changed at t=${t}`);
    }
    if (nonStaff.some((a) => a.lifecycle === 'reserved')) teleports++;

    const active = actors.filter((a) => activeLifecycle(a.lifecycle)).length;
    occupancySamples.push(active);
    distinctOccupancy.add(active);
    if (prevActive >= 0 && active !== prevActive) countChanges++;
    prevActive = active;
  }

  return {
    families, occupancySamples, countChanges, distinctOccupancy, multiTurn, multiTurnExamples,
    cameraShots, invalidPlans, transitions, capBreaches, duplicateSpots, teleports, finalState: state, planCount,
  };
}

describe('M1 seeded 10-minute living-world simulation (T21/T22)', () => {
  it('medium tier: variable occupancy, 6+ families, multi-turn interactions, no cap/spot/teleport breach', () => {
    const r = simulate('m1-medium-seed', 'medium', 600);
    expect(r.invalidPlans).toEqual([]);
    expect(r.capBreaches).toBe(0);
    expect(r.duplicateSpots).toBe(0);
    expect(r.teleports).toBe(0);
    expect(r.countChanges).toBeGreaterThanOrEqual(4);
    expect(r.distinctOccupancy.size).toBeGreaterThanOrEqual(3);
    const has = (pred: (n: number) => boolean): boolean => [...r.distinctOccupancy].some(pred);
    expect(has((n) => n === 2)).toBe(true);
    expect(has((n) => n >= 3 && n <= 4)).toBe(true);
    expect(has((n) => n >= 5 && n <= 6)).toBe(true);
    expect(r.families.size).toBeGreaterThanOrEqual(6);
    expect(r.families.has('store_info')).toBe(true);
    expect(r.families.has('promo')).toBe(true);
    expect(r.families.has('toko_tenang')).toBe(true);
    const ownerExamples: LocalKind[] = ['phone', 'bos', 'tukar_uang', 'dua_pengunjung', 'delivery'];
    expect(ownerExamples.filter((k) => r.families.has(k)).length).toBeGreaterThanOrEqual(3);
    expect(r.multiTurn).toBeGreaterThanOrEqual(2);
    expect(r.cameraShots.size).toBeGreaterThanOrEqual(4);
    expect(r.cameraShots.has('dialogue')).toBe(true);
    expect(r.transitions.filter((e) => e.kind === 'pop_enter').length).toBeGreaterThanOrEqual(2);
    expect(r.transitions.filter((e) => e.kind === 'pop_exit').length).toBeGreaterThanOrEqual(2);
    // staff stay active at the end
    expect(r.finalState.actors.kasir.lifecycle).toBe('active_task');
    expect(r.finalState.actors.pramuniaga.lifecycle).toBe('active_task');
  });

  it('low tier: at least 2 distinct occupancy counts and no cap breach', () => {
    const r = simulate('m1-low-seed', 'low', 600);
    expect(r.invalidPlans).toEqual([]);
    expect(r.capBreaches).toBe(0);
    expect(r.duplicateSpots).toBe(0);
    expect(r.distinctOccupancy.size).toBeGreaterThanOrEqual(2);
    for (const n of r.distinctOccupancy) expect(n).toBeLessThanOrEqual(4);
    expect(r.transitions.length).toBeGreaterThan(0);
  });

  it('quality reduction 6 -> 4 retires actors at the next boundary and staff stay', () => {
    const alias = new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies);
    const env: ReducerEnv = { store, characters, aliasRegistry: alias, paused: false };
    let state = createInitialState(store, characters, catalog, 'm1-quality', 'medium');
    expect(Object.values(state.actors).filter((a) => a.lifecycle !== 'inactive').length).toBe(6);
    state = reduce(state, { type: 'set_quality', quality: 'low' }, env).state;
    const pending: Array<{ due: number; ev: PopulationEvent }> = [];
    for (let t = 1; t <= 40000; t += 1000) {
      for (const p of pending.filter((x) => x.due <= t)) {
        pending.splice(pending.indexOf(p), 1);
        state = reduce(state, {
          type: 'pop_done', actorId: p.ev.actorId, generation: p.ev.generation,
          outcome: p.ev.kind === 'pop_exit' ? 'left' : p.ev.kind === 'pop_enter' ? 'arrived' : 'moved', nowMs: t,
        }, env).state;
      }
      const out = reduce(state, { type: 'tick', nowMs: t, simTimeMs: t }, env);
      state = out.state;
      for (const ev of out.events) {
        if (ev.kind === 'pop_enter' || ev.kind === 'pop_exit' || ev.kind === 'pop_move') pending.push({ due: t + 1000, ev });
      }
    }
    const occupied = Object.values(state.actors).filter((a) => a.lifecycle !== 'inactive').length;
    expect(occupied).toBeLessThanOrEqual(4);
    expect(state.actors.kasir.lifecycle).toBe('active_task');
    expect(state.actors.pramuniaga.lifecycle).toBe('active_task');
  });
});
