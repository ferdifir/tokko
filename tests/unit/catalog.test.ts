import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { Catalog, StoreConfig } from '../../src/config/types';
import { CatalogService, resolveStoreInfo } from '../../src/commerce/catalog';
import { classifyIntent, containsForbiddenClaim, hasPriceNotation, sanitizeComment, sanitizeUsername } from '../../src/security/sanitize';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const catalog = read<Catalog>('data/catalog.json');
const store = read<StoreConfig>('data/store.json');

describe('Catalog and store info resolver', () => {
  const svc = new CatalogService(catalog);

  it('has 35 unique SKUs with expected category counts and ranges', () => {
    expect(catalog.products).toHaveLength(35);
    expect(new Set(catalog.products.map((p) => p.id)).size).toBe(35);
    const count = (c: string) => catalog.products.filter((p) => p.category === c).length;
    expect([count('mini'), count('regular'), count('bakpia')]).toEqual([12, 15, 8]);
    expect(svc.getProduct('regular-brownies-keju')?.priceIDR).toBe(42000);
    expect(svc.getProduct('mini-brownies-keju')?.priceIDR).toBe(22000);
    expect(svc.getProduct('mini-avocado')?.priceIDR).toBe(19000);
  });

  it('resolves golden bundles and local queries deterministically', () => {
    const bundle = svc.resolveSkuOffer(['bakpia-kacang-hijau', 'regular-avocado', 'bakpia-keju'], 'bundle');
    expect(bundle?.totalIDR).toBe(94000);
    const bundle2 = svc.resolveSkuOffer(['regular-original-brownies', 'mini-brownies-keju'], 'bundle');
    expect(bundle2?.totalIDR).toBe(61000);
    expect(svc.resolveSkuOffer(['fake-sku'], 'detail')).toBeNull();
    expect(svc.pickProduct('brownies keju').product?.id).toBe('regular-brownies-keju');
    expect(svc.pickProduct('brownies keju').product?.priceIDR).toBe(42000);
    expect(svc.pickProduct('budget 50 ribu brownies keju').product?.priceIDR).toBeLessThanOrEqual(50000);
    expect(svc.pickProduct('budget 10 ribu').product).toBeNull();
    expect(svc.pickProduct('mini avocado').product?.id).toBe('mini-avocado');
  });

  it('returns exact owner storeInfo for all topics', () => {
    const all = resolveStoreInfo(store.storeInfo, 'all');
    expect(store.storeInfo.address).toBe('Jalan Raya Gending, 50 M Barat Pabrik Sasa, pas depan Puskesmas Gending, selatan jalan.');
    expect(store.storeInfo.hoursDisplay).toBe('Buka Setiap Hari 08.00–20.30 WIB');
    expect(store.storeInfo.contact).toBe('082379790836');
    expect(all.lines.join(' ')).toContain(store.storeInfo.address);
    expect(all.lines.join(' ')).toContain(store.storeInfo.hoursDisplay);
    expect(all.lines.join(' ')).toContain(store.storeInfo.contact);
    expect(resolveStoreInfo(store.storeInfo, 'hours').lines).toEqual([store.storeInfo.hoursDisplay]);
    expect(resolveStoreInfo(store.storeInfo, 'contact').lines).toEqual([store.storeInfo.contact]);
    expect(resolveStoreInfo(store.storeInfo, 'address').lines).toEqual([store.storeInfo.address]);
  });
});

describe('Security sanitizers and intent classifier', () => {
  it('normalizes and truncates untrusted text', () => {
    expect(sanitizeComment('  .. halo\u0000  dunia  ')).toBe('.. halo dunia');
    expect(sanitizeComment('a'.repeat(500)).length).toBe(240);
    expect(sanitizeUsername('@'+'x'.repeat(100)).length).toBe(24);
  });

  it('classifies store info, budget and other intents', () => {
    expect(classifyIntent('.. alamat toko dan jam buka?').kind).toBe('store_info');
    expect(classifyIntent('.. alamat toko dan jam buka?').topic).toBe('address');
    expect(classifyIntent('.. nomor admin').topic).toBe('contact');
    expect(classifyIntent('.. budget 100 ribu buat 3 box')).toMatchObject({ kind: 'budget_bundle', budgetIDR: 100000 });
    expect(classifyIntent('.. banding mini dan regular').kind).toBe('compare');
    expect(classifyIntent('.. halo').kind).toBe('greeting');
  });

  it('guards forbidden commercial claims and AI price text', () => {
    expect(containsForbiddenClaim('Sudah terjual 500 hari ini.')).toBe(true);
    expect(containsForbiddenClaim('Stok tersisa 3 box')).toBe(true);
    expect(containsForbiddenClaim('Kita kenalkan varian yang belum banyak ditampilkan.')).toBe(false);
    expect(hasPriceNotation('Harganya Rp 42.000')).toBe(true);
    expect(hasPriceNotation('sekitar 42 ribu')).toBe(true);
    expect(hasPriceNotation('harga referensi ada di kartu produk')).toBe(false);
  });
});
