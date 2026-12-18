import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { Catalog, CharactersConfig, StoreConfig } from '../../src/config/types';
import { CommerceResolver, detectUnknownFactQuestion, extractSignals, matchProductsByName } from '../../src/commerce/resolver';
import { classifyIntent, containsForbiddenClaim, hasPriceNotation } from '../../src/security/sanitize';
import { CatalogService } from '../../src/commerce/catalog';
import { LocalPlanner } from '../../src/director/localPlanner';
import { createInitialState } from '../../src/core/reducer';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const store = read<StoreConfig>('data/store.json');
const catalog = read<Catalog>('data/catalog.json');
const characters = read<CharactersConfig>('data/characters.json');
const resolver = new CommerceResolver({ catalog, store });

const productOf = (id: string) => catalog.products.find((p) => p.id === id)!;

function intentKindOf(raw: string): Parameters<CommerceResolver['resolve']>[0] {
  const c = classifyIntent(raw);
  return { query: raw, kind: c.kind, budgetIDR: c.budgetIDR };
}

describe('Commerce resolver golden (docs/06)', () => {
  it('maps all 35 SKUs and keeps price integers from the catalog snapshot', () => {
    expect(catalog.products).toHaveLength(35);
    for (const p of catalog.products) {
      expect(Number.isInteger(p.priceIDR)).toBe(true);
      const offer = resolver.resolve({ query: p.id, kind: 'product_detail' }).offers[0];
      if (offer) expect(offer.items.every((i) => Number.isInteger(i.priceIDR) && i.priceIDR === productOf(i.skuId).priceIDR)).toBe(true);
    }
  });

  it('resolves exact product names and aliases (coklat/cokelat, ting ting)', () => {
    const sig = extractSignals('coklat');
    expect(sig.tokens).toContain('cokelat');
    const mini = resolver.resolve({ query: 'mini brownies keju', kind: 'product_detail' });
    expect(mini.offers[0]?.items[0]?.skuId).toBe('mini-brownies-keju');
    expect(matchProductsByName(catalog, 'ting ting kacang')[0]?.products.map((p) => p.id)).toEqual(['mini-ting-ting-kacang']);
    const regTingTing = matchProductsByName(catalog, 'ting ting kacang regular');
    expect(regTingTing[0]?.products.map((p) => p.id)).toEqual(['regular-ting-ting-kacang']);
  });

  it('shows both packs when a flavour is ambiguous across Mini and Regular', () => {
    const a = resolver.resolve({ query: 'brownies keju', kind: 'product_detail' });
    expect(a.notes).toContain('ambiguous_pack');
    expect(a.offers[0]!.items.map((i) => i.skuId).sort()).toEqual(['mini-brownies-keju', 'regular-brownies-keju']);
    expect(a.speech).toMatch(/Mini atau Regular/);
  });

  it('budget Rp100.000 3 box variety: 3 distinct boxes within budget, remainder exact', () => {
    const a = resolver.resolve({ query: 'budget 100 ribu 3 box variety', kind: 'budget_bundle' });
    const offer = a.offers[0]!;
    expect(offer.items.reduce((s, i) => s + i.quantity, 0)).toBe(3);
    expect(new Set(offer.items.map((i) => i.skuId)).size).toBe(3);
    expect(offer.totalIDR).toBeLessThanOrEqual(100000);
    expect(offer.remainderIDR).toBe(100000 - offer.totalIDR);
    expect(a.offers.length).toBeGreaterThanOrEqual(1);
    expect(a.offers.length).toBeLessThanOrEqual(3);
  });

  it('budget Rp65.000 "2 box": exactly 2 boxes, under budget', () => {
    const a = resolver.resolve({ query: 'Rp65.000 family 2 box', kind: 'budget_bundle' });
    const offer = a.offers[0]!;
    expect(offer.items.reduce((s, i) => s + i.quantity, 0)).toBe(2);
    expect(offer.totalIDR).toBeLessThanOrEqual(65000);
    expect(offer.remainderIDR).toBe(65000 - offer.totalIDR);
    expect(a.speech).toMatch(/2 kotak/);
  });

  it('Rp50.000 prefer brownies keju: offers brownies keju (regular 42k or 2 mini 44k) without portion claims', () => {
    const a = resolver.resolve({ query: 'Rp50.000 prefer brownies keju', kind: 'budget_bundle' });
    expect(a.offers.length).toBeGreaterThanOrEqual(1);
    for (const o of a.offers) {
      expect(o.totalIDR).toBeLessThanOrEqual(50000);
      expect(o.items.every((i) => i.skuId.includes('brownies-keju'))).toBe(true);
    }
    const hasRegular = a.offers.some((o) => o.items.length === 1 && o.items[0]!.skuId === 'regular-brownies-keju');
    const hasTwoMini = a.offers.some((o) => o.items.length === 1 && o.items[0]!.skuId === 'mini-brownies-keju' && o.items[0]!.quantity === 2);
    expect(hasRegular || hasTwoMini).toBe(true);
    expect(a.speech).not.toMatch(/porsi|orang/i);
  });

  it('Rp10.000: no product within budget, no fake discount', () => {
    const a = resolver.resolve({ query: 'budget 10 ribu', kind: 'budget_bundle' });
    expect(a.offers).toEqual([]);
    expect(a.notes).toContain('budget_too_low');
    expect(a.speech).toContain('belum ada produk');
    expect(containsForbiddenClaim(a.speech)).toBe(false);
    expect(a.speech.toLowerCase()).not.toContain('diskon');
  });

  it('"untuk 3 orang" asks clarification and never claims boxes = serving size', () => {
    const a = resolver.resolve({ query: 'budget 50 ribu buat 3 orang', kind: 'budget_bundle' });
    expect(a.notes).toContain('quantity_clarify');
    // clarification is spoken first (main line) + the caveat follows in extraLines
    expect(a.speech).toMatch(/berapa kotak\?/);
    expect([a.speech, ...(a.extraLines ?? [])].join(' ')).toMatch(/belum bisa memastikan|bukan takaran porsi/i);
    expect(a.speech).not.toMatch(/untuk 3 orang cukup/i);
    for (const o of a.offers) expect(o.totalIDR).toBeLessThanOrEqual(50000);
  });

  it('"Alergi kacang" and "Tahan berapa hari?" answer honestly with no invented facts', () => {
    expect(detectUnknownFactQuestion('alergi kacang, mana aman?')).toBe('allergen');
    expect(detectUnknownFactQuestion('tahan berapa hari?')).toBe('shelf_life');
    const allergen = resolver.resolve({ query: 'Alergi kacang, mana aman?', kind: 'recommendation' });
    expect(allergen.offers).toEqual([]);
    expect(allergen.notes).toContain('allergen_unknown');
    expect(allergen.speech).toMatch(/belum tersedia|tidak bisa memastikan/);
    expect(allergen.speech).not.toMatch(/aman untuk|bebas kacang|tanpa kacang/i);
    const shelf = resolver.resolve({ query: 'Tahan berapa hari?', kind: 'product_detail' });
    expect(shelf.offers).toEqual([]);
    expect(shelf.notes).toContain('shelf_life_unknown');
    expect(shelf.speech).toMatch(/umur simpan belum ada/);
    expect(containsForbiddenClaim(allergen.speech)).toBe(false);
    expect(containsForbiddenClaim(shelf.speech)).toBe(false);
  });

  it('stock questions say "cek ketersediaan saat memesan" and never "ready stock"', () => {
    const a = resolver.resolve({ query: 'stok brownies keju masih ada?', kind: 'product_detail' });
    expect(a.notes).toContain('stock_unknown');
    expect(a.speech).toContain('cek ketersediaan saat memesan');
    expect(a.speech.toLowerCase()).not.toMatch(/ready stock|stok tersedia|stok ada/i);
  });

  it('compare same flavour across packs returns both SKUs with verified prices', () => {
    const a = resolver.resolve({ query: 'banding brownies keju mini dan regular', kind: 'compare' });
    const offer = a.offers[0]!;
    expect(offer.items.map((i) => i.skuId).sort()).toEqual(['mini-brownies-keju', 'regular-brownies-keju']);
    expect(offer.items.every((i) => i.priceIDR === productOf(i.skuId).priceIDR)).toBe(true);
    expect(offer.totalIDR).toBe(offer.items.reduce((s, i) => s + i.priceIDR * i.quantity, 0));
  });

  it('unknown SKU lists alternatives instead of inventing one', () => {
    const a = resolver.resolve({ query: 'ada pisang goreng?', kind: 'product_detail' });
    expect(a.notes).toContain('unknown_sku');
    expect(a.speech).toContain('Belum menemukan produk');
    for (const o of a.offers) {
      for (const it of o.items) expect(catalog.products.some((p) => p.id === it.skuId)).toBe(true);
    }
  });

  it('speech from a budget answer never contains price notation when a card is shown', () => {
    for (const q of ['budget 100 ribu 3 box variety', 'Rp65.000 family 2 box', 'Rp50.000 prefer brownies keju', 'budget 50 ribu buat 3 orang']) {
      const a = resolver.resolve({ query: q, kind: 'budget_bundle' });
      if (a.offers.length) expect(hasPriceNotation(a.speech)).toBe(false);
    }
  });

  it('promo button with ambiguous flavour picks one hero card (Regular) while speech names both packs', () => {
    const planner = new LocalPlanner({ store, catalog, characters, catalogService: new CatalogService(catalog) });
    const state = createInitialState(store, characters, catalog, 'promo-seed', 'low');
    const plan = planner.buildPromo(state, planner.nextRequestId(), 'brownies keju');
    const offer = plan.steps.find((st) => st.action === 'offer');
    expect(offer && 'skuIds' in offer ? offer.skuIds : []).toEqual(['regular-brownies-keju']);
    const speech = plan.steps.filter((st) => st.action === 'speak').map((st) => ('text' in st ? st.text : '')).join(' ');
    expect(speech).toMatch(/Mini Pack dan Regular Pack/);
  });

  it('classifyIntent routes the golden queries to the right kinds', () => {
    expect(intentKindOf('budget 100 ribu 3 box variety')).toMatchObject({ kind: 'budget_bundle', budgetIDR: 100000 });
    expect(intentKindOf('Rp50.000 prefer brownies keju')).toMatchObject({ kind: 'budget_bundle', budgetIDR: 50000 });
    expect(intentKindOf('banding mini dan regular').kind).toBe('compare');
    expect(intentKindOf('brownies keju').kind).toBe('product_detail');
  });

  it('respects availability: unavailable SKU is never offered', () => {
    const restricted: Catalog = {
      ...catalog,
      products: catalog.products.map((p) => (p.id === 'regular-brownies-keju' ? { ...p, available: false } : p)),
    };
    const r = new CommerceResolver({ catalog: restricted, store });
    const a = r.resolve({ query: 'Rp50.000 prefer brownies keju', kind: 'budget_bundle' });
    for (const o of a.offers) for (const it of o.items) expect(it.skuId).not.toBe('regular-brownies-keju');
    const d = r.resolve({ query: 'regular brownies keju', kind: 'product_detail' });
    for (const o of d.offers) for (const it of o.items) expect(it.skuId).not.toBe('regular-brownies-keju');
  });
});
