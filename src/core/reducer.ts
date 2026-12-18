import type {
  ActorState, Catalog, CharactersConfig, LinkTokEvent, Mode, PopulationEvent, QualityTier,
  SanitizedIntent, StoreConfig, WorldState,
} from '../config/types';
import { buildIntent, sanitizeComment, sanitizeUsername, isSafeDisplayText } from '../security/sanitize';
import {
  EXITABLE_ROLES, createPopulationState, createProxyActors, populationTick, spotFacing,
} from '../world/population';

export interface AliasRecord {
  usernameKey: string;
  alias: string;
  proxySlot: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
}

export class AliasRegistry {
  private records = new Map<string, AliasRecord>();
  private nextNumber = 1;

  constructor(private readonly maxRecords: number, private readonly ttlMs: number, private readonly maxProxies: number) {}

  get size(): number {
    return this.records.size;
  }

  touch(username: string, now: number, allowProxy = true): AliasRecord {
    const key = sanitizeUsername(username).toLowerCase();
    const existing = this.records.get(key);
    if (existing) {
      existing.lastSeenAt = now;
      return existing;
    }
    if (this.records.size >= this.maxRecords) this.evictOldest();
    const usedSlots = new Set(Array.from(this.records.values()).map((r) => r.proxySlot).filter(Boolean));
    let proxySlot: string | null = null;
    if (allowProxy) {
      for (let i = 1; i <= this.maxProxies; i++) {
        const slot = `visitor-${i}`;
        if (!usedSlots.has(slot)) {
          proxySlot = slot;
          break;
        }
      }
    }
    const alias = `Pengunjung #${this.nextNumber++}`;
    const record: AliasRecord = { usernameKey: key, alias, proxySlot, firstSeenAt: now, lastSeenAt: now };
    this.records.set(key, record);
    return record;
  }

  prune(now: number): number {
    let removed = 0;
    for (const [key, rec] of this.records) {
      if (now - rec.lastSeenAt > this.ttlMs) {
        this.records.delete(key);
        removed++;
      }
    }
    return removed;
  }

  all(): AliasRecord[] {
    return Array.from(this.records.values());
  }

  clear(): void {
    this.records.clear();
    this.nextNumber = 1;
  }

  private evictOldest(): void {
    let oldestKey: string | null = null;
    let oldest = Infinity;
    for (const [key, rec] of this.records) {
      if (rec.lastSeenAt < oldest) {
        oldest = rec.lastSeenAt;
        oldestKey = key;
      }
    }
    if (oldestKey) this.records.delete(oldestKey);
  }
}

export function createInitialState(
  store: StoreConfig,
  characters: CharactersConfig,
  catalog: Catalog,
  runId: string,
  quality: QualityTier = 'medium',
): WorldState {
  const actors: Record<string, ActorState> = {};
  const cap = store.quality[quality].maxActors;
  const activeIds = new Set<string>(['kasir', 'pramuniaga']);
  for (const id of ['npc-1', 'npc-2', 'npc-3', 'npc-4']) {
    if (activeIds.size >= cap) break;
    activeIds.add(id);
  }
  const initialSpots: Record<string, { spot: string; dwell: number }> = {
    'npc-1': { spot: 'mini_display', dwell: 45000 },
    'npc-2': { spot: 'regular_display', dwell: 58000 },
    'npc-3': { spot: 'center_front', dwell: 72000 },
    'npc-4': { spot: 'counter_customer', dwell: 86000 },
  };
  for (const c of characters.characters) {
    const active = activeIds.has(c.id);
    const initSpot = initialSpots[c.id];
    actors[c.id] = {
      generation: 1,
      lifecycle: active ? (c.persistent ? 'active_task' : 'active_browse') : 'inactive',
      appearanceId: c.appearanceId,
      zone: 'store',
      waypoint: initSpot?.spot ?? c.home,
      role: c.role,
      action: c.persistent ? 'idle' : active ? 'browse' : 'idle',
      emotion: 'neutral',
      ...(initSpot ? { dwellUntil: initSpot.dwell, facing: spotFacing(initSpot.spot) } : {}),
    };
  }
  Object.assign(actors, createProxyActors(characters, store));
  const population = createPopulationState(store, quality, runId);
  // Delay the first autonomous population transition so initial framing matches approved V2.
  population.nextRecomputeAt = 20000;
  population.nextArrivalAt = 10000;
  const props: WorldState['props'] = {};
  for (const p of store.props) props[p.id] = { state: 'home' };
  const exposure: WorldState['exposure'] = {};
  for (const p of catalog.products) exposure[p.id] = { count: 0, lastShownAt: null, visibleMs: 0 };
  return {
    schemaVersion: 2,
    revision: 1,
    runId,
    simTimeMs: 0,
    mode: 'UNKNOWN',
    connection: { ws: 'closed', upstream: 'unknown' },
    audience: { roomCount: null, roomReceivedAt: null, lastEventAt: null },
    actors,
    population,
    props,
    story: { threadId: null, summary: '', unresolved: [] },
    active: null,
    pendingComments: [],
    exposure,
    ai: { enabled: false, health: 'unknown', callsHour: 0, pausedUntil: null },
    quality,
  };
}

export type DomainAction =
  | { type: 'linktok'; event: LinkTokEvent; receivedAt: number; username?: string }
  | { type: 'tick'; nowMs: number; simTimeMs?: number }
  | { type: 'set_quality'; quality: QualityTier }
  | { type: 'set_paused'; paused: boolean }
  | { type: 'set_ws'; state: 'connecting' | 'open' | 'closed'; nowMs: number }
  | { type: 'consume_comment'; id: string }
  | { type: 'start_scene'; sceneId: string; deadlineMs: number; actors?: string[] }
  | { type: 'finish_scene'; sceneId: string }
  | { type: 'actor_patch'; actorId: string; patch: Partial<ActorState>; nowMs: number; generation?: number }
  | { type: 'pop_done'; actorId: string; generation: number; outcome: 'arrived' | 'moved' | 'left'; nowMs: number }
  | { type: 'prop_patch'; propId: string; state: string; ownerActorId?: string }
  | { type: 'exposure_record'; skuIds: string[]; visibleMs: number; nowMs: number };

export interface ReducerEnv {
  store: StoreConfig;
  characters: CharactersConfig;
  aliasRegistry: AliasRegistry;
  paused: boolean;
}

export type ReduceEvent =
  | { kind: 'comment_accepted'; intent: SanitizedIntent }
  | { kind: 'comment_rejected'; reason: string }
  | { kind: 'invalid' }
  | PopulationEvent;

export interface ReduceOutput {
  state: WorldState;
  events: ReduceEvent[];
}

function computeMode(state: WorldState, paused: boolean, nowMs: number, freshMs: number): Mode {
  if (paused) return 'PAUSED';
  if (state.pendingComments.length > 0) return 'SERVE';
  const { roomCount, roomReceivedAt, lastEventAt } = state.audience;
  const roomFresh = roomCount !== null && roomReceivedAt !== null && nowMs - roomReceivedAt <= freshMs;
  if (roomFresh && roomCount === 0) return 'EMPTY';
  if (roomFresh && roomCount !== null && roomCount > 0) return 'OBSERVE';
  const recentActivity = lastEventAt !== null && nowMs - lastEventAt <= freshMs;
  if (recentActivity && state.connection.ws === 'open') return 'OBSERVE';
  return 'UNKNOWN';
}

function bump(state: WorldState, patch: Partial<WorldState>): WorldState {
  return { ...state, ...patch, revision: state.revision + 1 };
}

export function reduce(state: WorldState, action: DomainAction, env: ReducerEnv): ReduceOutput {
  const events: ReduceOutput['events'] = [];
  let next = state;

  switch (action.type) {
    case 'linktok': {
      const ev = action.event;
      const now = action.receivedAt;
      const freshMs = env.store.roomFreshMs;
      if (ev.type === 'room') {
        next = { ...state, audience: { ...state.audience, roomCount: ev.count, roomReceivedAt: now, lastEventAt: now } };
      } else if (ev.type === 'status') {
        const s = ev.state.toLowerCase();
        const upstream: WorldState['connection']['upstream'] =
          s === 'connected' ? 'connected' : s === 'disconnected' ? 'disconnected' : 'unknown';
        const audience = upstream === 'disconnected'
          ? { ...state.audience, roomCount: null, roomReceivedAt: null }
          : state.audience;
        next = { ...state, connection: { ...state.connection, upstream }, audience };
      } else if (ev.type === 'join') {
        const rec = env.aliasRegistry.touch(ev.username, now);
        next = {
          ...state,
          audience: { ...state.audience, lastEventAt: now },
          actors: attachProxyAlias(state.actors, rec, now),
        };
      } else if (ev.type === 'comment') {
        const raw = ev.message;
        const trimmed = raw.trim();
        const prefix = env.store.defaults.commentPrefix;
        const alias = env.aliasRegistry.touch(ev.username, now, true);
        next = { ...state, audience: { ...state.audience, lastEventAt: now }, actors: attachProxyAlias(state.actors, alias, now) };
        if (!trimmed.startsWith(prefix)) {
          events.push({ kind: 'comment_rejected', reason: 'no prefix' });
          break;
        }
        const body = sanitizeComment(trimmed.slice(prefix.length));
        if (!body || !isSafeDisplayText(body)) {
          events.push({ kind: 'comment_rejected', reason: 'unsafe or empty' });
          break;
        }
        const duplicate = state.pendingComments.some((c) => c.viewerAlias === alias.alias && now - c.receivedAt < 10_000);
        if (duplicate) {
          events.push({ kind: 'comment_rejected', reason: 'viewer cooldown' });
          break;
        }
        const stale = state.pendingComments.filter((c) => now - c.receivedAt <= env.store.viewerAliasTtlMs);
        if (stale.length >= env.store.defaults.maxPendingComments) {
          events.push({ kind: 'comment_rejected', reason: 'queue full' });
          break;
        }
        const intent = buildIntent(body, alias.alias, `c-${state.revision + 1}-${now}`, now);
        if (!intent) {
          events.push({ kind: 'comment_rejected', reason: 'unsafe' });
          break;
        }
        next = { ...state, pendingComments: [...stale, intent] };
        events.push({ kind: 'comment_accepted', intent });
      } else {
        // gift, like, follow, share: activity only in M0
        next = { ...state, audience: { ...state.audience, lastEventAt: now } };
      }
      const mode = computeMode(next, env.paused, now, freshMs);
      if (mode !== next.mode) next = { ...next, mode };
      if (next !== state) next = { ...next, revision: state.revision + 1 };
      break;
    }
    case 'tick': {
      const now = action.nowMs;
      env.aliasRegistry.prune(now);
      const pending = state.pendingComments.filter((c) => now - c.receivedAt <= env.store.viewerAliasTtlMs);
      const mode = computeMode({ ...state, pendingComments: pending }, env.paused, now, env.store.roomFreshMs);
      if (pending.length !== state.pendingComments.length || mode !== state.mode) {
        next = { ...state, pendingComments: pending, mode };
        next.revision = state.revision + 1;
      }
      if (!env.paused) {
        const simTimeMs = action.simTimeMs ?? now;
        const pop = populationTick(next, {
          store: env.store,
          characters: env.characters,
          aliases: env.aliasRegistry,
          nowMs: now,
          simTimeMs,
        });
        if (pop.state !== next) next = pop.state;
        for (const ev of pop.events) events.push(ev);
      }
      break;
    }
    case 'set_paused': {
      env.paused = action.paused;
      const mode = computeMode(state, action.paused, state.simTimeMs, env.store.roomFreshMs);
      if (mode !== state.mode) next = bump(state, { mode });
      break;
    }
    case 'set_quality': {
      const cap = env.store.quality[action.quality].maxActors;
      next = bump(state, { quality: action.quality, population: { ...state.population, cap } });
      break;
    }
    case 'set_ws': {
      const connection = { ...state.connection, ws: action.state };
      const audience = action.state === 'closed'
        ? { ...state.audience, roomCount: null, roomReceivedAt: null }
        : state.audience;
      const mode = computeMode({ ...state, connection, audience }, env.paused, action.nowMs, env.store.roomFreshMs);
      next = bump(state, { connection, audience, mode });
      break;
    }
    case 'consume_comment': {
      const pending = state.pendingComments.filter((c) => c.id !== action.id);
      if (pending.length === state.pendingComments.length) break;
      const mode = computeMode({ ...state, pendingComments: pending }, env.paused, state.simTimeMs, env.store.roomFreshMs);
      next = bump(state, { pendingComments: pending, mode });
      break;
    }
    case 'start_scene': {
      next = bump(state, {
        active: { sceneId: action.sceneId, step: 0, deadlineMs: action.deadlineMs, interruptible: true, actors: action.actors ?? [] },
      });
      break;
    }
    case 'finish_scene': {
      if (!state.active || state.active.sceneId !== action.sceneId) break;
      next = bump(state, { active: null });
      break;
    }
    case 'actor_patch': {
      const existing = state.actors[action.actorId];
      if (!existing) break;
      if (action.generation !== undefined && existing.generation !== action.generation) break;
      const patch: Partial<ActorState> = { ...action.patch };
      if (patch.lifecycle === 'inactive' && existing.lifecycle !== 'inactive'
        && (EXITABLE_ROLES.has(existing.role) || existing.role === 'viewer_proxy')) {
        patch.generation = existing.generation + 1;
        patch.waypoint = 'entrance';
        patch.viewerAlias = undefined;
        patch.dwellUntil = undefined;
        patch.facing = undefined;
        patch.action = 'idle';
      } else if (patch.lifecycle === 'active_browse' && existing.lifecycle === 'inactive') {
        patch.dwellUntil = action.nowMs + 45000;
        if (patch.facing === undefined) patch.facing = spotFacing(patch.waypoint ?? existing.waypoint);
      }
      next = bump(state, {
        actors: { ...state.actors, [action.actorId]: { ...existing, ...patch } },
      });
      break;
    }
    case 'pop_done': {
      const existing = state.actors[action.actorId];
      if (!existing || existing.generation !== action.generation) break;
      if (action.outcome === 'arrived') {
        if (existing.lifecycle !== 'entering') break;
        next = bump(state, {
          actors: {
            ...state.actors,
            [action.actorId]: { ...existing, lifecycle: 'active_browse', action: 'browse', emotion: 'neutral' },
          },
        });
      } else if (action.outcome === 'moved') {
        if (existing.lifecycle !== 'active_browse' && existing.lifecycle !== 'active_task') break;
        next = bump(state, {
          population: state.population.moving ? { ...state.population, moving: null } : state.population,
          actors: {
            ...state.actors,
            [action.actorId]: { ...existing, action: 'browse' },
          },
        });
      } else {
        if (existing.lifecycle !== 'leaving') break;
        const isProxy = existing.role === 'viewer_proxy';
        next = bump(state, {
          actors: {
            ...state.actors,
            [action.actorId]: {
              ...existing,
              lifecycle: 'inactive',
              generation: existing.generation + 1,
              action: 'idle',
              emotion: 'neutral',
              waypoint: 'entrance',
              dwellUntil: undefined,
              facing: undefined,
              viewerAlias: isProxy ? undefined : existing.viewerAlias,
            },
          },
        });
      }
      break;
    }
    case 'prop_patch': {
      const existing = state.props[action.propId];
      if (!existing) break;
      next = bump(state, {
        props: {
          ...state.props,
          [action.propId]: { state: action.state, ...(action.ownerActorId ? { ownerActorId: action.ownerActorId } : {}) },
        },
      });
      break;
    }
    case 'exposure_record': {
      if (action.visibleMs < 6000) break;
      const exposure = { ...state.exposure };
      let changed = false;
      for (const skuId of action.skuIds) {
        const existing = exposure[skuId];
        if (!existing) continue;
        exposure[skuId] = {
          count: existing.count + 1,
          lastShownAt: action.nowMs,
          visibleMs: existing.visibleMs + action.visibleMs,
        };
        changed = true;
      }
      if (!changed) break;
      next = bump(state, { exposure });
      break;
    }
  }

  return { state: next, events };
}

function attachProxyAlias(
  actors: Record<string, ActorState>,
  rec: AliasRecord,
  nowMs: number,
): Record<string, ActorState> {
  if (!rec.proxySlot) return actors;
  const slot = actors[rec.proxySlot];
  if (!slot || slot.role !== 'viewer_proxy') return actors;
  if (slot.viewerAlias === rec.alias && slot.proxySeenAt === nowMs) return actors;
  return {
    ...actors,
    [rec.proxySlot]: { ...slot, viewerAlias: rec.alias, proxySeenAt: nowMs },
  };
}

export function advanceSimTime(state: WorldState, simTimeMs: number): WorldState {
  return { ...state, simTimeMs };
}
