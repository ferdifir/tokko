import type { Catalog, SanitizedIntent, ServiceDraft, StoreConfig } from '../config/types';

export type ReplyFacts = Record<string, string>;

export function replyFacts(
  intent: SanitizedIntent, store: StoreConfig, catalog: Catalog, draft?: ServiceDraft,
): ReplyFacts | undefined {
  if (intent.kind === 'store_info') {
    const { address, hoursDisplay, contact } = store.storeInfo;
    switch (intent.topic ?? 'all') {
      case 'address': return { address };
      case 'hours': return { hours: hoursDisplay };
      case 'contact': return { contact };
      case 'all': return { address, hours: hoursDisplay, contact };
    }
  }
  if (!draft) return;
  const items = draft.offers[0]?.items;
  if (!items?.length || items.some(({ skuId }) => !catalog.products.some((product) => product.id === skuId))) return;
  const products = items.map(({ skuId, quantity }) => {
    const product = catalog.products.find((entry) => entry.id === skuId)!;
    return `${quantity > 1 ? `${quantity} kotak ` : ''}${product.name}, ${product.pack}`;
  }).join('; ');
  if (products.length > 130) return;
  return draft.notes.includes('ambiguous_pack') ? { products, preference: 'Mau yang mana?' } : { products };
}

// Connective words only. Facts (including numbers, names and contact information)
// are substituted from the local resolver, never copied from model prose.
const ALLOWED_WORDS = new Set([
  'ada alamat baik berikut buat boleh buka cek coba dan dari di ditampilkan dengar hari halo ini info itu',
  'jadwal jadwalnya jam jawabannya juga kak kalau kami kartu kasih ke kemasan kontak lihat lokasi langsung',
  'mari mau mbak mengenai nih nomor oke operasionalnya opsi paket perhatikan pilihan produknya produk',
  'rekomendasinya sama saya seputar silakan sini soal tadi tanya terkait telepon teman teman-teman terima',
  'toko tokonya untuk ya yang yuk',
].join(' ').split(' '));
const FACT_REFERENCE = /\{\{([a-z]+)\}\}/g;

export function bindGroundedReply(template: string | undefined, facts: ReplyFacts | undefined, limit = 160): string | undefined {
  if (!template || !facts) return;
  const used = [...template.matchAll(FACT_REFERENCE)].map((match) => match[1]!);
  const keys = Object.keys(facts);
  if (used.length !== keys.length || keys.some((key) => !used.includes(key) || !facts[key]?.trim())) return;
  const prose = template.replace(FACT_REFERENCE, ' ').toLowerCase();
  if (!/^[a-z\s.,!?'-]*$/.test(prose) || (prose.match(/[a-z]+/g) ?? []).some((word) => !ALLOWED_WORDS.has(word))) return;
  const reply = template.replace(FACT_REFERENCE, (_, key: string) => facts[key]!).replace(/\s+/g, ' ').trim();
  return reply.length <= limit ? reply : undefined;
}

export const GROUNDED_REPLY_INSTRUCTION = 'Jika komentar punya facts, tulis dialog kasir di field reply. Gunakan setiap penanda facts tepat sekali, misalnya "Buat yang tadi tanya, {{hours}}, Kak." Penanda diisi aplikasi. Gunakan kata pengantar yang netral. Jangan salin angka, nama produk, alamat, nomor, atau menambah klaim di luar penanda. Kata pengantar yang diizinkan: ' + [...ALLOWED_WORDS].join(', ') + '.';
