import type { ScenePlan, SceneStep, StoreConfig, ValidationContext, WorldState } from '../config/types';
import { containsForbiddenClaim, hasPriceNotation, isSafeDisplayText } from '../security/sanitize';
import { isOccupied, isStaffRole } from '../world/population';
import type { NavGraph } from '../world/nav';
import type { DirectorInput } from './aiStory';
import type { PlanDecision } from './aiDirector';
import { validateScenePlan } from './sceneValidator';

const SAFE_ID = /^[a-z0-9_-]{1,64}$/i;

export function safeFiction(raw: string): boolean {
  const text = raw.normalize('NFKC');
  return isSafeDisplayText(text) && !containsForbiddenClaim(text) && !hasPriceNotation(text)
    && !/[<>@\p{Nd}\p{Cc}\p{Cf}]|(?:https?:|www\.)/iu.test(text)
    && !/\b(?:stok|diskon|gratis|terjual|penjualan|terlaris|testimoni|ulasan|checkout|transfer|resep|obat|menyembuhkan|alergi|dijamin|halal|kedaluwarsa|expired|gizi|kalori|whatsapp|rekening|pornografi|seks|bunuh|bajingan|anjing|goblok)\b/iu.test(text);
}

export function hasCastTransition(state: WorldState): boolean {
  return state.population.moving !== null || Object.values(state.actors).some((actor) =>
    actor.lifecycle === 'entering' || actor.lifecycle === 'leaving' || actor.lifecycle === 'reserved');
}

export function safeRoute(nav: NavGraph, from: string, to: string, role: string, actorId: string): boolean {
  // The cashier rig is anchored behind the counter.
  return actorId !== 'kasir' && nav.findRoute(from, to, isStaffRole(role)).length > 0;
}

export function validPropStep(step: Extract<SceneStep, { action: 'prop' }>, store: StoreConfig): boolean {
  const prop = store.props.find((item) => item.id === step.propId);
  return !!prop?.verbs.includes(step.verb);
}

function checkComposition(plan: ScenePlan, input: DirectorInput, state: WorldState, store: StoreConfig, nav: NavGraph): boolean {
  if (!SAFE_ID.test(plan.sceneId) || (plan.threadId !== null && !SAFE_ID.test(plan.threadId))
    || !safeFiction(plan.title) || !safeFiction(plan.storySummary)
    || plan.planKind === 'service') return false;
  if (input.audience && (plan.planKind !== 'social'
    || !plan.steps.some((step) => (step.action === 'speak' || step.action === 'animate' || step.action === 'emote') && step.actorId === 'kasir')
    || plan.steps.some((step) => !['camera', 'frame', 'speak', 'animate', 'emote', 'wait'].includes(step.action)
      || ('actorId' in step && step.actorId !== 'kasir')))) return false;
  if (input.audience && input.audience.kind !== 'join' && !plan.steps.some((step) =>
    step.action === 'animate' && step.actorId === 'kasir' && (step.animation === 'wave' || step.animation === 'nod'))) return false;
  const actors = new Map(input.actors.map((actor) => [actor.id, actor]));
  const positions = new Map(Object.entries(state.actors).map(([id, actor]) => [id, actor.waypoint]));
  const active = new Set(Object.entries(state.actors).filter(([, actor]) => actor.lifecycle.startsWith('active')).map(([id]) => id));
  const entered = new Set<string>();
  const exited = new Set<string>();
  const availableSeats = state.population.cap - Object.values(state.actors).filter((actor) => actor.lifecycle !== 'inactive').length;
  const held = new Map<string, string>();
  for (const [id, generation] of Object.entries(plan.actorGenerations)) {
    if (actors.get(id)?.generation !== generation) return false;
  }
  for (const step of plan.steps) {
    if ('targetId' in step && step.targetId && state.actors[step.targetId] && !actors.has(step.targetId)) return false;
    if (step.action === 'speak' || step.action === 'phone_voice') {
      if (!safeFiction(step.text)) return false;
    }
    if (step.action === 'offer' && ('offerId' in step || step.timeoutMs < 7000)) return false;
    if (!('actorId' in step)) continue;
    const actor = actors.get(step.actorId);
    if (!actor || exited.has(step.actorId)) return false;
    if (step.action !== 'enter' && !active.has(step.actorId)) return false;
    if (actor.role === 'viewer_proxy') {
      if (step.action !== 'move' && step.action !== 'frame') return false;
      if (step.action === 'move' && (!input.capabilities.viewerBrowseWaypoints.includes(step.targetId)
        || [...positions].some(([id, spot]) => id !== step.actorId && spot === step.targetId
          && (active.has(id) || (state.actors[id] && isOccupied(state.actors[id]!)))))) return false;
    }
    if (step.action === 'enter') {
      if (!input.capabilities.enterableActors.includes(step.actorId) || entered.has(step.actorId)
        || entered.size >= availableSeats || !safeRoute(nav, 'exit', step.targetId, actor.role, step.actorId)) return false;
      entered.add(step.actorId);
      active.add(step.actorId);
      positions.set(step.actorId, step.targetId);
    } else if (step.action === 'move') {
      const from = positions.get(step.actorId);
      if (!from || !safeRoute(nav, from, step.targetId, actor.role, step.actorId)) return false;
      positions.set(step.actorId, step.targetId);
    } else if (step.action === 'exit') {
      const from = positions.get(step.actorId);
      if (!from || !safeRoute(nav, from, 'exit', actor.role, step.actorId) || [...held.values()].includes(step.actorId)) return false;
      exited.add(step.actorId);
      active.delete(step.actorId);
    } else if (step.action === 'prop') {
      if (!validPropStep(step, store) || state.props[step.propId]?.state !== 'home') return false;
      if (step.verb === 'place') {
        if (held.get(step.propId) !== step.actorId || positions.get(step.actorId) !== input.capabilities.propHome?.[step.propId]) return false;
        held.delete(step.propId);
      } else if (step.verb !== 'ring') {
        if (held.has(step.propId) || positions.get(step.actorId) !== input.capabilities.propHome?.[step.propId]) return false;
        if (step.verb === 'pick') {
          if ([...held.values()].includes(step.actorId)) return false;
          held.set(step.propId, step.actorId);
        }
      }
    }
  }
  return held.size === 0;
}

export function inspectAiPlan(
  raw: unknown, input: DirectorInput, state: WorldState, ctx: ValidationContext, store: StoreConfig, nav: NavGraph,
): PlanDecision {
  const result = validateScenePlan(raw, {
    ...ctx,
    expectedRequestId: input.requestId,
    expectedWorldRevision: input.worldRevision,
    offerIds: [],
  });
  if (!result.ok) return { kind: 'invalid', reason: `${result.stage}: ${result.reason}` };
  if (!checkComposition(result.plan, input, state, store, nav)) return { kind: 'invalid', reason: 'composition' };
  return { kind: 'valid', plan: result.plan };
}
