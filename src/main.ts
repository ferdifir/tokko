import type {
  CameraShotId, PopulationEvent, Product, QualityTier, SanitizedIntent, ScenePlan, ValidationContext, WorldState,
} from './config/types';
import { loadData, type LoadedData } from './config/loadData';
import { StoreRenderer } from './rendering/storeRenderer';
import { OperatorUi, type UiCallbacks } from './operator/ui';
import { SpeechService } from './audio/speech';
import { CatalogService, resolveStoreInfo } from './commerce/catalog';
import { ExposureTracker } from './commerce/exposure';
import { ReportingLog } from './commerce/reporting';
import type { ResolvedOffer } from './config/types';
import type { CommerceAnswer } from './commerce/resolver';
import { AliasRegistry, advanceSimTime, createInitialState, reduce, type DomainAction, type ReducerEnv } from './core/reducer';
import { parseLinkTokEvent, type ParseResult } from './linktok/parser';
import { LinkTokClient } from './linktok/client';
import { LinkTokReactions } from './linktok/reactions';
import { LocalPlanner, type LocalKind } from './director/localPlanner';
import { LocalScheduler } from './director/localScheduler';
import { validateScenePlan } from './director/sceneValidator';
import { ActionExecutor } from './scene/actionExecutor';
import { hashSeed } from './world/population';

class Runtime {
  readonly renderer: StoreRenderer;
  readonly speech: SpeechService;
  readonly catalogService: CatalogService;
  readonly exposure: ExposureTracker;
  readonly reporting: ReportingLog;
  readonly planner: LocalPlanner;
  /** Resolved offers from recent service answers, keyed by offer id (validator uses this). */
  readonly resolvedOffers = new Map<string, ResolvedOffer>();
  lastAnswer: CommerceAnswer | null = null;
  private nextInfoCardTimeout = 0;
  private infoCardHideTimeout = 0;
  private initialInfoTimeout = 0;
  private startHintTimeout = 0;
  private readonly lifecycle = new AbortController();
  private viewerService = false;
  private manualRequest = 0;
  private reactions = new LinkTokReactions();
  private invalidEvents = 0;
  private rejectedComments = 0;
  /** Last served intent class (for reporting aggregates; never raw text). */
  private currentIntentClass = 'ambient';
  readonly scheduler: LocalScheduler;
  readonly executor: ActionExecutor;
  readonly linktok: LinkTokClient;
  readonly aliasRegistry: AliasRegistry;
  readonly reducerEnv: ReducerEnv;
  readonly characterNames: Record<string, string> = {};
  readonly characterPitch: Record<string, { pitch: number; rate: number }> = {};
  state: WorldState;
  readonly productLookup: Map<string, Product> = new Map();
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
    this.exposure = new ExposureTracker(catalog);
    this.reporting = new ReportingLog(`session-${Date.now().toString(36)}`);
    this.planner = new LocalPlanner({ store, catalog, characters, catalogService: this.catalogService });
    const productLookup = new Map<string, Product>();
    for (const p of catalog.products) productLookup.set(p.id, p);
    this.ui.productLookup = productLookup;
    this.ui.setProducts(catalog.products);
    this.productLookup = productLookup;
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
        showProduct: (product, offer) => this.ui.showProduct(product, offer ?? null),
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
      onExposureStart: (skuIds, offerId) => {
        this.reporting.exposureStarted(skuIds, this.currentIntentClass, this.simTime * 1000, offerId);
      },
      onExposure: (skuIds, visibleMs) => {
        // Render-confirmed offer visibility (>=6s) from the executor; reducer is the
        // single writer for WorldState.exposure, the tracker mirrors it for debt.
        const out = this.dispatch({ type: 'exposure_record', skuIds, visibleMs, nowMs: this.simTime * 1000 });
        this.exposure.absorb(out.state);
        this.reporting.productExposed(skuIds, visibleMs, this.simTime * 1000);
      },
      resolveOffer: (offerId) => this.resolvedOffers.get(offerId) ?? null,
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
      onState: (state) => {
        this.dispatch({ type: 'set_ws', state, nowMs: performance.now() });
        this.ui.setWsUi(this.linktok.isEnabled);
        this.ui.clearNotice();
        if (this.viewerService) this.currentAbort?.abort();
        this.updateLinkUi();
        if (state === 'open' && !this.paused) {
          this.ui.showNotice(`Ketik ${this.data.store.defaults.commentPrefix} di awal pertanyaan.`);
        }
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
    this.startHintTimeout = window.setTimeout(() => this.ui.fadeStartHint(), 5500);
    this.initialInfoTimeout = window.setTimeout(() => {
      if (!this.paused && !this.currentPlanPromise && this.renderer.cameraRig.auto && this.renderer.cameraRig.activeShot === 'wide') {
        const answer = resolveStoreInfo(this.data.store.storeInfo, 'all');
        this.ui.showStoreInfo(answer, 'all');
        this.deferInfoHide(7000);
      }
    }, 4000);
    // docs/11: info toko card periodically every 2–4 min (owner interval).
    this.scheduleInfoCard();

    const resize = (): void => {
      const r = this.ui.stage.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      this.renderer.resize(r.width, r.height);
    };
    window.addEventListener('resize', resize, { signal: this.lifecycle.signal });
    const observer = new ResizeObserver(resize);
    observer.observe(this.ui.stage);
    this.lifecycle.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    requestAnimationFrame((now) => this.loop(now));
  }

  /** Owner-configured 2–4 min periodic info-toko card (docs/11). */
  private scheduleInfoCard(): void {
    const [minMs, maxMs] = this.data.store.storeInfo.showInfoIntervalMs ?? [120000, 240000];
    const delay = minMs + Math.random() * Math.max(0, maxMs - minMs);
    window.clearTimeout(this.nextInfoCardTimeout);
    this.nextInfoCardTimeout = window.setTimeout(() => {
      if (!this.disposed) {
        if (this.paused || this.currentPlanPromise || !this.renderer.cameraRig.auto) {
          this.scheduleInfoCard();
          return;
        }
        const answer = resolveStoreInfo(this.data.store.storeInfo, 'all');
        this.ui.showStoreInfo(answer, 'all');
        this.deferInfoHide(8000);
        this.scheduleInfoCard();
      }
    }, Math.round(delay));
  }

  private deferInfoHide(delay: number): void {
    clearTimeout(this.infoCardHideTimeout);
    this.infoCardHideTimeout = window.setTimeout(() => this.ui.clearStoreInfo(), delay);
  }

  private installWindowHooks(): void {
    const options = { signal: this.lifecycle.signal };
    let restoreLinkTok = false;
    window.addEventListener('pagehide', (event) => {
      restoreLinkTok = event.persisted && this.linktok.isEnabled;
      this.linktok.stop();
      this.currentAbort?.abort();
      this.speech.cancel();
      if (!event.persisted) this.dispose();
    }, options);
    window.addEventListener('pageshow', () => {
      this.lastFrame = performance.now();
      if (restoreLinkTok) this.linktok.start();
      restoreLinkTok = false;
    }, options);
    document.addEventListener('visibilitychange', () => {
      this.lastFrame = performance.now();
      if (document.hidden) this.speech.cancel();
    }, options);
    this.renderer.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.panic();
      this.linktok.stop();
      this.ui.showError('Konteks 3D terputus. Muat ulang halaman untuk memulihkan scene.');
    }, options);
  }

  private dispose(): void {
    this.disposed = true;
    this.lifecycle.abort();
    clearTimeout(this.startHintTimeout);
    clearTimeout(this.initialInfoTimeout);
    clearTimeout(this.nextInfoCardTimeout);
    clearTimeout(this.infoCardHideTimeout);
    this.ui.dispose();
    this.speech.dispose();
    this.renderer.dispose();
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
    }
    if (now - this.lastTickWall >= 1000) {
      this.lastTickWall = now;
      this.dispatch({ type: 'tick', nowMs: now, simTimeMs: this.simTime * 1000 });
      this.updateLinkUi();
    }
    if (!this.paused) {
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
    const offerStep = plan.steps.find((step) => step.action === 'offer' && 'offerId' in step);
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
      offerIds: [...this.resolvedOffers.keys()],
      resolvedOffer: offerStep && 'offerId' in offerStep ? this.resolvedOffers.get(offerStep.offerId) : undefined,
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

  startPlan(plan: ScenePlan, source: 'director' | 'operator' | 'viewer' = 'director'): boolean {
    if (this.paused || this.disposed || this.currentPlanPromise) return false;
    const check = validateScenePlan(plan, this.validationContext(plan));
    if (!check.ok) {
      console.warn(`[director] rejected ${plan.sceneId} (${check.stage}): ${check.reason}`);
      return false;
    }
    const viewerService = source === 'viewer';
    this.viewerService = viewerService;
    clearTimeout(this.infoCardHideTimeout);
    this.ui.clearStoreInfo();
    const abort = new AbortController();
    this.currentAbort = abort;
    this.currentSceneId = plan.sceneId;
    const deadlineMs = this.simTime * 1000 + plan.steps.reduce((s, st) => s + st.timeoutMs, 0);
    this.dispatch({ type: 'start_scene', sceneId: plan.sceneId, deadlineMs, actors: Object.keys(plan.actorGenerations) });
    const intentClass = this.currentIntentClass;
    const startedAt = this.simTime * 1000;
    const offerSkus = plan.steps.flatMap((step) => {
      if (step.action !== 'offer') return [];
      if ('skuIds' in step) return step.skuIds;
      return this.resolvedOffers.get(step.offerId)?.items.map((item) => item.skuId) ?? [];
    });
    const promise = this.executor.execute(
      plan, abort.signal, () => source === 'director' && this.state.pendingComments.length > 0,
    ).then((outcome) => {
      if (this.currentAbort === abort) {
        this.currentAbort = null;
        this.currentSceneId = null;
        this.currentPlanPromise = null;
        this.viewerService = false;
        this.dispatch({ type: 'finish_scene', sceneId: plan.sceneId });
        this.scheduler.noteFinished(this.simTime);
        if (viewerService && outcome.status === 'completed') {
          this.reporting.serviceCompleted(intentClass, this.simTime * 1000 - startedAt, this.simTime * 1000, offerSkus.length ? offerSkus : undefined);
        }
      }
      if (outcome.status === 'failed') console.warn(`[scene] ${plan.sceneId} failed: ${outcome.reason}`);
    });
    this.currentPlanPromise = promise;
    return true;
  }

  private serveIntent(intent: SanitizedIntent): void {
    if (this.paused) return;
    this.dispatch({ type: 'consume_comment', id: intent.id, nowMs: performance.now() });
    this.updateLinkUi();
    const requestId = this.planner.nextRequestId();
    const atMs = this.simTime * 1000;
    this.currentIntentClass = intent.kind;
    this.reporting.serviceAck(intent.kind, atMs);
    if (intent.kind === 'store_info') {
      const plan = this.planner.buildStoreInfo(this.state, requestId, intent.topic ?? 'all');
      this.startPlan(plan, 'viewer');
      return;
    }
    let enriched = intent;
    if (!intent.service) {
      enriched = { ...intent, service: this.planner.resolveIntent(intent, requestId) };
    }
    const draft = enriched.service!;
    this.lastAnswer = { kind: draft.kind as CommerceAnswer['kind'], speech: draft.speech, offers: draft.offers, notes: draft.notes };
    for (const offer of draft.offers) {
      this.resolvedOffers.set(offer.id, offer);
      this.reporting.offerResolved(offer, draft.kind, atMs);
    }
    while (this.resolvedOffers.size > 24) {
      const first = this.resolvedOffers.keys().next().value as string | undefined;
      if (!first) break;
      this.resolvedOffers.delete(first);
    }
    const plan = this.planner.buildService(this.state, requestId, enriched);
    this.startPlan(plan, 'viewer');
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
    this.currentIntentClass = 'ambient';
    this.startPlan(pick.plan);
  }

  triggerLocal(kind: LocalKind, query = ''): void {
    if (this.paused) return;
    this.renderer.cameraRig.auto = true;
    this.renderer.cameraRig.shotLockUntil = 0;
    this.ui.setAutoUi(true);
    this.nextDecisionAt = this.simTime + 10;
    this.scheduler.nextAt = this.simTime + 10;
    this.runManual(() => this.planner.build(kind, this.state, query));
  }

  forceProduct(sku: string): void {
    const product = this.productLookup.get(sku);
    if (!product) return;
    this.runManual(() => this.planner.buildForcedProduct(this.state, product));
  }

  private runManual(build: () => ScenePlan): void {
    if (this.paused || this.disposed) return;
    const request = ++this.manualRequest;
    const start = (): void => {
      if (request === this.manualRequest && !this.paused && !this.disposed) {
        this.currentIntentClass = 'ambient';
        this.startPlan(build(), 'operator');
      }
    };
    if (this.currentPlanPromise) {
      this.currentAbort?.abort();
      void this.currentPlanPromise.then(start);
    } else {
      start();
    }
  }

  skipScene(): void {
    this.manualRequest++;
    this.currentAbort?.abort();
  }

  clearQueue(): void {
    this.dispatch({ type: 'clear_comments', nowMs: performance.now() });
    this.ui.clearNotice();
    this.updateLinkUi();
  }

  panic(): void {
    this.setPaused(true);
    this.clearQueue();
    this.speech.setEnabled(false);
    this.ui.setSoundUi(false);
    this.renderer.setShot('wide', this.simTime, false);
    this.ui.setShotLabel('wide');
  }

  setShot(id: CameraShotId, manual = true): void {
    this.renderer.setShot(id, this.simTime, manual);
    this.ui.setShotLabel(id);
    if (manual) {
      this.skipScene();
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
    if (this.paused) return;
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
    this.dispatch({ type: 'set_paused', paused: value, nowMs: performance.now() });
    this.ui.setPausedUi(value);
    if (value) {
      this.skipScene();
      this.ui.clearNotice();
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
    this.reactions = new LinkTokReactions();
    this.invalidEvents = 0;
    this.rejectedComments = 0;
    if (this.linktok.isEnabled) this.linktok.stop();
    else this.linktok.start();
  }

  private updateLinkUi(): void {
    const { audience, connection, pendingComments } = this.state;
    const mode = !this.linktok.isEnabled ? 'DEMO'
      : connection.upstream === 'connected' ? 'LIVE LINKTOK' : 'LINKTOK';
    this.ui.setDemoStatus(`TOKO VIRTUAL · ${mode}`);
    const upstreamLabels = { unknown: 'belum diketahui', connected: 'terhubung', disconnected: 'terputus' };
    const room = audience.roomCount === null ? 'belum diketahui' : String(audience.roomCount);
    const { likes, totalCoins } = this.reactions.snapshot();
    this.ui.setLinkDetails(
      `TikTok: ${this.linktok.isEnabled ? upstreamLabels[connection.upstream] : 'demo lokal'} · Penonton: ${room}`
      + ` · Antrean: ${pendingComments.length} · Diabaikan: ${this.invalidEvents + this.rejectedComments}`
      + ` · Suka: ${likes} · Koin: ${totalCoins}`,
    );
  }

  ingestLinkTok(raw: unknown): ParseResult {
    if (this.linktok.isEnabled) return { ok: false, kind: 'invalid', reason: 'demo disabled in LinkTok mode' };
    const result = parseLinkTokEvent(raw);
    this.handleLinkTokResult(result);
    return result;
  }

  private handleLinkTokResult(result: ParseResult): void {
    if (!result.ok) {
      this.invalidEvents++;
      return;
    }
    const event = result.event;
    const receivedAt = performance.now();
    const out = this.dispatch({ type: 'linktok', event, receivedAt });
    if (event.type === 'status') {
      if (this.state.connection.upstream === 'disconnected') {
        if (this.viewerService) this.currentAbort?.abort();
        this.ui.clearNotice();
      }
      this.updateLinkUi();
    }
    if (event.type === 'gift' || event.type === 'like' || event.type === 'follow' || event.type === 'share') {
      const notice = this.reactions.receive(event, receivedAt, !this.paused && !this.viewerService
        && this.state.pendingComments.length === 0);
      if (notice) this.ui.showNotice(notice);
    }
    for (const ev of out.events) {
      if (ev.kind === 'comment_rejected') this.rejectedComments++;
      if (ev.kind === 'comment_accepted') {
        this.ui.showNotice('Pertanyaan diterima.');
        this.renderer.cameraRig.auto = true;
        this.renderer.cameraRig.shotLockUntil = 0;
        this.ui.setAutoUi(true);
        this.nextDecisionAt = this.simTime + 10;
        if (!this.currentPlanPromise) this.serveIntent(ev.intent);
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
    onForceSku: (sku) => runtime?.forceProduct(sku),
    onSkip: () => runtime?.skipScene(),
    onClearQueue: () => runtime?.clearQueue(),
    onPanic: () => runtime?.panic(),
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
    get lastAnswer() {
      return runtime!.lastAnswer;
    },
    /** M2 operator helper: show a specific build theme (budget mini, regular gift, ...). */
    startTheme: (theme: string) => {
      const plan = runtime!.planner.buildTheme(runtime!.state, runtime!.planner.nextRequestId(), theme as never);
      for (const step of plan.plan.steps) {
        if (step.action === 'offer' && 'skuIds' in step) {
          const offer = plan.result.offer;
          if (offer) runtime!.resolvedOffers.set(offer.id, offer);
        }
      }
      return runtime!.startPlan(plan.plan);
    },
    exposure: () => runtime!.exposure.snapshot(),
    /** docs/06 reporting: internal event log snapshot + aggregate (no raw text). */
    reporting: () => runtime!.reporting.snapshot(),
    reportAggregate: () => runtime!.reporting.aggregate(),
    resetReport: () => runtime!.reporting.reset(),
  };
  (window as unknown as { __livingStore?: typeof api }).__livingStore = api;
}

void boot();
