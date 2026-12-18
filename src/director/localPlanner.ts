import type {
  ActorState, Catalog, CharactersConfig, ScenePlan, SceneStep, StoreConfig, WorldState,
} from '../config/types';
import { CatalogService } from '../commerce/catalog';

export type LocalKind = 'promo' | 'phone' | 'store_info' | 'visitor' | 'delivery' | 'browse' | 'observe_wide' | 'observe_product';

export interface LocalPlannerDeps {
  store: StoreConfig;
  catalog: Catalog;
  characters: CharactersConfig;
  catalogService: CatalogService;
}

function isActive(a: ActorState | undefined): boolean {
  if (!a) return false;
  return a.lifecycle.startsWith('active') || a.lifecycle === 'interacting';
}

export class LocalPlanner {
  private counter = 0;
  private lastProductIndex = -1;

  constructor(private readonly deps: LocalPlannerDeps) {}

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

  private finish(
    state: WorldState,
    requestId: string,
    planKind: ScenePlan['planKind'],
    title: string,
    storySummary: string,
    steps: SceneStep[],
  ): ScenePlan {
    const used = this.usedActors(steps);
    return {
      schemaVersion: 2,
      sceneId: `${planKind}-${requestId}`,
      requestId,
      worldRevision: state.revision,
      planKind,
      title,
      storySummary,
      threadId: null,
      steps,
      actorGenerations: this.generation(state, used),
    };
  }

  private nonStaffActive(state: WorldState): string[] {
    return Object.entries(state.actors)
      .filter(([, a]) => isActive(a) && a.role !== 'cashier' && a.role !== 'sales_assistant')
      .map(([id]) => id);
  }

  private freeSlotSteps(state: WorldState, enteringActor: string): SceneStep[] {
    const cap = state.population.cap;
    const activeCount = Object.values(state.actors).filter(isActive).length;
    if (activeCount < cap) return [];
    const candidates = this.nonStaffActive(state).filter((id) => id !== enteringActor);
    const victim = candidates.includes('npc-4') ? 'npc-4' : candidates[candidates.length - 1];
    if (!victim) return [];
    return [{ action: 'exit', timeoutMs: 8000, actorId: victim }];
  }

  build(kind: LocalKind, state: WorldState, query = ''): ScenePlan {
    const requestId = this.nextRequestId();
    switch (kind) {
      case 'promo':
        return this.buildPromo(state, requestId, query);
      case 'phone':
        return this.buildPhone(state, requestId);
      case 'store_info':
        return this.buildStoreInfo(state, requestId);
      case 'visitor':
        return this.buildVisitor(state, requestId);
      case 'delivery':
        return this.buildDelivery(state, requestId);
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
    }
  }

  buildPromo(state: WorldState, requestId: string, query = ''): ScenePlan {
    const { product, nextIndex } = this.deps.catalogService.pickProduct(query, this.lastProductIndex);
    this.lastProductIndex = nextIndex;
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 1000, shot: 'cashier', targetId: 'kasir', durationMs: 500 },
    ];
    if (isActive(state.actors['npc-4'])) {
      steps.push({ action: 'face', timeoutMs: 1200, actorId: 'npc-4', targetId: 'kasir' });
    }
    if (product) {
      const intro = query
        ? `Baik, Kak! Ini salah satu pilihan yang sesuai: ${product.name}, ${product.pack}.`
        : `Halo Kak! Kali ini kita kenalan dengan ${product.name} dari ${product.pack}.`;
      steps.push({ action: 'speak', timeoutMs: 6500, actorId: 'kasir', text: intro, tone: 'friendly' });
      steps.push({ action: 'offer', timeoutMs: 12000, actorId: 'kasir', skuIds: [product.id], style: 'detail' });
    } else {
      steps.push({
        action: 'speak',
        timeoutMs: 8000,
        actorId: 'kasir',
        text: 'Maaf Kak, belum ada pilihan yang cocok dengan budget itu pada katalog referensi. Boleh sebutkan anggaran atau varian lain?',
        tone: 'friendly',
      });
    }
    return this.finish(state, requestId, 'promo', query ? 'Promosi sesuai permintaan' : 'Kenalan produk', 'Kasir memperkenalkan produk dari katalog lokal tanpa klaim stok atau penjualan.', steps);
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

  buildStoreInfo(state: WorldState, requestId: string): ScenePlan {
    const steps: SceneStep[] = [
      { action: 'camera', timeoutMs: 1000, shot: 'door', durationMs: 500 },
      { action: 'speak', timeoutMs: 6000, actorId: 'kasir', text: 'Saya bantu tunjukkan alamat dan info tokonya, Kak.', tone: 'friendly' },
      { action: 'store_info', timeoutMs: 12000, actorId: 'kasir', topic: 'all' },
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
      steps.push({ action: 'exit', timeoutMs: 9000, actorId: 'kurir' });
      return this.finish(state, requestId, 'browse', 'Pengunjung pulang', 'Pengunjung virtual ilustratif menyelesaikan kunjungan.', steps);
    }
    steps.push(...this.freeSlotSteps(state, 'kurir'));
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'door', durationMs: 500 });
    if (isActive(state.actors.pramuniaga)) {
      steps.push({ action: 'animate', timeoutMs: 1200, actorId: 'pramuniaga', animation: 'wave', durationMs: 800 });
    }
    steps.push({ action: 'enter', timeoutMs: 8000, actorId: 'kurir', targetId: 'junction' });
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'cctv', durationMs: 500 });
    steps.push({ action: 'move', timeoutMs: 8000, actorId: 'kurir', targetId: 'mini_display' });
    steps.push({ action: 'exit', timeoutMs: 9000, actorId: 'kurir' });
    return this.finish(state, requestId, 'browse', 'Pengunjung masuk', 'Pengunjung virtual ilustratif masuk lewat pintu lalu melihat etalase; bukan identitas nyata.', steps.slice(0, 8));
  }

  buildDelivery(state: WorldState, requestId: string): ScenePlan {
    const steps: SceneStep[] = [];
    const kurir = state.actors.kurir;
    if (isActive(kurir)) {
      steps.push({ action: 'camera', timeoutMs: 800, shot: 'storage', targetId: 'storage_door', durationMs: 500 });
      steps.push({ action: 'move', timeoutMs: 8000, actorId: 'kurir', targetId: 'storage_door' });
      steps.push({ action: 'exit', timeoutMs: 9000, actorId: 'kurir' });
      return this.finish(state, requestId, 'delivery', 'Kurir keluar', 'Kurir fiksi menyelesaikan pengantaran demo.', steps);
    }
    steps.push(...this.freeSlotSteps(state, 'kurir'));
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'door', durationMs: 500 });
    steps.push({ action: 'enter', timeoutMs: 8000, actorId: 'kurir', targetId: 'junction' });
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'cctv', durationMs: 500 });
    steps.push({ action: 'move', timeoutMs: 10000, actorId: 'kurir', targetId: 'storage_door' });
    steps.push({ action: 'camera', timeoutMs: 800, shot: 'storage', targetId: 'storage_door', durationMs: 500 });
    if (isActive(state.actors.pramuniaga)) {
      steps.push({
        action: 'speak', timeoutMs: 6000, actorId: 'pramuniaga',
        text: 'Paket demo kita simpan dulu di gudang. Etalase siap menyambut pengunjung!', tone: 'friendly',
      });
    }
    steps.push({ action: 'exit', timeoutMs: 9000, actorId: 'kurir' });
    return this.finish(state, requestId, 'delivery', 'Kurir datang', 'Kurir fiksi membawa paket demo ke gudang; bukan klaim restock nyata.', steps.slice(0, 8));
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
}
