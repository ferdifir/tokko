# 02 — Arsitektur teknis

## Baseline keputusan usulan
TypeScript strict + Vite static build (base './'), Three.js WebGLRenderer, GLB/GLTF lokal untuk lingkungan/rig, CSS overlay untuk caption dan hero card, Web Speech API TTS dengan adapter eksternal opsional, IndexedDB untuk config/agregat, WebSocket LinkTok native. Gunakan versi dependency yang kompatibel device pada M0, pin lockfile. Tidak wajib React. Hindari WebGPU, physics engine berat, backend lokal, CDN, dan framework native APK dulu. Runtime tidak menjalankan Node/npm. Pemilihan ini ditujukan agar hasil build dapat diimpor ke LinkTok dan berjalan dari HP, bukan janji kompatibilitas.

## System context
```mermaid
flowchart TB
  A[TikTok LIVE] --> B[LinkTok Android: local WS /live]
  B --> C[LinkTok Adapter / parser]
  C --> D[Event Bus + bounded Queue]
  D --> E[World State reducer + Scheduler]
  E --> F[Director: heartbeat + local planner]
  F <-->|optional HTTPS| G[Approved AI provider / hosted gateway]
  F --> H[Schema + semantic + policy validator]
  H --> E
  E --> I[Action Executor + path graph]
  I --> J[3D render + camera]
  I --> K[Audio/TTS + caption]
  I --> L[Commerce resolver / overlay]
  M[Local catalog + config] --> L
  M --> F
  E --> N[IndexedDB checkpoint / metrics]
  J --> O[Chrome Android stage]
  K --> O
  L --> O
  O -->|screen share| A
  P[Operator UI] --> E
  P --> F
```
Semua kecuali G dan TikTok berjalan pada satu HP. HTTPS gateway terkelola merupakan opsi cloud, bukan server lokal/perangkat kedua; deploy hanya jika operator setuju. Jangan mengasumsikan CORS/provider browser auth mendukung loopback. API langsung hanya menggunakan token browser yang scoped/short-lived dan diizinkan provider. API fallback lokal wajib. Tidak ada API request saat mode demo default.

## Folder runtime (dibuat oleh Codex)
```text
src/
  main.ts                 # composition root: create/dispose services
  config/                 # types, brand loader, settings & feature flags
  linktok/                # adapter, parser, status, event fixtures
  core/                   # Clock, EventBus, reducer, Store, EventQueue
  simulation/             # Scheduler, actor lifecycle, pool/population controller, prop capabilities
  director/               # Director, LocalPlanner, AiClient, SceneValidator
  scene/                  # ActionExecutor / handles / abort / guards
  world/                  # path graph, nav occupancy, locations, prop registry, actor generation
  rendering/              # Three renderer, GLB loader, camera rig, quality
  audio/                  # SpeechQueue, audio unlock, TTS strategy, captions
  commerce/               # Catalog, resolver, cart, exposure, CTA
  operator/               # setup, moderator, runtime controls
  persistence/            # config, threads, metrics, storage migration
  security/               # input, abuse, policies, secrets abstraction
tests/{unit,integration,e2e,fixtures}/
public/assets/            # copy approved runtime subset from supplied assets/
public/data/              # copy validated catalog, store, characters
dist/                     # output only (zip for HP, not source)
docs/...                  # handoff + maintained docs
```
Keep supplied `assets/reference` and source files outside the runtime build. Port approved V2 scene/rig/material/camera (not old primitive scene). Keep prototype byte-for-byte as regression reference. Use static manifest or manifest-generated paths. Copy product refs to `dist/assets/products` and catalog to `dist/data`; references remain in repo. No double-bundling GLBs. Use `base: './'` with dynamically resolved URLs relative to document base; avoid runtime root '/assets'. Vite can build multiple chunks under assets. Verify actual LinkTok MIME for .js, .css, .json, .glb, .webp, .mp3/.ogg and any WASM/decoder separately. If module/extension/import limits fail, try build IIFE single JS + separate local assets before proposing LinkTok changes. Never pack >5 MB HTML; exact asset import limits not documented, test empirically. Serve /scene/ with final slash. Validate on actual Android.

## Contracts between modules (TS pseudocode)
```ts
type Mode = 'EMPTY'|'OBSERVE'|'SERVE'|'UNKNOWN'|'PAUSED';
interface Clock { now(): number; }  // monotonic runtime deadlines, wall time for logs only
interface Transport { start(): void; stop(): void; }
interface EventBus { publish(event: DomainEvent): void; subscribe(fn: (e: DomainEvent)=>void): ()=>void }
interface Planner { plan(input: DirectorInput, signal: AbortSignal): Promise<ScenePlan> }
interface Validator { validate(plan: unknown, ctx: ValidationContext): ValidatedPlan|Rejection }
interface Executor { execute(plan: ValidatedPlan, signal: AbortSignal): Promise<SceneOutcome> }
interface Commerce { resolve(intent: CommerceIntent): ResolvedOffer; getProduct(sku: string): Product|null }
interface Audio { unlock(): Promise<void>; speak(line: SpeechLine, signal: AbortSignal): Promise<void>; cancel(): void }
interface Renderer { apply(snapshot: Readonly<WorldState>): void; setQuality(tier: QualityTier): void; dispose(): void }
```
Domain events are internal, not LinkTok fields. Version JSON schemas supplied in contracts/. Reducer pure, single writer during runtime; all async effects dispatch outcome events. Snapshot passed into planner, versioned. worldRevision is planning revision for relevant changes (run/scene, actor lease/capability, catalog, mode or prioritized intent), not every frame/tick; semantic guards recheck positions, ownership and generation at execution. Scheduler owns preemption at beat boundary and resource locks. Renderer interpolates transforms, cannot alter canonical positions. Executor completes only after animation/tts timeout/arrival; cleanup releases prop/node ownership in finally block. Each callback checks runId/sceneId + abort flag, discards stale results. No overlapping planners except cancellation and replacement. Scene trigger rechecks state freshness before commit.

## WorldState shape (no GPU/DOM refs)
```ts
interface WorldState {
  schemaVersion: 2; revision: number; runId: string; simTimeMs: number;
  mode: Mode; connection: { ws: 'connecting'|'open'|'closed'; upstream: 'unknown'|'connected'|'disconnected' };
  audience: { roomCount: number|null; roomReceivedAt: number|null; lastEventAt: number|null };
  actors: Record<string, { generation: number; lifecycle: 'inactive'|'reserved'|'entering'|'active_browse'|'active_task'|'interacting'|'leaving'; appearanceId: string; zone: string; waypoint: string; role: string; action: string; emotion: string; propId?: string; viewerAlias?: string }>;
  population: { cap: number; targetNonStaff: number; nextArrivalAt: number; reservedSlots: string[] };
  props: Record<string, { state: string; ownerActorId?: string }>;
  story: { threadId: string|null; summary: string; unresolved: string[] };
  active: { sceneId: string; step: number; deadlineMs: number; interruptible: boolean }|null;
  pendingComments: SanitizedIntent[];
  exposure: Record<string, { count: number; lastShownAt: number|null; visibleMs: number }>;
  ai: { enabled: boolean; health: 'unknown'|'ready'|'degraded'; callsHour: number; pausedUntil: number|null };
  quality: 'low'|'medium'|'high';
}
```
Store snapshot projection for planner excludes secrets, raw usernames, full logs, precise user timestamps, private info. NPC roles and world fiction not actual orders. Actor IDs are stable slots, generation increments on reuse; executor must compare captured generation for each action. Actor enter/exit through population controller only; every non-inactive slot occupies cap. Resolve store_info through canonical storeInfo, not generated text. Catalog readonly during scene; price snapshot version revalidated at commit. Persist settings (no secrets), exposure counters, short story summary and session aggregate checkpoints every 15–30s or settings change, not on every frame. On reload start safe wide shot; discard old active scene/queue/socket, reset audience unknown, restore only approved session checkpoint and resolved config. TTL cleanup. Use export/import JSON for port change because localStorage/IndexedDB tied to scheme/host/port; no pass secrets in URLs. Corrupted/quota write failure -> fresh memory mode.

## Concurrency and state
Transport callbacks parse/normalize and enqueue only. Scheduler drains batch per tick; service comments accepted at configurable max 30 incoming/sec, 20 pending distinct intents, 1 outstanding per viewer; token bucket burst of 3 then cooldown 10s/person. Like events aggregate by time window, room updates coalesce last, gift/follow/share acknowledgments rate-limited. Bounded map TTL and 300 alias cap. No Promise per like. Render 30fps target fixed sim tick 10Hz and heartbeat 1Hz; use delta time / capped accumulator (max 3 catch-up ticks); on hidden document suspend expensive rendering and planning, on visible reset delta and freshness. Do not run background bot indefinitely or queue all time elapsed.

## Resource & observability
Qualities default medium if M0 allows; see visual budgets. Low mode uses 3D wide/static props, reduced NPC; if WebGL absent/lost, simple HTML/canvas fallback with actual product cards and subtitles while operator decides. Restore GPU assets from manifest and rebuild once per context restored, no infinite reload. Use pooling, shared materials/textures, geometry instancing, dispose replaced resources/mixers/listeners. Metrics aggregate FPS intervals, queue high-watermark, scene completion/cancel, API calls/errors/tokens (provider reported; unknown if unavailable), memory proxies, exposure. Dev panel locally inspect without recording/broadcasting keys or chat.

## Integrasi AI & keamanan
Production pattern gateway HTTPS hosted, endpoint fixed allowlist, authenticate operator with scoped session, rate limit + spend caps server-side, CORS explicitly permitted for approved loopback origins 8080–8089 if feasible; restrict accepted routes, no arbitrary forwarding or URL from model/viewer. Browser API key is exposed to page context; **no master long-lived provider key in browser**. Provider SDK guidance must be verified for chosen vendor. For dev optional provider-scoped short-lived token in memory if explicitly supports browser use. If no approved provider/credential or CORS block, LocalPlanner remains fully working and operator receives sanitized error. No 'mode:no-cors' workaround, no remote random CORS proxy. Configurable external requests only to verified HTTPS endpoint (except loopback file/WS); no credentials on telemetry. See docs/03 and docs/09.

## Build & deploy
Development: npm ci -> npm run typecheck -> npm test -> npm run build -> smoke test under /scene/. Codex creates archive whose root contains index.html and assets/data, extracted on HP. Operator chooses index.html separately (max 5 MB), then Import folder for companion files (root index.html ignored). Use LinkTok server URL. Mode WebSocket; optional Keduanya if overlay desired, avoid popup duplication. Runtime starts only after explicit tap unlock speech. Enter stage mode and verify screen-share UI clipping. Recovery from failed release by reinstalling prior dist index+assets together; avoid stale chunks by remove old assets before new import. Keep code repo private, no toolchain on HP.

## Visual & lifecycle integration
Renderer creates stage full-bleed; uses reference V2 framing and same world. 8 camera IDs from store.json including seven V2 views. Render pooled rig instances keyed by slot+generation, release on exit. PopulationController uses room mode, audience TTL, quality cap, seed jitter and event requirements. It alone admits/retire slots and owns reservations; AI enter/exit can only request fictional role slots exposed in input. Voice/action/prop helpers await outcome, preempt cleanly, no stale reuse. StoreInfoResolver exposes exact owner-given data to UI/TTS. See docs/04, /11 and scene-plan v2.
