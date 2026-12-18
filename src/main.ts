import type {
  CameraShotId, LinkTokEvent, PopulationEvent, QualityTier, SanitizedIntent, ScenePlan, ValidationContext, WorldState,
} from './config/types';
import { loadData, type LoadedData } from './config/loadData';
import { StoreRenderer } from './rendering/storeRenderer';
import { OperatorUi, type UiCallbacks } from './operator/ui';
import { SpeechService } from './audio/speech';
import { CatalogService, resolveStoreInfo } from './commerce/catalog';
import { AliasRegistry, advanceSimTime, createInitialState, reduce, type DomainAction, type ReducerEnv } from './core/reducer';
import { parseLinkTokEvent, type ParseResult } from './linktok/parser';
import { LinkTokClient } from './linktok/client';
import { LocalPlanner, type LocalKind } from './director/localPlanner';
import { LocalScheduler } from './director/localScheduler';
import { validateScenePlan } from './director/sceneValidator';
import { ActionExecutor } from './scene/actionExecutor';
import { hashSeed } from './world/population';

class Runtime {
  readonly renderer: StoreRenderer;
  readonly speech: SpeechService;
  readonly catalogService: CatalogService;
  readonly planner: LocalPlanner;
  readonly scheduler: LocalScheduler;
  readonly executor: ActionExecutor;
  readonly linktok: LinkTokClient;
  readonly aliasRegistry: AliasRegistry;
  readonly reducerEnv: ReducerEnv;
  readonly characterNames: Record<string, string> = {};
  readonly characterPitch: Record<string, { pitch: number; rate: number }> = {};
  state: WorldState;
  simTime = 0;
  paused = false;
  nextDecisionAt = 12;
  currentAbort: AbortController | null = null;
  currentSceneId: string | null = null;
  currentPlanPromise: Promise<void> | null = null;
  private lastFrame = performance.now();
  private lastTickWall = performance.now();
  private disposed = false;

  constructor(
    private readonly data: LoadedData,
    private readonly ui: OperatorUi,
  ) {
    const { store, catalog, characters } = data;
    const self = this;
    for (const c of characters.characters) {
      this.characterNames[c.id] = c.name;
      this.characterPitch[c.id] = { pitch: c.pitch, rate: c.rate };
    }
    this.renderer = new StoreRenderer(ui.world, store, characters);
    this.speech = new SpeechService((speaker, text) => {
      if (speaker) this.ui.showCaption(speaker, text);
      else this.ui.hideCaption();
    });
    this.catalogService = new CatalogService(catalog);
    this.planner = new LocalPlanner({ store, catalog, characters, catalogService: this.catalogService });
    this.aliasRegistry = new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies);
    this.reducerEnv = { store, characters, aliasRegistry: this.aliasRegistry, paused: false };
    const runId = `run-${Date.now()}`;
    this.state = createInitialState(store, characters, catalog, runId, 'medium');
    this.scheduler = new LocalScheduler(hashSeed(runId));
    this.scheduler.nextAt = 10;

    this.executor = new ActionExecutor({
      actors: this.renderer.actors,
      camera: {
        setShot: (shot: CameraShotId, simTime: number, manual = false) => this.renderer.setShot(shot, simTime, manual),
        get activeShot() {
          return self.renderer.cameraRig.activeShot;
        },
      },
      ui: {
        setShotLabel: (shot) => this.ui.setShotLabel(shot),
        showCaption: (speaker, text) => this.ui.showCaption(speaker, text),
        hideCaption: () => this.ui.hideCaption(),
        showProduct: (product) => this.ui.showProduct(product),
        clearProduct: () => this.ui.clearProduct(),
        showStoreInfo: (answer, topic) => this.ui.showStoreInfo(answer, topic),
        clearStoreInfo: () => this.ui.clearStoreInfo(),
      },
      speech: this.speech,
      catalog: this.catalogService,
      store,
      getSimTime: () => this.simTime,
      characterNames: this.characterNames,
      characterPitch: this.characterPitch,
      onPropPatch: (propId, state, ownerActorId) => {
        this.dispatch({ type: 'prop_patch', propId, state, ownerActorId });
      },
      onExposure: () => {
        // M2 exposure accounting; M0 records render-confirmed visibility hooks only.
      },
      onActorLifecycle: (actorId, lifecycle, waypoint) => {
        const existing = this.state.actors[actorId];
        if (!existing) return;
        const patch: Record<string, unknown> = {
          lifecycle: lifecycle as never,
          action: lifecycle === 'inactive' ? 'idle' : 'browse',
        };
        if (waypoint) patch.waypoint = waypoint;
        this.dispatch({
          type: 'actor_patch',
          actorId,
          patch: patch as never,
          nowMs: this.simTime * 1000,
        });
      },
    });

    this.linktok = new LinkTokClient({
      onStatus: (text) => this.ui.setStatusText(text),
      onOpen: (port) => {
        this.ui.setWsUi(true, `Terhubung ke LinkTok :${port} • simulasi visual`);
        this.dispatch({ type: 'set_ws', state: 'open', nowMs: performance.now() });
      },
      onClose: () => {
        this.ui.setWsUi(false);
        this.dispatch({ type: 'set_ws', state: 'closed', nowMs: performance.now() });
      },
      onEvent: (result) => this.handleLinkTokResult(result),
    });

    this.initView();
    this.installWindowHooks();
  }

  private initView(): void {
    const rect = this.ui.stage.getBoundingClientRect();
    this.renderer.resize(rect.width, rect.height);
    this.renderer.setShot('wide', 0, false);
    this.ui.setShotLabel('wide');
    this.ui.setAutoUi(true);
    this.renderer.render();
    this.ui.hideLoad();
    this.ui.showControls();
    window.setTimeout(() => this.ui.fadeStartHint(), 5500);
    window.setTimeout(() => {
      if (!this.paused && this.renderer.cameraRig.auto && this.renderer.cameraRig.activeShot === 'wide') {
        const answer = resolveStoreInfo(this.data.store.storeInfo, 'all');
        this.ui.showStoreInfo(answer, 'all');
        window.setTimeout(() => this.ui.clearStoreInfo(), 7000);
      }
    }, 4000);

    const resize = (): void => {
      const r = this.ui.stage.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      this.renderer.resize(r.width, r.height);
    };
    window.addEventListener('resize', resize);
    new ResizeObserver(resize).observe(this.ui.stage);
    requestAnimationFrame((now) => this.loop(now));
  }

  private installWindowHooks(): void {
    window.addEventListener('pagehide', () => {
      if (this.linktok.isEnabled) this.linktok.stop();
      this.speech.cancel();
    });
    document.addEventListener('visibilitychange', () => {
      this.lastFrame = performance.now();
      if (document.hidden) this.speech.cancel();
    });
    this.renderer.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.paused = true;
      this.ui.showError('Konteks 3D terputus. Muat ulang halaman untuk memulihkan scene.');
    });
  }

  dispatch(action: DomainAction): ReturnType<typeof reduce> {
    const out = reduce(this.state, action, this.reducerEnv);
    this.state = out.state;
    for (const ev of out.events) {
      if (ev.kind === 'pop_enter' || ev.kind === 'pop_exit' || ev.kind === 'pop_move') {
        void this.handlePopulationEvent(ev);
      }
    }
    return out;
  }

  private async handlePopulationEvent(ev: PopulationEvent): Promise<void> {
    const current = this.state.actors[ev.actorId];
    if (!current || current.generation !== ev.generation) return;
    const actors = this.renderer.actors;
    try {
      if (ev.kind === 'pop_enter') {
        if (current.lifecycle !== 'entering' || !ev.targetId) return;
        await actors.enter(ev.actorId, ev.targetId, this.simTime);
        const now = this.state.actors[ev.actorId];
        if (!now || now.generation !== ev.generation || now.lifecycle !== 'entering') return;
        actors.browseAt(ev.actorId, ev.targetId, this.simTime);
        this.dispatch({ type: 'pop_done', actorId: ev.actorId, generation: ev.generation, outcome: 'arrived', nowMs: this.simTime * 1000 });
      } else if (ev.kind === 'pop_exit') {
        if (current.lifecycle !== 'leaving') return;
        const rig = actors.get(ev.actorId);
        if (rig?.active) await actors.exit(ev.actorId, this.simTime);
        const now = this.state.actors[ev.actorId];
        if (!now || now.generation !== ev.generation || now.lifecycle !== 'leaving') return;
        this.dispatch({ type: 'pop_done', actorId: ev.actorId, generation: ev.generation, outcome: 'left', nowMs: this.simTime * 1000 });
      } else if (ev.kind === 'pop_move') {
        if (current.lifecycle !== 'active_browse' || !ev.targetId) return;
        await actors.moveTo(ev.actorId, ev.targetId, this.simTime);
        const now = this.state.actors[ev.actorId];
        if (!now || now.generation !== ev.generation || now.lifecycle !== 'active_browse') return;
        actors.browseAt(ev.actorId, ev.targetId, this.simTime);
        this.dispatch({ type: 'pop_done', actorId: ev.actorId, generation: ev.generation, outcome: 'moved', nowMs: this.simTime * 1000 });
      }
    } catch (err) {
      console.warn(`[population] transition failed for ${ev.actorId}`, err);
      actors.cancelMovement(ev.actorId);
      actors.setActive(ev.actorId, false);
      const now = this.state.actors[ev.actorId];
      if (now && now.generation === ev.generation && now.lifecycle !== 'inactive') {
        this.dispatch({
          type: 'actor_patch',
          actorId: ev.actorId,
          patch: { lifecycle: 'inactive', action: 'idle', waypoint: 'entrance' },
          nowMs: this.simTime * 1000,
          generation: ev.generation,
        });
      }
    }
  }

  private loop(now: number): void {
    if (this.disposed) return;
    requestAnimationFrame((t) => this.loop(t));
    const raw = (now - this.lastFrame) / 1000;
    if (raw < 1 / 32) return;
    this.lastFrame = now;
    const dt = Math.min(0.065, raw);
    if (!this.paused) {
      this.simTime += dt;
      this.state = advanceSimTime(this.state, this.simTime * 1000);
      if (now - this.lastTickWall > 1000) {
        this.lastTickWall = now;
        this.state = this.dispatch({ type: 'tick', nowMs: performance.now(), simTimeMs: this.simTime * 1000 }).state;
      }
      this.renderer.actors.ambientTick(this.simTime, this.renderer.cameraRig.activeShot);
      this.renderer.update(dt, this.simTime);
      this.directorTick();
    }
    this.renderer.render();
  }

  private validationContext(plan: ScenePlan): ValidationContext {
    const { store, catalog, characters } = this.data;
    const allowedRoles = new Set(characters.poolPolicy.aiMayEnterExitRoles);
    const actorRoles: Record<string, string> = {};
    for (const c of characters.characters) actorRoles[c.id] = c.role;
    const actorGenerations: Record<string, number> = {};
    const actorState: Record<string, string> = {};
    const enterable: string[] = [];
    for (const [id, a] of Object.entries(this.state.actors)) {
      actorGenerations[id] = a.generation;
      actorState[id] = a.lifecycle;
      if ((a.lifecycle === 'inactive' || a.lifecycle === 'reserved') && allowedRoles.has(a.role)) enterable.push(id);
    }
    const propHome: Record<string, string> = {};
    for (const p of store.props) propHome[p.id] = p.home;
    return {
      expectedRequestId: plan.requestId,
      expectedWorldRevision: plan.worldRevision,
      worldRevision: this.state.revision,
      actors: Object.keys(this.state.actors),
      actorGenerations,
      actorState,
      actorRoles,
      propIds: store.props.map((p) => p.id),
      propHome,
      phoneAt: propHome.phone,
      offerIds: [],
      maxActors: this.state.population.cap,
      cameraIds: store.cameras.map((c) => c.id),
      waypoints: store.waypoints.map((w) => w.id),
      zoneIds: store.zones.map((z) => z.id),
      soundIds: ['door_bell', 'phone_ring', 'packaging', 'soft_reaction'],
      enterableActorIds: enterable,
      skuIds: catalog.products.map((p) => p.id),
      catalog,
      storeInfo: store.storeInfo,
    };
  }

  private startPlan(plan: ScenePlan): boolean {
    const check = validateScenePlan(plan, this.validationContext(plan));
    if (!check.ok) {
      console.warn(`[director] rejected ${plan.sceneId} (${check.stage}): ${check.reason}`);
      return false;
    }
    if (this.currentAbort) this.currentAbort.abort();
    const abort = new AbortController();
    this.currentAbort = abort;
    this.currentSceneId = plan.sceneId;
    const deadlineMs = this.simTime * 1000 + plan.steps.reduce((s, st) => s + st.timeoutMs, 0);
    this.dispatch({ type: 'start_scene', sceneId: plan.sceneId, deadlineMs, actors: Object.keys(plan.actorGenerations) });
    const promise = this.executor.execute(plan, abort.signal).then((outcome) => {
      if (this.currentAbort === abort) {
        this.currentAbort = null;
        this.currentSceneId = null;
        this.currentPlanPromise = null;
        this.dispatch({ type: 'finish_scene', sceneId: plan.sceneId });
        this.scheduler.noteFinished(this.simTime);
      }
      if (outcome.status === 'failed') console.warn(`[scene] ${plan.sceneId} failed: ${outcome.reason}`);
    });
    this.currentPlanPromise = promise;
    return true;
  }

  private serveIntent(intent: SanitizedIntent): void {
    if (this.paused) return;
    this.dispatch({ type: 'consume_comment', id: intent.id });
    const requestId = this.planner.nextRequestId();
    const plan = intent.kind === 'store_info'
      ? this.planner.buildStoreInfo(this.state, requestId)
      : this.planner.buildPromo(this.state, requestId, intent.query);
    this.startPlan(plan);
  }

  private directorTick(): void {
    if (this.paused || this.currentPlanPromise) return;
    if (this.state.pendingComments.length > 0) {
      const intent = this.state.pendingComments[0]!;
      this.serveIntent(intent);
      return;
    }
    if (!this.renderer.cameraRig.auto) return;
    if (this.simTime < this.nextDecisionAt) return;
    const pick = this.scheduler.pick(this.state, this.simTime, this.planner);
    if (!pick) return;
    this.startPlan(pick.plan);
  }

  triggerLocal(kind: LocalKind, query = ''): void {
    if (this.paused) return;
    this.renderer.cameraRig.auto = true;
    this.renderer.cameraRig.shotLockUntil = 0;
    this.ui.setAutoUi(true);
    this.nextDecisionAt = this.simTime + 10;
    this.scheduler.nextAt = this.simTime + 10;
    const plan = this.planner.build(kind, this.state, query);
    this.startPlan(plan);
  }

  setShot(id: CameraShotId, manual = true): void {
    this.renderer.setShot(id, this.simTime, manual);
    this.ui.setShotLabel(id);
    if (manual) {
      this.renderer.cameraRig.auto = false;
      this.ui.setAutoUi(false);
      this.ui.hideCaption();
      this.ui.clearProduct();
      this.ui.clearStoreInfo();
      this.speech.cancel();
      this.renderer.actors.faceIdle('kasir', id === 'cashier' ? -0.57 : 0);
    }
  }

  onAutoToggle(): void {
    const auto = !this.renderer.cameraRig.auto;
    this.renderer.cameraRig.auto = auto;
    this.ui.setAutoUi(auto);
    if (auto) {
      this.renderer.cameraRig.shotLockUntil = 0;
      this.renderer.setShot('wide', this.simTime, false);
      this.ui.setShotLabel('wide');
      this.nextDecisionAt = this.simTime + 7;
    }
  }

  onSoundToggle(): void {
    const on = !this.speech.isEnabled;
    this.speech.setEnabled(on);
    this.ui.setSoundUi(on);
    if (on) {
      this.speech.unlock();
      if (!this.currentPlanPromise) {
        void this.speech
          .speak({ speaker: 'Mbak Nara', text: 'Selamat datang di toko virtual Tugu Malang.', pitch: 1.11, rate: 1.02 })
          .then(() => {
            if (!this.currentPlanPromise) this.ui.hideCaption();
          });
      }
    }
  }

  setPaused(value: boolean): void {
    if (value === this.paused) return;
    this.paused = value;
    this.reducerEnv.paused = value;
    this.dispatch({ type: 'set_paused', paused: value });
    this.ui.setPausedUi(value);
    if (value) {
      this.currentAbort?.abort();
      this.speech.cancel();
      this.ui.hideCaption();
      this.ui.clearProduct();
      this.ui.clearStoreInfo();
    } else {
      this.nextDecisionAt = this.simTime + 2;
    }
  }

  onPauseToggle(): void {
    this.setPaused(!this.paused);
  }

  onQualityToggle(): void {
    const tier = this.renderer.quality === 'low' ? 'medium' : 'low';
    this.setQuality(tier);
  }

  setQuality(tier: QualityTier): void {
    this.renderer.setQuality(tier);
    this.dispatch({ type: 'set_quality', quality: tier });
    this.ui.setQualityUi(tier === 'low');
  }

  onWsToggle(): void {
    if (this.linktok.isEnabled) {
      this.linktok.stop();
    } else {
      this.dispatch({ type: 'set_ws', state: 'connecting', nowMs: performance.now() });
      this.linktok.start();
    }
  }

  ingestLinkTok(raw: unknown): ParseResult {
    const result = parseLinkTokEvent(raw);
    this.handleLinkTokResult(result);
    return result;
  }

  private handleLinkTokResult(result: ParseResult): void {
    if (!result.ok) return;
    const event: LinkTokEvent = result.event;
    const out = this.dispatch({ type: 'linktok', event, receivedAt: performance.now() });
    for (const ev of out.events) {
      if (ev.kind === 'comment_accepted') {
        this.renderer.cameraRig.auto = true;
        this.renderer.cameraRig.shotLockUntil = 0;
        this.ui.setAutoUi(true);
        this.nextDecisionAt = this.simTime + 10;
        this.serveIntent(ev.intent);
      }
    }
  }

  replayFixture(events: unknown[]): void {
    for (const raw of events) this.ingestLinkTok(raw);
  }
}

async function boot(): Promise<void> {
  let data: LoadedData;
  try {
    data = await loadData();
  } catch (err) {
    const error = document.getElementById('error');
    const load = document.getElementById('load');
    if (load) load.style.display = 'none';
    if (error) {
      error.style.display = 'grid';
      error.textContent = `Gagal memuat data toko: ${err instanceof Error ? err.message : 'unknown'}`;
    }
    return;
  }
  let runtime: Runtime | null = null;
  const callbacks: UiCallbacks = {
    onShot: (id, manual) => runtime?.setShot(id, manual),
    onAutoToggle: () => runtime?.onAutoToggle(),
    onSoundToggle: () => runtime?.onSoundToggle(),
    onPauseToggle: () => runtime?.onPauseToggle(),
    onQualityToggle: () => runtime?.onQualityToggle(),
    onVisitor: () => runtime?.triggerLocal('visitor'),
    onPromo: () => runtime?.triggerLocal('promo'),
    onPhone: () => runtime?.triggerLocal('phone'),
    onDelivery: () => runtime?.triggerLocal('delivery'),
    onInfo: () => runtime?.triggerLocal('store_info'),
    onComment: (q) => {
      const message = q.startsWith('..') ? q : `.. ${q}`;
      runtime?.ingestLinkTok({ type: 'comment', username: '@demo_ui', message });
    },
    onWsToggle: () => runtime?.onWsToggle(),
  };
  const ui = new OperatorUi(data.store, callbacks);
  try {
    runtime = new Runtime(data, ui);
  } catch (err) {
    ui.showError('Rendering 3D tidak tersedia. Aktifkan WebGL/akselerasi perangkat keras di browser, lalu muat ulang.');
    console.error(err);
    return;
  }
  const api = {
    renderer: runtime.renderer.renderer,
    scene: runtime.renderer.scene,
    get camera() {
      return runtime!.renderer.perspectiveCamera;
    },
    actors: runtime.renderer.actors.rigs,
    shots: runtime.renderer.cameraRig.shots,
    setShot: (id: CameraShotId, manual = true) => runtime!.setShot(id, manual),
    startPromo: (query = '') => runtime!.triggerLocal('promo', query),
    startPhone: () => runtime!.triggerLocal('phone'),
    startVisitor: () => runtime!.triggerLocal('visitor'),
    startDelivery: () => runtime!.triggerLocal('delivery'),
    startStoreInfo: () => runtime!.triggerLocal('store_info'),
    get simTime() {
      return runtime!.simTime;
    },
    get activeShot() {
      return runtime!.renderer.cameraRig.activeShot;
    },
    get stats() {
      return runtime!.renderer.renderer.info.render;
    },
    setAuto: (v: boolean) => {
      runtime!.renderer.cameraRig.auto = v;
      ui.setAutoUi(v);
      if (v) runtime!.nextDecisionAt = runtime!.simTime + 2;
    },
    pause: (v: boolean) => runtime!.setPaused(v),
    cameraShot: () => runtime!.renderer.cameraRig.activeShot,
    ingestLinkTok: (raw: unknown) => runtime!.ingestLinkTok(raw),
    replayFixture: (events: unknown[]) => runtime!.replayFixture(events),
    getState: () => runtime!.state,
    startEvent: (kind: LocalKind) => runtime!.triggerLocal(kind),
    setRoom: (count: number | null) => {
      if (count === null) runtime!.dispatch({ type: 'set_ws', state: 'closed', nowMs: performance.now() });
      else runtime!.ingestLinkTok({ type: 'room', count });
    },
    setQuality: (tier: QualityTier) => runtime!.setQuality(tier),
    schedulerHistory: () => runtime!.scheduler.history,
  };
  (window as unknown as { __livingStore?: typeof api }).__livingStore = api;
}

void boot();
