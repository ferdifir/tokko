import type {
  CameraFrame, CameraShotId, PopulationEvent, Product, QualityTier, SanitizedIntent, ScenePlan, SceneStep, ValidationContext, WorldState,
} from './config/types';
import { loadData, type LoadedData } from './config/loadData';
import { StoreRenderer } from './rendering/storeRenderer';
import { OperatorUi, type UiCallbacks } from './operator/ui';
import { SpeechService } from './audio/speech';
import { CatalogService, resolveStoreInfo } from './commerce/catalog';
import { ExposureTracker } from './commerce/exposure';
import { ReportingLog } from './commerce/reporting';
import { DraftBaskets } from './commerce/basket';
import { CommerceApproval } from './commerce/approval';
import { ReportArchive, reportFile } from './commerce/reportArchive';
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
import { BROWSE_SPOTS, hashSeed, isOccupied, isStaffRole } from './world/population';
import { AiDirector } from './director/aiDirector';
import { commentSignal, localCommentDecision, type CommentDirection, type ReviewedComment } from './director/commentReview';
import { CONVERSATION_GRACE_MS, nextViewerTurn, sharedAnswerKey, type ReadyQuestion } from './director/viewerTurns';
import { AdaptiveQuality, CommentRate, FramePacer, PerformanceMonitor } from './runtime/performance';
import { HttpsSceneGateway } from './director/aiGateway';
import { KiosApiGateway } from './director/kiosGateway';
import { bindGroundedReply, replyFacts } from './director/groundedReply';
import { buildDirectorInput, DirectorMemory, type AudienceCue } from './director/aiStory';
import { hasCastTransition, inspectAiPlan, safeFiction, safeRoute, validPropStep } from './director/aiValidation';

function servedByLinkTok(): boolean {
  const port = Number(location.port);
  return location.protocol === 'http:' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost')
    && port >= 8080 && port <= 8089;
}

function defaultKiosApiConfig(): { baseUrl: string; apiKey: string; model: string; cap: number } | null {
  const baseUrl = import.meta.env.VITE_KIOSAPI_BASE_URL?.trim();
  const apiKey = import.meta.env.VITE_KIOSAPI_KEY?.trim();
  if (!baseUrl || !apiKey) return null;
  const model = import.meta.env.VITE_KIOSAPI_MODEL?.trim() || 'solar-mini-4-5-free';
  const cap = Number(import.meta.env.VITE_AI_SESSION_CAP ?? 60);
  return { baseUrl, apiKey, model, cap: Number.isInteger(cap) && cap >= 1 && cap <= 60 ? cap : 60 };
}

class Runtime {
  readonly renderer: StoreRenderer;
  readonly speech: SpeechService;
  readonly catalogService: CatalogService;
  readonly exposure: ExposureTracker;
  readonly reporting: ReportingLog;
  private readonly baskets: DraftBaskets;
  private readonly commerce: CommerceApproval;
  private readonly archive: ReportArchive;
  private saveReports: boolean;
  private lastArchiveAt = 0;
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
  private viewerFocus: string | null = null;
  private viewerSubject: string | null = null;
  private conversationUntil = 0;
  private conversationIntent: SanitizedIntent | null = null;
  private readonly audienceCues = new Map<AudienceCue['kind'], { cue: AudienceCue; queuedAt: number; expiresAt: number }>();
  private readonly nextAudienceCueAt = { join: 0, like: 0, gift: 0 };
  private reactionBetweenReplies = false;
  private storeInfoLine: string | undefined;
  private readonly commentsReady = new Map<string, ReadyQuestion>();
  private viewerFrame: CameraFrame | undefined;
  private sceneSource: 'director' | 'operator' | 'viewer' | 'ai' | 'reaction' | null = null;
  private readonly commentsInReview = new Set<string>();
  private aiScene = false;
  private readonly ai = new AiDirector();
  private readonly memory = new DirectorMemory();
  private nextAiAt = 0;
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
  private readonly pacing = new FramePacer();
  private readonly performanceMonitor = new PerformanceMonitor();
  private readonly adaptiveQuality = new AdaptiveQuality();
  private readonly commentRate = new CommentRate();
  private frameId: number | null = null;
  private redraw = true;
  private foregroundLinkTok = false;
  private contextLost = false;
  private attemptedRestore = false;
  private restoreReady = false;
  private socketOpened = false;
  private pendingRoom: Extract<ParseResult, { ok: true }> | null = null;
  private roomTimer = 0;
  private lastTickWall = performance.now();
  private disposed = false;

  constructor(
    private readonly data: LoadedData,
    private readonly ui: OperatorUi,
  ) {
    const { store, catalog, characters } = data;
    this.commerce = new CommerceApproval(catalog);
    this.baskets = new DraftBaskets(catalog);
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { /* Optional in restricted WebViews. */ }
    this.archive = new ReportArchive(storage);
    this.saveReports = this.archive.enabled;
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
    this.reporting = new ReportingLog(`session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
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
        setShot: (shot: CameraShotId, simTime: number, manual = false) => {
          const focus = this.viewerFocus;
          this.viewerFocus = null;
          if (focus && this.renderer.focusViewer(focus, simTime)) return;
          this.renderer.setShot(shot, simTime, manual);
        },
        frameActor: (step, simTime) => {
          if (!this.renderer.frameActor(step, simTime)) return false;
          this.ui.setShotLabel('dialogue', true);
          return true;
        },
        get activeShot() {
          return self.renderer.cameraRig.activeShot;
        },
      },
      ui: {
        setShotLabel: () => this.ui.setShotLabel(this.renderer.cameraRig.activeShot),
        showCaption: (speaker, text) => this.ui.showCaption(speaker, text),
        hideCaption: () => this.ui.hideCaption(),
        showProduct: (product, offer) => this.ui.showProduct(product, offer, this.commerce.reviewedAt !== null),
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
      storeInfoSpeech: () => this.storeInfoLine,
      onSpeak: (actorId, line) => {
        const socialReply = this.viewerService && (this.currentIntentClass === 'greeting' || this.currentIntentClass === 'social');
        if (this.sceneSource === 'director' || this.sceneSource === 'ai' || this.sceneSource === 'reaction' || socialReply) {
          const now = performance.now();
          if (this.memory.repeatsLine(line, now)) return false;
          this.memory.noteLine(line, now);
        }
        if (this.viewerService && actorId === 'kasir') {
          const subject = this.viewerSubject && this.renderer.actors.get(this.viewerSubject)?.active ? this.viewerSubject : null;
          if (this.viewerFrame) {
            const step = { ...this.viewerFrame, action: 'frame' as const, actorId, durationMs: 2400, timeoutMs: 3000 };
            if (this.renderer.frameActor(step, this.simTime)) this.ui.setShotLabel('dialogue', true);
            else this.setShot('cashier', false);
          } else this.setShot('cashier', false);
          if (subject) this.renderer.actors.faceTarget('kasir', subject);
          else {
            const camera = this.renderer.perspectiveCamera.position;
            this.renderer.actors.faceTowards('kasir', camera.x, camera.z);
          }
        }
      },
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
        if (waypoint) {
          patch.waypoint = waypoint;
          if (existing.role === 'viewer_proxy' && lifecycle === 'active_browse') {
            this.renderer.actors.browseAt(actorId, waypoint, this.simTime);
          }
        }
        this.dispatch({
          type: 'actor_patch',
          actorId,
          patch: patch as never,
          nowMs: this.simTime * 1000,
        });
      },
    });

    this.linktok = new LinkTokClient({
      onLog: (level, message) => this.logLinkTok(level, message),
      onStatus: (text) => this.ui.setStatusText(text),
      onState: (state) => {
        this.discardRoom();
        this.commentRate.reset();
        if (state === 'open') {
          if (this.socketOpened) this.performanceMonitor.reconnects++;
          this.socketOpened = true;
        }
        this.dispatch({ type: 'set_ws', state, nowMs: performance.now() });
        this.ui.setWsUi(this.linktok.isEnabled);
        this.ui.clearNotice();
        if (this.viewerService) this.currentAbort?.abort();
        this.updateLinkUi();
        if (state === 'open' && !this.paused) {
          this.ui.showNotice('Tulis pertanyaanmu di komentar.');
        }
      },
      onEvent: (result) => this.receiveSocketEvent(result),
    });

    this.initView();
    this.installWindowHooks();
    this.updateCommerceUi();
    this.ui.setQualityUi(this.adaptiveQuality.preference, this.renderer.quality);
    if (servedByLinkTok()) this.linktok.start();
    const kios = defaultKiosApiConfig();
    if (kios) this.enableDirectAi(kios.baseUrl, kios.apiKey, kios.model, kios.cap);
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
      if (!document.hidden && !this.paused && !this.currentPlanPromise && this.renderer.cameraRig.auto && this.renderer.cameraRig.activeShot === 'wide') {
        const answer = resolveStoreInfo(this.data.store.storeInfo, 'all');
        this.ui.showStoreInfo(answer, 'all');
        this.deferInfoHide(7000);
      }
    }, 4000);
    // docs/11: info toko card periodically every 2–4 min (owner interval).
    this.scheduleInfoCard();

    const resize = (): void => {
      const r = this.ui.stage.getBoundingClientRect();
      if (document.hidden || this.contextLost || r.width < 1 || r.height < 1) return;
      this.renderer.resize(r.width, r.height);
      this.redraw = true;
    };
    window.addEventListener('resize', resize, { signal: this.lifecycle.signal });
    const observer = new ResizeObserver(resize);
    observer.observe(this.ui.stage);
    this.lifecycle.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    this.resumeFrames();
  }

  /** Owner-configured 2–4 min periodic info-toko card (docs/11). */
  private scheduleInfoCard(): void {
    const [minMs, maxMs] = this.data.store.storeInfo.showInfoIntervalMs ?? [120000, 240000];
    const delay = minMs + Math.random() * Math.max(0, maxMs - minMs);
    window.clearTimeout(this.nextInfoCardTimeout);
    this.nextInfoCardTimeout = window.setTimeout(() => {
      if (!this.disposed) {
        if (document.hidden || this.paused || this.currentPlanPromise || !this.renderer.cameraRig.auto) {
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
    window.addEventListener('pagehide', (event) => {
      this.suspendForeground();
      if (!event.persisted) this.dispose();
    }, options);
    window.addEventListener('pageshow', () => this.resumeForeground(), options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.suspendForeground();
      else this.resumeForeground();
    }, options);
    const canvas = this.renderer.renderer.domElement;
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.performanceMonitor.contextLosses++;
      this.enterFallback('Konteks 3D terputus. Menunggu pemulihan perangkat grafis.');
    }, options);
    canvas.addEventListener('webglcontextrestored', () => {
      this.restoreReady = true;
      this.restoreGraphics();
    }, options);
  }

  private restoreGraphics(): void {
    if (this.disposed || document.hidden || !this.contextLost || !this.restoreReady || this.attemptedRestore) return;
    this.attemptedRestore = true;
    try {
      const rect = this.ui.stage.getBoundingClientRect();
      this.renderer.resize(rect.width, rect.height);
      this.renderer.render();
      this.contextLost = false;
      this.performanceMonitor.contextRestores++;
      this.ui.hideFallback();
      this.ui.showNotice('Panggung 3D pulih. Lanjutkan scene dari menu.');
      this.resumeFrames();
    } catch {
      this.enterFallback('Pemulihan 3D gagal. Muat ulang saat siap.');
    }
  }

  private resumeFrames(): void {
    if (this.disposed || document.hidden || this.contextLost || this.frameId !== null) return;
    const now = performance.now();
    this.pacing.reset(now);
    this.performanceMonitor.resetWindow();
    this.lastTickWall = now;
    this.redraw = true;
    this.frameId = requestAnimationFrame(this.onFrame);
  }

  private stopFrames(): void {
    if (this.frameId !== null) cancelAnimationFrame(this.frameId);
    this.frameId = null;
    this.performanceMonitor.resetWindow();
  }

  private suspendForeground(): void {
    this.stopFrames();
    this.foregroundLinkTok ||= this.linktok.isEnabled;
    if (this.linktok.isEnabled) this.linktok.stop();
    else this.dispatch({ type: 'set_ws', state: 'closed', nowMs: performance.now() });
    this.skipScene();
    this.clearQueue();
    this.baskets.clear();
    this.commerce.clearPin();
    this.speech.cancel();
    this.flushReports();
  }

  private resumeForeground(): void {
    if (document.hidden || this.disposed) return;
    if (this.contextLost) {
      this.restoreGraphics();
      return;
    }
    if (this.frameId === null) {
      const rect = this.ui.stage.getBoundingClientRect();
      this.renderer.resize(rect.width, rect.height);
    }
    if (this.foregroundLinkTok) {
      this.foregroundLinkTok = false;
      this.linktok.start();
    }
    this.resumeFrames();
  }

  private enterFallback(message: string): void {
    this.contextLost = true;
    this.restoreReady = false;
    this.foregroundLinkTok = false;
    this.stopFrames();
    this.panic();
    this.linktok.stop();
    this.ui.showFallback(this.attemptedRestore ? 'Konteks 3D belum stabil. Muat ulang saat siap.' : message);
  }

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFrames();
    this.discardRoom();
    this.linktok.stop();
    this.ai.disable();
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
    if (action.type === 'set_ws' || (action.type === 'linktok' && action.event.type === 'status'
      && action.event.state.trim().toLowerCase() === 'disconnected')) {
      this.audienceCues.clear();
      this.reactionBetweenReplies = false;
      this.clearConversation();
      this.baskets.clear();
      this.commerce.clearPin();
      this.ui.clearCommerce();
    }
    if (action.type === 'tick') {
      const ai = this.ai.status();
      this.reducerEnv.directViewerMovement = ai.enabled && !ai.limited && ai.health === 'ready';
    }
    if (action.type === 'clear_comments') this.clearConversation();
    const previous = this.state;
    const out = reduce(previous, action, this.reducerEnv);
    this.state = out.state;
    if (previous.actors !== this.state.actors || action.type === 'tick' || action.type === 'set_ws'
      || (action.type === 'linktok' && action.event.type === 'status')) {
      const names = new Map(this.aliasRegistry.all().map((record) => [record.alias, record.displayName]));
      const labels = new Map<string, string>();
      for (const [id, actor] of Object.entries(this.state.actors)) {
        const name = actor.viewerAlias && names.get(actor.viewerAlias);
        if (actor.lifecycle !== 'inactive' && name) labels.set(id, name);
      }
      this.renderer.setViewerLabels(labels);
    }
    this.performanceMonitor.queuePeak = Math.max(this.performanceMonitor.queuePeak, this.state.pendingComments.length);
    if (previous.mode !== this.state.mode || previous.connection.ws !== this.state.connection.ws
      || previous.connection.upstream !== this.state.connection.upstream) this.ai.cancel();
    if (previous.connection.ws !== this.state.connection.ws || (action.type === 'linktok'
      && action.event.type === 'status' && this.state.connection.upstream === 'disconnected')) this.memory.clearViewer();
    for (const ev of out.events) {
      if (ev.kind === 'pop_enter' || ev.kind === 'pop_exit' || ev.kind === 'pop_move') {
        void this.handlePopulationEvent(ev);
      }
    }
    return out;
  }

  private async handlePopulationEvent(ev: PopulationEvent): Promise<void> {
    const current = this.state.actors[ev.actorId];
    if (this.disposed || !current || current.generation !== ev.generation) return;
    const actors = this.renderer.actors;
    try {
      if (ev.kind === 'pop_enter') {
        if (current.lifecycle !== 'entering' || !ev.targetId) return;
        const arrival = actors.enter(ev.actorId, ev.targetId, this.simTime);
        if (ev.proxy) this.queueAudienceCue('join', 1, performance.now());
        await arrival;
        const now = this.state.actors[ev.actorId];
        if (this.disposed || !now || now.generation !== ev.generation || now.lifecycle !== 'entering') return;
        actors.browseAt(ev.actorId, ev.targetId, this.simTime);
        this.dispatch({ type: 'pop_done', actorId: ev.actorId, generation: ev.generation, outcome: 'arrived', nowMs: this.simTime * 1000 });
      } else if (ev.kind === 'pop_exit') {
        if (current.lifecycle !== 'leaving') return;
        const rig = actors.get(ev.actorId);
        if (rig?.active) await actors.exit(ev.actorId, this.simTime);
        const now = this.state.actors[ev.actorId];
        if (this.disposed || !now || now.generation !== ev.generation || now.lifecycle !== 'leaving') return;
        this.dispatch({ type: 'pop_done', actorId: ev.actorId, generation: ev.generation, outcome: 'left', nowMs: this.simTime * 1000 });
      } else if (ev.kind === 'pop_move') {
        if (current.lifecycle !== 'active_browse' || !ev.targetId) return;
        await actors.moveTo(ev.actorId, ev.targetId, this.simTime);
        const now = this.state.actors[ev.actorId];
        if (this.disposed || !now || now.generation !== ev.generation || now.lifecycle !== 'active_browse') return;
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

  private readonly onFrame = (now: number): void => {
    this.frameId = null;
    if (this.disposed || document.hidden || this.contextLost) return;
    this.frameId = requestAnimationFrame(this.onFrame);
    const elapsed = this.pacing.take(now, this.data.store.quality[this.renderer.quality].fps);
    if (elapsed === null) return;
    const dt = Math.min(0.065, elapsed / 1000);
    if (!this.paused) {
      const fps = this.performanceMonitor.frame(elapsed);
      if (fps !== null && this.adaptiveQuality.observe(fps)) {
        this.performanceMonitor.qualityDrops++;
        this.applyQuality(this.adaptiveQuality.tier, false);
      }
      this.simTime += dt;
      this.state = advanceSimTime(this.state, this.simTime * 1000);
    }
    if (now - this.lastTickWall >= 1000) {
      this.lastTickWall = now;
      this.dispatch({ type: 'tick', nowMs: now, simTimeMs: this.simTime * 1000 });
      this.reviewComments();
      this.updateLinkUi();
      this.updateAiUi();
      this.baskets.prune(now);
      this.updateCommerceUi();
      this.updateDiagnosticsUi();
      if (now - this.lastArchiveAt >= 15_000) {
        this.lastArchiveAt = now;
        this.flushReports();
      }
    }
    if (!this.paused) {
      if (!this.aiScene) this.renderer.actors.ambientTick(this.simTime, this.renderer.cameraRig.activeShot, this.viewerService);
      if (this.viewerService && this.speech.isSpeaking) {
        if (this.viewerSubject && this.renderer.actors.get(this.viewerSubject)?.active) {
          this.renderer.actors.faceTarget('kasir', this.viewerSubject);
        } else {
          const camera = this.renderer.perspectiveCamera.position;
          this.renderer.actors.faceTowards('kasir', camera.x, camera.z);
        }
      }
      this.renderer.update(dt, this.simTime);
      this.directorTick();
    }
    if (!this.paused || this.redraw) {
      this.redraw = false;
      try {
        this.renderer.render();
      } catch {
        this.enterFallback('Panggung 3D tidak dapat dirender. Muat ulang saat siap.');
      }
    }
  };

  private validationContext(plan?: ScenePlan): ValidationContext {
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
    const offerStep = plan?.steps.find((step) => step.action === 'offer' && 'offerId' in step);
    return {
      expectedRequestId: plan?.requestId,
      expectedWorldRevision: plan?.worldRevision,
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

  startPlan(
    plan: ScenePlan, source: 'director' | 'operator' | 'viewer' | 'ai' | 'reaction' = 'director',
    viewerAlias?: string, direction?: CommentDirection,
  ): boolean {
    if (this.paused || this.disposed || this.currentPlanPromise) return false;
    const original = plan;
    const storeInfoSpeech = direction?.groundedLine
      && plan.steps.some((step) => step.action === 'store_info') ? direction.groundedLine : undefined;
    const socialLine = direction?.line && plan.planKind === 'social' && safeFiction(direction.line)
      && !this.memory.repeatsLine(direction.line, performance.now()) ? direction.line : undefined;
    const line = storeInfoSpeech ? undefined : direction?.groundedLine ?? socialLine;
    let generatedLine = !!storeInfoSpeech;
    if (storeInfoSpeech) {
      // The store card is still shown by the existing store_info step.
      plan = { ...plan, steps: plan.steps.filter((step) => step.action !== 'speak') };
    } else if (line) {
      plan = { ...plan, steps: plan.steps.map((step) => {
        if (generatedLine || step.action !== 'speak' || step.actorId !== 'kasir') return step;
        generatedLine = true;
        return { ...step, text: line, timeoutMs: Math.max(step.timeoutMs, 12_500) };
      }) };
    }
    let check = validateScenePlan(plan, this.validationContext(plan));
    if (!check.ok && generatedLine) {
      plan = original;
      generatedLine = false;
      check = validateScenePlan(plan, this.validationContext(plan));
    }
    if (!check.ok) {
      console.warn(`[director] rejected ${plan.sceneId} (${check.stage}): ${check.reason}`);
      return false;
    }
    const viewerService = source === 'viewer';
    const aiScene = source === 'ai';
    const viewerSubject = viewerAlias ? this.visibleViewer(viewerAlias) : null;
    const actors = [...new Set([...Object.keys(plan.actorGenerations), ...(viewerSubject ? [viewerSubject] : [])])];
    const reserveActors = aiScene ? plan.steps.flatMap((step) => step.action === 'enter' ? [step.actorId] : []) : undefined;
    const deadlineMs = this.simTime * 1000 + plan.steps.reduce((sum, step) => sum + step.timeoutMs, 0);
    this.dispatch({ type: 'start_scene', sceneId: plan.sceneId, deadlineMs, actors, reserveActors });
    if (this.state.active?.sceneId !== plan.sceneId) return false;
    this.sceneSource = source;
    this.viewerService = viewerService;
    this.viewerFrame = direction?.frame;
    this.storeInfoLine = generatedLine ? storeInfoSpeech : undefined;
    this.ui.setDirectorActivity(aiScene || direction?.frame || generatedLine
      ? 'Adegan diarahkan AI' : source === 'viewer' ? 'Kasir menjawab dari data toko' : 'Adegan lokal');
    this.viewerFocus = viewerSubject;
    this.viewerSubject = viewerSubject;
    if (viewerService && viewerAlias) {
      this.reducerEnv.conversationAlias = viewerAlias;
      this.conversationUntil = Infinity;
    }
    this.aiScene = aiScene;
    if (aiScene) this.updateLinkUi();
    clearTimeout(this.infoCardHideTimeout);
    this.ui.clearStoreInfo();
    this.ui.clearCommerce();
    const abort = new AbortController();
    this.currentAbort = abort;
    this.currentSceneId = plan.sceneId;
    const intentClass = this.currentIntentClass;
    const startedAt = this.simTime * 1000;
    const offerSkus = plan.steps.flatMap((step) => {
      if (step.action !== 'offer') return [];
      if ('skuIds' in step) return step.skuIds;
      return this.resolvedOffers.get(step.offerId)?.items.map((item) => item.skuId) ?? [];
    });
    const hasDialogue = plan.steps.some((step) => step.action === 'speak' || step.action === 'phone_voice' || step.action === 'store_info');
    const promise = this.executor.execute(
      plan, abort.signal, () => !hasDialogue && (source === 'director' || aiScene)
        && this.state.pendingComments.some((comment) => this.commentsReady.has(comment.id)),
      aiScene ? (step) => this.prepareAiStep(plan, step) : undefined,
    ).then((outcome) => {
      if (this.currentAbort === abort) {
        this.currentAbort = null;
        this.currentSceneId = null;
        this.currentPlanPromise = null;
        this.viewerService = false;
        this.viewerFrame = undefined;
        this.storeInfoLine = undefined;
        this.sceneSource = null;
        this.ui.setDirectorActivity('');
        if (this.renderer.cameraRig.isFraming) this.setShot('wide', false);
        this.viewerFocus = null;
        this.viewerSubject = null;
        if (viewerService) {
          if (outcome.status === 'completed' && this.reducerEnv.conversationAlias) {
            this.conversationUntil = performance.now() + CONVERSATION_GRACE_MS;
          } else this.clearConversation();
        }
        this.ui.clearCommerce();
        this.aiScene = false;
        if (aiScene) {
          this.cleanAiActors(actors);
          this.updateLinkUi();
        }
        this.dispatch({ type: 'finish_scene', sceneId: plan.sceneId });
        this.scheduler.noteFinished(this.simTime);
        if (outcome.status === 'completed' && this.state.ai.enabled) {
          this.memory.record(plan, performance.now(), aiScene);
          if (aiScene) this.scheduler.noteRemoteBeat(plan, this.simTime);
        }
        if (viewerService && outcome.status === 'completed') {
          this.reporting.serviceCompleted(intentClass, this.simTime * 1000 - startedAt, this.simTime * 1000, offerSkus.length ? offerSkus : undefined);
        }
      }
      if (outcome.status === 'failed') {
        this.performanceMonitor.sceneFailures++;
        if (aiScene) console.warn('[director] AI scene stopped during execution.');
        else console.warn(`[scene] ${plan.sceneId} failed: ${outcome.reason}`);
      }
    });
    this.currentPlanPromise = promise;
    return true;
  }

  private prepareAiStep(plan: ScenePlan, step: SceneStep): boolean {
    if (this.state.active?.sceneId !== plan.sceneId) return false;
    const { actors } = this.renderer;
    const targetId = 'targetId' in step ? step.targetId : undefined;
    const target = targetId ? this.state.actors[targetId] : undefined;
    if (targetId && target && (target.generation !== plan.actorGenerations[targetId] || !target.lifecycle.startsWith('active'))) return false;
    if (!('actorId' in step)) return true;
    const actor = this.state.actors[step.actorId];
    const rig = actors.get(step.actorId);
    if (!actor || !rig || actor.generation !== plan.actorGenerations[step.actorId]) return false;
    if (step.action === 'enter') {
      if (actor.lifecycle !== 'reserved' || rig.active) return false;
    } else if (!actor.lifecycle.startsWith('active') || !rig.active) return false;
    if (step.action === 'enter' || step.action === 'move' || step.action === 'exit') {
      if (this.state.population.moving?.actorId === step.actorId) return false;
      const from = step.action === 'enter' ? 'exit'
        : actors.nav.nearest(rig.g.position.x, rig.g.position.z, isStaffRole(actor.role));
      const to = step.action === 'exit' ? 'exit' : step.targetId;
      if (!safeRoute(actors.nav, from, to, actor.role, step.actorId)) return false;
      if (actor.role === 'viewer_proxy' && step.action === 'move') {
        if (!BROWSE_SPOTS.some((spot) => spot.id === to) || Object.entries(this.state.actors).some(([id, occupant]) =>
          id !== step.actorId && isOccupied(occupant) && occupant.waypoint === to)) return false;
      }
      if (step.action === 'enter' || step.action === 'exit') {
        this.dispatch({
          type: 'actor_patch', actorId: step.actorId, generation: actor.generation,
          patch: { lifecycle: step.action === 'enter' ? 'entering' : 'leaving', action: 'walk' },
          nowMs: this.simTime * 1000,
        });
      }
    }
    if (step.action === 'prop') {
      const prop = this.state.props[step.propId];
      if (!prop || !validPropStep(step, this.data.store)) return false;
      if (step.verb === 'place') return prop.ownerActorId === step.actorId;
      return prop.state === 'home';
    }
    if (step.action === 'phone_voice') return this.state.props.phone?.ownerActorId === step.actorId;
    return true;
  }

  private cleanAiActors(ids: string[]): void {
    for (const id of ids) {
      const actor = this.state.actors[id];
      if (actor?.lifecycle !== 'entering' && actor?.lifecycle !== 'leaving') continue;
      this.renderer.actors.cancelMovement(id);
      this.renderer.actors.setActive(id, false);
      this.dispatch({
        type: 'actor_patch', actorId: id, generation: actor.generation, patch: { lifecycle: 'inactive' },
        nowMs: this.simTime * 1000,
      });
    }
  }

  enableAi(endpoint: string, token: string, cap: number): boolean {
    try {
      if (!Number.isInteger(cap) || cap < 1 || cap > 60) throw new Error('invalid limit');
      this.ai.enable(new HttpsSceneGateway(endpoint, token), cap);
      this.primeAiScheduler();
      return true;
    } catch {
      this.ui.setAiError('Periksa URL HTTPS, token sesi dan batas panggilan.');
      return false;
    }
  }

  private enableDirectAi(baseUrl: string, apiKey: string, model: string, cap: number): boolean {
    try {
      if (!Number.isInteger(cap) || cap < 1 || cap > 60) throw new Error('invalid limit');
      this.ai.enable(new KiosApiGateway(baseUrl, apiKey, model), cap);
      this.primeAiScheduler();
      return true;
    } catch {
      this.ui.setAiError('Konfigurasi AI default tidak valid.');
      return false;
    }
  }

  private primeAiScheduler(): void {
    this.nextAiAt = this.simTime;
    this.nextDecisionAt = Math.min(this.nextDecisionAt, this.simTime + 2);
    this.scheduler.nextAt = Math.min(this.scheduler.nextAt, this.simTime);
    this.updateAiUi();
  }

  disableAi(): void {
    this.ai.disable();
    this.memory.clearViewer();
    if (this.aiScene) this.currentAbort?.abort();
    this.updateAiUi();
  }

  private updateAiUi(): void {
    const status = this.ai.status();
    this.dispatch({ type: 'set_ai', status: {
      enabled: status.enabled, health: status.health, callsHour: status.callsHour, pausedUntil: status.pausedUntil,
    } });
    const label = !status.enabled ? 'Lokal' : status.limited ? 'Batas sesi tercapai'
      : status.health === 'degraded' ? 'Gateway bermasalah, mode lokal' : status.pending ? 'Menyiapkan adegan'
        : status.health === 'ready' ? 'Aktif' : 'Siap';
    this.ui.setAiUi(status.enabled, status.enabled ? `${label} · ${status.sessionCalls}/${status.sessionCap}` : label);
  }

  private tryAiBeat(cue?: AudienceCue, fallback?: () => void): boolean {
    if (this.ai.pending) return !cue;
    if (!this.ai.canRequest() || (!cue && (this.simTime < this.nextAiAt
      || this.simTime < this.scheduler.nextAt))) return false;
    const now = performance.now();
    const input = buildDirectorInput(
      this.planner.nextRequestId(), this.state, this.validationContext(),
      this.memory.snapshot(now), this.memory.viewerContext(now), cue,
    );
    const run = this.state.runId;
    const cap = this.state.population.cap;
    const connection = this.state.connection;
    const fresh = () => !this.disposed && !this.paused && !document.hidden && this.renderer.cameraRig.auto
      && !this.currentPlanPromise && this.state.pendingComments.length === 0 && this.state.runId === run
      && this.state.mode === input.mode && this.state.population.cap === cap
      && this.state.connection.ws === connection.ws && this.state.connection.upstream === connection.upstream;
    const failures = this.ai.failedPlans;
    const inspect = (raw: unknown) => {
      if (!fresh()) return { kind: 'stale' as const };
      const checked = inspectAiPlan(raw, input, this.state, this.validationContext(), this.data.store, this.renderer.actors.nav);
      if (checked.kind === 'valid' && checked.plan.steps.some((step) =>
        (step.action === 'speak' || step.action === 'phone_voice') && this.memory.repeatsLine(step.text, performance.now()))) {
        return { kind: 'invalid' as const, reason: 'recent dialogue repeated' };
      }
      return checked;
    };
    const result = this.ai.tryPlan(input, inspect);
    if (!result) return false;
    if (!cue) this.nextAiAt = this.simTime + 12;
    this.ui.setDirectorActivity(cue ? 'AI menyiapkan reaksi kasir' : 'AI menyiapkan adegan');
    this.updateAiUi();
    void result.then((plan) => {
      if (this.ai.failedPlans > failures) this.reporting.aiFallback('ambient', this.simTime * 1000);
      if (!plan && this.ai.failedPlans === failures && !this.disposed) {
        console.warn('[director] AI plan discarded (stale world state)');
      }
      if (this.disposed) return;
      let started = false;
      if (plan && inspect(plan).kind === 'valid') {
        this.currentIntentClass = 'ambient';
        started = this.startPlan(plan, 'ai');
        if (started) this.memory.clearViewer();
      }
      if (!started) {
        if (!this.currentPlanPromise) this.ui.setDirectorActivity('');
        fallback?.();
      }
      this.updateAiUi();
    });
    return true;
  }

  private queueAudienceCue(kind: AudienceCue['kind'], count: number, now: number): void {
    if (this.paused || count < 1) return;
    const previous = this.audienceCues.get(kind);
    const waiting = previous && previous.expiresAt > now ? previous : undefined;
    this.audienceCues.set(kind, {
      cue: { kind, count: Math.min(999, (waiting?.cue.count ?? 0) + count) },
      queuedAt: waiting?.queuedAt ?? now,
      expiresAt: now + (kind === 'join' ? 25_000 : 90_000),
    });
  }

  private serveAudienceCue(betweenReplies = false): boolean {
    const now = performance.now();
    // Older signals go first. Group bursts without granting priority to gift value.
    const events = [...this.audienceCues.values()].sort((a, b) => a.queuedAt - b.queuedAt);
    for (const event of events) {
      const { kind } = event.cue;
      if (event.expiresAt <= now) {
        this.audienceCues.delete(kind);
        continue;
      }
      if (betweenReplies && (kind === 'join' || now - event.queuedAt < 8000)) continue;
      if (now < this.nextAudienceCueAt[kind] || this.speech.isSpeaking
        || (kind !== 'join' && now - event.queuedAt < 450)) continue;
      this.audienceCues.delete(kind);
      this.nextAudienceCueAt[kind] = now + (kind === 'join' ? 8000 : 12_000);
      const connection = this.state.connection;
      const fallback = () => {
        if (this.disposed || document.hidden || this.paused || !this.renderer.cameraRig.auto
          || this.state.connection.ws !== connection.ws || this.state.connection.upstream !== connection.upstream
          || this.state.connection.upstream === 'disconnected' || event.expiresAt <= performance.now()) return;
        if (this.currentPlanPromise || this.reducerEnv.conversationAlias || (!betweenReplies && this.state.pendingComments.length)) {
          const newer = this.audienceCues.get(kind);
          this.audienceCues.set(kind, newer
            ? { ...event, cue: { kind, count: Math.min(999, event.cue.count + newer.cue.count) }, expiresAt: newer.expiresAt }
            : event);
          this.nextAudienceCueAt[kind] = now;
          return;
        }
        this.currentIntentClass = 'ambient';
        const plan = kind === 'join' ? this.planner.buildWelcome(this.state) : this.planner.buildAudienceReaction(this.state, kind);
        this.startPlan(plan, 'reaction');
      };
      if (betweenReplies || !this.tryAiBeat(event.cue, fallback)) fallback();
      return true;
    }
    return false;
  }

  private clearConversation(): void {
    this.reducerEnv.conversationAlias = undefined;
    this.conversationUntil = 0;
    this.conversationIntent = null;
  }

  private visibleViewer(alias: string): string | null {
    return Object.entries(this.state.actors).find(([id, actor]) => actor.viewerAlias === alias
      && (actor.lifecycle === 'entering' || actor.lifecycle === 'active_browse')
      && this.renderer.actors.get(id)?.active)?.[0] ?? null;
  }

  private contextualIntent(intent: SanitizedIntent): SanitizedIntent {
    const previous = this.conversationIntent;
    if (!previous || intent.viewerAlias !== previous.viewerAlias || !['compare', 'product_detail'].includes(intent.kind)) return intent;
    const sku = previous.service?.offers[0]?.items[0]?.skuId;
    const name = this.data.catalog.products.find((product) => product.id === sku)?.name;
    if (!name || !/^(?:(?:kalau|yang|ada|ukuran)\s+)*(?:mini|regular|reguler|besar|kecil)[ ?.!]*$/i.test(intent.query)) return intent;
    return { ...intent, query: `${name} ${intent.query}` };
  }

  private reviewComments(): void {
    const pending = new Set(this.state.pendingComments.map((comment) => comment.id));
    for (const id of this.commentsReady.keys()) {
      if (!pending.has(id)) this.commentsReady.delete(id);
    }
    if (this.paused) return;
    const activeAlias = this.reducerEnv.conversationAlias;
    const now = performance.now();
    const pendingReview = this.state.pendingComments
      .filter((comment) => !this.commentsReady.has(comment.id) && !this.commentsInReview.has(comment.id));
    // Stable ordering puts the active conversation in the next review even during a burst.
    const batch = pendingReview.sort((a, b) => Number(b.viewerAlias === activeAlias) - Number(a.viewerAlias === activeAlias))
      .slice(0, 8).map((intent) => this.contextualIntent(intent));
    if (!batch.length || now - Math.min(...batch.map((intent) => intent.receivedAt)) < 450) return;
    const drafts = batch.map((intent) => ['compare', 'product_detail', 'budget_bundle', 'recommendation'].includes(intent.kind)
      ? this.planner.resolveIntent(intent, intent.id) : undefined);
    const facts = batch.map((intent, index) => replyFacts(intent, this.data.store, this.data.catalog, drafts[index]));
    const keys = batch.map((intent, index) => sharedAnswerKey(intent, drafts[index]));
    const signals = batch.map((intent, index) => {
      const signal = commentSignal(intent, index, this.data.catalog);
      const sameAnswerAs = keys[index] ? keys.indexOf(keys[index]!) : -1;
      return {
        ...signal,
        ...(facts[index] ? { facts: facts[index] } : {}),
        activeConversation: intent.viewerAlias === activeAlias,
        onStage: this.visibleViewer(intent.viewerAlias) !== null,
        waitingSeconds: Math.floor((now - intent.receivedAt) / 1000),
        ...(sameAnswerAs >= 0 && sameAnswerAs < index ? { sameAnswerAs } : {}),
        ...(drafts[index]?.offers[0] ? { skuIds: drafts[index]!.offers[0]!.items.map(({ skuId }) => skuId) } : {}),
      };
    });
    const fallback = signals.map((signal) => ({ decision: localCommentDecision(signal) }));
    const publish = (decisions: ReviewedComment[]): void => {
      const queued = new Set(this.state.pendingComments.map((comment) => comment.id));
      const skipped: string[] = [];
      batch.forEach((comment, index) => {
        this.commentsInReview.delete(comment.id);
        if (!queued.has(comment.id)) return;
        const { decision, frame, line, priority, reply } = decisions[index]!;
        if (decision === 'skip') skipped.push(comment.id);
        else {
          this.commentsReady.set(comment.id, {
            direction: { frame, line, groundedLine: bindGroundedReply(reply, facts[index], comment.kind === 'store_info' ? 260 : 160) },
            priority: priority ?? 0, batchAt: now, answerKey: keys[index]!, service: drafts[index],
          });
          if (signals[index]!.mentionsProduct) {
            const record = this.aliasRegistry.all().find((item) => item.alias === comment.viewerAlias);
            if (record) this.aliasRegistry.prioritizeQuestion(record, performance.now(), this.state.actors);
          }
        }
      });
      if (skipped.length) this.dispatch({ type: 'consume_comments', ids: skipped, nowMs: performance.now() });
    };
    const request = this.ai.tryReview(signals);
    if (request) {
      for (const comment of batch) this.commentsInReview.add(comment.id);
      void request.then((decisions) => publish(decisions ?? fallback));
    } else {
      const status = this.ai.status();
      if (status.enabled && !status.limited && status.health !== 'degraded'
        && now - Math.min(...batch.map((intent) => intent.receivedAt)) < 2300) return;
      publish(fallback);
    }
  }

  private serveIntent(intent: SanitizedIntent, direction: CommentDirection, answered: SanitizedIntent[]): void {
    if (this.paused) return;
    this.renderer.cameraRig.auto = true;
    this.renderer.cameraRig.shotLockUntil = 0;
    this.ui.setAutoUi(true);
    this.nextDecisionAt = this.simTime + 10;
    this.dispatch({ type: 'consume_comments', ids: answered.map(({ id }) => id), nowMs: performance.now() });
    this.updateLinkUi();
    const requestId = this.planner.nextRequestId();
    const atMs = this.simTime * 1000;
    this.currentIntentClass = intent.kind;
    this.reactionBetweenReplies = false;
    for (const comment of answered) this.reporting.serviceAck(comment.kind, atMs);
    this.conversationIntent = intent;
    if (intent.kind === 'cart_draft' || intent.kind === 'order_help') {
      this.serveCommerce(intent, requestId, atMs, direction);
      return;
    }
    if (intent.kind === 'store_info') {
      const plan = this.planner.buildStoreInfo(this.state, requestId, intent.topic ?? 'all', answered.length > 1);
      if (this.startPlan(plan, 'viewer', intent.viewerAlias, direction) && this.state.ai.enabled) {
        this.memory.noteViewer({ kind: intent.kind, topic: intent.topic, skuIds: [] }, performance.now());
      }
      return;
    }
    let enriched = intent;
    if (!intent.service) {
      enriched = { ...intent, service: this.planner.resolveIntent(intent, requestId) };
    }
    this.conversationIntent = enriched;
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
    if (this.startPlan(plan, 'viewer', intent.viewerAlias, direction) && this.state.ai.enabled) {
      const skuIds = draft.offers[0]?.items.map((item) => item.skuId) ?? [];
      this.memory.noteViewer({ kind: intent.kind, skuIds }, performance.now());
    }
  }

  private serveCommerce(intent: SanitizedIntent, requestId: string, atMs: number, direction: CommentDirection): void {
    if (intent.kind === 'cart_draft') {
      const basket = this.baskets.apply(intent.viewerAlias, intent.query, performance.now());
      this.aliasRegistry.keepBasket(intent.viewerAlias, basket.expiresAt);
      const plan = this.planner.buildCommercePreview(this.state, requestId, 'Ini keranjang simulasi. Belum ada pesanan.');
      if (this.startPlan(plan, 'viewer', intent.viewerAlias, direction)) {
        this.ui.showCommerce('Keranjang simulasi · belum ada pesanan', basket.message, basket, this.commerce.reviewedAt !== null);
        this.reporting.cartDraft(basket.items.map((item) => item.product.id), atMs);
      }
      return;
    }
    const genericRequest = /^(?:(?:cara|mau)\s+)?(?:pesan|beli|order|checkout)[?.!]?$/i.test(intent.query);
    const product = genericRequest ? this.commerce.activePin(this.liveCommerce()) : null;
    const speech = product ? 'Cek produk yang dipin di fitur belanja LIVE.' : 'Untuk cara pemesanan, silakan tanyakan kepada admin toko.';
    const plan = this.planner.buildCommercePreview(this.state, requestId, speech);
    if (this.startPlan(plan, 'viewer', intent.viewerAlias, direction)) {
      this.ui.showCommerce('Cara pemesanan', product ? `${speech} ${product.name} · ${product.pack}` : speech);
      if (product) this.reporting.ctaDisplayed(speech, atMs, intent.kind);
    }
  }

  private liveCommerce(): boolean {
    return this.linktok.isEnabled && this.state.connection.ws === 'open' && this.state.connection.upstream === 'connected';
  }

  private localDate(): string {
    return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  }

  private updateCommerceUi(): void {
    const pin = this.commerce.activePin(this.liveCommerce());
    if (!pin) this.commerce.clearPin();
    const reviewed = this.commerce.reviewedAt !== null;
    const date = this.commerce.ownerPriceDate;
    const price = reviewed ? `Harga ditinjau · berlaku ${date}`
      : date ? `Harga referensi · katalog berlaku ${date}, tinjau dulu` : 'Harga referensi · katalog owner belum dikonfirmasi';
    this.ui.setCommerceSettings(price, !reviewed && this.commerce.canReview(this.localDate()),
      pin ? `Panduan belanja aktif · ${pin.name} ${pin.pack}` : 'Panduan belanja nonaktif · perlu LIVE dan listing terverifikasi',
      this.liveCommerce() && this.data.catalog.products.some((product) => this.commerce.eligible(product)), pin !== null);
    const report = this.reporting.aggregate();
    this.ui.setReportSummary(`${report.events} peristiwa · ${report.byName.product_exposed ?? 0} tayangan produk · ${report.byName.cart_draft ?? 0} ringkasan keranjang`, this.saveReports);
  }

  reviewPrices(): void {
    if (!this.commerce.review(this.localDate(), Date.now())) return;
    // All consumers share this catalog snapshot. Discard offers quoted before review.
    this.skipScene();
    this.resolvedOffers.clear();
    this.ui.clearProduct();
    this.updateCommerceUi();
  }

  confirmPin(sku: string | null): void {
    if (this.viewerService && this.currentIntentClass === 'order_help') this.skipScene();
    if (sku === null) {
      this.commerce.clearPin();
      this.ui.clearCommerce();
    } else if (!this.commerce.confirmPin(sku, this.liveCommerce())) {
      this.ui.setCommerceStatus('SKU belum memenuhi syarat listing aktif dan harga terverifikasi.');
    } else {
      this.ui.setCommerceStatus('');
    }
    this.updateCommerceUi();
  }

  private flushReports(): void {
    if (!this.saveReports) return;
    if (!this.archive.save(this.reporting.aggregate())) {
      this.saveReports = false;
      this.ui.setCommerceStatus('Laporan tetap tersedia untuk diunduh. Penyimpanan perangkat gagal.');
    }
  }

  toggleReportStorage(): void {
    if (this.saveReports) {
      if (this.archive.clear()) {
        this.saveReports = false;
        this.ui.setCommerceStatus('Arsip perangkat dihapus.');
      } else this.ui.setCommerceStatus('Arsip perangkat tidak dapat dihapus.');
    } else {
      this.saveReports = this.archive.save(this.reporting.aggregate());
      this.ui.setCommerceStatus(this.saveReports ? 'Agregat sesi disimpan di perangkat.' : 'Penyimpanan perangkat tidak tersedia.');
    }
    this.updateCommerceUi();
  }

  exportReports(format: 'json' | 'csv'): void {
    const report = this.reporting.aggregate();
    this.ui.downloadReport(reportFile(this.saveReports ? this.archive.sessions(report) : [report], format), format);
  }

  resetReports(): void {
    if (this.archive.enabled && !this.archive.clear()) {
      this.ui.setCommerceStatus('Arsip perangkat tidak dapat dihapus.');
      return;
    }
    this.reporting.reset();
    this.flushReports();
    this.updateCommerceUi();
  }

  takeover(): void {
    this.panic();
    this.renderer.cameraRig.auto = false;
    this.ui.setAutoUi(false);
  }

  private directorTick(): void {
    if (this.paused || document.hidden || this.currentPlanPromise) return;
    if (Object.values(this.state.actors).filter(isOccupied).length > this.state.population.cap && !hasCastTransition(this.state)) {
      this.dispatch({ type: 'tick', nowMs: performance.now(), simTimeMs: this.simTime * 1000 });
    }
    const now = performance.now();
    if (this.conversationUntil <= now) this.clearConversation();
    const alias = this.reducerEnv.conversationAlias ?? null;
    if (alias && !this.state.pendingComments.some((intent) => intent.viewerAlias === alias)) return;
    if (this.state.pendingComments.length) {
      if (!alias && !this.reactionBetweenReplies && this.renderer.cameraRig.auto && !this.ai.pending
        && this.serveAudienceCue(true)) {
        this.reactionBetweenReplies = true;
        return;
      }
      const turn = nextViewerTurn(this.state.pendingComments, this.commentsReady, now, alias);
      const first = turn[0];
      if (first) {
        const candidate = this.commentsReady.get(first.id)!;
        const awaitingSlot = this.aliasRegistry.all().some((record) => record.alias === first.viewerAlias
          && record.proxySlot && this.state.actors[record.proxySlot]?.lifecycle === 'inactive');
        const hasCapacity = Object.values(this.state.actors).filter(isOccupied).length < this.state.population.cap;
        if (!this.visibleViewer(first.viewerAlias) && awaitingSlot && hasCapacity && now - candidate.batchAt < 2000) return;
        for (const { id } of turn) this.commentsReady.delete(id);
        this.serveIntent({ ...first, service: candidate.service }, candidate.direction, turn);
      }
      return;
    }
    if (!this.renderer.cameraRig.auto || this.ai.pending) return;
    if (this.serveAudienceCue()) return;
    if (this.simTime < this.nextDecisionAt) return;
    if (this.tryAiBeat()) return;
    const ai = this.ai.status();
    const waitingForDirector = ai.enabled && !ai.limited && ai.health !== 'degraded';
    const pick = this.scheduler.pick(this.state, this.simTime, this.planner, waitingForDirector);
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
    if (!product || product.available === false) return;
    this.runManual(() => this.planner.buildForcedProduct(this.state, product));
  }

  private runManual(build: () => ScenePlan): void {
    if (this.paused || this.disposed) return;
    this.ai.cancel();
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
    this.ai.cancel();
    this.ui.clearCommerce();
    this.manualRequest++;
    this.currentAbort?.abort();
  }

  clearQueue(): void {
    this.dispatch({ type: 'clear_comments', nowMs: performance.now() });
    this.ui.clearNotice();
    this.updateLinkUi();
  }

  panic(): void {
    this.disableAi();
    this.confirmPin(null);
    this.setPaused(true);
    this.clearQueue();
    this.speech.setEnabled(false);
    this.ui.setSoundUi(false);
    this.renderer.setShot('wide', this.simTime, false);
    this.ui.setShotLabel('wide');
    this.redraw = true;
  }

  setShot(id: CameraShotId, manual = true): void {
    this.renderer.setShot(id, this.simTime, manual);
    this.ui.setShotLabel(id);
    this.redraw = true;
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
    if (!auto) this.ai.cancel();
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
    this.performanceMonitor.resetWindow();
    this.redraw = true;
    this.dispatch({ type: 'set_paused', paused: value, nowMs: performance.now() });
    this.ui.setPausedUi(value);
    if (value) {
      this.audienceCues.clear();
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
    this.applyQuality(this.adaptiveQuality.next());
  }

  setQuality(tier: QualityTier): void {
    this.applyQuality(this.adaptiveQuality.select(tier));
  }

  private applyQuality(tier: QualityTier, cancelScene = true): void {
    if (this.renderer.quality !== tier) {
      this.ai.cancel();
      if (cancelScene && this.aiScene) this.currentAbort?.abort();
      this.renderer.setQuality(tier);
      this.dispatch({ type: 'set_quality', quality: tier });
      this.performanceMonitor.resetWindow();
      this.redraw = true;
    }
    this.ui.setQualityUi(this.adaptiveQuality.preference, tier);
    this.updateDiagnosticsUi();
  }

  diagnostics() {
    const info = this.renderer.renderer.info;
    return {
      ...this.performanceMonitor.snapshot(),
      quality: this.renderer.quality,
      qualityPreference: this.adaptiveQuality.preference,
      webgl: this.contextLost ? 'fallback' : 'active',
      loopActive: this.frameId !== null,
      activeActors: [...this.renderer.actors.rigs.values()].filter((actor) => actor.active).length,
      actorCap: this.state.population.cap,
      rigPool: this.renderer.actors.rigs.size,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      queue: this.state.pendingComments.length,
      aliases: this.aliasRegistry.size,
      ws: this.state.connection.ws,
      upstream: this.state.connection.upstream,
      indonesianVoice: this.speech.hasIndonesianVoice,
    };
  }

  private updateDiagnosticsUi(): void {
    const data = this.diagnostics();
    const rate = data.recentFps ?? data.averageFps;
    this.ui.setDiagnostics(
      `${rate === null ? 'Menunggu sampel' : `${rate} FPS`} · Aktor ${data.activeActors}/${data.actorCap}`
      + ` · Antrean ${data.queue}, puncak ${data.queuePeak} · Tekstur ${data.textures}`
      + ` · Suara Indonesia ${data.indonesianVoice ? 'tersedia' : 'tidak terdeteksi'}`,
    );
  }

  exportDiagnostics(): void {
    this.ui.downloadReport(JSON.stringify(this.diagnostics(), null, 2), 'json', 'tokko-diagnostik');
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
    this.ui.setDemoStatus(`TOKO VIRTUAL · ${mode}${this.aiScene ? ' · AI' : ''}`);
    const upstreamLabels = { unknown: 'belum diketahui', connected: 'terhubung', disconnected: 'terputus' };
    const room = audience.roomCount === null ? 'belum diketahui' : String(audience.roomCount);
    const { likes, totalCoins } = this.reactions.snapshot();
    this.ui.setLinkDetails(
      `TikTok: ${this.linktok.isEnabled ? upstreamLabels[connection.upstream] : 'demo lokal'} · Penonton: ${room}`
      + ` · Antrean: ${pendingComments.length} · Diabaikan: ${this.invalidEvents + this.rejectedComments}`
      + ` · Suka: ${likes} · Koin: ${totalCoins}`,
    );
  }

  private logLinkTok(level: 'info' | 'warn', message: string): void {
    if (level === 'warn') console.warn(`[linktok] ${message}`);
    else console.info(`[linktok] ${message}`);
    this.ui.appendLinkLog(level, message);
  }

  private receiveSocketEvent(result: ParseResult): void {
    if (result.ok && result.event.type === 'room') {
      this.pendingRoom = result;
      if (!this.roomTimer) this.roomTimer = window.setTimeout(() => this.flushRoom(), 100);
      return;
    }
    this.flushRoom();
    this.handleLinkTokResult(result);
  }

  private flushRoom(): void {
    const pending = this.pendingRoom;
    this.discardRoom();
    if (pending) this.handleLinkTokResult(pending);
  }

  private discardRoom(): void {
    clearTimeout(this.roomTimer);
    this.roomTimer = 0;
    this.pendingRoom = null;
  }

  ingestLinkTok(raw: unknown): ParseResult {
    if (this.linktok.isEnabled) return { ok: false, kind: 'invalid', reason: 'demo disabled in LinkTok mode' };
    const result = parseLinkTokEvent(raw);
    this.handleLinkTokResult(result);
    return result;
  }

  private handleLinkTokResult(result: ParseResult): void {
    if (document.hidden || this.disposed || this.contextLost) {
      this.logLinkTok('info', `ignored (hidden/disposed/contextLost): ${result.ok ? result.event.type : result.reason}`);
      return;
    }
    if (!result.ok) {
      this.invalidEvents++;
      this.logLinkTok('warn', `invalid event: ${result.kind} ${result.reason}`);
      return;
    }
    const event = result.event;
    const receivedAt = performance.now();
    if (event.type === 'comment' && !this.commentRate.accept(receivedAt)) {
      this.performanceMonitor.throttledComments++;
      this.rejectedComments++;
      this.logLinkTok('warn', `comment throttled (rate limit): ${event.message.slice(0, 80)}`);
      return;
    }
    const out = this.dispatch({ type: 'linktok', event, receivedAt });
    if (event.type === 'status') {
      if (!this.liveCommerce()) {
        this.commerce.clearPin();
        if (this.viewerService && this.currentIntentClass === 'order_help') this.skipScene();
        this.updateCommerceUi();
      }
      if (this.state.connection.upstream === 'disconnected') {
        if (this.viewerService) this.currentAbort?.abort();
        this.ui.clearNotice();
      }
      this.updateLinkUi();
    }
    if (event.type === 'gift' || event.type === 'like' || event.type === 'follow' || event.type === 'share') {
      const canShowNotice = !this.paused && !this.viewerService && this.state.pendingComments.length === 0;
      const isStageReaction = event.type === 'like' || event.type === 'gift';
      const showFeedback = this.reactions.receive(event, receivedAt, isStageReaction ? !this.paused : canShowNotice);
      if (isStageReaction) {
        this.queueAudienceCue(event.type, event.count, receivedAt);
        if (showFeedback) this.ui.showAudiencePulse(event.type);
      } else if (showFeedback) this.ui.showNotice('Terima kasih sudah mendukung toko virtual.');
    }
    for (const ev of out.events) {
      if (ev.kind === 'comment_rejected') {
        this.rejectedComments++;
        this.logLinkTok('warn', `comment rejected: ${ev.reason}`);
      }
      if (ev.kind === 'comment_accepted') {
        this.logLinkTok('info', `comment accepted: ${ev.intent.kind}`);
      }
    }
  }

  demoReaction(type: 'join' | 'like' | 'gift'): void {
    if (this.linktok.isEnabled || this.paused) return;
    this.renderer.cameraRig.auto = true;
    this.renderer.cameraRig.shotLockUntil = 0;
    this.ui.setAutoUi(true);
    if (type === 'gift') {
      this.ingestLinkTok({ type, username: '@demo_viewer', giftName: 'Rose', count: 1, coins: 1 });
    } else this.ingestLinkTok({ type, username: '@demo_viewer', ...(type === 'like' ? { count: 1 } : {}) });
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
      const message = document.getElementById('fallbackMessage');
      if (message) message.textContent = `Gagal memuat data toko: ${err instanceof Error ? err.message : 'unknown'}`;
      document.getElementById('fallbackReload')?.addEventListener('click', () => window.location.reload());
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
    onDiagnosticsExport: () => runtime?.exportDiagnostics(),
    onVisitor: () => runtime?.demoReaction('join'),
    onLike: () => runtime?.demoReaction('like'),
    onGift: () => runtime?.demoReaction('gift'),
    onPromo: () => runtime?.triggerLocal('promo'),
    onPhone: () => runtime?.triggerLocal('phone'),
    onDelivery: () => runtime?.triggerLocal('delivery'),
    onInfo: () => runtime?.triggerLocal('store_info'),
    onComment: (message) => runtime?.ingestLinkTok({ type: 'comment', username: '@demo_viewer', message }),
    onWsToggle: () => runtime?.onWsToggle(),
    onForceSku: (sku) => runtime?.forceProduct(sku),
    onSkip: () => runtime?.skipScene(),
    onClearQueue: () => runtime?.clearQueue(),
    onPanic: () => runtime?.panic(),
    onTakeover: () => runtime?.takeover(),
    onReviewPrice: () => runtime?.reviewPrices(),
    onPin: (sku) => runtime?.confirmPin(sku),
    onReportSave: () => runtime?.toggleReportStorage(),
    onReportExport: (format) => runtime?.exportReports(format),
    onReportReset: () => runtime?.resetReports(),
    onAiEnable: (endpoint, token, cap) => runtime?.enableAi(endpoint, token, cap) ?? false,
    onAiDisable: () => runtime?.disableAi(),
  };
  const ui = new OperatorUi(data.store, callbacks);
  try {
    runtime = new Runtime(data, ui);
  } catch (err) {
    ui.productLookup = new Map(data.catalog.products.map((product) => [product.id, product]));
    ui.showFallback('Panggung 3D tidak tersedia. Katalog referensi tetap dapat dilihat.');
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
    diagnostics: () => runtime!.diagnostics(),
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
    resetReport: () => runtime!.resetReports(),
  };
  (window as unknown as { __livingStore?: typeof api }).__livingStore = api;
}

void boot();
