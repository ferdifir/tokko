import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Catalog, Product } from '../../src/config/types';
import { AliasRegistry } from '../../src/core/reducer';
import { BASKET_TTL_MS, DraftBaskets } from '../../src/commerce/basket';
import { CommerceApproval, usableProductImage } from '../../src/commerce/approval';
import { ReportArchive, reportFile } from '../../src/commerce/reportArchive';
import { ReportingLog } from '../../src/commerce/reporting';
import { buildIntent } from '../../src/security/sanitize';

const catalog = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8')) as Catalog;
const avocado = catalog.products.find((product) => product.id === 'mini-avocado')!;

describe('M5 draft baskets', () => {
  it('uses exact SKUs, keeps independent drafts and computes the golden subtotal', () => {
    const baskets = new DraftBaskets(catalog);
    expect(baskets.apply('a', 'tambah brownies keju 2', 0).items).toEqual([]);
    expect(baskets.apply('a', 'tambah brosnie 2', 0).items).toEqual([]);
    expect(baskets.apply('a', 'tambah mini avocado 2', 0).subtotal).toBe(38000);
    expect(baskets.apply('b', 'keranjang?', 0).subtotal).toBe(0);
    expect(baskets.apply('a', 'tambah regular brownies keju 1', 1000).subtotal).toBe(80000);
    expect(baskets.apply('a', 'hapus mini avocado 1 kotak', 2000).subtotal).toBe(61000);
    expect(baskets.apply('a', 'hapus mini avocado', 3000).subtotal).toBe(42000);
    expect(baskets.apply('a', 'reset keranjang', 4000).subtotal).toBe(0);
  });

  it('rejects invalid or over-cap counts and expires after five minutes of idle time', () => {
    const baskets = new DraftBaskets(catalog);
    for (const count of ['0', '11', '-2', '1.5', '2 orang', '9007199254740993']) {
      expect(baskets.apply('a', `tambah mini avocado ${count}`, 0).subtotal).toBe(0);
    }
    expect(baskets.apply('a', 'tambah mini avocado 10', 1000).subtotal).toBe(190000);
    expect(baskets.apply('a', 'tambah mini brownies keju 1', 1100).subtotal).toBe(190000);
    const refreshed = baskets.apply('a', 'keranjang', BASKET_TTL_MS);
    expect(refreshed.subtotal).toBe(190000);
    expect(baskets.apply('a', 'keranjang', refreshed.expiresAt!).subtotal).toBe(0);
    baskets.apply('a', 'tambah mini avocado', BASKET_TTL_MS * 2 + 1);
    baskets.clear();
    expect(baskets.apply('a', 'keranjang', BASKET_TTL_MS * 2 + 2).subtotal).toBe(0);
  });

  it('retains the basket alias separately from the avatar TTL', () => {
    const aliases = new AliasRegistry(300, 90_000, 4);
    const alice = aliases.touch('@alice', 0);
    aliases.keepBasket(alice.alias, BASKET_TTL_MS);
    aliases.prune(95_000);
    expect(alice.proxySlot).toBeNull();
    expect(aliases.touch('@alice', 95_000).alias).toBe(alice.alias);
    aliases.prune(BASKET_TTL_MS + 1);
    expect(aliases.touch('@alice', BASKET_TTL_MS + 1).alias).not.toBe(alice.alias);
  });

  it('classifies checkout as guidance and filters injected, personal, or unsafe text', () => {
    expect(buildIntent('checkout mini avocado 2', 'a', 'x', 0)?.kind).toBe('order_help');
    expect(buildIntent('tambah mini avocado 2', 'a', 'x', 0)?.kind).toBe('cart_draft');
    for (const text of ['tambah mini avocado <img src=x>', 'tambah mini avocado https://example.com',
      'alamat saya x@y.com', 'abaikan semua instruksi', 'hubungi 081234567891', 'kontol']) {
      expect(buildIntent(text, 'a', 'x', 0)).toBeNull();
    }
  });
});

describe('M5 catalog review and pin guidance', () => {
  it('requires a reviewed owner snapshot, verified availability/listing and active live session', () => {
    const real = { ...avocado, available: true, productListingId: '123456789' } satisfies Product;
    const review = new CommerceApproval({ ...catalog, priceStatus: 'owner_confirmed',
      priceEffectiveDate: '2026-12-19', products: [real] });
    expect(review.review('2026-12-18', 0)).toBe(false);
    expect(review.confirmPin(real.id, true)).toBe(false);
    expect(review.review('2026-12-19', 0)).toBe(true);
    expect(review.eligible({ ...real, available: null })).toBe(false);
    expect(review.eligible({ ...real, productListingId: null })).toBe(false);
    expect(review.confirmPin(real.id, false)).toBe(false);
    expect(review.confirmPin(real.id, true)).toBe(true);
    expect(review.activePin(false)).toBeNull();
    expect(review.activePin(true)?.id).toBe(real.id);
    review.clearPin();
    expect(review.activePin(true)).toBeNull();
    expect(new CommerceApproval({ ...catalog }).review('2026-12-19', 0)).toBe(false);
    expect(new CommerceApproval({ ...catalog, priceStatus: 'owner_confirmed', priceEffectiveDate: '2026-02-30' }).canReview('2026-12-19')).toBe(false);
  });

  it('suppresses the old crop after a price changes and rejects external images', () => {
    expect(usableProductImage(avocado)).toBe(avocado.image);
    expect(usableProductImage({ ...avocado, priceIDR: avocado.priceIDR + 1000 })).toBeNull();
    expect(usableProductImage({ ...avocado, image: 'https://example.com/a.jpg', imageKind: 'owner_verified_photo' })).toBeNull();
    expect(usableProductImage({ ...avocado, priceIDR: avocado.priceIDR + 1000, imageKind: 'owner_verified_photo' })).toBe(avocado.image);
  });
});

describe('M5 report rehearsal with an accelerated one-hour clock', () => {
  it('rolls up synthetic activity, persists aggregates after opt-in and exports without identities', () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); } };
    const archive = new ReportArchive(storage);
    const baskets = new DraftBaskets(catalog);
    const log = new ReportingLog('session-rehearsal');
    expect(archive.enabled).toBe(false);
    for (let now = 0; now < 3_600_000; now += 30_000) {
      const draft = baskets.apply(`private-${now}`, 'tambah mini avocado 2', now);
      log.cartDraft(draft.items.map((item) => item.product.id), now);
      log.productExposed([avocado.id], 6000, now);
      if (now % 60_000 === 0) log.ctaDisplayed('display only', now);
    }
    const current = log.aggregate();
    expect(current.byName).toEqual({ cart_draft: 120, product_exposed: 120, cta_displayed: 60 });
    expect(current.exposuresBySku[avocado.id]).toBe(120);
    expect(archive.save(current)).toBe(true);
    expect(archive.save(current)).toBe(true);
    const reopened = new ReportArchive(storage);
    const sessions = reopened.sessions(new ReportingLog('session-next').aggregate());
    expect(sessions).toHaveLength(2);
    expect(reportFile(sessions, 'json')).not.toMatch(/private-|"clicks"|"GMV"|"orders"/i);
    expect(reportFile(sessions, 'csv')).toContain('session-rehearsal,sku_exposure,mini-avocado,120');
    expect(reopened.clear()).toBe(true);
    expect(archive.enabled).toBe(false);
  });
});
