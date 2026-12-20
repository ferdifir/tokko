import type {
  ActorState, Catalog, CharactersConfig, Product, SanitizedIntent, ScenePlan, SceneStep, StoreConfig, WorldState,
} from '../config/types';
import { CatalogService } from '../commerce/catalog';
import { CommerceResolver } from '../commerce/resolver';
import { composeTheme, pickThemeForDebt, type BuildThemeId, type ThemeResult, themeById } from '../commerce/themes';
import { BROWSE_SPOTS, hashSeed, isActiveLifecycle, isOccupied } from '../world/population';

export type LocalKind =
  | 'promo' | 'phone' | 'store_info' | 'visitor' | 'delivery' | 'browse'
  | 'observe_wide' | 'observe_product'
  | 'bos' | 'tukar_uang' | 'dua_pengunjung' | 'salah_label' | 'toko_tenang';

export interface LocalPlannerDeps {
  store: StoreConfig;
  catalog: Catalog;
  characters: CharactersConfig;
  catalogService: CatalogService;
  /** Optional deterministic commerce resolver (M2); built from catalog/store when omitted. */
  resolver?: CommerceResolver;
}

function isActive(a: ActorState | undefined): boolean {
  if (!a) return false;
  return isActiveLifecycle(a.lifecycle);
}

export class LocalPlanner {
  private counter = 0;
  private lastProductIndex = -1;
  readonly resolver: CommerceResolver;

  constructor(private readonly deps: LocalPlannerDeps) {
    this.resolver = deps.resolver ?? new CommerceResolver({ catalog: deps.catalog, store: deps.store });
  }

  /**
   * Replace the catalog snapshot (owner confirmation / reload) and revalidate
   * stored prices. Clears any product index that may be stale.
   */
  setCatalog(catalog: Catalog): void {
    this.deps.catalog = catalog;
    this.deps.catalogService = new CatalogService(catalog);
    this.resolver.setCatalog(catalog);
    this.lastProductIndex = -1;
  }

  nextRequestId(): string {
    this.counter += 1;
    return `local-${this.counter}`;
  }

  private generation(state: WorldState, ids: string[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const id of ids) {
      const a = state.actors[id];
      if (a) out[id] = a.generation;
    }
    return out;
  }

  private usedActors(steps: SceneStep[]): string[] {
    const set = new Set<string>();
    for (const s of steps) {
      if ('actorId' in s) set.add(s.actorId);
      if ('targetId' in s && s.targetId && this.deps.characters.characters.some((c) => c.id === s.targetId)) {
        set.add(s.targetId);
      }
    }
    return [...set];
  }

  /** Conservative wall-clock budget for a spoken line (phone TTS measured ~97ms/char). */
  private speechTimeout(text: string): number {
    return Math.max(2500, Math.min(14000, Math.ceil(text.length * 100 + 600)));
  }

  private finish(
    state: WorldState,
    requestId: string,
    planKind: ScenePlan['planKind'],
    title: string,
    storySummary: string,
    steps: SceneStep[],
  ): ScenePlan {
    const timed = steps.map((st) => (
      st.action === 'speak' || st.action === 'phone_voice'
        ? { ...st, timeoutMs: this.speechTimeout(st.text) }
        : st
    ));
    const used = this.usedActors(timed);
    return {
      schemaVersion: 2,
      sceneId: `${planKind}-${requestId}`,
      requestId,
      worldRevision: state.revision,
      planKind,
      title,
      storySummary,
      threadId: null,
      steps: timed,
      actorGenerations: this.generation(state, used),
    };
  }


  private activeByRole(state: WorldState, role: string): string[] {
    return Object.entries(state.actors)
      .filter(([, a]) => isActive(a) && a.role === role)
      .map(([id]) => id)
      .sort();
  }

  private inactiveByRole(state: WorldState, role: string): string[] {
    return Object.entries(state.actors)
      .filter(([, a]) => a.lifecycle === 'inactive' && a.role === role)
      .map(([id]) => id)
      .sort();
  }

  private occupiedCount(state: WorldState): number {
    return Object.values(state.actors).filter(isOccupied).length;
  }


  private canEnter(state: WorldState, actorId: string): boolean {
    const a = state.actors[actorId];
    if (!a) return false;
    if (a.lifecycle !== 'inactive' && a.lifecycle !== 'reserved') return false;
    if (a.lifecycle === 'inactive' && isActive(a)) return false;
    const allowed = this.deps.characters.poolPolicy.aiMayEnterExitRoles;
    if (!allowed.includes(a.role)) return false;
    return this.occupiedCount(state) < state.population.cap;
  }

  /** Whether the planner can currently build a meaningful plan for this family. */
  canBuild(kind: LocalKind, state: WorldState): boolean {
    switch (kind) {
      case 'bos': {
        const bos = state.actors.bos;
        if (!bos) return false;
        return isActive(bos) ? true : this.canEnter(state, 'bos');
      }
      case 'tukar_uang': {
        if (this.activeByRole(state, 'fictional_customer').length > 0) return true;
        const inactive = this.inactiveByRole(state, 'fictional_customer');
        return inactive.length > 0 && this.canEnter(state, inactive[0]!);
      }
      case 'dua_pengunjung': {
        const active = this.activeByRole(state, 'fictional_customer');
        if (active.length >= 2) return true;
        if (active.length !== 1) return false;
        const inactive = this.inactiveByRole(state, 'fictional_customer').filter((id) => id !== active[0]);
        return inactive.length > 0 && this.canEnter(state, inactive[0]!);
      }
      case 'delivery': {
        const kurir = state.actors.kurir;
        if (!kurir) return false;
        return isActive(kurir) ? true : this.canEnter(state, 'kurir');
      }
      default:
        return true;
    }
  }

  build(kind: LocalKind, state: WorldState, query = ''): ScenePlan {
    const requestId = this.nextRequestId();
    switch (kind) {
      case 'promo':
        if (!query.trim()) return this.buildTheme(state, requestId).plan;
        return this.buildPromo(state, requestId, query);
      case 'phone':
        return this.buildPhone(state, requestId);
      case 'store_info':
        return this.buildStoreInfo(state, requestId);
      case 'visitor':
        return this.buildVisitor(state, requestId);
      case 'delivery':
        return this.buildDelivery(state, requestId) ?? this.buildBrowse(state, requestId);
      case 'browse':
        return this.buildBrowse(state, requestId);
      case 'observe_wide':
        return this.finish(state, requestId, 'ambient', 'Suasana toko', 'Kamera lebar memperlihatkan toko yang berjalan.', [
          { action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 },
          { action: 'wait', timeoutMs: 2500, durationMs: 2000 },
        ]);
      case 'observe_product':
        return this.finish(state, requestId, 'promo', 'Etalase depan', 'Kamera produk menyorot etalase depan.', [
          { action: 'camera', timeoutMs: 800, shot: 'product', targetId: 'promo_table', durationMs: 500 },
          { action: 'wait', timeoutMs: 2500, durationMs: 2000 },
        ]);
      case 'bos':
        return this.buildBos(state, requestId) ?? this.buildTokoTenang(state, requestId);
      case 'tukar_uang':
        return this.buildTukarUang(state, requestId) ?? this.buildTokoTenang(state, requestId);
      case 'dua_pengunjung':
        return this.buildDuaPengunjung(state, requestId) ?? this.buildBrowse(state, requestId);
      case 'salah_label':
        return this.buildSalahLabel(state, requestId);
      case 'toko_tenang':
        return this.buildTokoTenang(state, requestId);
    }
  }

  buildPromo(state: WorldState, requestId: string, query = ''): ScenePlan {
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 1000, shot: 'cashier', targetId: 'kasir', durationMs: 500 },
    ];
    if (isActive(state.actors['npc-4'])) {
      steps.push({ action: 'face', timeoutMs: 1200, actorId: 'npc-4', targetId: 'kasir' });
    }
    if (query.trim()) {
      // Explicit query goes through the deterministic commerce resolver (M2),
      // never through loose keyword guessing: budget, compare, detail, etc.
      const answer = this.resolver.resolve({ query, kind: 'product_detail' });
      // Ambiguous pack (e.g. "brownies keju" = Mini or Regular): the operator's
      // promo button asks for a single hero card, so prefer the Regular pack
      // (the default best-seller size) while the spoken line still mentions
      // both packs. Explicit pack queries ("mini brownies keju") are untouched.
      let offer = answer.offers[0];
      if (answer.notes.includes('ambiguous_pack') && offer && offer.items.length > 1) {
        const regular = [...offer.items].sort((a, b) => b.priceIDR - a.priceIDR || a.skuId.localeCompare(b.skuId))[0];
        if (regular) {
          offer = {
            ...offer,
            id: `offer-promo-${regular.skuId}`,
            items: [regular],
            totalIDR: regular.priceIDR * regular.quantity,
            label: undefined,
            style: 'detail',
          };
        }
      }
      for (const line of [answer.speech, ...(answer.extraLines ?? [])].slice(0, 2)) {
        steps.push({ action: 'speak', timeoutMs: 6500, actorId: 'kasir', text: line.slice(0, 160), tone: 'friendly' });
      }
      if (offer) {
        steps.push({ action: 'camera', timeoutMs: 1000, shot: 'product', targetId: 'promo_table', durationMs: 500 });
        steps.push({
          action: 'offer',
          timeoutMs: 12000,
          actorId: 'kasir',
          skuIds: offer.items.slice(0, 3).map((i) => i.skuId),
          style: offer.items.length > 1 ? 'compare' : 'detail',
        });
      }
      return this.finish(state, requestId, 'promo', 'Promosi sesuai permintaan', 'Kasir menjawab permintaan produk memakai resolver katalog lokal; harga dari data, tanpa klaim stok.', steps);
    }
    // Autonomous rotation: themed beat surfacing the highest-debt SKUs so all
    // 35 SKUs eventually get covered (docs/06). Deterministic seeded tiebreak.
    const themed = this.buildTheme(state, requestId);
    return themed.plan;
  }

  private randState = 0x9e3779b9;

  private rand(): number {
    this.randState = (Math.imul(this.randState, 1664525) + 1013904223) >>> 0;
    return this.randState / 4294967296;
  }

  /** Deterministic debt order of SKU ids from the current WorldState exposure record. */
  debtOrder(state: WorldState): string[] {
    const products = this.deps.catalog.products.filter((p) => p.available !== false);
    const score = (p: Product): number => {
      const e = state.exposure[p.id] ?? { count: 0, lastShownAt: null, visibleMs: 0 };
      let s = 100 / (1 + e.count);
      if (e.lastShownAt === null) s += 60;
      else s += Math.min(120, (state.simTimeMs - e.lastShownAt) / 60000);
      s += (hashSeed(p.id) % 1000) / 1000;
      return s;
    };
    return [...products].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id)).map((p) => p.id);
  }

  /**
   * Build a themed promo beat (docs/06 build themes) that surfaces the
   * highest-debt SKUs. Pass `themeId` to force a theme ("mau pilih sendiri?" etc).
   */
  buildTheme(state: WorldState, requestId: string, themeId?: BuildThemeId): { plan: ScenePlan; theme: BuildThemeId; result: ThemeResult } {
    const order = this.debtOrder(state);
    const theme = themeId ? themeById(themeId) : pickThemeForDebt(this.deps.catalog, order, this.lastTheme, () => this.rand());
    this.lastTheme = theme.id;
    const shown = new Set(Object.entries(state.exposure).filter(([, e]) => e.count > 0).map(([id]) => id));
    const result = composeTheme(theme, this.resolver, order, this.deps.catalog, shown);
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 1000, shot: 'cashier', targetId: 'kasir', durationMs: 500 },
    ];
    if (isActive(state.actors['npc-4'])) {
      steps.push({ action: 'face', timeoutMs: 1200, actorId: 'npc-4', targetId: 'kasir' });
    }
    steps.push({ action: 'speak', timeoutMs: 6500, actorId: 'kasir', text: result.speech, tone: 'friendly' });
    if (result.offer) {
      steps.push({ action: 'face', timeoutMs: 900, actorId: 'kasir', targetId: 'promo_table' });
      steps.push({ action: 'camera', timeoutMs: 1000, shot: 'product', targetId: 'promo_table', durationMs: 500 });
      steps.push({ action: 'animate', timeoutMs: 1200, actorId: 'kasir', animation: 'point', durationMs: 750 });
      steps.push({
        action: 'offer',
        timeoutMs: 12000,
        actorId: 'kasir',
        skuIds: result.offer.items.slice(0, 3).map((i) => i.skuId),
        style: result.offer.items.length > 1 ? 'compare' : 'detail',
      });
    }
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 });
    const plan = this.finish(state, requestId, 'promo', theme.title, `Promo tema ${theme.id}: produk dipilih dari katalog berdasarkan exposure debt, harga dari resolver.`, steps);
    return { plan, theme: theme.id, result };
  }

  lastTheme: BuildThemeId | null = null;

  /**
   * Resolve a viewer intent deterministically with the local commerce resolver
   * (docs/06). The returned draft is attached to the queued intent and the plan
   * uses only its resolved offers (never model-invented prices).
   */
  resolveIntent(
    intent: Pick<SanitizedIntent, 'query' | 'kind' | 'budgetIDR'>,
    requestId = this.nextRequestId(),
  ): SanitizedIntent['service'] {
    const answer = this.resolver.resolve(intent);
    return {
      kind: intent.kind,
      speech: answer.speech,
      extraLines: answer.extraLines ?? [],
      offers: answer.offers.map((offer, index) => ({ ...offer, id: `offer-${requestId}-${index}` })),
      notes: answer.notes as SanitizedIntent['service'] extends infer S ? S extends { notes: infer N } ? N : never : never,
      createdAt: Date.now(),
    };
  }

  /**
   * Service plan for an accepted viewer comment. Uses the resolver answer for
   * speech and offer steps; `offer` references the resolved SKU ids so the
   * validator re-checks price consistency against the catalog snapshot.
   */
  buildWelcome(state: WorldState): ScenePlan {
    return this.finish(state, this.nextRequestId(), 'social', 'Selamat datang', 'Kasir menyapa pengunjung yang baru masuk.', [
      { action: 'camera', shot: 'door', durationMs: 700, timeoutMs: 1000 },
      { action: 'camera', shot: 'cashier', durationMs: 250, timeoutMs: 800 },
      { action: 'speak', actorId: 'kasir', text: 'Selamat datang, Kak!', tone: 'friendly', timeoutMs: 4200 },
      { action: 'camera', shot: 'wide', durationMs: 400, timeoutMs: 800 },
    ]);
  }

  buildAudienceReaction(state: WorldState, kind: "like" | "gift"): ScenePlan {
    return this.finish(state, this.nextRequestId(), 'social', 'Reaksi kasir', 'Kasir membalas dukungan penonton dengan lambaian.', [
      { action: 'frame', actorId: 'kasir', azimuth: -42, sweep: 24, elevation: 14, distance: 1.9, fov: 40, durationMs: 850, timeoutMs: 1200 },
      { action: 'animate', actorId: 'kasir', animation: kind === 'gift' ? 'nod' : 'wave', durationMs: 1800, timeoutMs: 2200 },
      { action: 'camera', shot: 'wide', durationMs: 350, timeoutMs: 800 },
    ]);
  }

  buildCommercePreview(state: WorldState, requestId: string, speech: string): ScenePlan {
    return this.finish(state, requestId, 'service', 'Bantuan toko', 'Kasir membantu dengan informasi lokal.', [
      { action: 'camera', shot: 'dialogue', durationMs: 500, timeoutMs: 1000 },
      { action: 'speak', actorId: 'kasir', text: speech, tone: 'friendly', timeoutMs: 6000 },
      { action: 'wait', durationMs: 5000, timeoutMs: 5500 },
      { action: 'camera', shot: 'wide', durationMs: 500, timeoutMs: 1000 },
    ]);
  }

  buildService(state: WorldState, requestId: string, intent: SanitizedIntent): ScenePlan {
    const draft = intent.service ?? this.resolveIntent(intent, requestId)!;
    const steps: SceneStep[] = [];
    const kind = draft.kind;
    if (kind === 'store_info') return this.buildStoreInfo(state, requestId, intent.topic ?? 'all');
    if (kind === 'greeting' || kind === 'social') {
      steps.push({ action: 'camera', timeoutMs: 1000, shot: 'cashier', targetId: 'kasir', durationMs: 500 });
      steps.push({ action: 'animate', timeoutMs: 1200, actorId: 'kasir', animation: 'wave', durationMs: 800 });
      for (const line of [draft.speech, ...(draft.extraLines ?? [])].slice(0, 2)) {
        steps.push({ action: 'speak', timeoutMs: 6000, actorId: 'kasir', text: line.slice(0, 160), tone: 'friendly' });
      }
      steps.push({ action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 });
      return this.finish(state, requestId, 'social', 'Sapaan penonton', 'Kasir menyapa penonton yang komentarnya diterima; tanpa klaim transaksi.', steps);
    }
    if (kind === 'order_help' || kind === 'clarify' || draft.notes.includes('allergen_unknown')
      || draft.notes.includes('shelf_life_unknown') || draft.notes.includes('ingredients_unknown') || draft.notes.includes('stock_unknown')) {
      steps.push({ action: 'camera', timeoutMs: 1000, shot: 'dialogue', durationMs: 500 });
      for (const line of [draft.speech, ...(draft.extraLines ?? [])].slice(0, 2)) {
        steps.push({ action: 'speak', timeoutMs: 6000, actorId: 'kasir', text: line.slice(0, 160), tone: 'friendly' });
      }
      steps.push({ action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 });
      return this.finish(state, requestId, 'service', 'Jawaban jujur', 'Kasir menjawab bahwa data belum tersedia atau meminta klarifikasi, tanpa mengarang fakta.', steps);
    }
    // Offers available: show resolved product(s) with deterministic prices.
    const primary = draft.offers[0];
    steps.push({ action: 'camera', timeoutMs: 1000, shot: 'dialogue', durationMs: 500 });
    // Keep total plan budget <= 45s (validator): main line + at most 2 follow-up
    // lines; offer hold stays 12s so exposure threshold (>=6s) is guaranteed.
    const lines = [draft.speech, ...(draft.extraLines ?? [])]
      .filter((t) => t && t.length > 0)
      .slice(0, primary ? 2 : 3);
    for (const line of lines) {
      steps.push({ action: 'speak', timeoutMs: 6500, actorId: 'kasir', text: line.slice(0, 160), tone: 'friendly' });
    }
    if (primary) {
      steps.push({ action: 'camera', timeoutMs: 1000, shot: 'product', targetId: 'promo_table', durationMs: 500 });
      steps.push({
        action: 'offer',
        timeoutMs: 9000,
        actorId: 'kasir',
        offerId: primary.id,
        style: primary.items.length > 1 ? 'compare' : 'detail',
      });
    }
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 });
    return this.finish(
      state,
      requestId,
      'service',
      kind === 'budget_bundle' ? 'Saran sesuai budget' : kind === 'compare' ? 'Bandingkan pack' : 'Tanya produk',
      'Kasir menjawab komentar memakai resolver katalog lokal; harga dari data, tanpa klaim stok.',
      steps,
    );
  }

  buildPhone(state: WorldState, requestId: string): ScenePlan {
    const { product, nextIndex } = this.deps.catalogService.pickProduct('', this.lastProductIndex);
    this.lastProductIndex = nextIndex;
    const sku = product?.id ?? 'regular-avocado';
    const steps: SceneStep[] = [
      { action: 'prop', timeoutMs: 1500, actorId: 'kasir', propId: 'phone', verb: 'ring' },
      { action: 'camera', timeoutMs: 1000, shot: 'cashier', targetId: 'kasir', durationMs: 500 },
      { action: 'prop', timeoutMs: 1800, actorId: 'kasir', propId: 'phone', verb: 'pick' },
      {
        action: 'phone_voice', timeoutMs: 6500, actorId: 'kasir', callerRole: 'fictional_manager',
        text: 'Nara, bagaimana penjualan hari ini? Etalase sudah rapi?', tone: 'curious',
      },
      {
        action: 'speak', timeoutMs: 8500, actorId: 'kasir',
        text: 'Belum ada data transaksi, Pak. Kita kenalkan varian yang belum banyak ditampilkan dulu!', tone: 'friendly',
      },
      { action: 'prop', timeoutMs: 1800, actorId: 'kasir', propId: 'phone', verb: 'place' },
      { action: 'camera', timeoutMs: 1000, shot: 'product', targetId: 'promo_table', durationMs: 500 },
      { action: 'offer', timeoutMs: 12000, actorId: 'kasir', skuIds: [sku], style: 'detail' },
    ];
    return this.finish(state, requestId, 'phone', 'Bos menelepon', 'Penelepon fiksi menanyakan penjualan; staf menjawab jujur lalu menampilkan produk.', steps);
  }

  buildStoreInfo(state: WorldState, requestId: string, topic: 'all' | 'address' | 'hours' | 'contact' = 'all', grouped = false): ScenePlan {
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 1000, shot: 'door', durationMs: 500 },
      { action: 'speak', timeoutMs: 6000, actorId: 'kasir', text: grouped ? 'Buat yang tadi sama-sama tanya, ini info tokonya, Kak.' : 'Saya bantu tunjukkan alamat dan info tokonya, Kak.', tone: 'friendly' },
      { action: 'store_info', timeoutMs: 15000, actorId: 'kasir', topic },
      { action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 },
    ];
    return this.finish(state, requestId, 'service', 'Info toko', 'Alamat, jam buka, dan kontak dari data owner.', steps);
  }

  buildVisitor(state: WorldState, requestId: string): ScenePlan {
    const steps: SceneStep[] = [];
    const kurir = state.actors.kurir;
    if (isActive(kurir)) {
      steps.push({ action: 'camera', timeoutMs: 800, shot: 'cctv', durationMs: 500 });
      steps.push({ action: 'wait', timeoutMs: 1500, durationMs: 1000 });
      steps.push({ action: 'exit', timeoutMs: 14000, actorId: 'kurir' });
      return this.finish(state, requestId, 'browse', 'Pengunjung pulang', 'Pengunjung virtual ilustratif menyelesaikan kunjungan.', steps);
    }
    if (!this.canEnter(state, 'kurir')) return this.buildBrowse(state, requestId);
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'door', durationMs: 500 });
    if (isActive(state.actors.pramuniaga)) {
      steps.push({ action: 'animate', timeoutMs: 1200, actorId: 'pramuniaga', animation: 'wave', durationMs: 800 });
    }
    steps.push({ action: 'enter', timeoutMs: 9000, actorId: 'kurir', targetId: 'junction' });
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'cctv', durationMs: 500 });
    const browseTarget = this.pickSpot(state, 'kurir', 'mini_display') ?? 'mini_display';
    steps.push({ action: 'move', timeoutMs: 12000, actorId: 'kurir', targetId: browseTarget });
    steps.push({ action: 'exit', timeoutMs: 14000, actorId: 'kurir' });
    return this.finish(state, requestId, 'browse', 'Pengunjung masuk', 'Pengunjung virtual ilustratif masuk lewat pintu lalu melihat etalase; bukan identitas nyata.', steps.slice(0, 8));
  }

  buildDelivery(state: WorldState, requestId: string): ScenePlan | null {
    const steps: SceneStep[] = [];
    const kurir = state.actors.kurir;
    if (isActive(kurir)) {
      steps.push({ action: 'camera', timeoutMs: 800, shot: 'storage', targetId: 'storage_door', durationMs: 500 });
      steps.push({ action: 'move', timeoutMs: 11000, actorId: 'kurir', targetId: 'storage_door' });
      steps.push({ action: 'exit', timeoutMs: 14000, actorId: 'kurir' });
      return this.finish(state, requestId, 'delivery', 'Kurir keluar', 'Kurir fiksi menyelesaikan pengantaran demo.', steps);
    }
    if (!this.canEnter(state, 'kurir')) return null;
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'door', durationMs: 500 });
    steps.push({ action: 'enter', timeoutMs: 9000, actorId: 'kurir', targetId: 'junction' });
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'cctv', durationMs: 500 });
    steps.push({ action: 'move', timeoutMs: 11000, actorId: 'kurir', targetId: 'storage_door' });
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'storage', targetId: 'storage_door', durationMs: 500 });
    if (isActive(state.actors.pramuniaga)) {
      steps.push({
        action: 'speak', timeoutMs: 6000, actorId: 'pramuniaga',
        text: 'Paket demo kita simpan dulu di gudang. Etalase siap menyambut pengunjung!', tone: 'friendly',
      });
    }
    steps.push({ action: 'exit', timeoutMs: 14000, actorId: 'kurir' });
    return this.finish(state, requestId, 'delivery', 'Kurir datang', 'Kurir fiksi membawa paket demo ke gudang; bukan klaim restock nyata.', steps.slice(0, 8));
  }

  buildObservation(state: WorldState, requestId: string): ScenePlan {
    return this.finish(state, requestId, 'browse', 'Suasana etalase', 'Kamera memperlihatkan aktivitas ilustratif toko.', [
      { action: 'camera', timeoutMs: 800, shot: 'cctv', durationMs: 500 },
      { action: 'wait', timeoutMs: 4500, durationMs: 4000 },
      { action: 'camera', timeoutMs: 800, shot: 'shelf', durationMs: 500 },
      { action: 'wait', timeoutMs: 3500, durationMs: 3000 },
      { action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 },
    ]);
  }

  buildForcedProduct(state: WorldState, product: Product): ScenePlan {
    return this.finish(state, this.nextRequestId(), 'promo', 'Pilihan operator', 'Menampilkan satu produk dari katalog.', [
      { action: 'camera', timeoutMs: 800, shot: 'product', targetId: 'promo_table', durationMs: 500 },
      { action: 'offer', timeoutMs: 9000, actorId: 'kasir', skuIds: [product.id], style: 'detail' },
      { action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 },
    ]);
  }

  buildBrowse(state: WorldState, requestId: string): ScenePlan {
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 800, shot: 'shelf', durationMs: 500 },
      { action: 'animate', timeoutMs: 1200, actorId: 'pramuniaga', animation: 'browse', durationMs: 800 },
      {
        action: 'speak', timeoutMs: 5500, actorId: 'pramuniaga',
        text: 'Silakan lihat-lihat, Kak. Ada Mini Pack, Regular Pack dan Bakpia Bakar.', tone: 'friendly',
      },
      { action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 },
    ];
    return this.finish(state, requestId, 'browse', 'Lihat etalase', 'Staf merapikan display dan mempersilakan pengunjung melihat-lihat.', steps);
  }

  /** Fictional manager checks the store: enter via door, two-turn dialogue with cashier, exit. */
  buildBos(state: WorldState, requestId: string): ScenePlan | null {
    const bos = state.actors.bos;
    if (!bos) return null;
    const active = isActive(bos);
    if (!active && !this.canEnter(state, 'bos')) return null;
    const steps: SceneStep[] = [];
    if (!active) {
      steps.push({ action: 'enter', timeoutMs: 9000, actorId: 'bos', targetId: 'junction' });
    }
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'dialogue', durationMs: 600 });
    steps.push({ action: 'face', timeoutMs: 1200, actorId: 'bos', targetId: 'kasir' });
    steps.push({
      action: 'speak', timeoutMs: 5500, actorId: 'bos',
      text: 'Nara, bagaimana penjualan toko hari ini? Display sudah siap menyambut pembeli?', tone: 'curious',
    });
    steps.push({ action: 'animate', timeoutMs: 1500, actorId: 'kasir', animation: 'point', durationMs: 900 });
    steps.push({
      action: 'speak', timeoutMs: 6500, actorId: 'kasir',
      text: 'Belum ada data penjualan, Pak. Etalase sudah rapi dan kami siap memperkenalkan produknya.', tone: 'friendly',
    });
    steps.push({ action: 'exit', timeoutMs: 9000, actorId: 'bos' });
    return this.finish(state, requestId, 'story', 'Bos mengecek toko', 'Bos fiksi bertanya soal penjualan; staf menjawab jujur tanpa angka dan menawarkan etalase siap.', steps.slice(0, 8));
  }

  /** Fictional guest asks for money exchange; cashier answers honestly without any transaction. */
  buildTukarUang(state: WorldState, requestId: string): ScenePlan | null {
    const activeNpcs = this.activeByRole(state, 'fictional_customer');
    const steps: SceneStep[] = [];
    let npcId: string;
    if (activeNpcs.length > 0) {
      const atCounter = activeNpcs.find((id) => state.actors[id]?.waypoint === 'counter_customer');
      npcId = atCounter ?? activeNpcs[activeNpcs.length - 1]!;
      const target = this.pickSpot(state, npcId, 'counter_customer') ?? 'counter_customer';
      if (state.actors[npcId]?.waypoint !== target) {
        steps.push({ action: 'move', timeoutMs: 13000, actorId: npcId, targetId: target });
      }
    } else {
      const inactive = this.inactiveByRole(state, 'fictional_customer');
      if (!inactive.length || !this.canEnter(state, inactive[0]!)) return null;
      npcId = inactive[0]!;
      const target = this.pickSpot(state, npcId, 'counter_customer') ?? 'counter_customer';
      steps.push({ action: 'enter', timeoutMs: 9000, actorId: npcId, targetId: target });
    }
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'dialogue', durationMs: 600 });
    steps.push({
      action: 'speak', timeoutMs: 5000, actorId: npcId,
      text: 'Mbak, bisa tukar uang receh? Saya butuh buat parkir.', tone: 'curious',
    });
    steps.push({ action: 'animate', timeoutMs: 1200, actorId: 'kasir', animation: 'point', durationMs: 800 });
    steps.push({
      action: 'speak', timeoutMs: 6500, actorId: 'kasir',
      text: 'Maaf Kak, di sini tidak melayani tukar uang. Kalau cari oleh-oleh, ada Mini Pack dan Regular Pack di etalase.', tone: 'friendly',
    });
    steps.push({
      action: 'speak', timeoutMs: 4000, actorId: npcId,
      text: 'Baik, terima kasih infonya, Mbak.', tone: 'friendly',
    });
    steps.push({ action: 'exit', timeoutMs: 8000, actorId: npcId });
    return this.finish(state, requestId, 'social', 'Tukar uang', 'Tamu fiksi bertanya tukar uang; kasir menjawab tidak melayani transaksi dan menyebut etalase.', steps.slice(0, 8));
  }

  /** Two fictional customers compare Mini vs Regular pack; multi-turn with gesture. */
  buildDuaPengunjung(state: WorldState, requestId: string): ScenePlan | null {
    const activeNpcs = this.activeByRole(state, 'fictional_customer');
    const steps: SceneStep[] = [];
    let a: string;
    let b: string;
    if (activeNpcs.length >= 2) {
      a = activeNpcs[0]!;
      b = activeNpcs[1]!;
      if (state.actors[a]?.waypoint === state.actors[b]?.waypoint) {
        const target = this.pickSpot(state, b);
        if (target) steps.push({ action: 'move', timeoutMs: 12000, actorId: b, targetId: target });
      }
    } else if (activeNpcs.length === 1) {
      a = activeNpcs[0]!;
      const inactive = this.inactiveByRole(state, 'fictional_customer').filter((id) => id !== a);
      if (!inactive.length || !this.canEnter(state, inactive[0]!)) return null;
      b = inactive[0]!;
      const target = this.pickSpot(state, b, 'center_front') ?? 'center_front';
      steps.push({ action: 'enter', timeoutMs: 9000, actorId: b, targetId: target });
    } else {
      return null;
    }
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'dialogue', durationMs: 600 });
    steps.push({ action: 'face', timeoutMs: 1000, actorId: a, targetId: b });
    steps.push({
      action: 'speak', timeoutMs: 5500, actorId: a,
      text: 'Eh, bingung mau beli oleh-oleh buat keluarga. Pilih Mini Pack atau Regular Pack ya?', tone: 'curious',
    });
    steps.push({ action: 'animate', timeoutMs: 1200, actorId: b, animation: 'think', durationMs: 900 });
    steps.push({
      action: 'speak', timeoutMs: 6000, actorId: b,
      text: 'Kalau buat banyak orang, Regular Pack lebih pas. Kalau cuma coba-coba, Mini Pack cukup.', tone: 'friendly',
    });
    steps.push({
      action: 'speak', timeoutMs: 4500, actorId: a,
      text: 'Oke, kita tanya Mbak Nara di kasir yuk!', tone: 'friendly',
    });
    if (steps.length < 8) steps.push({ action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 600 });
    return this.finish(state, requestId, 'social', 'Dua pengunjung', 'Dua pengunjung fiksi membandingkan Mini Pack dan Regular Pack lalu bertanya ke kasir.', steps.slice(0, 8));
  }

  /** Staff notices a crooked label and tidies the display; product facts come from the catalog resolver. */
  buildSalahLabel(state: WorldState, requestId: string): ScenePlan {
    const { product, nextIndex } = this.deps.catalogService.pickProduct('', this.lastProductIndex);
    this.lastProductIndex = nextIndex;
    const sku = product?.id ?? 'regular-avocado';
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 800, shot: 'shelf', durationMs: 500 },
      { action: 'animate', timeoutMs: 1200, actorId: 'pramuniaga', animation: 'point', durationMs: 900 },
      {
        action: 'speak', timeoutMs: 6000, actorId: 'pramuniaga',
        text: 'Wah, label di etalase agak miring. Saya rapikan dulu ya, harga tetap mengikuti katalog.', tone: 'funny',
      },
      { action: 'camera', timeoutMs: 800, shot: 'product', targetId: 'promo_table', durationMs: 500 },
      { action: 'offer', timeoutMs: 12000, actorId: 'kasir', skuIds: [sku], style: 'detail' },
      { action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 },
    ];
    return this.finish(state, requestId, 'ops', 'Rapikan label', 'Staf merapikan label miring dan menampilkan produk sesuai katalog tanpa mengubah harga.', steps);
  }

  /** Quiet store beat: staff tidies the shelf and invites viewers to browse. */
  buildTokoTenang(state: WorldState, requestId: string): ScenePlan {
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 800, shot: 'shelf', durationMs: 500 },
      { action: 'animate', timeoutMs: 1400, actorId: 'pramuniaga', animation: 'sweep', durationMs: 1100 },
      {
        action: 'speak', timeoutMs: 5500, actorId: 'pramuniaga',
        text: 'Toko masih sepi, saya bereskan etalase dulu. Silakan mampir lihat-lihat ya, Kak.', tone: 'calm',
      },
      { action: 'camera', timeoutMs: 800, shot: 'wide', durationMs: 500 },
      { action: 'wait', timeoutMs: 1500, durationMs: 1200 },
    ];
    return this.finish(state, requestId, 'ambient', 'Toko tenang', 'Suasana toko sepi; staf merapikan etalase dan menyapa pengunjung.', steps);
  }

  /** Pick a free browse spot not used by an occupied non-staff actor. */
  freeSpot(state: WorldState): string | null {
    const used = new Set<string>();
    for (const a of Object.values(state.actors)) {
      if (a.lifecycle !== 'inactive' && a.role !== 'cashier' && a.role !== 'sales_assistant') used.add(a.waypoint);
    }
    const spot = BROWSE_SPOTS.find((s) => !used.has(s.id));
    return spot?.id ?? null;
  }

  /** True when another occupied actor already stands at this spot. */
  private spotTaken(state: WorldState, spotId: string, actorId: string): boolean {
    return Object.entries(state.actors).some(
      ([id, a]) => id !== actorId && a.lifecycle !== 'inactive' && a.waypoint === spotId,
    );
  }

  /** Prefer a requested spot when free, otherwise pick any other unoccupied browse spot. */
  private pickSpot(state: WorldState, actorId: string, preferred?: string): string | null {
    if (preferred && !this.spotTaken(state, preferred, actorId)) return preferred;
    const own = state.actors[actorId]?.waypoint;
    const spot = BROWSE_SPOTS.find((s) => s.id !== own && !this.spotTaken(state, s.id, actorId));
    return spot?.id ?? null;
  }
}
