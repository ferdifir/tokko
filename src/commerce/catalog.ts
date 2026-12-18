import type { Catalog, Product, ResolvedOffer, StoreConfig, StoreInfoTopic } from '../config/types';

export interface ProductQuery {
  text?: string;
  skuIds?: string[];
  budgetIDR?: number;
}

export class CatalogService {
  private readonly byId = new Map<string, Product>();

  constructor(readonly catalog: Catalog) {
    for (const p of catalog.products) this.byId.set(p.id, p);
  }

  get products(): Product[] {
    return this.catalog.products;
  }

  getProduct(sku: string): Product | null {
    return this.byId.get(sku) ?? null;
  }

  /** Deterministic local product selection (V2 pickProduct semantics + catalog source). */
  pickProduct(query = '', lastIndex = -1): { product: Product | null; nextIndex: number } {
    const q = query.toLowerCase();
    let arr = this.catalog.products;
    const budgetM = q.match(/(\d+(?:[.,]\d+)?)\s*(ribu|rb|k)\b/i);
    const plain = q.match(/(?:rp|budget)\s*(\d{4,})/i);
    const budget = budgetM
      ? Number(budgetM[1].replace(',', '.')) * 1000
      : plain
        ? Number(plain[1])
        : Infinity;
    if (q.includes('mini')) arr = arr.filter((p) => p.category === 'mini');
    if (q.includes('regular')) arr = arr.filter((p) => p.category === 'regular');
    if (q.includes('bakpia')) arr = arr.filter((p) => p.category === 'bakpia');
    const names = arr.filter((p) => q.includes(p.name.toLowerCase()));
    if (names.length) arr = names;
    arr = arr.filter((p) => p.priceIDR <= budget && p.available !== false);
    if (!arr.length) return { product: null, nextIndex: lastIndex };
    if (q) return { product: [...arr].sort((a, b) => b.priceIDR - a.priceIDR)[0] ?? null, nextIndex: lastIndex };
    const nextIndex = (lastIndex + 7) % this.catalog.products.length;
    return { product: this.catalog.products[nextIndex] ?? null, nextIndex };
  }

  resolveSkuOffer(skuIds: string[], _style: 'detail' | 'compare' | 'bundle'): ResolvedOffer | null {
    const items = [];
    for (const skuId of skuIds) {
      const p = this.getProduct(skuId);
      if (!p || p.available === false) return null;
      items.push({ skuId, quantity: 1, priceIDR: p.priceIDR });
    }
    if (!items.length) return null;
    return {
      id: `offer-${skuIds.join('+')}`,
      items,
      totalIDR: items.reduce((sum, i) => sum + i.priceIDR * i.quantity, 0),
      priceStatus: this.catalog.priceStatus,
    };
  }

  priceLabel(product: Product): string {
    return `${product.name} — harga referensi Rp${Math.round(product.priceIDR / 1000)} ribu rupiah`;
  }
}

export interface StoreInfoAnswer {
  topic: StoreInfoTopic;
  headline: string;
  lines: string[];
  tts: string;
}

export function resolveStoreInfo(storeInfo: StoreConfig['storeInfo'], topic: StoreInfoTopic): StoreInfoAnswer {
  const addr = storeInfo.address;
  const hours = storeInfo.hoursDisplay;
  const contact = storeInfo.contact;
  const headline =
    topic === 'address' ? 'Alamat Toko'
      : topic === 'hours' ? 'Jam Buka'
        : topic === 'contact' ? 'Kontak'
          : 'Informasi Toko';
  const lines =
    topic === 'address' ? [addr]
      : topic === 'hours' ? [hours]
        : topic === 'contact' ? [contact]
          : [addr, hours, `Kontak: ${contact}`];
  const tts =
    topic === 'address' ? `Toko kami di ${addr}`
      : topic === 'hours' ? `Kami ${hours}`
        : topic === 'contact' ? `Nomor kontak toko ${contact}`
          : `Toko kami di ${addr} ${hours}. Nomor kontak ${contact}`;
  return { topic, headline, lines, tts };
}
