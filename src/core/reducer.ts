import type {
  ActorState, Catalog, CharactersConfig, LinkTokEvent, Mode, QualityTier,
  SanitizedIntent, StoreConfig, WorldState,
} from '../config/types';
import { buildIntent, sanitizeComment, sanitizeUsername, isSafeDisplayText } from '../security/sanitize';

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
  const activeIds = new Set(['kasir', 'pramuniaga', 'npc-1', 'npc-2', 'npc-3', 'npc-4']);
  for (const c of characters.characters) {
    const active = activeIds.has(c.id);
    actors[c.id] = {
      generation: 1,
      lifecycle: active ? (c.persistent ? 'active_task' : 'active_browse') : 'inactive',
      appearanceId: c.appearanceId,
      zone: 'store',
      waypoint: c.home,
      role: c.role,
      action: c.persistent ? 'idle' : active ? 'browse' : 'idle',
      emotion: 'neutral',
    };
  }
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
    population: { cap: store.quality[quality].maxActors, targetNonStaff: 4, nextArrivalAt: 0, reservedSlots: [] },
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
  | { type: 'tick'; nowMs: number }
  | { type: 'set_quality'; quality: QualityTier }
  | { type: 'set_paused'; paused: boolean }
  | { type: 'set_ws'; state: 'connecting' | 'open' | 'closed'; nowMs: number }
  | { type: 'consume_comment'; id: string }
  | { type: 'start_scene'; sceneId: string; deadlineMs: number }
  | { type: 'finish_scene'; sceneId: string }
  | { type: 'actor_patch'; actorId: string; patch: Partial<ActorState>; nowMs: number }
  | { type: 'prop_patch'; propId: string; state: string; ownerActorId?: string };

export interface ReducerEnv {
  store: StoreConfig;
  aliasRegistry: AliasRegistry;
  paused: boolean;
}

export interface ReduceOutput {
  state: WorldState;
  events: Array<{ kind: 'comment_accepted'; intent: SanitizedIntent } | { kind: 'comment_rejected'; reason: string } | { kind: 'invalid' }>;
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
          actors: { ...state.actors },
        };
        void rec;
      } else if (ev.type === 'comment') {
        const raw = ev.message;
        const trimmed = raw.trim();
        const prefix = env.store.defaults.commentPrefix;
        const alias = env.aliasRegistry.touch(ev.username, now, true);
        next = { ...state, audience: { ...state.audience, lastEventAt: now } };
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
      const pending = state.pendingComments.filter((c) => now - c.receivedAt <= env.store.viewerAliasTtlMs);
      const mode = computeMode({ ...state, pendingComments: pending }, env.paused, now, env.store.roomFreshMs);
      if (pending.length !== state.pendingComments.length || mode !== state.mode) {
        next = { ...state, pendingComments: pending, mode };
        next.revision = state.revision + 1;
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
        active: { sceneId: action.sceneId, step: 0, deadlineMs: action.deadlineMs, interruptible: true },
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
      next = bump(state, {
        actors: { ...state.actors, [action.actorId]: { ...existing, ...action.patch } },
      });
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
  }

  return { state: next, events };
}

export function advanceSimTime(state: WorldState, simTimeMs: number): WorldState {
  return { ...state, simTimeMs };
}
