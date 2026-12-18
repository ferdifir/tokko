import { describe, expect, it } from 'vitest';
import { ReportingLog } from '../../src/commerce/reporting';
import { ExposureTracker, EXPOSURE_MIN_VISIBLE_MS } from '../../src/commerce/exposure';
import fs from 'node:fs';
import type { Catalog } from '../../src/config/types';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const catalog = read<Catalog>('data/catalog.json');

describe('M2 exposure tracker (docs/06)', () => {
  it('requires >=6s visible before counting and tracks coverage', () => {
    expect(EXPOSURE_MIN_VISIBLE_MS).toBe(6000);
    const tr = new ExposureTracker(catalog);
    expect(tr.record(['mini-brownies-keju'], 5999, 1000)).toBe(false);
    expect(tr.coverage(catalog)).toBe(0);
    expect(tr.record(['mini-brownies-keju'], 6000, 2000)).toBe(true);
    expect(tr.coverage(catalog)).toBe(1);
    expect(tr.missing(catalog).length).toBe(34);
  });

  it('debt prefers the least-recently exposed SKU and rotates after marking shown', () => {
    const tr = new ExposureTracker(catalog);
    const first = tr.topDebt(catalog, 10000, 1)[0]!.id;
    tr.record([first], 6000, 1000);
    const second = tr.topDebt(catalog, 10000, 1)[0]!.id;
    expect(second).not.toBe(first);
    // ranking is deterministic for the same inputs
    expect(tr.ranked(catalog, 10000)[0]).toBe(second);
  });

  it('category balance: exposing one category raises debt of other categories', () => {
    const tr = new ExposureTracker(catalog);
    const mini = catalog.products.filter((p) => p.category === 'mini');
    for (const p of mini) tr.record([p.id], 6000, 1000);
    const top = catalog.products.find((p) => p.id === tr.ranked(catalog, 10000)[0])!;
    expect(top.category).not.toBe('mini');
  });

  it('coverage lists missing SKUs until all 35 are exposed once', () => {
    const tr = new ExposureTracker(catalog);
    expect(tr.missing(catalog).length).toBe(35);
    for (const p of catalog.products) tr.record([p.id], 6000, 1000);
    expect(tr.missing(catalog).length).toBe(0);
    expect(tr.coverage(catalog)).toBe(35);
  });
});

describe('M2 reporting events (docs/06)', () => {
  it('records the 8 event types with session ID and SKU arrays, no raw text', () => {
    const log = new ReportingLog('session-test');
    const offer = {
      id: 'offer-test',
      items: [{ skuId: 'mini-brownies-keju', quantity: 1, priceIDR: 22000 }],
      totalIDR: 22000,
      priceStatus: 'source_reference_pending_owner_confirmation' as const,
    };
    log.offerResolved(offer, 'budget_bundle', 1000);
    log.exposureStarted(['mini-brownies-keju'], 'budget_bundle', 1100, offer.id);
    log.productExposed(['mini-brownies-keju'], 6000, 7100, offer.id);
    log.serviceAck('budget_bundle', 900);
    log.serviceCompleted('budget_bundle', 9000, 10000, ['mini-brownies-keju']);
    log.ctaDisplayed('Cek produk di fitur belanja LIVE', 10100, 'budget_bundle');
    log.cartDraft(['mini-brownies-keju'], 10200);
    log.aiFallback('clarify', 10300);
    const snap = log.snapshot();
    expect(snap.map((e) => e.name).sort()).toEqual([
      'ai_fallback', 'cart_draft', 'cta_displayed', 'offer_resolved',
      'product_exposed', 'product_exposure_started', 'service_ack', 'service_completed',
    ]);
    for (const e of snap) {
      expect(e.sessionId).toBe('session-test');
      expect(JSON.stringify(e)).not.toMatch(/@|komentar|halo|whatsapp/i);
    }
    const agg = log.aggregate();
    expect(agg.exposuresBySku['mini-brownies-keju']).toBe(1);
    expect(agg.note).toMatch(/display event only/i);
  });

  it('cta_displayed is never counted as a click/order and the log is resettable', () => {
    const log = new ReportingLog('s');
    log.ctaDisplayed('x', 1);
    const agg = log.aggregate();
    expect(agg.byName.cta_displayed).toBe(1);
    expect(agg.byName.product_exposed).toBeUndefined();
    // aggregate sentence is a disclaimer only: it never contains a click/order/GMV count
    expect(JSON.stringify(agg.byName)).not.toMatch(/click|order|gmv/i);
    log.reset();
    expect(log.snapshot()).toEqual([]);
  });
});
