import type { StoreConfig } from '../config/types';

export interface NavPoint {
  id: string;
  x: number;
  z: number;
  staffOnly: boolean;
}

/** Work positions behind/along the counter stay staff-only even if data omits the flag. */
const STAFF_ONLY_NODES = new Set(['staff_station']);

export class NavGraph {
  readonly points = new Map<string, NavPoint>();
  private readonly adjacency = new Map<string, string[]>();

  constructor(store: StoreConfig) {
    for (const wp of store.waypoints) {
      const staffOnly = !!wp.staffOnly || STAFF_ONLY_NODES.has(wp.id);
      this.points.set(wp.id, { id: wp.id, x: wp.xz[0], z: wp.xz[1], staffOnly });
      this.adjacency.set(wp.id, []);
    }
    for (const [a, b] of store.edges) {
      this.adjacency.get(a)?.push(b);
      this.adjacency.get(b)?.push(a);
    }
  }

  has(id: string): boolean {
    return this.points.has(id);
  }

  get(id: string): NavPoint {
    const p = this.points.get(id);
    if (!p) throw new Error(`Unknown waypoint ${id}`);
    return p;
  }

  nearest(x: number, z: number, allowStaffOnly: boolean): string {
    let best = '';
    let bestDist = Infinity;
    for (const p of this.points.values()) {
      if (p.staffOnly && !allowStaffOnly) continue;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < bestDist) {
        bestDist = d;
        best = p.id;
      }
    }
    return best;
  }

  route(from: string, to: string, allowStaffOnly: boolean): string[] {
    const route = this.findRoute(from, to, allowStaffOnly);
    return route.length ? route : [to];
  }

  findRoute(from: string, to: string, allowStaffOnly: boolean): string[] {
    if (!this.points.has(from) || !this.points.has(to)) return [];
    if (!allowStaffOnly && (this.isStaffOnly(from) || this.isStaffOnly(to))) return [];
    if (from === to) return [to];
    const queue: string[][] = [[from]];
    const seen = new Set([from]);
    while (queue.length) {
      const path = queue.shift()!;
      const end = path[path.length - 1]!;
      for (const nb of this.adjacency.get(end) ?? []) {
        const pt = this.points.get(nb);
        if (!pt) continue;
        if (pt.staffOnly && !allowStaffOnly) continue;
        if (seen.has(nb)) continue;
        if (nb === to) return [...path, nb];
        seen.add(nb);
        queue.push([...path, nb]);
      }
    }
    return [];
  }

  /** Waypoints a staff-only actor may use; used to validate staff routes. */
  isStaffOnly(id: string): boolean {
    return this.points.get(id)?.staffOnly ?? false;
  }
}
