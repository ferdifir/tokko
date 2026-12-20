import type { ScenePlan } from '../config/types';
import { GatewayError, type SceneGateway } from './aiGateway';
import type { DirectorInput } from './aiStory';
import { parseCommentDecisions, type ReviewedComment, type CommentSignal } from './commentReview';

export type PlanDecision = { kind: 'valid'; plan: ScenePlan } | { kind: 'invalid' | 'stale'; reason?: string };

const HOUR = 3_600_000;
const MIN_INTERVAL = 15_000;
const REVIEW_INTERVAL = 2500;
const FAILURE_WINDOW = 120_000;
const COOLDOWN = 60_000;

export class AiDirector {
  private controller: AbortController | null = null;
  private gateway: SceneGateway | null = null;
  private calls: number[] = [];
  private failures: number[] = [];
  private sessionCalls = 0;
  private sessionCap = 0;
  private pausedUntil = 0;
  private healthy = false;
  private authFailed = false;
  private reviewSupported = true;
  private lastReviewAt = -Infinity;
  failedPlans = 0;

  constructor(private readonly now = () => performance.now()) {}

  enable(gateway: SceneGateway, sessionCap: number): void {
    this.cancel();
    this.gateway = gateway;
    this.sessionCap = Number.isInteger(sessionCap) ? Math.min(60, Math.max(1, sessionCap)) : 0;
    this.sessionCalls = 0;
    this.authFailed = false;
    this.reviewSupported = true;
    this.healthy = false;
  }

  disable(): void {
    this.cancel();
    this.gateway = null;
  }

  cancel(): void {
    this.controller?.abort();
  }

  status() {
    const now = this.now();
    this.calls = this.calls.filter((at) => now - at < HOUR);
    const enabled = this.gateway !== null;
    return {
      enabled,
      pending: this.controller !== null,
      health: !enabled ? 'unknown' as const
        : this.authFailed || now < this.pausedUntil ? 'degraded' as const
          : this.healthy ? 'ready' as const
            : this.failures.some((at) => now - at < FAILURE_WINDOW) ? 'degraded' as const : 'unknown' as const,
      callsHour: this.calls.length,
      sessionCalls: this.sessionCalls,
      sessionCap: this.sessionCap,
      limited: this.sessionCalls >= this.sessionCap || this.calls.length >= 60,
      pausedUntil: now < this.pausedUntil ? this.pausedUntil : null,
    };
  }

  get pending(): boolean {
    return this.controller !== null;
  }

  canRequest(): boolean {
    if (!this.gateway || this.pending || this.authFailed) return false;
    const now = this.now();
    return now >= this.pausedUntil && now - (this.calls.at(-1) ?? -Infinity) >= MIN_INTERVAL && !this.status().limited;
  }

  tryReview(comments: CommentSignal[]): Promise<ReviewedComment[] | null> | null {
    const gateway = this.gateway;
    const now = this.now();
    if (!this.reviewSupported || !gateway?.reviewComments || this.pending || this.authFailed
      || now < this.pausedUntil || now - this.lastReviewAt < REVIEW_INTERVAL || this.status().limited) return null;
    this.lastReviewAt = now;
    const operation = new AbortController();
    this.controller = operation;
    return this.review(gateway, comments, operation);
  }

  private async review(
    gateway: SceneGateway, comments: CommentSignal[], operation: AbortController,
  ): Promise<ReviewedComment[] | null> {
    try {
      const response = await this.request(4000, operation.signal, (signal) => gateway.reviewComments!(comments, signal));
      const decisions = parseCommentDecisions(response, comments.length);
      if (decisions) this.healthy = true;
      else this.reviewSupported = false;
      return decisions;
    } catch (error) {
      if (operation.signal.aborted) return null;
      if (error instanceof GatewayError && error.kind === 'unsupported') this.reviewSupported = false;
      if (error instanceof GatewayError && error.kind === 'auth') this.authFailed = true;
      if (error instanceof GatewayError && error.kind === 'rate') this.pausedUntil = this.now() + error.retryMs;
      return null;
    } finally {
      if (this.controller === operation) this.controller = null;
    }
  }

  tryPlan(input: DirectorInput, inspect: (value: unknown) => PlanDecision): Promise<ScenePlan | null> | null {
    if (!this.gateway || !this.canRequest()) return null;
    const startedAt = this.now();
    const operation = new AbortController();
    this.controller = operation;
    return this.plan(this.gateway, input, inspect, operation, startedAt);
  }

  private async plan(
    gateway: SceneGateway, input: DirectorInput, inspect: (value: unknown) => PlanDecision,
    operation: AbortController, startedAt: number,
  ): Promise<ScenePlan | null> {
    try {
      let decision = await this.attempt(gateway, input, false, 8000, operation.signal, inspect);
      const remaining = 12_000 - (this.now() - startedAt);
      if (decision.kind === 'invalid' && remaining > 0 && !operation.signal.aborted && !this.status().limited) {
        decision = await this.attempt(gateway, input, true, Math.min(4000, remaining), operation.signal, inspect);
      }
      if (operation.signal.aborted || decision.kind === 'stale') return null;
      if (decision.kind === 'valid') {
        if (this.pausedUntil > 0) {
          this.pausedUntil = 0;
          this.failures = [];
        }
        this.healthy = true;
        return decision.plan;
      }
      this.recordFailure();
      return null;
    } catch (error) {
      if (operation.signal.aborted) return null;
      if (error instanceof GatewayError && error.kind === 'auth') this.authFailed = true;
      if (error instanceof GatewayError && error.kind === 'rate') this.pausedUntil = this.now() + error.retryMs;
      this.recordFailure();
      return null;
    } finally {
      if (this.controller === operation) this.controller = null;
    }
  }

  private recordFailure(): void {
    this.failedPlans++;
    const now = this.now();
    this.healthy = false;
    this.failures = this.failures.filter((at) => now - at < FAILURE_WINDOW);
    this.failures.push(now);
    if (this.failures.length >= 3) this.pausedUntil = Math.max(this.pausedUntil, now + COOLDOWN);
  }

  private async attempt(
    gateway: SceneGateway, input: DirectorInput, repair: boolean, timeoutMs: number,
    signal: AbortSignal, inspect: (value: unknown) => PlanDecision,
  ): Promise<PlanDecision> {
    try {
      const plan = await this.request(timeoutMs, signal, (requestSignal) => gateway.plan(input, repair, requestSignal));
      return inspect(plan);
    } catch (error) {
      if (error instanceof GatewayError && error.kind === 'invalid' && !signal.aborted) return { kind: 'invalid' };
      throw error;
    }
  }

  private async request(
    timeoutMs: number, signal: AbortSignal, send: (signal: AbortSignal) => Promise<unknown>,
  ): Promise<unknown> {
    if (signal.aborted) throw new GatewayError('network');
    this.calls.push(this.now());
    this.sessionCalls++;
    const request = new AbortController();
    const cancel = () => request.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, timeoutMs);
    try {
      const value = await send(request.signal);
      if (request.signal.aborted) throw new GatewayError('network');
      return value;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }
}
