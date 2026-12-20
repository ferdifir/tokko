import type {
  CameraShotId, Product, ResolvedOffer, ScenePlan, SceneStep, StoreConfig, StoreInfoTopic,
} from '../config/types';
import type { ActorController } from '../world/actorController';
import type { SpeechService } from '../audio/speech';
import type { CatalogService, StoreInfoAnswer } from '../commerce/catalog';
import { resolveStoreInfo } from '../commerce/catalog';
import { EXPOSURE_MIN_VISIBLE_MS } from '../commerce/exposure';

export interface ExecutorHost {
  actors: ActorController;
  camera: {
    setShot: (shot: CameraShotId, simTime: number, manual?: boolean) => void;
    frameActor?: (step: Extract<SceneStep, { action: 'frame' }>, simTime: number) => boolean;
    activeShot: string;
  };
  ui: {
    setShotLabel: (shot: CameraShotId) => void;
    showCaption: (speaker: string, text: string) => void;
    hideCaption: () => void;
    showProduct: (product: Product, offer?: ResolvedOffer | null) => void;
    clearProduct: () => void;
    showStoreInfo: (answer: StoreInfoAnswer, topic: StoreInfoTopic) => void;
    clearStoreInfo: () => void;
  };
  speech: SpeechService;
  catalog: CatalogService;
  store: StoreConfig;
  getSimTime: () => number;
  characterNames: Record<string, string>;
  characterPitch: Record<string, { pitch: number; rate: number }>;
  resolveOffer?: (offerId: string) => ResolvedOffer | null;
  onPropPatch?: (propId: string, state: string, ownerActorId?: string) => void;
  onExposure?: (skuIds: string[], visibleMs: number) => void;
  /** Fired when the offer card is actually rendered (before the 6s hold). */
  onExposureStart?: (skuIds: string[], offerId?: string) => void;
  storeInfoSpeech?: () => string | undefined;
  onSpeak?: (actorId: string, text: string) => boolean | void;
  onActorLifecycle?: (actorId: string, lifecycle: string, waypoint?: string) => void;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface SceneOutcome {
  sceneId: string;
  status: 'completed' | 'cancelled' | 'failed';
  reason?: string;
}

class StepError extends Error {
  constructor(readonly kind: 'timeout' | 'aborted' | 'error', message: string) {
    super(message);
  }
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new StepError('aborted', 'aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new StepError('aborted', 'aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class ActionExecutor {
  constructor(private readonly host: ExecutorHost) {}

  private simTime(): number {
    return this.host.getSimTime();
  }

  private speakerName(actorId: string): string {
    return this.host.characterNames[actorId] ?? actorId;
  }

  private voice(actorId: string): { pitch: number; rate: number } {
    return this.host.characterPitch[actorId] ?? { pitch: 1, rate: 1 };
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return (this.host.sleep ?? defaultSleep)(ms, signal);
  }

  private cleanupStep(step: SceneStep, heldProps: Map<string, string>, reason: 'timeout' | 'aborted'): void {
    if (step.action === 'move' || step.action === 'enter' || step.action === 'exit') {
      this.host.actors.cancelMovement(step.actorId);
    }
    if (step.action === 'speak' || step.action === 'phone_voice' || step.action === 'store_info') {
      this.host.speech.cancel();
      const rig = this.host.actors.get(step.actorId);
      if (rig) rig.talkUntil = 0;
      this.host.ui.hideCaption();
    }
    if (step.action === 'offer') {
      this.host.ui.clearProduct();
    }
    if (step.action === 'store_info') {
      this.host.ui.clearStoreInfo();
    }
    if (reason === 'aborted') {
      for (const [actorId, propId] of heldProps) {
        const rig = this.host.actors.get(actorId);
        if (rig) rig.pose = 'idle';
        this.host.onPropPatch?.(propId, 'home');
        heldProps.delete(actorId);
      }
    }
  }

  async execute(
    plan: ScenePlan, signal: AbortSignal, shouldYield?: () => boolean, beforeStep?: (step: SceneStep) => boolean,
  ): Promise<SceneOutcome> {
    const heldProps = new Map<string, string>();
    try {
      for (let i = 0; i < plan.steps.length; i++) {
        const step = plan.steps[i]!;
        if (signal.aborted || shouldYield?.()) throw new StepError('aborted', 'aborted before step');
        if (beforeStep && !beforeStep(step)) throw new StepError('error', 'scene precondition changed');
        await this.runStep(step, signal, heldProps, beforeStep !== undefined);
      }
      return { sceneId: plan.sceneId, status: 'completed' };
    } catch (err) {
      const kind = err instanceof StepError ? err.kind : 'error';
      if (kind === 'aborted') {
        return { sceneId: plan.sceneId, status: 'cancelled', reason: 'aborted' };
      }
      if (kind === 'timeout') {
        return { sceneId: plan.sceneId, status: 'failed', reason: 'step timeout' };
      }
      return { sceneId: plan.sceneId, status: 'failed', reason: err instanceof Error ? err.message : 'unknown error' };
    } finally {
      // Release any prop still attached to an actor after cancellation/error.
      for (const [actorId, propId] of heldProps) {
        const rig = this.host.actors.get(actorId);
        if (rig) rig.pose = 'idle';
        this.host.onPropPatch?.(propId, 'home');
        heldProps.delete(actorId);
      }
    }
  }

  private async runStep(step: SceneStep, signal: AbortSignal, heldProps: Map<string, string>, guardLifecycle: boolean): Promise<void> {
    if (signal.aborted) throw new StepError('aborted', 'aborted');
    const stepAbort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reason: 'timeout' | 'aborted' | null = null;
    let onAbort: (() => void) | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reason = 'timeout';
        reject(new StepError('timeout', `step ${step.action} timeout`));
        stepAbort.abort();
      }, step.timeoutMs);
    });
    const abortPromise = new Promise<never>((_, reject) => {
      onAbort = () => {
        reason = 'aborted';
        reject(new StepError('aborted', 'aborted'));
        stepAbort.abort();
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      await Promise.race([this.execStep(step, stepAbort.signal, heldProps, guardLifecycle), timeoutPromise, abortPromise]);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
      if (reason) this.cleanupStep(step, heldProps, reason);
    }
  }

  private async execStep(step: SceneStep, signal: AbortSignal, heldProps: Map<string, string>, guardLifecycle: boolean): Promise<void> {
    const simTime = this.simTime();
    switch (step.action) {
      case 'move': {
        await this.host.actors.moveTo(step.actorId, step.targetId, simTime);
        if (!guardLifecycle || !signal.aborted) this.host.onActorLifecycle?.(step.actorId, 'active_browse', step.targetId);
        return;
      }
      case 'enter': {
        await this.host.actors.enter(step.actorId, step.targetId, simTime);
        if (!guardLifecycle || !signal.aborted) this.host.onActorLifecycle?.(step.actorId, 'active_browse', step.targetId);
        return;
      }
      case 'exit': {
        await this.host.actors.exit(step.actorId, simTime);
        if (!guardLifecycle || !signal.aborted) this.host.onActorLifecycle?.(step.actorId, 'inactive');
        return;
      }
      case 'face': {
        this.host.actors.faceTarget(step.actorId, step.targetId);
        await this.sleep(220, signal);
        return;
      }
      case 'animate': {
        this.host.actors.animate(step.actorId, step.animation, step.durationMs, simTime);
        await this.sleep(Math.min(step.durationMs, step.timeoutMs), signal);
        return;
      }
      case 'emote': {
        this.host.actors.emote(step.actorId, step.emotion, step.durationMs, simTime);
        await this.sleep(Math.min(step.durationMs, step.timeoutMs), signal);
        return;
      }
      case 'frame': {
        if (!this.host.camera.frameActor?.(step, simTime)) throw new StepError('error', 'camera subject unavailable');
        await this.sleep(step.durationMs, signal);
        return;
      }
      case 'camera': {
        this.host.camera.setShot(step.shot, this.simTime(), false);
        this.host.ui.setShotLabel(step.shot);
        await this.sleep(Math.min(step.durationMs, step.timeoutMs), signal);
        return;
      }
      case 'wait': {
        await this.sleep(Math.min(step.durationMs, step.timeoutMs), signal);
        return;
      }
      case 'sfx': {
        await this.sleep(250, signal);
        return;
      }
      case 'prop': {
        const actors = this.host.actors;
        if (step.verb === 'ring') {
          await this.sleep(300, signal);
          return;
        }
        if (step.verb === 'pick') {
          actors.pose(step.actorId, step.propId === 'phone' ? 'phone' : 'carry', 999, null, simTime);
          this.host.onPropPatch?.(step.propId, 'held', step.actorId);
          heldProps.set(step.actorId, step.propId);
          await this.sleep(350, signal);
          return;
        }
        if (step.verb === 'place') {
          actors.pose(step.actorId, 'idle', 1, null, simTime);
          this.host.onPropPatch?.(step.propId, 'home');
          if (heldProps.get(step.actorId) === step.propId) heldProps.delete(step.actorId);
          await this.sleep(350, signal);
          return;
        }
        actors.pose(step.actorId, 'browse', 2, null, simTime);
        await this.sleep(400, signal);
        return;
      }
      case 'speak': {
        if (this.host.onSpeak?.(step.actorId, step.text) === false) return;
        const voice = this.voice(step.actorId);
        const done = this.host.speech.speak({
          speaker: this.speakerName(step.actorId),
          text: step.text,
          pitch: voice.pitch,
          rate: voice.rate,
          locale: 'id-ID',
        });
        const rig = this.host.actors.get(step.actorId);
        if (rig) {
          rig.talkUntil = simTime + Math.min(step.timeoutMs / 1000, Math.max(1.5, step.text.length * 0.08));
          rig.pose = 'talk';
        }
        await done;
        this.host.ui.hideCaption();
        return;
      }
      case 'phone_voice': {
        if (this.host.onSpeak?.(`phone:${step.callerRole}`, step.text) === false) return;
        const roleLabel: Record<string, string> = {
          fictional_manager: 'Telepon · Manajer fiktif',
          fictional_customer: 'Telepon · Pelanggan fiktif',
          fictional_delivery: 'Telepon · Kurir fiktif',
        };
        const done = this.host.speech.speak({
          speaker: roleLabel[step.callerRole] ?? 'Telepon',
          text: step.text,
          pitch: 0.85,
          rate: 1.0,
          locale: 'id-ID',
        });
        await done;
        this.host.ui.hideCaption();
        return;
      }
      case 'offer': {
        let products: Product[] = [];
        let offer: ResolvedOffer | null = null;
        if ('skuIds' in step) {
          products = step.skuIds.map((id) => this.host.catalog.getProduct(id)).filter((p): p is Product => !!p);
          offer = this.host.catalog.resolveSkuOffer(step.skuIds, step.style);
        } else {
          offer = this.host.resolveOffer?.(step.offerId) ?? null;
          if (offer) {
            products = offer.items.map((i) => this.host.catalog.getProduct(i.skuId)).filter((p): p is Product => !!p);
          }
        }
        if (!products.length) {
          await this.sleep(300, signal);
          return;
        }
        const hero = products[0]!;
        this.host.ui.showProduct(hero, offer);
        this.host.onExposureStart?.(
          offer ? offer.items.map((i) => i.skuId) : products.map((p) => p.id),
          offer?.id,
        );
        // docs/06: offer must be visible >= 6s; only a completed, render-confirmed
        // display counts as exposure (cancelled/timeout before threshold is ignored).
        const holdMs = Math.min(step.timeoutMs, 7000);
        try {
          await this.sleep(holdMs, signal);
          const skuIds = offer ? offer.items.flatMap((i) => Array.from({ length: i.quantity }, () => i.skuId)) : products.map((p) => p.id);
          this.host.onExposure?.(skuIds, Math.min(holdMs, EXPOSURE_MIN_VISIBLE_MS));
        } finally {
          this.host.ui.clearProduct();
          if (products.length > 1) this.host.ui.hideCaption();
        }
        return;
      }
      case 'store_info': {
        const answer = resolveStoreInfo(this.host.store.storeInfo, step.topic);
        const text = this.host.storeInfoSpeech?.() ?? answer.tts;
        this.host.ui.showStoreInfo(answer, step.topic);
        if (this.host.onSpeak?.(step.actorId, text) !== false) {
          const rig = this.host.actors.get(step.actorId);
          if (rig) {
            rig.pose = 'talk';
            rig.talkUntil = simTime + Math.min(step.timeoutMs / 1000, Math.max(1.5, text.length * 0.08));
          }
          await this.host.speech.speak({
            speaker: this.speakerName(step.actorId),
            text,
            pitch: this.voice(step.actorId).pitch,
            rate: this.voice(step.actorId).rate,
            locale: 'id-ID',
          });
        }
        const rig = this.host.actors.get(step.actorId);
        if (rig) rig.talkUntil = 0;
        this.host.ui.hideCaption();
        this.host.ui.clearStoreInfo();
        return;
      }
    }
  }
}
