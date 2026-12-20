import type {
  AnimationClip, CameraShotId, Emotion, PlanKind, ScenePlan, SoundId,
  StoreInfoTopic, Tone, ValidationContext,
} from '../config/types';
import { FRAME_LIMITS, isCameraFrame } from './framing';
import { containsForbiddenClaim, containsInjection, hasPriceNotation } from '../security/sanitize';

export type ValidationResult =
  | { ok: true; plan: ScenePlan }
  | { ok: false; stage: 'schema' | 'semantic' | 'policy'; reason: string };

const PLAN_KINDS: PlanKind[] = ['ambient', 'browse', 'service', 'phone', 'delivery', 'ops', 'social', 'story', 'promo'];
const ANIMATIONS: AnimationClip[] = ['idle', 'walk', 'browse', 'wave', 'talk', 'point', 'pick', 'place', 'phone', 'laugh', 'think', 'sweep', 'turn', 'hold', 'pack', 'handoff', 'nod'];
const EMOTIONS: Emotion[] = ['neutral', 'happy', 'puzzled', 'surprised', 'concerned'];
const TONES: Tone[] = ['friendly', 'funny', 'curious', 'calm', 'surprised'];
const CAMERAS: CameraShotId[] = ['wide', 'cctv', 'cashier', 'shelf', 'door', 'storage', 'product', 'dialogue'];
const SOUNDS: SoundId[] = ['door_bell', 'phone_ring', 'packaging', 'soft_reaction'];
const TOPICS: StoreInfoTopic[] = ['all', 'address', 'hours', 'contact'];
const CALLER_ROLES = ['fictional_manager', 'fictional_customer', 'fictional_delivery'] as const;
const OFFER_STYLES = ['detail', 'compare', 'bundle'] as const;
const PROP_VERBS = ['pick', 'place', 'ring', 'inspect'] as const;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isInt(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}
function isStr(v: unknown, min: number, max: number): v is string {
  return typeof v === 'string' && v.length >= min && v.length <= max;
}
function hasExactKeys(obj: Record<string, unknown>, required: string[], optional: string[] = []): boolean {
  const keys = Object.keys(obj);
  if (required.some((k) => !(k in obj))) return false;
  const allowed = new Set([...required, ...optional]);
  return keys.every((k) => allowed.has(k));
}

function validateStepSchema(step: unknown): string | null {
  if (!isObj(step)) return 'step must be object';
  if (typeof step.action !== 'string') return 'missing action';
  const base = ['action', 'timeoutMs'];
  const hasTimeout = isInt(step.timeoutMs, 200, 15000);
  switch (step.action) {
    case 'move':
    case 'enter':
      if (!hasExactKeys(step, [...base, 'actorId', 'targetId'])) return 'bad move/enter keys';
      if (!isStr(step.actorId, 1, 64) || !isStr(step.targetId, 1, 64) || !hasTimeout) return 'bad move/enter fields';
      return null;
    case 'animate':
      if (!hasExactKeys(step, [...base, 'actorId', 'animation', 'durationMs'])) return 'bad animate keys';
      if (!isStr(step.actorId, 1, 64) || !ANIMATIONS.includes(step.animation as AnimationClip) || !isInt(step.durationMs, 200, 10000) || !hasTimeout) return 'bad animate fields';
      return null;
    case 'emote':
      if (!hasExactKeys(step, [...base, 'actorId', 'emotion', 'durationMs'])) return 'bad emote keys';
      if (!isStr(step.actorId, 1, 64) || !EMOTIONS.includes(step.emotion as Emotion) || !isInt(step.durationMs, 200, 10000) || !hasTimeout) return 'bad emote fields';
      return null;
    case 'speak':
      if (!hasExactKeys(step, [...base, 'actorId', 'text', 'tone'])) return 'bad speak keys';
      if (!isStr(step.actorId, 1, 64) || !isStr(step.text, 1, 160) || !TONES.includes(step.tone as Tone) || !hasTimeout) return 'bad speak fields';
      return null;
    case 'offer': {
      const hasSku = 'skuIds' in step;
      const hasOffer = 'offerId' in step;
      if (hasSku === hasOffer) return 'offer needs exactly one of skuIds/offerId';
      const required = hasSku ? [...base, 'actorId', 'skuIds', 'style'] : [...base, 'actorId', 'offerId', 'style'];
      if (!hasExactKeys(step, required)) return 'bad offer keys';
      if (!isStr(step.actorId, 1, 64) || !hasTimeout || !OFFER_STYLES.includes(step.style as never)) return 'bad offer fields';
      if (hasSku) {
        if (!Array.isArray(step.skuIds) || step.skuIds.length < 1 || step.skuIds.length > 3) return 'bad skuIds';
        if (!step.skuIds.every((s) => isStr(s, 1, 64))) return 'bad skuIds item';
      } else if (!isStr(step.offerId, 1, 64)) return 'bad offerId';
      return null;
    }
    case 'frame':
      if (!hasExactKeys(step, [...base, 'actorId', 'durationMs', ...Object.keys(FRAME_LIMITS)])
        || !isStr(step.actorId, 1, 64) || !isInt(step.durationMs, 800, 5000) || !hasTimeout
        || (step.timeoutMs as number) <= (step.durationMs as number) || !isCameraFrame(step)) return 'bad framing fields';
      return null;
    case 'camera':
      if (!hasExactKeys(step, [...base, 'shot', 'durationMs'], ['targetId'])) return 'bad camera keys';
      if (!CAMERAS.includes(step.shot as CameraShotId) || !isInt(step.durationMs, 200, 10000) || !hasTimeout) return 'bad camera fields';
      if ('targetId' in step && !isStr(step.targetId, 1, 64)) return 'bad camera target';
      return null;
    case 'prop':
      if (!hasExactKeys(step, [...base, 'actorId', 'propId', 'verb'])) return 'bad prop keys';
      if (!isStr(step.actorId, 1, 64) || !isStr(step.propId, 1, 64) || !PROP_VERBS.includes(step.verb as never) || !hasTimeout) return 'bad prop fields';
      return null;
    case 'wait':
      if (!hasExactKeys(step, [...base, 'durationMs'])) return 'bad wait keys';
      if (!isInt(step.durationMs, 200, 10000) || !hasTimeout) return 'bad wait fields';
      return null;
    case 'exit':
      if (!hasExactKeys(step, [...base, 'actorId'])) return 'bad exit keys';
      if (!isStr(step.actorId, 1, 64) || !hasTimeout) return 'bad exit fields';
      return null;
    case 'face':
      if (!hasExactKeys(step, [...base, 'actorId', 'targetId'])) return 'bad face keys';
      if (!isStr(step.actorId, 1, 64) || !isStr(step.targetId, 1, 64) || !hasTimeout) return 'bad face fields';
      return null;
    case 'store_info':
      if (!hasExactKeys(step, [...base, 'actorId', 'topic'])) return 'bad store_info keys';
      if (!isStr(step.actorId, 1, 64) || !TOPICS.includes(step.topic as StoreInfoTopic) || !hasTimeout) return 'bad store_info fields';
      return null;
    case 'sfx':
      if (!hasExactKeys(step, [...base, 'soundId'])) return 'bad sfx keys';
      if (!SOUNDS.includes(step.soundId as SoundId) || !hasTimeout) return 'bad sfx fields';
      return null;
    case 'phone_voice':
      if (!hasExactKeys(step, [...base, 'actorId', 'callerRole', 'text', 'tone'])) return 'bad phone_voice keys';
      if (!isStr(step.actorId, 1, 64) || !CALLER_ROLES.includes(step.callerRole as never) || !isStr(step.text, 1, 160) || !TONES.includes(step.tone as Tone) || !hasTimeout) return 'bad phone_voice fields';
      return null;
    default:
      return `unknown action ${String(step.action).slice(0, 32)}`;
  }
}

export function validateScenePlan(input: unknown, ctx: ValidationContext): ValidationResult {
  // Stage 1: strict schema
  if (!isObj(input)) return { ok: false, stage: 'schema', reason: 'plan must be object' };
  const required = ['schemaVersion', 'sceneId', 'requestId', 'worldRevision', 'planKind', 'title', 'storySummary', 'threadId', 'steps', 'actorGenerations'];
  if (!hasExactKeys(input, required)) return { ok: false, stage: 'schema', reason: 'bad top-level keys' };
  if (input.schemaVersion !== 2) return { ok: false, stage: 'schema', reason: 'schemaVersion must be 2' };
  if (!isStr(input.sceneId, 1, 64) || !isStr(input.requestId, 1, 64)) return { ok: false, stage: 'schema', reason: 'bad sceneId/requestId' };
  if (!isInt(input.worldRevision, 0, Number.MAX_SAFE_INTEGER)) return { ok: false, stage: 'schema', reason: 'bad worldRevision' };
  if (!PLAN_KINDS.includes(input.planKind as PlanKind)) return { ok: false, stage: 'schema', reason: 'bad planKind' };
  if (!isStr(input.title, 1, 80) || !isStr(input.storySummary, 0, 300)) return { ok: false, stage: 'schema', reason: 'bad title/storySummary' };
  if (input.threadId !== null && !isStr(input.threadId, 1, 64)) return { ok: false, stage: 'schema', reason: 'bad threadId' };
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > 8) return { ok: false, stage: 'schema', reason: 'bad steps array' };
  for (const step of input.steps) {
    const err = validateStepSchema(step);
    if (err) return { ok: false, stage: 'schema', reason: err };
  }
  if (!isObj(input.actorGenerations)) return { ok: false, stage: 'schema', reason: 'bad actorGenerations' };
  const genKeys = Object.keys(input.actorGenerations);
  if (genKeys.length > 12) return { ok: false, stage: 'schema', reason: 'too many actorGenerations' };
  for (const k of genKeys) {
    if (!isStr(k, 1, 64) || !isInt(input.actorGenerations[k], 0, Number.MAX_SAFE_INTEGER)) {
      return { ok: false, stage: 'schema', reason: 'bad actorGenerations entry' };
    }
  }

  const plan = input as unknown as ScenePlan;

  // Stage 2: semantic guards
  if (ctx.expectedRequestId !== undefined && plan.requestId !== ctx.expectedRequestId) {
    return { ok: false, stage: 'semantic', reason: 'requestId mismatch' };
  }
  if (ctx.expectedWorldRevision !== undefined && plan.worldRevision !== ctx.expectedWorldRevision) {
    return { ok: false, stage: 'semantic', reason: 'worldRevision stale' };
  }
  const totalTimeout = plan.steps.reduce((s, st) => s + st.timeoutMs, 0);
  if (totalTimeout > 45000) return { ok: false, stage: 'semantic', reason: 'total timeout > 45s' };

  const actorSet = new Set(ctx.actors);
  const waypointSet = new Set(ctx.waypoints);
  const zoneSet = new Set(ctx.zoneIds);
  const usedActors = new Set<string>();
  const active = new Set(Object.entries(ctx.actorState).filter(([, st]) => st.startsWith('active') || st === 'interacting').map(([id]) => id));
  const occupied = new Set(Object.entries(ctx.actorState).filter(([, st]) => st !== 'inactive').map(([id]) => id));
  let heldPhone: string | null = null;

  const checkTarget = (targetId: string): boolean => {
    if (actorSet.has(targetId)) return active.has(targetId);
    return waypointSet.has(targetId) || zoneSet.has(targetId);
  };

  for (const step of plan.steps) {
    const actor = 'actorId' in step ? step.actorId : undefined;
    const target = 'targetId' in step ? step.targetId : undefined;
    if (actor) {
      if (!actorSet.has(actor)) return { ok: false, stage: 'semantic', reason: `unknown actor ${actor}` };
      usedActors.add(actor);
      if (ctx.actorGenerations[actor] !== plan.actorGenerations[actor]) {
        return { ok: false, stage: 'semantic', reason: `stale generation for ${actor}` };
      }
    }
    if (target) {
      if (actorSet.has(target)) {
        usedActors.add(target);
        if (ctx.actorGenerations[target] !== plan.actorGenerations[target]) {
          return { ok: false, stage: 'semantic', reason: `stale generation for target ${target}` };
        }
      }
      if (!checkTarget(target)) return { ok: false, stage: 'semantic', reason: `invalid/unavailable target ${target}` };
    }
    switch (step.action) {
      case 'move':
        if (!waypointSet.has(step.targetId)) return { ok: false, stage: 'semantic', reason: 'move target not waypoint' };
        if (!active.has(step.actorId)) return { ok: false, stage: 'semantic', reason: `actor ${step.actorId} not active` };
        break;
      case 'enter': {
        if (!ctx.enterableActorIds.includes(step.actorId)) return { ok: false, stage: 'semantic', reason: `actor ${step.actorId} not enterable` };
        if (active.has(step.actorId)) return { ok: false, stage: 'semantic', reason: `actor ${step.actorId} already active` };
        const wasReserved = occupied.has(step.actorId) && ctx.actorState[step.actorId] === 'reserved';
        if (occupied.has(step.actorId) && !wasReserved) return { ok: false, stage: 'semantic', reason: `actor ${step.actorId} already active` };
        if (!wasReserved && occupied.size >= ctx.maxActors) return { ok: false, stage: 'semantic', reason: 'actor cap exceeded' };
        if (!waypointSet.has(step.targetId)) return { ok: false, stage: 'semantic', reason: 'enter target not waypoint' };
        active.add(step.actorId);
        occupied.add(step.actorId);
        break;
      }
      case 'exit': {
        if (!active.has(step.actorId)) return { ok: false, stage: 'semantic', reason: `actor ${step.actorId} not active` };
        const role = ctx.actorRoles[step.actorId] ?? '';
        if (!['fictional_customer', 'fictional_manager', 'fictional_delivery'].includes(role)) {
          return { ok: false, stage: 'semantic', reason: `actor ${step.actorId} may not exit` };
        }
        if (heldPhone === step.actorId) return { ok: false, stage: 'semantic', reason: 'cannot exit holding phone' };
        active.delete(step.actorId);
        occupied.delete(step.actorId);
        break;
      }
      case 'offer': {
        if ('skuIds' in step) {
          for (const sku of step.skuIds) {
            if (!ctx.skuIds.includes(sku)) return { ok: false, stage: 'semantic', reason: `unknown sku ${sku}` };
            const product = ctx.catalog.products.find((p) => p.id === sku);
            if (!product || product.available === false) return { ok: false, stage: 'semantic', reason: `unavailable sku ${sku}` };
          }
        } else {
          if (!ctx.offerIds.includes(step.offerId)) return { ok: false, stage: 'semantic', reason: `unknown offer ${step.offerId}` };
          if (ctx.resolvedOffer && ctx.resolvedOffer.id === step.offerId) {
            for (const item of ctx.resolvedOffer.items) {
              const product = ctx.catalog.products.find((p) => p.id === item.skuId);
              if (!product || product.priceIDR !== item.priceIDR) {
                return { ok: false, stage: 'semantic', reason: 'offer price mismatch' };
              }
            }
          }
        }
        break;
      }
      case 'camera':
        if (!ctx.cameraIds.includes(step.shot)) return { ok: false, stage: 'semantic', reason: `unknown camera ${step.shot}` };
        break;
      case 'prop': {
        if (!ctx.propIds.includes(step.propId)) return { ok: false, stage: 'semantic', reason: `unknown prop ${step.propId}` };
        const propDef = ctx.propIds.includes(step.propId);
        if (!propDef) break;
        if (step.propId === 'phone') {
          if (step.verb === 'pick') {
            if (heldPhone && heldPhone !== step.actorId) return { ok: false, stage: 'semantic', reason: 'phone already held' };
            heldPhone = step.actorId;
          } else if (step.verb === 'place') {
            if (heldPhone !== step.actorId) return { ok: false, stage: 'semantic', reason: 'place without holding phone' };
            heldPhone = null;
          }
        }
        break;
      }
      case 'phone_voice':
        if (heldPhone !== step.actorId) return { ok: false, stage: 'semantic', reason: 'phone_voice without held phone' };
        break;
      case 'sfx':
        if (!ctx.soundIds.includes(step.soundId)) return { ok: false, stage: 'semantic', reason: `unknown sound ${step.soundId}` };
        break;
      case 'wait':
      case 'animate':
      case 'emote':
      case 'face':
      case 'store_info':
      case 'frame':
      case 'speak':
        if (actor && !active.has(actor)) return { ok: false, stage: 'semantic', reason: `actor ${actor} not active` };
        break;
    }
  }

  if (heldPhone !== null) return { ok: false, stage: 'semantic', reason: 'phone not returned to home' };
  const genSet = new Set(Object.keys(plan.actorGenerations));
  if (genSet.size !== usedActors.size || [...usedActors].some((a) => !genSet.has(a))) {
    return { ok: false, stage: 'semantic', reason: 'actorGenerations must match used actors' };
  }

  // Stage 3: content / policy guard
  const texts: string[] = [plan.title, plan.storySummary];
  for (const step of plan.steps) {
    if (step.action === 'speak' || step.action === 'phone_voice') {
      texts.push(step.text);
      if (containsForbiddenClaim(step.text)) return { ok: false, stage: 'policy', reason: 'unsupported commercial claim' };
      if (hasPriceNotation(step.text)) return { ok: false, stage: 'policy', reason: 'price must use offer resolver' };
      if (containsInjection(step.text)) return { ok: false, stage: 'policy', reason: 'unsafe text' };
    }
  }
  if (texts.some((t) => containsForbiddenClaim(t))) return { ok: false, stage: 'policy', reason: 'unsupported commercial claim in plan text' };
  if (texts.some((t) => containsInjection(t))) return { ok: false, stage: 'policy', reason: 'injection text in plan' };

  return { ok: true, plan };
}
