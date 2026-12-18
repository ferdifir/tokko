import type { Catalog, CharactersConfig, StoreConfig } from './types';

export interface LoadedData {
  store: StoreConfig;
  catalog: Catalog;
  characters: CharactersConfig;
  seeds: { schemaVersion: number; seeds: Array<Record<string, unknown>> };
}

function dataUrl(path: string): string {
  return new URL(`./data/${path}`, document.baseURI).href;
}

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(dataUrl(path), { cache: 'no-store' });
  if (!res.ok) throw new Error(`Gagal memuat data/${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function loadData(): Promise<LoadedData> {
  const [store, catalog, characters, seeds] = await Promise.all([
    fetchJson<StoreConfig>('store.json'),
    fetchJson<Catalog>('catalog.json'),
    fetchJson<CharactersConfig>('characters.json'),
    fetchJson<LoadedData['seeds']>('scene-seeds.json'),
  ]);
  if (store.schemaVersion !== 2) throw new Error('store.json schemaVersion harus 2');
  if (catalog.schemaVersion !== 1) throw new Error('catalog.json schemaVersion harus 1');
  return { store, catalog, characters, seeds };
}
