import type { Catalog, Product } from '../config/types';

const PENDING = 'source_reference_pending_owner_confirmation';

export function usableProductImage(product: Product): string | null {
  if (!/^assets\/products\/[a-z0-9][a-z0-9._-]*\.(?:webp|png|jpg|jpeg)$/i.test(product.image)) return null;
  if (product.imageKind === 'owner_verified_photo') return product.image;
  return product.imageKind === 'source_pricelist_crop_with_price' && product.priceIDR === product.sourcePriceIDR
    ? product.image : null;
}

export class CommerceApproval {
  readonly ownerPriceDate: string | null;
  reviewedAt: number | null = null;
  private pinned: Product | null = null;

  constructor(private readonly catalog: Catalog) {
    this.ownerPriceDate = catalog.priceStatus === 'owner_confirmed' ? catalog.priceEffectiveDate : null;
    catalog.priceStatus = PENDING;
  }

  canReview(today: string): boolean {
    const date = this.ownerPriceDate;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return false;
    const timestamp = Date.parse(date);
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
  }

  review(today: string, now: number): boolean {
    if (!this.canReview(today)) return false;
    this.catalog.priceStatus = 'owner_confirmed';
    this.reviewedAt = now;
    return true;
  }

  eligible(product: Product): boolean {
    return this.reviewedAt !== null && product.available === true
      && !!product.productListingId && /^\d{5,32}$/.test(product.productListingId);
  }

  confirmPin(sku: string, live: boolean): boolean {
    this.clearPin();
    const product = this.catalog.products.find((entry) => entry.id === sku);
    if (!live || !product || !this.eligible(product)) return false;
    this.pinned = product;
    return true;
  }

  activePin(live: boolean): Product | null {
    return live && this.pinned && this.eligible(this.pinned) ? this.pinned : null;
  }

  clearPin(): void {
    this.pinned = null;
  }
}
