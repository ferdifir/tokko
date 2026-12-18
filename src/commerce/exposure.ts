import type { Catalog, Product, WorldState } from '../config/types';
import { hashSeed } from '../world/population';

/** Minimum confirmed visible time before an offer counts as an exposure (docs/06). */
export const EXPOSURE_MIN_VISIBLE_MS = 6000;

export interface ExposureEntry {
  count: number;
  lastShownAt: number | null;
  visibleMs: number;
}

/**
 * Exposure tracking. An offer counts only when it was visibly rendered for the
 * >=6s threshold and completed (cancelled early is NOT counted).
 * Debt score drives deterministic rotation so all 35 SKUs get covered over time.
 */
export class ExposureTracker {
  private entries = new Map<string, ExposureEntry>();
  private readonly order: string[];

  constructor(catalog: Catalog, initial?: Record<string, ExposureEntry>) {
    for (const p of catalog.products) {
      const prev = initial?.[p.id];
      this.entries.set(p.id, {
        count: prev?.count ?? 0,
        lastShownAt: prev?.lastShownAt ?? null,
        visibleMs: prev?.visibleMs ?? 0,
      });
    }
    this.order = catalog.products.map((p) => p.id);
  }

  snapshot(): Record<string, ExposureEntry> {
    const out: Record<string, ExposureEntry> = {};
    for (const [id, e] of this.entries) out[id] = { ...e };
    return out;
  }

  get(skuId: string): ExposureEntry {
    return this.entries.get(skuId) ?? { count: 0, lastShownAt: null, visibleMs: 0 };
  }

  /**
   * Record a confirmed exposure. Below the 6s threshold the event is ignored
   * (cancelled before threshold is not counted), as required by docs/06.
   */
  record(skuIds: string[], visibleMs: number, nowMs: number): boolean {
    if (visibleMs < EXPOSURE_MIN_VISIBLE_MS) return false;
    let recorded = false;
    for (const skuId of skuIds) {
      const e = this.entries.get(skuId);
      if (!e) continue;
      e.count += 1;
      e.lastShownAt = nowMs;
      e.visibleMs += visibleMs;
      recorded = true;
    }
    return recorded;
  }

  /**
   * Debt score for a SKU: high when never shown, old, low impressions, or
   * underrepresented in its category. Deterministic (seeded tiebreak stable).
   */
  debtScore(skuId: string, nowMs: number, catalog: Catalog): number {
    const e = this.get(skuId);
    const product = catalog.products.find((p) => p.id === skuId);
    let debt = 0;
    debt += 100 / (1 + e.count); // low impressions => high debt
    if (e.lastShownAt === null) debt += 60;
    else debt += Math.min(120, (nowMs - e.lastShownAt) / 60000); // minutes since shown (capped)
    if (product) {
      const catCount = catalog.products.filter((p) => p.category === product.category && this.get(p.id).count > 0).length;
      const catSize = catalog.products.filter((p) => p.category === product.category).length;
      debt += 30 * (1 - catCount / Math.max(1, catSize));
    }
    // stable seeded tiebreak
    debt += (hashSeed(skuId) % 1000) / 1000;
    return debt;
  }

  /** SKUs ordered by descending debt (most starved first). Deterministic. */
  ranked(catalog: Catalog, nowMs: number): string[] {
    return [...this.order]
      .filter((id) => catalog.products.find((p) => p.id === id)?.available !== false)
      .sort((a, b) => this.debtScore(b, nowMs, catalog) - this.debtScore(a, nowMs, catalog) || a.localeCompare(b));
  }

  topDebt(catalog: Catalog, nowMs: number, count = 1): Product[] {
    const ids = this.ranked(catalog, nowMs).slice(0, count);
    return ids.map((id) => catalog.products.find((p) => p.id === id)).filter((p): p is Product => !!p);
  }

  /** Coverage over the last rolling window (SKUs exposed at least once, any time). */
  coverage(catalog: Catalog): number {
    return catalog.products.filter((p) => this.get(p.id).count > 0).length;
  }

  /** SKUs not yet exposed at all. */
  missing(catalog: Catalog): string[] {
    return catalog.products.filter((p) => this.get(p.id).count === 0).map((p) => p.id);
  }

  /** Sync from WorldState exposure record (single source of truth in reducer). */
  absorb(state: Pick<WorldState, 'exposure'>): void {
    for (const [id, e] of Object.entries(state.exposure)) {
      this.entries.set(id, { count: e.count, lastShownAt: e.lastShownAt, visibleMs: e.visibleMs });
    }
  }
}
