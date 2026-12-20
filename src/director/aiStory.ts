import { BROWSE_SPOTS, isOccupied } from '../world/population';
import { FRAME_LIMITS } from './framing';
import type { PlanKind, SanitizedIntentKind, ScenePlan, StoreInfoTopic, ValidationContext, WorldState } from '../config/types';

interface StoryBeat {
  kind: PlanKind;
  threadId: string | null;
  summary: string;
  at: number;
}

export interface ViewerContext {
  kind: SanitizedIntentKind;
  topic?: StoreInfoTopic;
  skuIds: string[];
}

export interface AudienceCue {
  kind: 'join' | 'like' | 'gift';
  count: number;
}

function dialogueKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export class DirectorMemory {
  private beats: StoryBeat[] = [];
  private dialogue: Array<{ text: string; at: number }> = [];
  private viewer: { value: ViewerContext; at: number } | null = null;

  record(plan: ScenePlan, now: number, remote: boolean): void {
    this.beats.push({
      kind: plan.planKind,
      threadId: remote ? plan.threadId : null,
      summary: remote ? plan.storySummary : '',
      at: now,
    });
    if (this.beats.length > 5) this.beats.shift();
  }

  repeatsLine(text: string, now: number): boolean {
    const key = dialogueKey(text);
    const words = new Set(key.split(' '));
    return this.dialogue.some((line) => {
      if (now - line.at > 300_000) return false;
      if (line.text === key) return true;
      const previous = new Set(line.text.split(' '));
      if (words.size < 5 || previous.size < 5) return false;
      const shared = [...words].filter((word) => previous.has(word)).length;
      return shared / Math.max(words.size, previous.size) >= 0.82;
    });
  }

  noteLine(text: string, now: number): void {
    this.dialogue.push({ text: dialogueKey(text), at: now });
    if (this.dialogue.length > 32) this.dialogue.shift();
  }

  noteViewer(value: ViewerContext, now: number): void {
    this.viewer = { value, at: now };
  }

  viewerContext(now: number): ViewerContext | null {
    return this.viewer && now - this.viewer.at <= 90_000 ? this.viewer.value : null;
  }

  clearViewer(): void {
    this.viewer = null;
  }

  snapshot(now: number) {
    const recent = this.beats.filter((beat) => now - beat.at <= 600_000);
    const threads = new Map<string, string>();
    for (const beat of recent.slice(-3).reverse()) {
      if (beat.threadId && !threads.has(beat.threadId) && threads.size < 2) {
        threads.set(beat.threadId, beat.summary);
      }
    }
    return {
      recentKinds: recent.map((beat) => beat.kind),
      recentSummaries: recent.filter((beat) => beat.summary).map((beat) => beat.summary),
      threads: [...threads].map(([id, summary]) => ({ id, summary })),
    };
  }
}

export function buildDirectorInput(
  requestId: string, state: WorldState, ctx: ValidationContext,
  story: ReturnType<DirectorMemory['snapshot']>, viewer: ViewerContext | null, audience?: AudienceCue,
) {
  const population = Object.values(state.actors).filter((actor) => actor.lifecycle !== 'inactive').length;
  const actorIds = ctx.actors.filter((id) => {
    const actor = state.actors[id];
    return actor && state.population.moving?.actorId !== id
      && (actor.lifecycle.startsWith('active') || ctx.enterableActorIds.includes(id));
  });
  const occupiedSpots = new Set(Object.values(state.actors).filter(isOccupied).map((actor) => actor.waypoint));
  const skus = ctx.catalog.products.filter((product) => product.available !== false).map((product) => product.id);
  const exposureCandidates = [...skus].sort((a, b) =>
    (state.exposure[a]?.lastShownAt ?? -1) - (state.exposure[b]?.lastShownAt ?? -1) || a.localeCompare(b)).slice(0, 8);
  return {
    requestId,
    worldRevision: state.revision,
    locale: 'id-ID',
    mode: state.mode,
    population: { cap: state.population.cap, occupied: population },
    actors: actorIds.map((id) => {
      const actor = state.actors[id]!;
      return { id, generation: actor.generation, role: actor.role, lifecycle: actor.lifecycle, waypoint: actor.waypoint };
    }),
    capabilities: {
      waypoints: ctx.waypoints,
      viewerBrowseWaypoints: BROWSE_SPOTS.map((spot) => spot.id).filter((id) => !occupiedSpots.has(id)),
      zones: ctx.zoneIds,
      cameras: ctx.cameraIds,
      framing: { action: 'frame', subject: 'actorId', units: 'degrees and metres, front is azimuth zero', limits: FRAME_LIMITS, durationMs: [800, 5000] },
      props: ctx.propIds,
      propHome: ctx.propHome,
      sounds: ctx.soundIds,
      skus,
      enterableActors: population < state.population.cap ? ctx.enterableActorIds : [],
      storeInfoTopics: ['all', 'address', 'hours', 'contact'],
    },
    exposureCandidates,
    story,
    viewer,
    ...(audience ? { audience } : {}),
    direction: audience
      ? 'Write a short social reaction by kasir to this live cue. Use an actor-relative frame, a visible wave or nod for likes and gifts, and original dialogue when useful. For gifts, thank all contributors together, with no names or purchase claims.'
      : 'Stage a new beat using the current cast. Direct active viewer avatars to browse at free viewerBrowseWaypoints with move; viewer proxies never speak. Prefer actor-relative framing and vary dialogue, actions, and composition across recent beats.',
    constraints: { schemaVersion: 2, maxSteps: 8, maxSceneMs: 45_000 },
  };
}

export type DirectorInput = ReturnType<typeof buildDirectorInput>;
