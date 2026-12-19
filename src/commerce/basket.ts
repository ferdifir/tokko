import type { Catalog, Product } from '../config/types';
import { normalizeWhitespace } from '../security/sanitize';

export const BASKET_TTL_MS = 5 * 60_000;
const MAX_BOXES = 10;
const MAX_BASKETS = 300;

export interface BasketView {
  items: { product: Product; quantity: number }[];
  subtotal: number;
  expiresAt: number | null;
  message: string;
}

interface Draft {
  items: Map<string, number>;
  expiresAt: number;
}

// Match the whole name/SKU, with an optional pack qualifier. Search ranking
// is suitable for recommendations, but must never guess a basket mutation.
function key(value: string): string {
  return normalizeWhitespace(value).toLowerCase().replace(/\b(?:coklat|brownis|reguler)\b/g,
    (word) => ({ coklat: 'cokelat', brownis: 'brownies', reguler: 'regular' })[word]!)
    .replace(/-/g, ' ').replace(/\bpack\b/g, '').replace(/\s+/g, ' ').trim();
}

function productsMatching(products: Product[], query: string): Product[] {
  const name = key(query);
  return products.filter((product) => [product.id, product.name, `${product.pack} ${product.name}`,
    `${product.name} ${product.pack}`, `${product.category} ${product.name}`, `${product.name} ${product.category}`]
    .some((variant) => key(variant) === name));
}

export class DraftBaskets {
  private readonly drafts = new Map<string, Draft>();

  constructor(private readonly catalog: Catalog) {}

  prune(now: number): void {
    for (const [alias, draft] of this.drafts) {
      if (draft.expiresAt <= now) this.drafts.delete(alias);
    }
  }

  clear(): void {
    this.drafts.clear();
  }

  apply(alias: string, query: string, now: number): BasketView {
    this.prune(now);
    const previous = this.drafts.get(alias);
    const draft = previous ?? { items: new Map<string, number>(), expiresAt: now };
    const view = (message: string): BasketView => {
      const items = this.catalog.products.flatMap((product) => {
        const quantity = draft.items.get(product.id);
        return quantity ? [{ product, quantity }] : [];
      });
      return {
        items,
        subtotal: items.reduce((sum, item) => sum + item.quantity * item.product.priceIDR, 0),
        expiresAt: items.length ? draft.expiresAt : null,
        message,
      };
    };
    const save = (message: string): BasketView => {
      this.drafts.delete(alias);
      if (draft.items.size) {
        draft.expiresAt = now + BASKET_TTL_MS;
        if (this.drafts.size === MAX_BASKETS) {
          const oldest = this.drafts.keys().next().value;
          if (oldest !== undefined) this.drafts.delete(oldest);
        }
        this.drafts.set(alias, draft);
      }
      return view(message);
    };

    const command = normalizeWhitespace(query).toLowerCase().replace(/[?.!]+$/, '');
    if (command === 'keranjang') return save(previous ? 'Ringkasan keranjang simulasi.' : 'Keranjang simulasi kosong.');
    if (command === 'reset keranjang') {
      draft.items.clear();
      return save('Keranjang simulasi dikosongkan.');
    }
    const match = /^(tambah|hapus)(?:\s+(.+))?$/.exec(command);
    if (!match?.[2]) return view('Sebutkan produk dan kemasan. Contoh: tambah mini avocado 2.');
    const [, action, input] = match;
    const explicit = /^(.*?)\s+(\d+)\s*(?:kotak|box|pcs)?$/.exec(input!);
    const name = explicit?.[1] ?? input!;
    const quantity = explicit ? Number(explicit[2]) : 1;
    if (quantity < 1 || quantity > MAX_BOXES || /\d/.test(name)) return view('Gunakan jumlah bulat antara 1 dan 10 kotak.');
    const options = productsMatching(this.catalog.products, name);
    if (options.length > 1) return view('Pilih kemasan yang tepat: ' + options.map((p) => `${p.name} ${p.pack}`).join(' / ') + '.');
    const product = options[0];
    if (!product || (action === 'tambah' && product.available === false)) return view('Produk atau kemasan itu tidak tersedia di pilihan katalog.');
    const current = draft.items.get(product.id) ?? 0;
    if (action === 'hapus') {
      if (!current) return view('Produk itu belum ada di keranjang simulasi.');
      if (!explicit || quantity >= current) draft.items.delete(product.id);
      else draft.items.set(product.id, current - quantity);
      return save('Keranjang simulasi diperbarui.');
    }
    const total = [...draft.items.values()].reduce((sum, count) => sum + count, 0);
    if (total + quantity > MAX_BOXES) return view('Keranjang simulasi maksimal 10 kotak.');
    draft.items.set(product.id, current + quantity);
    return save('Produk ditambahkan ke keranjang simulasi.');
  }
}
