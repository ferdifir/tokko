import type {
  ActorState, CharactersConfig, PopulationEvent, StoreConfig, WorldState,
} from '../config/types';

export interface AliasView {
  all(): Array<{ proxySlot: string | null; alias: string; lastSeenAt: number }>;
}

export interface BrowseSpot {
  id: string;
  facing: number;
}

/** Standing spots used by fictional customers and viewer proxies (distinct, never staff-only). */
export const BROWSE_SPOTS: BrowseSpot[] = [
  { id: 'mini_display', facing: -Math.PI / 2 },
  { id: 'left_front', facing: -Math.PI / 2 },
  { id: 'left_rear', facing: -Math.PI / 2 },
  { id: 'regular_display', facing: Math.PI / 2 },
  { id: 'right_front', facing: Math.PI / 2 },
  { id: 'right_rear', facing: Math.PI / 2 },
  { id: 'bakpia_display', facing: Math.PI },
  { id: 'center_front', facing: Math.PI },
  { id: 'center_back', facing: Math.PI },
  { id: 'aisle_center', facing: -Math.PI / 2 },
  { id: 'rear_aisle', facing: Math.PI },
  { id: 'counter_customer', facing: Math.PI },
  { id: 'promo_table', facing: Math.PI },
];

export const STAFF_ROLES = new Set(['cashier', 'sales_assistant']);
export const EXITABLE_ROLES = new Set(['fictional_customer', 'fictional_manager', 'fictional_delivery']);

export function isStaffRole(role: string): boolean {
  return STAFF_ROLES.has(role);
}

export function isOccupied(actor: ActorState): boolean {
  return actor.lifecycle !== 'inactive';
}

export function isActiveLifecycle(lifecycle: string): boolean {
  return lifecycle.startsWith('active') || lifecycle === 'interacting';
}

export function spotFacing(spotId: string): number {
  return BROWSE_SPOTS.find((s) => s.id === spotId)?.facing ?? 0;
}

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function nextRandom(state: number): { value: number; next: number } {
  const next = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return { value: next / 4294967296, next };
}

export function createPopulationState(
  store: StoreConfig,
  quality: 'low' | 'medium' | 'high',
  runId: string,
): WorldState['population'] {
  const p = store.population;
  return {
    cap: store.quality[quality].maxActors,
    targetNonStaff: Math.min(4, store.quality[quality].maxActors - p.staffCount),
    nextArrivalAt: 6000,
    reservedSlots: [],
    nextRecomputeAt: p.recomputeMsRange[0],
    rngState: hashSeed(runId),
    moving: null,
  };
}

export function createProxyActors(
  characters: CharactersConfig,
  store: StoreConfig,
): Record<string, ActorState> {
  const out: Record<string, ActorState> = {};
  const variants = characters.poolPolicy.appearanceVariants;
  const visitorVariants = variants.filter((v) => v.startsWith('visitor-'));
  characters.visitorPool.slots.forEach((slot, i) => {
    const appearanceId = visitorVariants[i % Math.max(1, visitorVariants.length)] ?? 'visitor-grey';
    out[slot] = {
      generation: 1,
      lifecycle: 'inactive',
      appearanceId,
      zone: 'store',
      waypoint: 'entrance',
      role: characters.visitorPool.role,
      action: 'idle',
      emotion: 'neutral',
    };
  });
  void store;
  return out;
}

export interface PopulationTickContext {
  store: StoreConfig;
  characters: CharactersConfig;
  aliases: AliasView;
  /** wall/performance clock used for alias freshness and room snapshot freshness */
  nowMs: number;
  /** simulation clock (ms) used for dwell/arrival/recompute timers */
  simTimeMs: number;
}

export interface PopulationTickResult {
  state: WorldState;
  events: PopulationEvent[];
}

function maxNonStaff(store: StoreConfig, cap: number): number {
  return Math.max(0, cap - store.population.staffCount);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Pure population controller step. Runs inside the reducer on `tick`:
 * - recomputes target occupancy on seeded 12-25s cadence
 * - maps presence (room count + alias TTL) to viewer proxies (max 4)
 * - admits/retires/moves at most one boundary transition at a time, only while no scene is active
 * - enforces quality cap and unique standing spots, never retires staff
 */
export function populationTick(state: WorldState, ctx: PopulationTickContext): PopulationTickResult {
  const events: PopulationEvent[] = [];
  // Scene participants are preserved until the active plan reaches its safe boundary.
  if (state.active !== null) return { state, events };

  const { store, aliases } = ctx;
  const cfg = store.population;
  const cap = state.population.cap;
  const actors: Record<string, ActorState> = { ...state.actors };
  let rng = state.population.rngState;
  const rand = (): number => {
    const r = nextRandom(rng);
    rng = r.next;
    return r.value;
  };
  const randRange = (range: [number, number]): number => range[0] + rand() * (range[1] - range[0]);
  let changed = false;

  const entries = Object.entries(actors);
  const occupiedEntries = entries.filter(([, a]) => isOccupied(a));
  const occupiedCount = occupiedEntries.length;
  const busyTransition = occupiedEntries.some(([, a]) => a.lifecycle === 'reserved' || a.lifecycle === 'entering' || a.lifecycle === 'leaving');
  let moving = state.population.moving;
  let nextArrivalAt = state.population.nextArrivalAt;
  let nextRecomputeAt = state.population.nextRecomputeAt;
  let targetNonStaff = state.population.targetNonStaff;

  // --- presence mapping (room count + alias TTL) ---
  const roomFresh = state.audience.roomCount !== null && state.audience.roomReceivedAt !== null
    && ctx.nowMs - state.audience.roomReceivedAt <= store.roomFreshMs;
  const freshEmpty = roomFresh && state.audience.roomCount === 0;
  const positiveRoom = roomFresh && state.audience.roomCount !== null && state.audience.roomCount > 0;

  const freshAliases = aliases.all()
    .filter((r) => r.proxySlot !== null && ctx.nowMs - r.lastSeenAt <= store.viewerAliasTtlMs)
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  const wantedProxySlots = new Set<string>();
  if (!freshEmpty) {
    const limit = positiveRoom
      ? Math.min(positiveRoom ? (state.audience.roomCount ?? 0) : 0, cfg.maxViewerProxies, freshAliases.length)
      : Math.min(cfg.maxViewerProxies, freshAliases.length);
    for (const rec of freshAliases.slice(0, limit)) {
      const slot = actors[rec.proxySlot!];
      if (slot?.lifecycle === 'inactive' || slot?.viewerAlias === rec.alias) wantedProxySlots.add(rec.proxySlot!);
    }
  }

  // Keep proxy aliases attached to their slots while wanted (join/comment already set viewerAlias).
  for (const rec of freshAliases) {
    const a = actors[rec.proxySlot!];
    if (a && a.role === charactersVisitorRole(ctx.characters) && a.viewerAlias !== rec.alias && a.lifecycle === 'inactive') {
      actors[rec.proxySlot!] = { ...a, viewerAlias: rec.alias, proxySeenAt: rec.lastSeenAt };
      changed = true;
    }
  }

  const proxyOccupied = occupiedEntries.filter(([, a]) => a.role === ctx.characters.visitorPool.role);
  const desiredProxies = wantedProxySlots.size;
  const desiredNonStaff = clamp(Math.max(targetNonStaff, desiredProxies), 0, maxNonStaff(store, cap));

  // --- retire / dwell decisions ---
  const usedSpots = new Set<string>();
  for (const [, a] of occupiedEntries) {
    if (!isStaffRole(a.role)) usedSpots.add(a.waypoint);
  }
  const freeSpots = (exclude?: string): BrowseSpot[] =>
    BROWSE_SPOTS.filter((s) => !usedSpots.has(s.id) && s.id !== exclude);

  const startExit = (actorId: string): void => {
    const a = actors[actorId];
    if (!a || a.lifecycle !== 'active_browse') return;
    actors[actorId] = { ...a, lifecycle: 'leaving', action: 'walk', waypoint: 'exit', facing: undefined };
    events.push({
      kind: 'pop_exit',
      actorId,
      generation: a.generation,
      proxy: a.role === ctx.characters.visitorPool.role,
    });
    changed = true;
  };

  const startMove = (actorId: string, spot: BrowseSpot): void => {
    const a = actors[actorId];
    if (!a || a.lifecycle !== 'active_browse') return;
    actors[actorId] = { ...a, action: 'walk', waypoint: spot.id, facing: spot.facing, dwellUntil: ctx.simTimeMs + randRange(cfg.npcDwellMsRange) };
    moving = { actorId, generation: a.generation };
    events.push({ kind: 'pop_move', actorId, generation: a.generation, targetId: spot.id, facing: spot.facing });
    changed = true;
  };

  if (!busyTransition && !moving) {
    // 1) proxies no longer wanted (room shrink/zero/stale TTL) leave oldest first
    const unwantedProxies = proxyOccupied
      .filter(([id, a]) => a.lifecycle === 'active_browse' && !wantedProxySlots.has(id))
      .sort(([, a], [, b]) => (a.proxySeenAt ?? 0) - (b.proxySeenAt ?? 0));
    if (unwantedProxies.length > 0) {
      startExit(unwantedProxies[0]![0]);
    }
  }

  if (!busyTransition && !moving && !changed) {
    // 2) cap/target excess: retire non-interacting fictional NPC first, then proxies, never staff
    const excess = occupiedCount - (store.population.staffCount + desiredNonStaff);
    if (excess > 0) {
      const npcVictims = occupiedEntries
        .filter(([id, a]) => a.lifecycle === 'active_browse' && a.role === 'fictional_customer' && !wantedProxySlots.has(id))
        .sort(([a], [b]) => b.localeCompare(a));
      const proxyVictims = occupiedEntries
        .filter(([id, a]) => a.lifecycle === 'active_browse' && a.role === ctx.characters.visitorPool.role && !wantedProxySlots.has(id))
        .sort(([, a], [, b]) => (a.proxySeenAt ?? 0) - (b.proxySeenAt ?? 0));
      const specialVictims = occupiedEntries
        .filter(([, a]) => a.lifecycle === 'active_browse' && (a.role === 'fictional_manager' || a.role === 'fictional_delivery'))
        .sort(([, a], [, b]) => (a.dwellUntil ?? 0) - (b.dwellUntil ?? 0));
      const victim = npcVictims[0] ?? proxyVictims[0] ?? specialVictims[0];
      if (victim) startExit(victim[0]);
    }
  }

  if (!busyTransition && !moving && !changed) {
    // 3) dwell expiry: rotate browsing spot (or occasionally leave for NPCs)
    const visitorRole = ctx.characters.visitorPool.role;
    const expired = occupiedEntries
      .filter(([, a]) => a.lifecycle === 'active_browse'
        && (a.role === 'fictional_customer' || a.role === visitorRole)
        && a.dwellUntil !== undefined && a.dwellUntil <= ctx.simTimeMs)
      .sort(([, a], [, b]) => (a.dwellUntil ?? 0) - (b.dwellUntil ?? 0));
    if (expired.length > 0) {
      const [id, a] = expired[0]!;
      const spots = freeSpots(a.waypoint);
      const isProxy = a.role === ctx.characters.visitorPool.role;
      if (!isProxy && rand() < 0.3 && occupiedCount > store.population.staffCount) {
        startExit(id);
      } else if (spots.length > 0) {
        startMove(id, spots[Math.floor(rand() * spots.length)]!);
      } else {
        actors[id] = { ...a, dwellUntil: ctx.simTimeMs + randRange(cfg.npcDwellMsRange) };
        changed = true;
      }
    }
  }

  // --- target occupancy recompute on seeded cadence ---
  if (ctx.simTimeMs >= nextRecomputeAt) {
    const maxTarget = maxNonStaff(store, cap);
    let next = Math.floor(rand() * (maxTarget + 1));
    if (maxTarget > 0 && next === targetNonStaff) {
      next = (targetNonStaff + 1 + Math.floor(rand() * maxTarget)) % (maxTarget + 1);
    }
    targetNonStaff = clamp(next, 0, maxTarget);
    nextRecomputeAt = ctx.simTimeMs + randRange(cfg.recomputeMsRange);
    changed = true;
  }

  // --- admission (one boundary transition at a time) ---
  if (!busyTransition && !moving && !changed && ctx.simTimeMs >= nextArrivalAt && occupiedCount < cap) {
    const activeProxySlots = new Set(proxyOccupied.filter(([, a]) => a.lifecycle !== 'leaving').map(([id]) => id));
    const npcCount = occupiedEntries.filter(([, a]) => a.role === 'fictional_customer').length;
    const specialCount = occupiedEntries.filter(([, a]) => a.role === 'fictional_manager' || a.role === 'fictional_delivery').length;
    const currentNonStaff = occupiedCount - store.population.staffCount;

    // proxies first when presence asks for them
    let admitId: string | null = null;
    if (activeProxySlots.size < desiredProxies) {
      for (const slot of charactersProxySlots(ctx.characters)) {
        if (wantedProxySlots.has(slot) && actors[slot]?.lifecycle === 'inactive') {
          admitId = slot;
          break;
        }
      }
    }
    const wantNpc = npcCount + specialCount < desiredNonStaff && currentNonStaff < desiredNonStaff;
    if (!admitId && wantNpc) {
      const candidate = entries
        .filter(([, a]) => a.role === 'fictional_customer' && a.lifecycle === 'inactive')
        .sort(([a], [b]) => a.localeCompare(b))[0];
      if (candidate) admitId = candidate[0];
    }
    if (admitId) {
      const spots = freeSpots();
      const spot = spots[Math.floor(rand() * spots.length)];
      const a = actors[admitId];
      if (a && spot) {
        actors[admitId] = {
          ...a,
          lifecycle: 'entering',
          action: 'walk',
          waypoint: spot.id,
          facing: spot.facing,
          dwellUntil: ctx.simTimeMs + randRange(cfg.npcDwellMsRange),
        };
        events.push({ kind: 'pop_enter', actorId: admitId, generation: a.generation, targetId: spot.id, facing: spot.facing, proxy: a.role === ctx.characters.visitorPool.role });
        nextArrivalAt = ctx.simTimeMs + randRange(cfg.arrivalCooldownMsRange);
        changed = true;
      }
    }
  }

  const reservedSlots: string[] = [];
  for (const [, a] of Object.entries(actors)) {
    if (isOccupied(a) && !isStaffRole(a.role)) reservedSlots.push(a.waypoint);
  }
  reservedSlots.sort();

  if (!changed && rng === state.population.rngState) return { state, events };

  const population: WorldState['population'] = {
    ...state.population,
    targetNonStaff,
    nextArrivalAt,
    nextRecomputeAt,
    reservedSlots,
    rngState: rng,
    moving,
  };
  return {
    state: { ...state, actors, population, revision: state.revision + 1 },
    events,
  };
}

function charactersVisitorRole(characters: CharactersConfig): string {
  return characters.visitorPool.role;
}

function charactersProxySlots(characters: CharactersConfig): string[] {
  return characters.visitorPool.slots;
}
