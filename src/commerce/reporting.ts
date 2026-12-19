import type { ResolvedOffer } from '../config/types';

/**
 * docs/06 "Reporting": internal event log for the commerce funnel. Events carry
 * only session ID, SKU array, duration or intent class — never raw viewer text.
 * `cta_displayed` is a display event, NOT a click or an order; no clicks /
 * purchases / GMV are derived from it (Seller Center/manual import only).
 */
export type ReportEventName =
  | 'offer_resolved'
  | 'product_exposure_started'
  | 'product_exposed'
  | 'service_ack'
  | 'service_completed'
  | 'cta_displayed'
  | 'cart_draft'
  | 'ai_fallback';

export interface ReportEvent {
  name: ReportEventName;
  /** Session ID of the runtime instance (not viewer identity). */
  sessionId: string;
  /** Simulated clock in milliseconds. */
  atMs: number;
  /** SKU ids touched by the event (never prices, never raw comment text). */
  skuIds?: string[];
  /** Intent class (e.g. budget_bundle) or plan kind, for aggregates. */
  intentClass?: string;
  /** How long the element was visible, in ms (exposure/service events). */
  durationMs?: number;
  /** Offer id when the event refers to a resolved offer. */
  offerId?: string;
  /** True only when exposure crossed the 6s threshold. */
  confirmed?: boolean;
}

export interface ReportCounts {
  events: number;
  byName: Partial<Record<ReportEventName, number>>;
  exposuresBySku: Record<string, number>;
  sessions: string[];
  /** Intentionally absent: clicks, orders, GMV are never derived from this log. */
  note: string;
}

const MAX_EVENTS = 5000;

export class ReportingLog {
  private events: ReportEvent[] = [];
  private counts: Partial<Record<ReportEventName, number>> = {};
  private exposures: Record<string, number> = {};

  constructor(readonly sessionId: string) {}

  private push(ev: Omit<ReportEvent, 'sessionId'> & { sessionId?: string }): void {
    const event: ReportEvent = { ...ev, sessionId: this.sessionId };
    this.events.push(event);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    this.counts[event.name] = (this.counts[event.name] ?? 0) + 1;
    if (event.name === 'product_exposed' && event.skuIds) {
      for (const id of event.skuIds) this.exposures[id] = (this.exposures[id] ?? 0) + 1;
    }
  }

  offerResolved(offer: ResolvedOffer, intentClass: string, atMs: number): void {
    this.push({
      name: 'offer_resolved',
      atMs,
      skuIds: offer.items.map((i) => i.skuId),
      intentClass,
      offerId: offer.id,
    });
  }

  exposureStarted(skuIds: string[], intentClass: string, atMs: number, offerId?: string): void {
    this.push({ name: 'product_exposure_started', atMs, skuIds, intentClass, offerId });
  }

  productExposed(skuIds: string[], durationMs: number, atMs: number, offerId?: string): void {
    this.push({
      name: 'product_exposed',
      atMs,
      skuIds,
      durationMs,
      offerId,
      confirmed: durationMs >= 6000,
    });
  }

  serviceAck(intentClass: string, atMs: number): void {
    this.push({ name: 'service_ack', atMs, intentClass });
  }

  serviceCompleted(intentClass: string, durationMs: number, atMs: number, skuIds?: string[]): void {
    this.push({ name: 'service_completed', atMs, intentClass, durationMs, skuIds });
  }

  /** CTA display only — never a click/order metric. */
  ctaDisplayed(text: string, atMs: number, intentClass?: string): void {
    void text;
    this.push({ name: 'cta_displayed', atMs, intentClass });
  }

  cartDraft(skuIds: string[], atMs: number): void {
    this.push({ name: 'cart_draft', atMs, skuIds });
  }

  aiFallback(intentClass: string, atMs: number): void {
    this.push({ name: 'ai_fallback', atMs, intentClass });
  }

  snapshot(): ReportEvent[] {
    return [...this.events];
  }

  /** JSON aggregate for operator export (confirmation handled by the operator). */
  aggregate(): ReportCounts {
    return {
      events: Object.values(this.counts).reduce((sum, count) => sum + count, 0),
      byName: { ...this.counts },
      exposuresBySku: { ...this.exposures },
      sessions: [this.sessionId],
      note: 'cta_displayed is a display event only; no clicks/orders/GMV derived.',
    };
  }

  reset(): void {
    this.events = [];
    this.counts = {};
    this.exposures = {};
  }
}
