import type { ScenePlan, WorldState } from '../config/types';
import { hashSeed } from '../world/population';
import type { LocalKind, LocalPlanner } from './localPlanner';

const FAMILIES: LocalKind[] = [
  'promo', 'store_info', 'phone', 'bos', 'tukar_uang', 'dua_pengunjung',
  'delivery', 'salah_label', 'toko_tenang', 'browse',
];

export interface SchedulerPick {
  kind: LocalKind;
  plan: ScenePlan;
}

/**
 * Seeded local autonomous scheduler. Uses shuffled bags of event families
 * (not a fixed playlist order), filters by state capabilities, and keeps
 * store-info/promo cadence so the world stays alive without comments.
 */
export class LocalScheduler {
  private rng: number;
  private bag: LocalKind[] = [];
  private lastKind: LocalKind | null = null;
  private readonly lastAt: Partial<Record<LocalKind, number>> = {};
  private lastStoreInfoAt = -Infinity;
  private lastPromoAt = -Infinity;
  private lastProductAt = -Infinity;
  private lastObservationAt = -Infinity;
  /** docs/11: promo/ask-help must appear at least every 60–90s when unserved. */
  private lastAskHelpAt = -Infinity;
  /** docs/11: store info card is periodic every 2–4 min (showInfoIntervalMs). */
  infoIntervalMsRange: [number, number] = [120000, 240000];
  private nextInfoAt = -1;
  readonly history: Array<{ kind: LocalKind; at: number }> = [];
  nextAt = 0;

  constructor(seed: number | string) {
    this.rng = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
  }

  private rand(): number {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  private refill(): void {
    const arr = [...FAMILIES];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j]!, arr[i]!];
    }
    if (this.lastKind && arr[0] === this.lastKind) {
      const swap = 1 + Math.floor(this.rand() * (arr.length - 1));
      [arr[0], arr[swap]] = [arr[swap]!, arr[0]!];
    }
    this.bag = arr;
  }

  private allowed(kind: LocalKind, state: WorldState, simTimeSec: number, planner: LocalPlanner): boolean {
    if (!planner.canBuild(kind, state)) return false;
    if (kind === 'store_info' && simTimeSec - this.lastStoreInfoAt < 100) return false;
    if (kind === 'promo' && simTimeSec - this.lastPromoAt < 55) return false;
    const last = this.lastAt[kind];
    if (last !== undefined && simTimeSec - last < 22) return false;
    return true;
  }

  /**
   * docs/06: LocalPlanner forces a product scene within 60–90s without a
   * product unless the service queue is full. `hasPendingService` tells the
   * scheduler that viewer comments are waiting (queue not full => still force).
   */
  private needsProduct(simTimeSec: number, state: WorldState): boolean {
    if (state.pendingComments.length > 0) return false;
    return this.lastProductAt >= 0 && simTimeSec - this.lastProductAt >= 60;
  }

  private isProductPlan(plan: ScenePlan): boolean {
    return plan.steps.some((st) => st.action === 'offer');
  }

  /** docs/11: ask-help / promo prompt when nothing has been served for 60–90s. */
  private needsAskHelp(simTimeSec: number, state: WorldState): boolean {
    if (state.pendingComments.length > 0) return false;
    return simTimeSec - Math.max(this.lastAskHelpAt, this.lastPromoAt) >= 60;
  }

  /** docs/11: store info periodic 2–4 min (owner interval), seeded jitter. */
  private needsInfo(simTimeSec: number, state: WorldState): boolean {
    if (state.pendingComments.length > 0) return false;
    if (this.nextInfoAt < 0) {
      const [minMs, maxMs] = this.infoIntervalMsRange;
      this.nextInfoAt = (minMs + this.rand() * Math.max(0, maxMs - minMs)) / 1000;
    }
    return simTimeSec >= this.nextInfoAt;
  }

  allowsRemoteBeat(state: WorldState, simTimeSec: number): boolean {
    return simTimeSec >= this.nextAt
      && !this.needsProduct(simTimeSec, state)
      && !this.needsInfo(simTimeSec, state)
      && !this.needsAskHelp(simTimeSec, state)
      && !(state.mode === 'OBSERVE' && simTimeSec - this.lastObservationAt >= 30);
  }

  noteRemoteBeat(plan: ScenePlan, simTimeSec: number): void {
    if (this.isProductPlan(plan)) this.lastProductAt = simTimeSec;
  }

  /**
   * Choose the next local beat if cadence allows. Returns null when it is not
   * time yet or no family is currently buildable.
   */
  pick(state: WorldState, simTimeSec: number, planner: LocalPlanner): SchedulerPick | null {
    if (this.lastProductAt < 0) {
      // first product beat is forced no later than 90s after start
      this.lastProductAt = 0;
    }
    // A forced product beat ignores the beat cadence: docs/06 turns the 60–90s
    // window into a hard requirement, so pre-empt a beat that would otherwise
    // land late (e.g. waiting 14s for nextAt at t=60).
    const forceDue = this.needsProduct(simTimeSec, state);
    const infoDue = !forceDue && this.needsInfo(simTimeSec, state);
    const askDue = !forceDue && !infoDue && this.needsAskHelp(simTimeSec, state);
    if (!forceDue && !infoDue && !askDue && simTimeSec < this.nextAt) return null;
    // Force a product beat when 60–90s passed without one and no viewer
    // comments are waiting (the service queue is not full).
    if (forceDue) {
      // The forced beat ignores the promo cadence throttle: it is a coverage
      // requirement (60–90s without a product), not a promo cadence beat.
      if (planner.canBuild('promo', state)) {
        const plan = planner.buildTheme(state, planner.nextRequestId()).plan;
        if (plan) {
          this.lastKind = 'promo';
          this.lastAt.promo = simTimeSec;
          this.lastPromoAt = simTimeSec;
          this.lastProductAt = simTimeSec;
          this.record('promo', simTimeSec);
          this.nextAt = simTimeSec + 5 + this.rand() * 3;
          return { kind: 'promo', plan };
        }
      }
    }
    // docs/11: periodic info toko card every 2–4 min when unserved.
    if (infoDue && planner.canBuild('store_info', state)) {
      const plan = planner.buildStoreInfo(state, planner.nextRequestId(), 'all');
      if (plan) {
        this.lastKind = 'store_info';
        this.lastAt.store_info = simTimeSec;
        this.lastStoreInfoAt = simTimeSec;
        const [minMs, maxMs] = this.infoIntervalMsRange;
        this.nextInfoAt = simTimeSec + (minMs + this.rand() * Math.max(0, maxMs - minMs)) / 1000;
        this.record('store_info', simTimeSec);
        this.nextAt = simTimeSec + 5 + this.rand() * 3;
        return { kind: 'store_info', plan };
      }
    }
    // docs/11: promo/ask-help prompt when unserved for 60–90s. The
    // choose_yourself theme is a prompt-only beat ("Mau pilih sendiri?").
    if (askDue && planner.canBuild('promo', state)) {
      const plan = planner.buildTheme(state, planner.nextRequestId(), 'choose_yourself').plan;
      if (plan) {
        this.lastKind = 'promo';
        this.lastAt.promo = simTimeSec;
        this.lastPromoAt = simTimeSec;
        this.lastAskHelpAt = simTimeSec;
        this.record('promo', simTimeSec);
        this.nextAt = simTimeSec + 5 + this.rand() * 3;
        return { kind: 'promo', plan };
      }
    }
    if (state.mode === 'OBSERVE' && simTimeSec - this.lastObservationAt >= 30) {
      this.lastObservationAt = simTimeSec;
      this.lastKind = 'browse';
      this.lastAt.browse = simTimeSec;
      this.record('browse', simTimeSec);
      this.nextAt = simTimeSec + 5;
      return { kind: 'browse', plan: planner.buildObservation(state, planner.nextRequestId()) };
    }
    for (let guard = 0; guard < FAMILIES.length * 2; guard++) {
      if (this.bag.length === 0) this.refill();
      const kind = this.bag[0]!;
      this.bag.shift();
      if (!this.allowed(kind, state, simTimeSec, planner)) continue;
      const plan = planner.build(kind, state);
      if (!plan) continue;
      this.lastKind = kind;
      this.lastAt[kind] = simTimeSec;
      if (kind === 'store_info') {
        this.lastStoreInfoAt = simTimeSec;
        const [minMs, maxMs] = this.infoIntervalMsRange;
        this.nextInfoAt = simTimeSec + (minMs + this.rand() * Math.max(0, maxMs - minMs)) / 1000;
      }
      if (kind === 'promo') {
        this.lastPromoAt = simTimeSec;
        this.lastAskHelpAt = simTimeSec;
      }
      if (this.isProductPlan(plan)) this.lastProductAt = simTimeSec;
      this.record(kind, simTimeSec);
      this.nextAt = simTimeSec + 5 + this.rand() * 3;
      return { kind, plan };
    }
    this.nextAt = simTimeSec + 3;
    return null;
  }

  private record(kind: LocalKind, at: number): void {
    this.history.push({ kind, at });
    if (this.history.length > 256) this.history.shift();
  }

  /** Called when a plan finishes; schedules a short gap before the next beat. */
  noteFinished(simTimeSec: number): void {
    this.nextAt = Math.max(this.nextAt, simTimeSec + 4 + this.rand() * 2);
  }
}
