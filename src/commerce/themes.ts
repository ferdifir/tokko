import type { Catalog, Product, ResolvedOffer } from '../config/types';
import { CommerceResolver } from './resolver';

/**
 * Build themes (docs/06). Each theme composes a deterministic prompt/combo from
 * the catalog only; nothing about benefits, popularity or stock is invented.
 * Themes are used for autonomous promo beats and by the operator ("mau pilih sendiri?").
 */
export type BuildThemeId =
  | 'budget_mini'
  | 'regular_gift'
  | 'bakpia_variety'
  | 'compare_pack'
  | 'occasion'
  | 'pair_complement'
  | 'choose_yourself';

export interface BuildTheme {
  id: BuildThemeId;
  title: string;
  /** Theme-specific query text understood by the local resolver/intent parser. */
  query: string;
  /** deterministic product filter for offering */
  filter?: (p: Product) => boolean;
  /** max number of items to show in the offer card */
  maxItems: number;
}

export const BUILD_THEMES: BuildTheme[] = [
  { id: 'budget_mini', title: 'Mini Pack hemat', query: 'budget 40 ribu mini', filter: (p) => p.category === 'mini', maxItems: 2 },
  { id: 'regular_gift', title: 'Regular Pack buat oleh-oleh', query: 'rekomendasi regular buat keluarga', filter: (p) => p.category === 'regular', maxItems: 2 },
  { id: 'bakpia_variety', title: 'Bakpia Bakar pilihan', query: 'bakpia bakar', filter: (p) => p.category === 'bakpia', maxItems: 2 },
  { id: 'compare_pack', title: 'Mini vs Regular', query: 'banding mini dan regular', maxItems: 2 },
  { id: 'occasion', title: 'Oleh-oleh khas Malang', query: 'rekomendasi oleh-oleh buat teman', maxItems: 1 },
  { id: 'pair_complement', title: 'Dua varian sekaligus', query: 'budget 65 ribu 2 box', maxItems: 2 },
  { id: 'choose_yourself', title: 'Mau pilih sendiri?', query: 'boleh sebut nama produk', maxItems: 1 },
];

export interface ThemeResult {
  theme: BuildTheme;
  offer: ResolvedOffer | null;
  speech: string;
  notes: string[];
}

/**
 * Choose the theme that surfaces the highest-debt SKUs (oldest / least exposed),
 * with a seeded rotation tiebreak so autonomous beats don't repeat identical
 * themes back to back.
 */
export function pickThemeForDebt(
  catalog: Catalog,
  debtOrder: string[],
  lastTheme: BuildThemeId | null,
  rand: () => number,
): BuildTheme {
  const topSku = debtOrder[0];
  const top = topSku ? catalog.products.find((p) => p.id === topSku) : undefined;
  // choose_yourself is a prompt-only theme (no product): it must never pre-empt
  // a forced product beat, otherwise the 60–90s product requirement is missed.
  let candidates = BUILD_THEMES.filter((t) => t.id !== 'choose_yourself');
  if (top) {
    const matching = candidates.filter((t) => (
      t.id === 'compare_pack' ? true : !t.filter || t.filter(top)
    ));
    if (matching.length) candidates = matching;
  }
  if (lastTheme) {
    const without = candidates.filter((t) => t.id !== lastTheme);
    if (without.length) candidates = without;
  }
  return candidates[Math.floor(rand() * candidates.length)] ?? BUILD_THEMES[0]!;
}

/** Compose a theme result: single product or a resolved pair, all prices from catalog. */
export function composeTheme(
  theme: BuildTheme,
  resolver: CommerceResolver,
  debtOrder: string[],
  catalog: Catalog,
  /** SKUs already surfaced (exposure count > 0): rotated to the back of the pool. */
  shownSkuIds: ReadonlySet<string> = new Set<string>(),
): ThemeResult {
  const ranked = debtOrder
    .map((id) => catalog.products.find((p) => p.id === id))
    .filter((p): p is Product => !!p && p.available !== false);
  // Rotation for coverage (docs/06 "all SKU eventually covered, target rolling
  // 60min"): within the theme's filtered pool, never-shown SKUs come first in
  // debt order, then the shown ones. A theme that always took its first two
  // would pin the same SKUs forever (e.g. budget_mini keeps the two cheapest),
  // so rotate by rotating the pool instead: pick the first not-yet-shown item
  // for each slot, falling back to the debt order when everything is shown.
  const filtered = theme.filter ? ranked.filter(theme.filter) : ranked;
  const fresh = filtered.filter((p) => !shownSkuIds.has(p.id));
  const pool = fresh.length ? fresh : filtered;
  const picks = pool.slice(0, Math.min(theme.maxItems, 4));
  if (theme.id === 'choose_yourself') {
    return {
      theme,
      offer: null,
      speech: 'Mau pilih sendiri, Kak? Sebut nama produk atau budget-nya, nanti saya bantu carikan dari katalog.',
      notes: ['clarify'],
    };
  }
  if (!picks.length) {
    return { theme, offer: null, speech: 'Belum ada pilihan yang cocok di katalog untuk tema ini.', notes: ['no_theme_items'] };
  }
  if (theme.id === 'compare_pack') {
    const answer = resolver.resolve({ query: 'banding mini dan regular', kind: 'compare' });
    if (answer.offers[0]) return { theme, offer: answer.offers[0], speech: answer.speech, notes: answer.notes };
  }
  if (theme.id === 'pair_complement' || picks.length > 1) {
    const items = picks.slice(0, theme.maxItems).map((p) => ({ skuId: p.id, quantity: 1, priceIDR: p.priceIDR }));
    const total = items.reduce((s, i) => s + i.priceIDR, 0);
    const label = picks.slice(0, theme.maxItems).map((p) => `${p.name} (${p.pack})`).join(' + ');
    const offer: ResolvedOffer = {
      id: `offer-theme-${theme.id}-${items.map((i) => i.skuId).join('+')}`,
      items,
      totalIDR: total,
      priceStatus: resolver.currentCatalog.priceStatus,
      style: 'compare',
      label,
    };
    const speech = items.length > 1
      ? `Boleh banget! Contohnya ${label}. Total referensi ada di kartu harga.`
      : `Boleh banget! Contohnya ${label}. Harga referensinya ada di kartu produk.`;
    return { theme, offer, speech, notes: [] };
  }
  const only = picks[0]!;
  const offer: ResolvedOffer = {
    id: `offer-theme-${theme.id}-${only.id}`,
    items: [{ skuId: only.id, quantity: 1, priceIDR: only.priceIDR }],
    totalIDR: only.priceIDR,
    priceStatus: resolver.currentCatalog.priceStatus,
    style: 'recommendation',
    label: only.name,
  };
  return {
    theme,
    offer,
    speech: `Contohnya ${only.name}, ${only.pack}. Harga referensinya ada di kartu produk.`,
    notes: [],
  };
}

export function themeById(id: BuildThemeId): BuildTheme {
  return BUILD_THEMES.find((t) => t.id === id) ?? BUILD_THEMES[0]!;
}

export function themeQuery(id: BuildThemeId): string {
  return themeById(id).query;
}
