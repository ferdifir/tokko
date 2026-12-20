import type {
  ActorState, Catalog, CharactersConfig, LinkTokEvent, Mode, PopulationEvent, QualityTier,
  SanitizedIntent, StoreConfig, WorldState,
} from '../config/types';
import { buildIntent, sanitizeComment, normalizeWhitespace, isSafeDisplayText, sanitizeUsername } from '../security/sanitize';
import {
  EXITABLE_ROLES, createPopulationState, createProxyActors, populationTick, spotFacing,
} from '../world/population';

export interface AliasRecord {
  usernameKey: string;
  alias: string;
  displayName: string;
  joinedAt?: number;
  proxySlot: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  lastAcceptedAt?: number;
  lastAcceptedQuery?: string;
  questionAt?: number;
  basketUntil?: number;
}

export class AliasRegistry {
  private records = new Map<string, AliasRecord>();
  private nextNumber = 1;

  constructor(private readonly maxRecords: number, private readonly ttlMs: number, private readonly maxProxies: number) {}

  get size(): number {
    return this.records.size;
  }

  touch(username: string, now: number, joined = false): AliasRecord {
    const key = normalizeWhitespace(username).toLowerCase();
    let record = this.records.get(key);
    if (!record) {
      if (this.records.size >= this.maxRecords) this.evictOldest();
      const alias = `Pengunjung #${this.nextNumber++}`;
      record = { usernameKey: key, alias, displayName: sanitizeUsername(username) || alias, proxySlot: null, firstSeenAt: now, lastSeenAt: now };
      this.records.set(key, record);
    }
    record.lastSeenAt = now;
    if (joined) {
      record.joinedAt ??= now;
      this.fillSlots(now);
    }
    return record;
  }

  private fillSlots(now: number): void {
    const used = new Set(this.all().map((record) => record.proxySlot));
    const waiting = this.all().filter((record) => record.joinedAt !== undefined
      && !record.proxySlot && now - record.lastSeenAt <= this.ttlMs)
      .sort((a, b) => Number(b.questionAt !== undefined) - Number(a.questionAt !== undefined) || a.joinedAt! - b.joinedAt!);
    for (let i = 1; i <= this.maxProxies; i++) {
      const slot = `visitor-${i}`;
      if (used.has(slot)) continue;
      const record = waiting.shift();
      if (!record) break;
      record.proxySlot = slot;
    }
  }

  prioritizeQuestion(record: AliasRecord, now: number, actors: WorldState['actors']): void {
    record.questionAt = now;
    record.joinedAt ??= now;
    if (record.proxySlot) return;
    const lease = this.all().find((candidate) => candidate.proxySlot
      && candidate.questionAt === undefined && actors[candidate.proxySlot]?.lifecycle === 'inactive');
    if (lease) {
      record.proxySlot = lease.proxySlot;
      lease.proxySlot = null;
    } else this.fillSlots(now);
  }

  prune(now: number): number {
    let removed = 0;
    for (const [key, rec] of this.records) {
      if (now - rec.lastSeenAt > this.ttlMs) {
        if ((rec.basketUntil ?? 0) > now) {
          rec.joinedAt = undefined;
          rec.questionAt = undefined;
          rec.proxySlot = null;
        } else {
          this.records.delete(key);
          removed++;
        }
      }
    }
    this.fillSlots(now);
    return removed;
  }

  keepBasket(alias: string, until: number | null): void {
    for (const record of this.records.values()) {
      if (record.alias === alias) {
        record.basketUntil = until ?? undefined;
        break;
      }
    }
  }

  all(): AliasRecord[] {
    return Array.from(this.records.values());
  }

  clearPresence(): void {
    for (const record of this.records.values()) {
      record.joinedAt = undefined;
      record.questionAt = undefined;
      record.proxySlot = null;
    }
  }

  clear(): void {
    this.records.clear();
  }

  private evictOldest(): void {
    let oldestKey: string | null = null;
    let oldest = Infinity;
    for (const [key, rec] of this.records) {
      if (!rec.proxySlot && rec.lastSeenAt < oldest) {
        oldest = rec.lastSeenAt;
        oldestKey = key;
      }
    }
    if (oldestKey !== null) this.records.delete(oldestKey);
    else {
      const first = this.records.keys().next();
      if (!first.done) this.records.delete(first.value);
    }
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
  | { type: 'set_paused'; paused: boolean; nowMs?: number }
  | { type: 'set_ws'; state: 'connecting' | 'open' | 'closed'; nowMs: number }
  | { type: 'consume_comment'; id: string; nowMs?: number }
  | { type: 'consume_comments'; ids: string[]; nowMs: number }
  | { type: 'clear_comments'; nowMs: number }
  | { type: 'start_scene'; sceneId: string; deadlineMs: number; actors?: string[]; reserveActors?: string[] }
  | { type: 'finish_scene'; sceneId: string }
  | { type: 'actor_patch'; actorId: string; patch: Partial<ActorState>; nowMs: number; generation?: number }
  | { type: 'pop_done'; actorId: string; generation: number; outcome: 'arrived' | 'moved' | 'left'; nowMs: number }
  | { type: 'prop_patch'; propId: string; state: string; ownerActorId?: string }
  | { type: 'set_ai'; status: WorldState['ai'] }
  | { type: 'exposure_record'; skuIds: string[]; visibleMs: number; nowMs: number };

export interface ReducerEnv {
  store: StoreConfig;
  characters: CharactersConfig;
  aliasRegistry: AliasRegistry;
  paused: boolean;
  conversationAlias?: string;
  directViewerMovement?: boolean;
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
  if (roomFresh && roomCount === 0 && (lastEventAt ?? -Infinity) <= roomReceivedAt!) return 'EMPTY';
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
      if (ev.type === 'room') {
        if (ev.count === 0) env.aliasRegistry.clearPresence();
        next = { ...state, audience: { ...state.audience, roomCount: ev.count, roomReceivedAt: now, lastEventAt: now } };
      } else if (ev.type === 'status') {
        const s = ev.state.trim().toLowerCase();
        const upstream: WorldState['connection']['upstream'] =
          s === 'connected' ? 'connected' : s === 'disconnected' ? 'disconnected' : 'unknown';
        next = { ...state, connection: { ...state.connection, upstream } };
        if (upstream === 'disconnected') {
          env.aliasRegistry.clear();
          next = clearAudience(next);
        }
      } else if (ev.type === 'join') {
        const rec = env.aliasRegistry.touch(ev.username, now, true);
        next = {
          ...state,
          audience: { ...state.audience, lastEventAt: now },
          actors: attachProxyAlias(state.actors, rec, now),
        };
      } else if (ev.type === 'comment') {
        const raw = ev.message;
        const trimmed = raw.trim();
        next = { ...state, audience: { ...state.audience, lastEventAt: now } };
        if (env.paused) {
          events.push({ kind: 'comment_rejected', reason: 'paused' });
          break;
        }
        const body = sanitizeComment(trimmed);
        if (!body || !isSafeDisplayText(body)) {
          events.push({ kind: 'comment_rejected', reason: 'unsafe or empty' });
          break;
        }
        const alias = env.aliasRegistry.touch(ev.username, now);
        const stale = state.pendingComments.filter((c) => now - c.receivedAt <= env.store.viewerAliasTtlMs);
        const continuing = env.conversationAlias === alias.alias && alias.lastAcceptedQuery !== body.toLowerCase();
        const duplicate = (alias.lastAcceptedAt !== undefined && now - alias.lastAcceptedAt < (continuing ? 750 : 10_000))
          || stale.some((c) => c.viewerAlias === alias.alias);
        if (duplicate) {
          events.push({ kind: 'comment_rejected', reason: 'viewer cooldown' });
          break;
        }
        const reserveFollowup = env.conversationAlias && env.conversationAlias !== alias.alias
          && !stale.some((comment) => comment.viewerAlias === env.conversationAlias);
        const queueLimit = env.store.defaults.maxPendingComments - (reserveFollowup ? 1 : 0);
        if (stale.length >= queueLimit) {
          events.push({ kind: 'comment_rejected', reason: 'queue full' });
          break;
        }
        const intent = buildIntent(body, alias.alias, `c-${state.revision + 1}-${now}`, now);
        if (!intent) {
          events.push({ kind: 'comment_rejected', reason: 'unsafe' });
          break;
        }
        alias.lastAcceptedAt = now;
        alias.lastAcceptedQuery = body.toLowerCase();
        if (!['greeting', 'social', 'clarify'].includes(intent.kind)
          && (intent.kind !== 'product_detail' || /\?|\b(?:apa|ada|harga|berapa|bisa|gimana|mana)\b/i.test(body))) {
          env.aliasRegistry.prioritizeQuestion(alias, now, state.actors);
        }
        next = { ...next, pendingComments: [...stale, intent], actors: attachProxyAlias(state.actors, alias, now) };
        events.push({ kind: 'comment_accepted', intent });
      }
      break;
    }
    case 'tick': {
      const now = action.nowMs;
      env.aliasRegistry.prune(now);
      const pending = state.pendingComments.filter((c) => now - c.receivedAt <= env.store.viewerAliasTtlMs);
      const actors = clearInactiveAliases(state.actors, now - env.store.viewerAliasTtlMs);
      const expired = state.audience.roomReceivedAt !== null && now - state.audience.roomReceivedAt > env.store.roomFreshMs;
      const audience = expired ? { ...state.audience, roomCount: null, roomReceivedAt: null } : state.audience;
      const mode = computeMode({ ...state, pendingComments: pending, audience }, env.paused, now, env.store.roomFreshMs);
      if (pending.length !== state.pendingComments.length || mode !== state.mode || expired || actors !== state.actors) {
        next = bump(state, { pendingComments: pending, audience, actors, mode });
      }
      if (!env.paused && !state.active?.reservedActors) {
        const simTimeMs = action.simTimeMs ?? now;
        const pop = populationTick(next, {
          store: env.store,
          characters: env.characters,
          aliases: env.aliasRegistry,
          nowMs: now,
          simTimeMs,
          directViewerMovement: env.directViewerMovement,
        });
        if (pop.state !== next) next = pop.state;
        for (const ev of pop.events) events.push(ev);
      }
      break;
    }
    case 'set_paused': {
      env.paused = action.paused;
      const mode = computeMode(state, action.paused, action.nowMs ?? state.simTimeMs, env.store.roomFreshMs);
      if (mode !== state.mode) next = bump(state, { mode });
      break;
    }
    case 'set_quality': {
      const cap = env.store.quality[action.quality].maxActors;
      next = bump(state, { quality: action.quality, population: { ...state.population, cap } });
      break;
    }
    case 'set_ws': {
      env.aliasRegistry.clear();
      const reset = clearAudience(state);
      const connection = { ws: action.state, upstream: 'unknown' as const };
      next = bump(reset, { connection, mode: env.paused ? 'PAUSED' : 'UNKNOWN' });
      break;
    }
    case 'clear_comments':
    case 'consume_comments':
    case 'consume_comment': {
      const ids = action.type === 'consume_comments' ? new Set(action.ids) : null;
      const pending = action.type === 'clear_comments' ? [] : state.pendingComments.filter((c) =>
        action.type === 'consume_comment' ? c.id !== action.id : !ids?.has(c.id));
      if (pending.length === state.pendingComments.length) break;
      const mode = computeMode({ ...state, pendingComments: pending }, env.paused, action.nowMs ?? state.simTimeMs, env.store.roomFreshMs);
      next = bump(state, { pendingComments: pending, mode });
      break;
    }
    case 'start_scene': {
      const reservedActors = action.reserveActors;
      let actors = state.actors;
      if (reservedActors) {
        const occupied = Object.values(actors).filter((actor) => actor.lifecycle !== 'inactive').length;
        if (occupied + reservedActors.length > state.population.cap || new Set(reservedActors).size !== reservedActors.length
          || reservedActors.some((id) => actors[id]?.lifecycle !== 'inactive' || !EXITABLE_ROLES.has(actors[id]!.role))) break;
        actors = { ...actors };
        for (const id of reservedActors) actors[id] = { ...actors[id]!, lifecycle: 'reserved' };
      }
      next = bump(state, {
        actors,
        active: { sceneId: action.sceneId, step: 0, deadlineMs: action.deadlineMs, interruptible: true, actors: action.actors, reservedActors },
      });
      break;
    }
    case 'finish_scene': {
      if (!state.active || state.active.sceneId !== action.sceneId) break;
      let actors = state.actors;
      if (state.active.reservedActors?.length) {
        actors = { ...actors };
        for (const id of state.active.reservedActors) {
          const actor = actors[id];
          if (actor?.lifecycle === 'reserved') actors[id] = { ...actor, lifecycle: 'inactive', generation: actor.generation + 1 };
        }
      }
      next = bump(state, { actors, active: null });
      break;
    }
    case 'set_ai':
      next = { ...state, ai: action.status };
      break;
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
        patch.proxySeenAt = undefined;
        patch.dwellUntil = undefined;
        patch.facing = undefined;
        patch.action = 'idle';
      } else if (patch.lifecycle === 'active_browse' && ['inactive', 'entering', 'reserved'].includes(existing.lifecycle)) {
        patch.dwellUntil = action.nowMs + 45000;
        if (patch.facing === undefined) patch.facing = spotFacing(patch.waypoint ?? existing.waypoint);
      }
      const moving = state.population.moving;
      const population = patch.lifecycle === 'inactive' && moving?.actorId === action.actorId
        ? { ...state.population, moving: null } : state.population;
      next = bump(state, {
        actors: { ...state.actors, [action.actorId]: { ...existing, ...patch } },
        population,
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
              proxySeenAt: undefined,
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

  if (action.type === 'linktok' && next !== state) {
    const mode = computeMode(next, env.paused, action.receivedAt, env.store.roomFreshMs);
    next = { ...next, mode, revision: state.revision + 1 };
  }
  return { state: next, events };
}

function clearAudience(state: WorldState): WorldState {
  return {
    ...state,
    audience: { roomCount: null, roomReceivedAt: null, lastEventAt: null },
    pendingComments: [],
    actors: clearInactiveAliases(state.actors, Infinity),
  };
}

function clearInactiveAliases(actors: WorldState['actors'], cutoff: number): WorldState['actors'] {
  let next = actors;
  for (const [id, actor] of Object.entries(actors)) {
    if (actor.role !== 'viewer_proxy' || actor.lifecycle !== 'inactive' || !actor.viewerAlias) continue;
    if ((actor.proxySeenAt ?? -Infinity) >= cutoff) continue;
    if (next === actors) next = { ...actors };
    next[id] = { ...actor, viewerAlias: undefined, proxySeenAt: undefined };
  }
  return next;
}

function attachProxyAlias(
  actors: Record<string, ActorState>,
  rec: AliasRecord,
  nowMs: number,
): Record<string, ActorState> {
  if (!rec.proxySlot) return actors;
  const slot = actors[rec.proxySlot];
  if (!slot || slot.role !== 'viewer_proxy') return actors;
  if (slot.lifecycle !== 'inactive' && slot.viewerAlias !== rec.alias) return actors;
  if (slot.viewerAlias === rec.alias && slot.proxySeenAt === nowMs) return actors;
  return {
    ...actors,
    [rec.proxySlot]: { ...slot, viewerAlias: rec.alias, proxySeenAt: nowMs },
  };
}

export function advanceSimTime(state: WorldState, simTimeMs: number): WorldState {
  return { ...state, simTimeMs };
}
