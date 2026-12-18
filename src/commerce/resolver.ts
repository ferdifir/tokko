import type {
  Catalog, Product, ResolvedOffer, ResolvedOfferItem, SanitizedIntent, StoreConfig,
} from '../config/types';
import { normalizeWhitespace } from '../security/sanitize';

/**
 * Deterministic local commerce resolver (docs/06).
 * All prices come from data/catalog.json; nothing is invented. Unknown facts
 * (allergens, shelf life, ingredients, stock) are reported as unknown.
 */

const STOPWORDS = new Set([
  'mau', 'ingin', 'pengen', 'pengin', 'cari', 'nyari', 'beli', 'pesan', 'buat', 'untuk', 'yang', 'dan',
  'atau', 'dong', 'kak', 'kakak', 'min', 'mbak', 'mas', 'tolong', 'bisa', 'ada', 'apa', 'saja', 'aja',
  'nya', 'di', 'dari', 'ke', 'sama', 'dengan', 'rp', 'ribu', 'rb', 'k', 'budget', 'anggaran', 'bujet',
  'harga', 'harganya', 'berapa', 'sih', 'ya', 'eh', 'itu', 'ini', 'toko', 'oleh', 'oleh2', 'khas',
  'bandingkan', 'banding', 'compare', 'beda', 'perbedaan', 'pilih', 'rekomendasi', 'saran', 'paket',
  'box', 'dus', 'bungkus', 'pcs', 'orang', 'keluarga', 'teman', 'pacar', 'variety', 'macam', 'campur',
  'pak', 'rank', 'isi', 'paling', 'murah', 'mahal', 'terbaik', 'enak', 'gimana', 'bagaimana', 'coba',
  'lihat', 'tampilkan', 'sebutkan', 'jelaskan', 'info', 'informasi', 'produk', 'produknya', 'ini', 'itu',
  'mini', 'regular', 'pack', 'bakpia', 'bakar', 'brownies', 'brownis', 'kue', 'kering', 'lembut',
]);

const SYNONYMS: Array<[RegExp, string]> = [
  [/\bbrownis\b/g, 'brownies'],
  [/\bcoklat\b/g, 'cokelat'],
  [/\bting\s*ting\b/g, 'ting ting'],
  [/\bkacang\s*hijau\b/g, 'kacang hijau'],
];

/** Category words that also appear as product names ("Mini Pack", "Bakpia Bakar") are filtered by category. */
function normalizedQuery(text: string): string {
  let q = normalizeWhitespace(text).toLowerCase();
  q = q.replace(/^\.\.\s*/, '');
  for (const [re, rep] of SYNONYMS) q = q.replace(re, rep);
  return q;
}

export interface QuerySignals {
  category?: 'mini' | 'regular' | 'bakpia';
  /** `regular` mentioned via "regular", `mini` via "mini"; both -> undefined. */
  packWord?: 'mini' | 'regular';
  tokens: string[];
  budgetIDR?: number;
  /** Explicit box count asked by the viewer ("3 box", "2 kotak"). */
  quantity?: number;
  /** Serving hint ("untuk 3 orang"): clarification, NEVER an implicit box count. */
  peopleHint?: number;
  variety: boolean;
  compare: boolean;
  recommendation: boolean;
}

function parseQuantity(q: string): number | undefined {
  const box = q.match(/\b(\d{1,2})\s*(box|kotak|dus|bungkus|pcs|buah)\b/i);
  if (box) {
    const n = Number(box[1]);
    return Number.isInteger(n) && n >= 1 && n <= 10 ? n : undefined;
  }
  return undefined;
}

/** "buat 3 orang" / "untuk 3 orang" — a serving hint, NOT an explicit box count. */
function parsePeopleHint(q: string): number | undefined {
  const m = q.match(/\b(?:untuk|buat|bwt|utk)\s*(\d{1,2})\s*orang\b/i);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : undefined;
}

function parseBudget(raw: string): number | undefined {
  const q = normalizedQuery(raw);
  const dotThousands = q.match(/\brp\.?\s*(\d{1,3}(?:\.\d{3})+)(?!\d|\s*(?:ribu|rb|k)\b)/i);
  if (dotThousands) {
    const n = Number(dotThousands[1]!.replace(/\./g, ''));
    if (Number.isFinite(n) && n > 0) return n;
  }
  const ribu = q.match(/(\d+(?:[.,]\d+)?)\s*(ribu|rb|k)\b/i);
  if (ribu) {
    const n = Math.round(Number(ribu[1]!.replace(',', '.')) * 1000);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  const plain = q.match(/(?:rp|budget|anggaran|bujet|uang)\s*\.?\s*(\d{4,})/i);
  if (plain) {
    const n = Number(plain[1]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

export function extractSignals(raw: string): QuerySignals {
  let q = normalizedQuery(raw);
  // Strip currency/budget notation before tokenising so "Rp50.000" never leaks
  // a "000" token (or "50" as a flavour word).
  q = q
    .replace(/\brp\.?\s*\d{1,3}(?:\.\d{3})+(?!\d|\s*(?:ribu|rb|k)\b)/gi, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:ribu|rb|k)\b/gi, ' ')
    .replace(/\b(?:budget|anggaran|bujet|uang)\s*\.?\s*\d+/gi, ' ');
  const hasMini = /\bmini\b/i.test(q);
  const hasRegular = /\bregular\b/i.test(q);
  const hasBakpia = /\bbakpia\b/i.test(q);
  let category: QuerySignals['category'];
  if (hasMini && !hasRegular) category = 'mini';
  else if (hasRegular && !hasMini) category = 'regular';
  else if (hasBakpia && !hasMini && !hasRegular) category = 'bakpia';
  let packWord: QuerySignals['packWord'];
  if (hasMini && !hasRegular) packWord = 'mini';
  else if (hasRegular && !hasMini) packWord = 'regular';
  const quantity = parseQuantity(normalizedQuery(raw));
  const budgetIDR = parseBudget(raw);
  const compare = /\b(banding|compare|beda|perbedaan|selisih)\b/i.test(q);
  const recommendation = /\b(rekomendasi|saran|pilih|pilihan|buat|untuk|keluarga|teman|pacar)\b/i.test(q);
  const variety = /\b(variety|varias|macam|campur|beragam|beda\s*beda|beraneka)\b/i.test(q);
  const peopleHint = parsePeopleHint(q);
  const tokens = q
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:ribu|rb|k)\b/gi, ' ')
    .replace(/(?:rp|budget|anggaran|bujet|uang)\s*\.?\s*\d+/gi, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/\b\d+\s*(?:box|kotak|dus|bungkus|pcs|buah)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  return { category, packWord, tokens, budgetIDR, quantity, peopleHint, variety, compare, recommendation };
}

/** Customer explicitly asks for an unknown fact (allergen / shelf life / ingredients / stock). */
export function detectUnknownFactQuestion(raw: string): 'allergen' | 'shelf_life' | 'ingredients' | 'stock' | null {
  const q = normalizedQuery(raw);
  if (/\b(alergi|alergen|alerginya|alergennya|aman.*kacang|kacang.*aman)\b/i.test(q)) return 'allergen';
  if (/\b(tahan\s+berapa|tahan\s+\d+|kedaluwarsa|kadaluarsa|expired|exp|tanggal\s+kedaluwarsa|umur\s+simpan|berapa\s+hari)\b/i.test(q)) return 'shelf_life';
  if (/\b(bahan|komposisi|mengandung|kandungan|kalori)\b/i.test(q)) return 'ingredients';
  if (/\b(stok|stock|tersedia|ready|masih\s+ada|habis|kosong|sisa\s+berapa)\b/i.test(q)) return 'stock';
  return null;
}

export interface ProductMatch {
  name: string;
  products: Product[];
  /** score of best product (number of matched name tokens) */
  score: number;
  /** exact product when only one product carries this name across packs */
  uniqueName?: boolean;
}

/** Match product names by distinctive tokens, allowing ambiguous names across packs (Brownies Keju). */
export function matchProductsByName(catalog: Catalog, raw: string): ProductMatch[] {
  const sig = extractSignals(raw);
  const q = normalizedQuery(raw);
  if (!sig.tokens.length && !q.includes('brownies') && !q.includes('bakpia') && !q.includes('ting ting')) return [];
  const byName = new Map<string, Product[]>();
  for (const p of catalog.products) {
    if (p.available === false) continue;
    const list = byName.get(p.name) ?? [];
    list.push(p);
    byName.set(p.name, list);
  }
  // Type words: "brownies keju" must find the Brownies Keju SKU, not Bakpia
  // Keju. A brownies-only flavour word ("keju", "susu", "tiramisu", ...) also
  // implies brownies when the query does not say bakpia.
  const queryHasBrowniesExplicit = /\bbrownies\b/i.test(q);
  const queryHasBakpia = /\bbakpia\b/i.test(q);
  const browniesFlavourWords = ['keju', 'susu', 'tiramisu', 'pandan', 'coklat', 'cokelat', 'original', 'avocado', 'apel', 'durian', 'talas'];
  const flavourImpliesBrownies = !queryHasBakpia && browniesFlavourWords.some((w) => sig.tokens.includes(w));
  const queryHasBrownies = queryHasBrowniesExplicit || flavourImpliesBrownies;
  const queryTokens = new Set(sig.tokens);
  // A brownies-only flavour word ("keju") should not also match Bakpia Keju:
  // keep the token check but let type gating below decide.
  const browniesGating = queryHasBrownies && !queryHasBakpia;
  // Pack words are category qualifiers, not name tokens: "regular original
  // brownies", "mini brownies keju", "ting ting kacang mini".
  const packOrTypeWords = new Set(['mini', 'regular', 'pack', 'brownies', 'bakpia']);
  const matches: ProductMatch[] = [];
  for (const [name, products] of byName) {
    const nameTokens = name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t && !packOrTypeWords.has(t));
    if (!nameTokens.length) continue;
    let matched = 0;
    for (const t of nameTokens) {
      const tokenMatch = [...queryTokens].some((qt) => qt === t || (t.length >= 4 && qt.startsWith(t)) || (qt.length >= 4 && t.startsWith(qt)));
      if (tokenMatch) matched += 1;
      else matched = -1;
      if (matched < 0) break;
    }
    if (matched <= 0) continue;
    const inCategory = sig.category ? products.filter((p) => p.category === sig.category) : products;
    if (!inCategory.length) continue;
    // Explicit type words must be compatible with the SKU's product type:
    // "regular brownies keju" must not return Bakpia Keju. When the query says
    // "brownies" or a brownies-only flavour word without "bakpia", filter to
    // the non-bakpia groups (except when the name itself is a pure flavour like
    // "Keju" that only exists as bakpia: handled by excluding only bakpia names
    // when a brownies counterpart exists).
    const isBakpiaName = products.every((p) => p.category === 'bakpia');
    if (queryHasBrownies && isBakpiaName) {
      const hasBrowniesCounterpart = [...byName.entries()].some(([n, ps]) =>
        !ps.every((p) => p.category === 'bakpia')
        && name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t && !packOrTypeWords.has(t))
          .every((t) => {
            const nt = n.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((x) => x && !packOrTypeWords.has(x));
            return nt.includes(t);
          }));
      if (hasBrowniesCounterpart || queryHasBrowniesExplicit) continue;
    }
    if (queryHasBakpia && !isBakpiaName) continue;
    void browniesGating;
    matches.push({
      name,
      products: inCategory,
      score: matched * 10 + (matched === nameTokens.length ? 5 : 0) + (queryHasBrownies || queryHasBakpia ? 2 : 0),
      uniqueName: inCategory.length === 1,
    });
  }
  matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return matches;
}

interface BundleChoice {
  items: ResolvedOfferItem[];
  totalIDR: number;
  score: number;
  boxes: number;
  phraseHit: boolean;
  purePhrase: boolean;
  distinct: number;
  relevant: boolean;
}

/**
 * Enumerate purchase combinations within budget (docs/06 Budget bundler):
 * bounded to 10 boxes total, all 35 SKUs are candidates. Ranking is lexicographic:
 *   explicit flavour asked -> exactly `exactBoxes` (when given) -> collective
 *   preference relevance (if a preference was asked) -> diversity (if asked)
 *   -> total closest to budget without exceeding (no unnecessary upsell).
 * Subsets of equivalent boxes are deduplicated by their SKU multiset.
 */
export function bundleWithinBudget(
  products: Product[],
  budgetIDR: number,
  prefer: {
    tokens: Set<string>;
    category?: 'mini' | 'regular' | 'bakpia';
    exactBoxes?: number;
    variety?: boolean;
    preferenceAsked?: boolean;
  },
): BundleChoice[] {
  const pool = products.filter((p) => p.available !== false).sort((a, b) => a.priceIDR - b.priceIDR || a.id.localeCompare(b.id));
  if (!pool.length) return [];
  const maxBoxes = Math.max(1, Math.min(10, prefer.exactBoxes ?? 10));
  const cheapest = pool[0]!.priceIDR;
  if (cheapest > budgetIDR) return [];
  const candidates = pool;
  const productById = new Map(candidates.map((c) => [c.id, c]));
  // Name tokens for preference matching: "Brownies Keju" -> ["brownies", "keju"],
  // "Keju" (bakpia) -> ["keju"]. A bare flavour name ("Keju") only counts as a
  // phrase hit for the explicit brownies name when the query named brownies —
  // handled via the `browniesOnly` gate below.
  const nameTokensOf = (p: Product): string[] => p.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (const p of candidates) (p as Product & { __nt?: string[] }).__nt = nameTokensOf(p);
  const ntOf = (p: Product): string[] => (p as Product & { __nt?: string[] }).__nt ?? nameTokensOf(p);
  // "Brownies Keju" is the requested phrase; the brownies counterfactual gate
  // keeps a bare "Keju" bakpia SKU from being treated as the phrase hit.
  const productType = (p: Product): string => {
    if (p.category === 'bakpia') return 'bakpia';
    return p.name.toLowerCase().includes('brownies') ? 'brownies' : 'lain';
  };
  const askedType = prefer.tokens.has('brownies') ? 'brownies' : prefer.tokens.has('bakpia') ? 'bakpia' : null;
  const preferPhrase = (p: Product): boolean => {
    const nt = ntOf(p);
    if (!prefer.tokens.size || !nt.length) return false;
    if (!nt.every((t) => prefer.tokens.has(t))) return false;
    if (askedType && productType(p) !== askedType) return false;
    return true;
  };
  // If an explicit flavour has a SKU, a bundle that satisfies the request is
  // one containing ONLY that flavour (possibly multiple packs), not a mixed
  // bucket of other flavours. Mixed bundles that happen to include it rank
  // below pure-flavour bundles.
  const phraseExists = prefer.tokens.size > 0 && candidates.some(preferPhrase);
  const isPurePhrase = (items: ResolvedOfferItem[]): boolean => {
    if (!phraseExists) return false;
    return items.every((it) => {
      const p = productById.get(it.skuId);
      return !!p && preferPhrase(p);
    });
  };
  const purePhrase = (items: ResolvedOfferItem[]): boolean => isPurePhrase(items);

  interface Scored {
    items: ResolvedOfferItem[];
    totalIDR: number;
    boxes: number;
    phraseHit: boolean;
    purePhrase: boolean;
    relevant: boolean;
    distinct: number;
    key: string;
  }
  const results: Scored[] = [];
  const seen = new Set<string>();
  const maxEnumeration = 200000;
  let steps = 0;
  // Enumerate by picking the i-th SKU with count 1..maxCount (multiset
  // combination), never by re-visiting the same index: that keeps qty=2 of a
  // SKU reachable in combination with another.
  const maxCount = 10;
  const visit = (startIndex: number, total: number, boxCount: number, picked: ResolvedOfferItem[]): void => {
    steps += 1;
    if (steps > maxEnumeration) return;
    if (picked.length > 0 && (prefer.exactBoxes === undefined || boxCount === prefer.exactBoxes)) {
      const distinct = new Set(picked.map((i) => i.skuId)).size;
      let phraseHit = false;
      let relevant = false;
      for (const it of picked) {
        const p = productById.get(it.skuId);
        if (!p) continue;
        if (preferPhrase(p)) phraseHit = true;
        else if (ntOf(p).some((t) => prefer.tokens.has(t)) && (!askedType || productType(p) === askedType)) relevant = true;
        if (prefer.category && p.category === prefer.category) relevant = true;
      }
      if (!prefer.tokens.size && !prefer.category) relevant = false;
      const pure = purePhrase(picked);
      const key = picked.map((i) => `${i.skuId}x${i.quantity}`).sort().join('|');
      if (!seen.has(key)) {
        seen.add(key);
        results.push({
          items: picked.map((i) => ({ ...i })),
          totalIDR: total,
          boxes: boxCount,
          phraseHit,
          purePhrase: pure,
          relevant,
          distinct,
          key,
        });
      }
    }
    if (startIndex >= candidates.length || boxCount >= maxBoxes) return;
    for (let i = startIndex; i < candidates.length; i++) {
      const p = candidates[i]!;
      for (let count = 1; count <= maxCount && boxCount + count <= maxBoxes; count++) {
        const add = p.priceIDR * count;
        if (total + add > budgetIDR) break;
        picked.push({ skuId: p.id, quantity: count, priceIDR: p.priceIDR });
        visit(i + 1, total + add, boxCount + count, picked);
        picked.pop();
      }
    }
  };
  visit(0, 0, 0, []);

  const cmp = (a: Scored, b: Scored): number => {
    if (prefer.tokens.size && Number(a.phraseHit) !== Number(b.phraseHit)) return Number(b.phraseHit) - Number(a.phraseHit);
    if (prefer.tokens.size && Number(a.purePhrase) !== Number(b.purePhrase)) return Number(b.purePhrase) - Number(a.purePhrase);
    if (prefer.preferenceAsked && Number(a.relevant) !== Number(b.relevant)) return Number(b.relevant) - Number(a.relevant);
    if (prefer.variety && a.distinct !== b.distinct) return b.distinct - a.distinct;
    if (a.totalIDR !== b.totalIDR) return b.totalIDR - a.totalIDR;
    if (a.distinct !== b.distinct) return b.distinct - a.distinct;
    if (a.boxes !== b.boxes) return a.boxes - b.boxes;
    if (a.items.length !== b.items.length) return b.items.length - a.items.length;
    return a.key.localeCompare(b.key);
  };
  results.sort(cmp);
  // Best 3 options: the top choice, then a meaningful alternative with a
  // different box count for the same asked flavour (e.g. regular vs 2 mini)
  // when it exists and differs, then a different SKU mix (never more upsell).
  const top = results[0];
  if (!top) return [];
  const picked: Scored[] = [top];
  const sameItems = (a: Scored, b: Scored): boolean => a.key === b.key;
  // A pure-flavour alternative (e.g. 2× Mini Brownies Keju instead of 1 Regular)
  // is the most useful second option for an explicit flavour request.
  const altPure = results
    .filter((r) => r.purePhrase && !sameItems(r, top))
    .sort((a, b) => b.totalIDR - a.totalIDR || b.boxes - a.boxes)[0];
  if (altPure && picked.length < 3) picked.push(altPure);
  const altBoxes = results.find((r) => r.phraseHit && top.phraseHit && !sameItems(r, top) && !(altPure && sameItems(r, altPure)) && r.boxes !== top.boxes);
  if (altBoxes && picked.length < 3) picked.push(altBoxes);
  const altMix = results.find((r) => !sameItems(r, top) && !(altBoxes && sameItems(r, altBoxes)) && !(altPure && sameItems(r, altPure)) && r.distinct > top.distinct && r.boxes <= top.boxes + 1);
  if (altMix && picked.length < 3) picked.push(altMix);
  for (const r of results) {
    if (picked.length >= 3) break;
    if (!picked.some((p) => sameItems(p, r))) picked.push(r);
  }
  return picked.slice(0, 3).map((r) => ({
    items: r.items,
    totalIDR: r.totalIDR,
    score: (r.phraseHit ? 1000 : 0) + (r.relevant ? 100 : 0) + r.distinct * 10,
    boxes: r.boxes,
    phraseHit: r.phraseHit,
    purePhrase: r.purePhrase,
    distinct: r.distinct,
    relevant: r.relevant,
  }));
}

function bundleLabel(items: ResolvedOfferItem[], products: Product[]): string {
  const parts = items.map((it) => {
    const p = products.find((x) => x.id === it.skuId);
    const name = p ? `${p.name} (${p.pack})` : it.skuId;
    return it.quantity > 1 ? `${it.quantity}× ${name}` : name;
  });
  return parts.join(' + ');
}

export type ResolveKind =
  | 'product_detail' | 'compare' | 'recommendation' | 'budget_bundle'
  | 'order_help' | 'greeting' | 'social' | 'clarify' | 'store_info';

export interface CommerceAnswer {
  kind: ResolveKind;
  /** Short spoken text (<=160 chars, no price notation); never invented facts. */
  speech: string;
  /** Optional follow-up spoken lines (each <=160 chars), e.g. alternates/notes. */
  extraLines?: string[];
  /** One or more deterministic offers with resolved prices (may be empty). */
  offers: ResolvedOffer[];
  /** Extra structured notes (e.g. unknown facts, ambiguity prompts). */
  notes: string[];
}

export interface ResolverDeps {
  catalog: Catalog;
  store: StoreConfig;
  priceStatus?: string;
}

export class CommerceResolver {
  private catalog: Catalog;
  private readonly priceStatus: string;

  constructor(private readonly deps: ResolverDeps) {
    this.catalog = deps.catalog;
    this.priceStatus = deps.priceStatus ?? deps.catalog.priceStatus;
  }

  /** Runtime catalog replacement (owner confirms prices/availability) revalidates offers. */
  setCatalog(catalog: Catalog): void {
    this.catalog = catalog;
  }

  get currentCatalog(): Catalog {
    return this.catalog;
  }

  product(sku: string): Product | null {
    return this.catalog.products.find((p) => p.id === sku) ?? null;
  }

  private makeOffer(
    items: ResolvedOfferItem[],
    style: 'detail' | 'compare' | 'bundle' | 'recommendation',
    label: string,
    budgetIDR?: number,
  ): ResolvedOffer {
    const totalIDR = items.reduce((sum, i) => sum + i.priceIDR * i.quantity, 0);
    return {
      id: `offer-${style}-${items.map((i) => `${i.skuId}x${i.quantity}`).join('+')}`,
      items,
      totalIDR,
      ...(budgetIDR !== undefined ? { budgetIDR, remainderIDR: budgetIDR - totalIDR } : {}),
      priceStatus: this.priceStatus,
      style,
      label,
    };
  }

  /** Resolve a free-form sanitized commerce query locally (no model, no invented facts). */
  resolve(intent: Pick<SanitizedIntent, 'query' | 'kind' | 'budgetIDR'> & { text?: string }): CommerceAnswer {
    const raw = intent.text ?? intent.query;
    const sig = extractSignals(raw);
    const budget = intent.budgetIDR ?? sig.budgetIDR;
    const kind: ResolveKind = intent.kind;
    const priceStatusNote = this.priceStatus === 'owner_confirmed'
      ? ''
      : ' Harga masih referensi pricelist, belum konfirmasi pemilik.';

    // --- unknown facts must be answered honestly, before any recommendation ---
    const unknown = detectUnknownFactQuestion(raw);
    if (unknown) {
      const notes: string[] = [];
      let text = '';
      if (unknown === 'allergen') {
        text = 'Maaf, data bahan dan alergen belum tersedia di katalog. Saya tidak bisa memastikan aman atau tidak; mohon cek label atau tanyakan langsung ke admin toko.';
        notes.push('allergen_unknown');
      } else if (unknown === 'shelf_life') {
        text = 'Maaf, data umur simpan belum ada di katalog. Mohon cek label kemasan atau tanyakan ke admin toko.';
        notes.push('shelf_life_unknown');
      } else if (unknown === 'ingredients') {
        text = 'Maaf, komposisi bahan belum tercatat di katalog. Mohon cek label kemasan atau tanyakan ke admin toko.';
        notes.push('ingredients_unknown');
      } else {
        text = 'Status stok belum tersedia di sistem; silakan cek ketersediaan saat memesan.';
        notes.push('stock_unknown');
      }
      return { kind, speech: text, offers: [], notes };
    }

    if (kind === 'greeting') {
      return {
        kind,
        speech: `Halo Kak! Selamat datang di Tugu Malang. Mau lihat Mini Pack, Regular Pack, atau Bakpia Bakar?${priceStatusNote}`,
        offers: [],
        notes: [],
      };
    }
    if (kind === 'social') {
      return {
        kind,
        speech: 'Terima kasih, Kak! Senang bisa nemenin lihat oleh-oleh khas Malang. Kalau mau tanya harga, tinggal sebut nama produknya.',
        offers: [],
        notes: [],
      };
    }
    if (kind === 'clarify') {
      return {
        kind,
        speech: 'Boleh sebut nama produk atau budget-nya, Kak? Contoh: brownies keju, atau budget 50 ribu.',
        offers: [],
        notes: ['clarify'],
      };
    }
    if (kind === 'order_help') {
      const cta = this.deps.store.defaults.ctaVerified
        ? 'Cara pesan mengikuti kanal resmi yang tertera di toko.'
        : 'Untuk cara pesan, silakan tanyakan ke admin toko.';
      return {
        kind,
        speech: `Keranjang dan pembelian belum aktif di demo ini; ${cta}`,
        offers: [],
        notes: ['cta_unverified'],
      };
    }

    // --- budget / bundle ---
    if (kind === 'budget_bundle' || (budget !== undefined && (kind === 'recommendation' || kind === 'product_detail'))) {
      if (budget !== undefined) {
        const cheap = this.cheapest();
        if (budget < (cheap?.priceIDR ?? Infinity)) {
          const alt = cheap ? ` Harga referensi termurah di katalog ada di kartu produk: ${cheap.name} ${cheap.pack}.` : '';
          return {
            kind: 'budget_bundle',
            speech: `Maaf Kak, belum ada produk yang masuk anggaran itu di katalog referensi.${alt}`,
            offers: [],
            notes: ['budget_too_low'],
          };
        }
        const matched = matchProductsByName(this.catalog, raw);
        // Flavour preference = the distinctive name tokens of the best matched
        // product (e.g. "brownies keju" -> ["brownies", "keju"]), not generic
        // request words ("prefer", "variety").
        const preferredTokens = new Set<string>();
        if (matched.length) {
          for (const t of matched[0]!.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
            if (t) preferredTokens.add(t);
          }
        }
        const quantity = sig.quantity;
        // docs/06: "untuk 3 orang" is a serving hint, not a box order. We ask
        // clarification AND suggest an option with explicit box count, never
        // presenting boxes as a serving size.
        const peopleHint = sig.peopleHint;
        // "untuk 3 orang" must NOT be turned into a 3-box constraint (serving
        // size is unknown): suggest our normal best option and ask how many
        // boxes they want.
        const exactBoxes = quantity ?? undefined;
        const preferenceAsked = preferredTokens.size > 0 || sig.category !== undefined;
        const choices = bundleWithinBudget(this.catalog.products, budget, {
          tokens: preferredTokens,
          category: sig.category,
          exactBoxes,
          variety: sig.variety,
          preferenceAsked,
        });
        if (!choices.length) {
          return { kind: 'budget_bundle', speech: 'Maaf Kak, belum ada kombinasi yang cocok dengan anggaran itu.', offers: [], notes: ['no_bundle'] };
        }
        const best = choices[0]!;
        // variety: keep only the most diverse options
        const optionChoices = sig.variety
          ? choices.filter((c) => c.distinct === Math.max(...choices.map((x) => x.distinct))).slice(0, 3)
          : choices;
        const options = optionChoices.map((c) => {
          const lbl = bundleLabel(c.items, this.catalog.products);
          return { choice: c, offer: this.makeOffer(c.items, 'bundle', lbl, budget), label: lbl };
        });
        const offer = options[0]!.offer;
        const label = options[0]!.label;
        const boxCount = best.boxes;
        const remainder = budget - best.totalIDR;
        // Explicit flavour request that no matching single box needs (budget
        // can't fit it): be honest and say so instead of silently swapping.
        let flavourNote = '';
        const flavourProducts = matched.flatMap((m) => m.products);
        if (flavourProducts.length) {
          const wanted = flavourProducts.filter((p) => !sig.category || p.category === sig.category);
          const cheapestWanted = wanted.slice().sort((a, b) => a.priceIDR - b.priceIDR)[0];
          if (cheapestWanted && cheapestWanted.priceIDR > budget
            && !offer.items.some((i) => wanted.some((w) => w.id === i.skuId))) {
            flavourNote = ` Untuk ${matched[0]!.name}, harga acuan pricelist-nya di atas anggaran itu, jadi belum saya masukkan.`;
          }
        }
        const budgetSpeech = quantity && quantity > 1
          ? `Dengan anggaran itu, ${quantity} kotak yang pas: ${label}.`
          : peopleHint
            ? `Untuk ${peopleHint} orang, berapa kotak? Contoh untuk anggaran itu: ${label}.`
            : `Dengan anggaran itu, pilihan yang pas: ${label}.`;
        // Each speak step must stay <=160 chars (validator), so the answer is
        // split into a list of short lines: main line + optional alternate +
        // reference-price note. The UI shows the offer cards with all prices.
        const lines: string[] = [];
        const mainParts = [
          budgetSpeech,
          remainder > 0 ? ' Sisa anggaran dan total ada di kartu.' : '.',
          ` Jumlah ${boxCount} kotak.`,
        ];
        lines.push(normalizeWhitespace(mainParts.join('')));
        if (peopleHint && !quantity) {
          lines.push('Saya belum bisa memastikan berapa kotak untuk jumlah orang itu; jumlah kotak bukan takaran porsi.');
        } else if (quantity || peopleHint) {
          lines.push('Catatan: jumlah kotak bukan takaran porsi atau jumlah orang.');
        }
        if (options.length > 1) {
          for (const o of options.slice(1)) {
            lines.push(`Alternatif: ${o.label} (${o.choice.boxes} kotak).`);
          }
        }
        if (flavourNote.trim()) lines.push(flavourNote.trim());
        if (this.priceStatus !== 'owner_confirmed') lines.push('Harga referensi pricelist, belum konfirmasi pemilik.');
        return {
          kind: 'budget_bundle',
          // `lines` is consumed by the planner as multiple speak steps when long.
          speech: normalizeWhitespace(lines[0]!),
          extraLines: lines.slice(1),
          offers: options.map((o) => o.offer),
          notes: peopleHint && !quantity ? ['quantity_clarify'] : quantity ? [] : ['quantity_clarify'],
        };
      }
    }

    // --- recommendation without explicit budget: pick a deterministic suggestion ---
    if (kind === 'recommendation') {
      const matched = matchProductsByName(this.catalog, raw);
      if (matched.length) return this.detailFromMatch(matched, kind);
      const sweet = sig.category === 'mini' ? 'mini' : sig.category === 'bakpia' ? 'bakpia' : 'regular';
      const candidates = this.catalog.products
        .filter((p) => p.available !== false && p.category === sweet)
        .sort((a, b) => a.priceIDR - b.priceIDR || a.id.localeCompare(b.id));
      const pick = sig.quantity && sig.quantity >= 2
        ? (candidates.find((p) => p.priceIDR >= 37000) ?? candidates[candidates.length - 1])
        : candidates[0];
      if (pick) {
        const offer = this.makeOffer([{ skuId: pick.id, quantity: 1, priceIDR: pick.priceIDR }], 'recommendation', pick.name);
        return {
          kind,
          speech: normalizeWhitespace(`Pilihan referensi: ${pick.name}, ${pick.pack}. Harga referensinya ada di kartu produk. ${priceStatusNote}`),
          offers: [offer],
          notes: [],
        };
      }
    }

    // --- compare (mini vs regular same flavor, or two matched products) ---
    if (kind === 'compare' || sig.compare) {
      const matched = matchProductsByName(this.catalog, raw);
      if (matched.length) {
        const group = matched[0]!;
        if (group.products.length > 1) {
          const sorted = [...group.products].sort((a, b) => a.category.localeCompare(b.category) || a.priceIDR - b.priceIDR);
          const offer = this.makeOffer(
            sorted.map((p) => ({ skuId: p.id, quantity: 1, priceIDR: p.priceIDR })),
            'compare',
            `${group.name}: ${sorted.map((p) => p.pack).join(' vs ')}`,
          );
          const parts = sorted.map((p) => `${p.pack}`);
          return {
            kind: 'compare',
            speech: normalizeWhitespace(`Beda kemasannya saja, Kak: ${group.name} — ${parts.join(' dan ')}. Harga referensi per kotak ada di kartu harga. `),
            offers: [offer],
            notes: [],
          };
        }
      }
      // Compare mini vs regular generally: cheapest of each pack, deterministic.
      const mini = this.minIn('mini');
      const regular = this.minIn('regular');
      if (mini && regular) {
        const offer = this.makeOffer(
          [
            { skuId: mini.id, quantity: 1, priceIDR: mini.priceIDR },
            { skuId: regular.id, quantity: 1, priceIDR: regular.priceIDR },
          ],
          'compare',
          'Mini vs Regular',
        );
        return {
          kind: 'compare',
          speech: normalizeWhitespace(`Contoh perbandingan pack: Mini Pack ${mini.name} vs Regular Pack ${regular.name}. Harga referensi per kotak ada di kartu harga.`),
          offers: [offer],
          notes: [],
        };
      }
    }

    // --- product detail: match by name / tokens; ambiguous pack asks clarification ---
    const matched = matchProductsByName(this.catalog, raw);
    if (matched.length) {
      const group = matched[0]!;
      if (group.products.length > 1) {
        // Ambigu: same name exists in more than one pack (Brownies Keju mini & regular).
        const sorted = [...group.products].sort((a, b) => a.priceIDR - b.priceIDR || a.id.localeCompare(b.id));
        const offer = this.makeOffer(
          sorted.map((p) => ({ skuId: p.id, quantity: 1, priceIDR: p.priceIDR })),
          'compare',
          `${group.name}: ${sorted.map((p) => p.pack).join(' / ')}`,
        );
        const parts = sorted.map((p) => `${p.pack}`);
        return {
          kind: 'product_detail',
          speech: normalizeWhitespace(`${group.name} ada dua kemasan, Kak: ${parts.join(' dan ')}. Mau Mini atau Regular? Harga referensi per kotak ada di kartu harga.`),
          offers: [offer],
          notes: ['ambiguous_pack'],
        };
      }
      const p = group.products[0]!;
      const offer = this.makeOffer([{ skuId: p.id, quantity: 1, priceIDR: p.priceIDR }], 'detail', p.name);
      return {
        kind: 'product_detail',
        speech: normalizeWhitespace(`${p.name}, ${p.pack}. Harga referensinya ada di kartu produk. ${priceStatusNote}`),
        offers: [offer],
        notes: [],
      };
    }

    // --- compare/recommendation with no direct match and no budget ---
    if (kind === 'compare') {
      const mini2 = this.minIn('mini');
      const regular2 = this.minIn('regular');
      if (mini2 && regular2) {
        const offer = this.makeOffer(
          [
            { skuId: mini2.id, quantity: 1, priceIDR: mini2.priceIDR },
            { skuId: regular2.id, quantity: 1, priceIDR: regular2.priceIDR },
          ],
          'compare',
          'Mini vs Regular',
        );
        return {
          kind: 'compare',
          speech: normalizeWhitespace(`Contoh perbandingan pack: Mini Pack ${mini2.name} vs Regular Pack ${regular2.name}. Harga referensi per kotak ada di kartu harga.`),
          offers: [offer],
          notes: [],
        };
      }
    }

    // --- no match: list alternatives honestly (never invent a SKU) ---
    if (this.looksLikeProductQuery(raw)) {
      const alts = [...this.catalog.products]
        .filter((p) => p.available !== false)
        .sort((a, b) => a.priceIDR - b.priceIDR || a.id.localeCompare(b.id))
        .slice(0, 3);
      const first = alts[0];
      const offer = first ? this.makeOffer([{ skuId: first.id, quantity: 1, priceIDR: first.priceIDR }], 'recommendation', first.name) : undefined;
      return {
        kind: 'product_detail',
        speech: normalizeWhitespace(`Belum menemukan produk dengan nama itu di katalog. Pilihan yang tersedia misalnya ${alts.map((p) => `${p.name} ${p.pack}`).join(', ')}.`),
        offers: offer ? [offer] : [],
        notes: ['unknown_sku'],
      };
    }
    return {
      kind,
      speech: `Boleh sebut nama produk yang dicari, Kak? Contoh: brownies keju, atau budget 50 ribu. ${priceStatusNote}`.trim(),
      offers: [],
      notes: ['clarify'],
    };
  }

  private detailFromMatch(matched: ProductMatch[], kind: ResolveKind): CommerceAnswer {
    const group = matched[0]!;
    const sorted = [...group.products].sort((a, b) => a.priceIDR - b.priceIDR || a.id.localeCompare(b.id));
    const offer = this.makeOffer(
      sorted.map((p) => ({ skuId: p.id, quantity: 1, priceIDR: p.priceIDR })),
      sorted.length > 1 ? 'compare' : 'recommendation',
      group.name,
    );
    const parts = sorted.map((p) => `${p.pack}`);
    return {
      kind,
      speech: normalizeWhitespace(`Saran untuk Kakak: ${group.name} — ${parts.join(' dan ')}. Harga referensi per kotak ada di kartu harga.`),
      offers: [offer],
      notes: sorted.length > 1 ? ['ambiguous_pack'] : [],
    };
  }

  private cheapest(): Product | null {
    const list = this.catalog.products.filter((p) => p.available !== false).sort((a, b) => a.priceIDR - b.priceIDR || a.id.localeCompare(b.id));
    return list[0] ?? null;
  }

  private minIn(category: Product['category']): Product | null {
    const list = this.catalog.products.filter((p) => p.available !== false && p.category === category).sort((a, b) => a.priceIDR - b.priceIDR || a.id.localeCompare(b.id));
    return list[0] ?? null;
  }

  private looksLikeProductQuery(raw: string): boolean {
    const q = normalizedQuery(raw);
    return /(brownies|brownis|bakpia|keju|avocado|alpukat|cokelat|coklat|pandan|susu|talas|tiramisu|durian|black\s*forest|pink\s*lava|marble|ting\s*ting|kacang|ubi|klepon|vanila|apel|pistachio|original|pisang|mangga|strawberry|stroberi|matcha|green\s*tea|nanas|jeruk|lemon|vanila)/i.test(q);
  }

  // Spoken lines never contain price notation (validator policy: prices only
  // through the offer card). Currency is shown on the card from the resolved
  // offer; the spoken line points at the card instead of reading figures.
}

/** Which SKUs are in an offer, with quantity. */
export function offerSkuIds(offer: ResolvedOffer): string[] {
  return offer.items.map((i) => i.skuId);
}

export function shopTotal(items: Array<{ priceIDR: number; quantity: number }>): number {
  return items.reduce((s, i) => s + i.priceIDR * i.quantity, 0);
}
