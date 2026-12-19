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

export class DirectorMemory {
  private beats: StoryBeat[] = [];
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
  story: ReturnType<DirectorMemory['snapshot']>, viewer: ViewerContext | null,
) {
  const population = Object.values(state.actors).filter((actor) => actor.lifecycle !== 'inactive').length;
  const actorIds = ctx.actors.filter((id) => {
    const actor = state.actors[id];
    return actor && actor.role !== 'viewer_proxy'
      && (actor.lifecycle.startsWith('active') || ctx.enterableActorIds.includes(id));
  });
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
      zones: ctx.zoneIds,
      cameras: ctx.cameraIds,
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
    constraints: { schemaVersion: 2, maxSteps: 8, maxSceneMs: 45_000 },
  };
}

export type DirectorInput = ReturnType<typeof buildDirectorInput>;
