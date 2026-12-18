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
   * Choose the next local beat if cadence allows. Returns null when it is not
   * time yet or no family is currently buildable.
   */
  pick(state: WorldState, simTimeSec: number, planner: LocalPlanner): SchedulerPick | null {
    if (simTimeSec < this.nextAt) return null;
    for (let guard = 0; guard < FAMILIES.length * 2; guard++) {
      if (this.bag.length === 0) this.refill();
      const kind = this.bag[0]!;
      this.bag.shift();
      if (!this.allowed(kind, state, simTimeSec, planner)) continue;
      const plan = planner.build(kind, state);
      if (!plan) continue;
      this.lastKind = kind;
      this.lastAt[kind] = simTimeSec;
      if (kind === 'store_info') this.lastStoreInfoAt = simTimeSec;
      if (kind === 'promo') this.lastPromoAt = simTimeSec;
      this.history.push({ kind, at: simTimeSec });
      this.nextAt = simTimeSec + 5 + this.rand() * 3;
      return { kind, plan };
    }
    this.nextAt = simTimeSec + 3;
    return null;
  }

  /** Called when a plan finishes; schedules a short gap before the next beat. */
  noteFinished(simTimeSec: number): void {
    this.nextAt = Math.max(this.nextAt, simTimeSec + 4 + this.rand() * 2);
  }
}
