import type { QualityTier } from '../config/types';

/** Keep the requested cadence across refresh rates without replaying missed frames. */
export class FramePacer {
  private due = 0;
  private previous = 0;

  reset(now: number): void {
    this.due = now;
    this.previous = now;
  }

  take(now: number, fps: number): number | null {
    const period = 1000 / fps;
    if (now + 0.5 < this.due) return null;
    const elapsed = Math.max(0, now - this.previous);
    this.previous = now;
    this.due = now - this.due >= period ? now + period : this.due + period;
    return elapsed;
  }
}

const WINDOW_MS = 10_000;
const HISTOGRAM = 101;

export class PerformanceMonitor {
  private windowMs = 0;
  private windowFrames = 0;
  private totalMs = 0;
  private frames = 0;
  private readonly intervals = new Uint32Array(HISTOGRAM);
  recentFps: number | null = null;
  qualityDrops = 0;
  contextLosses = 0;
  contextRestores = 0;
  sceneFailures = 0;
  reconnects = 0;
  queuePeak = 0;
  throttledComments = 0;

  frame(interval: number): number | null {
    if (interval <= 0) return null;
    this.frames++;
    this.totalMs += interval;
    this.intervals[Math.min(HISTOGRAM - 1, Math.ceil(interval / 5))]++;
    this.windowMs += interval;
    this.windowFrames++;
    if (this.windowMs < WINDOW_MS) return null;
    const fps = this.windowFrames * 1000 / this.windowMs;
    this.resetWindow();
    this.recentFps = fps;
    return fps;
  }

  resetWindow(): void {
    this.windowMs = 0;
    this.windowFrames = 0;
    this.recentFps = null;
  }

  snapshot() {
    const threshold = Math.ceil(this.frames * 0.95);
    let cumulative = 0;
    let p95FrameMs: number | null = null;
    for (let i = 1; this.frames && i < this.intervals.length; i++) {
      cumulative += this.intervals[i]!;
      if (cumulative < threshold) continue;
      p95FrameMs = i * 5;
      break;
    }
    return {
      frames: this.frames,
      foregroundRenderMs: Math.round(this.totalMs),
      averageFps: this.totalMs ? Number((this.frames * 1000 / this.totalMs).toFixed(1)) : null,
      recentFps: this.recentFps === null ? null : Number(this.recentFps.toFixed(1)),
      p95FrameMs,
      slowestBucketMs: (HISTOGRAM - 1) * 5,
      qualityDrops: this.qualityDrops,
      contextLosses: this.contextLosses,
      contextRestores: this.contextRestores,
      sceneFailures: this.sceneFailures,
      reconnects: this.reconnects,
      queuePeak: this.queuePeak,
      throttledComments: this.throttledComments,
    };
  }
}

export type QualityPreference = 'auto' | QualityTier;
const QUALITY_ORDER: QualityPreference[] = ['auto', 'low', 'medium', 'high'];

export class AdaptiveQuality {
  preference: QualityPreference = 'auto';
  tier: QualityTier = 'medium';

  select(preference: QualityPreference): QualityTier {
    this.preference = preference;
    this.tier = preference === 'auto' ? 'medium' : preference;
    return this.tier;
  }

  next(): QualityTier {
    return this.select(QUALITY_ORDER[(QUALITY_ORDER.indexOf(this.preference) + 1) % QUALITY_ORDER.length]!);
  }

  observe(fps: number): boolean {
    if (this.preference !== 'auto' || this.tier !== 'medium' || fps >= 24) return false;
    this.tier = 'low';
    return true;
  }
}

/** A rolling one-second admission cap, independent of per-viewer cooldown. */
export class CommentRate {
  private readonly stamps: number[] = [];

  accept(now: number): boolean {
    while (this.stamps.length && now - this.stamps[0]! >= 1000) this.stamps.shift();
    if (this.stamps.length >= 30) return false;
    this.stamps.push(now);
    return true;
  }

  reset(): void {
    this.stamps.length = 0;
  }
}
