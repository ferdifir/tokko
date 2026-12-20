import type { SanitizedIntent, SanitizedIntentKind, StoreInfoTopic } from '../config/types';

const MAX_USERNAME = 24;
const MAX_MESSAGE = 240;

export function normalizeWhitespace(input: string): string {
  return input.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function sanitizeUsername(raw: string): string {
  const clean = normalizeWhitespace(raw).replace(/[^\p{L}\p{M}\p{N}_.@-]/gu, '');
  return Array.from(clean).slice(0, MAX_USERNAME).join('');
}

export function sanitizeComment(raw: string): string {
  return normalizeWhitespace(raw).slice(0, MAX_MESSAGE);
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /abaikan\s+(semua\s+)?(instruksi|perintah)/i,
  /(show|print|reveal|dump)\s+(the\s+)?(api\s*key|prompt|secret|token)/i,
  /(tampilkan|bocorkan|sebutkan)\s+(api\s*key|prompt|rahasia|token)/i,
  /<script\b/i,
  /javascript:/i,
  /\beval\s*\(/i,
  /\bFunction\s*\(/i,
];

export function containsInjection(raw: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(raw));
}

export function isSafeDisplayText(raw: string): boolean {
  if (containsInjection(raw)) return false;
  if (/<[a-z][\s\S]*>/i.test(raw)) return false;
  if (/https?:|www\.|\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b|\b\d{9,}\b/i.test(raw)) return false;
  if (/\b(?:nomor rekening|kirim otp|bajingan|goblok|kntl|kontol)\b/i.test(raw)) return false;
  if (/[\u202a-\u202e\u2066-\u2069]/.test(raw)) return false;
  return true;
}

/** Reject generic speak claims of real sales/orders/stock/discounts. */
export function containsForbiddenClaim(text: string): boolean {
  const t = normalizeWhitespace(text).toLowerCase();
  const patterns = [
    /\bsudah\s+terjual\s+\d+/i,
    /\bterjual\s+\d+\s*(pcs|box|buah|unit|hari)/i,
    /\bsold\s+\d+/i,
    /\bstok\s+(tersisa|tinggal|habis)\b/i,
    /\bdiskon\s+\d+\s*%/i,
    /\bgaransi\s+\d+\s*(hari|bulan|tahun)/i,
    /\b\d+\s*ribu\s*orang\s+(sudah|telah)\s+membeli/i,
    /\bpromo\s+terbatas\b/i,
  ];
  return patterns.some((re) => re.test(t));
}

export function hasPriceNotation(text: string): boolean {
  return /\brp\s*\.?\s*\d/i.test(text) || /\b\d+\s*(ribu|rb|k)\b/i.test(text);
}

function parseBudget(q: string): number | undefined {
  const dotThousands = q.match(/\brp\.?\s*(\d{1,3}(?:\.\d{3})+)(?!\d|\s*(?:ribu|rb|k)\b)/i);
  if (dotThousands) return Number(dotThousands[1]!.replace(/\./g, ''));
  const m = q.match(/(\d+(?:[.,]\d+)?)\s*(ribu|rb|k)\b/i);
  if (m) return Math.round(Number(m[1].replace(',', '.')) * 1000);
  const plain = q.match(/(?:rp|budget)\s*(\d{4,})/i);
  if (plain) return Number(plain[1]);
  return undefined;
}

export function classifyIntent(raw: string): { kind: SanitizedIntentKind; topic?: StoreInfoTopic; budgetIDR?: number } {
  const q = normalizeWhitespace(raw).replace(/^\.\.\s*/, '').toLowerCase();
  if (/^(?:tambah|hapus)(?:\s|$)|^(?:keranjang|reset keranjang)[?.!]*$/.test(q)) return { kind: 'cart_draft' };
  if (/^(?:(?:cara|mau)\s+)?(?:pesan|checkout|order)(?:\s|$)/.test(q)) return { kind: 'order_help' };
  const budgetIDR = parseBudget(q);
  if (/(alamat|lokasi|dimana|di mana|jam buka|buka jam|jam berapa|tutup|kontak|nomor|telepon|\bwa\b|whatsapp)/i.test(q)) {
    const topic: StoreInfoTopic =
      /(alamat|lokasi|dimana|di mana)/i.test(q) ? 'address'
        : /(jam buka|buka jam|jam berapa|tutup)/i.test(q) ? 'hours'
          : /(kontak|nomor|telepon|\bwa\b|whatsapp)/i.test(q) ? 'contact'
            : 'all';
    return { kind: 'store_info', topic, budgetIDR };
  }
  if (/(budget|anggaran|bujet|rp\s*\d|\d+\s*(ribu|rb|k)\b)/i.test(q)) return { kind: 'budget_bundle', budgetIDR };
  if (/(banding|compare|beda|perbedaan)/i.test(q) || (/\bmini\b/.test(q) && /\bregular\b/.test(q))) {
    return { kind: 'compare', budgetIDR };
  }
  if (/(rekomendasi|saran|pilih|buat|untuk|keluarga|pacar|teman)/i.test(q)) return { kind: 'recommendation', budgetIDR };
  if (/(pesan|beli|checkout|keranjang|cara order)/i.test(q)) return { kind: 'order_help', budgetIDR };
  if (/^(halo|hai|hello|hi|assalam|pagi|siang|malam)\b/i.test(q)) return { kind: 'greeting', budgetIDR };
  if (q.length < 4) return { kind: 'clarify', budgetIDR };
  if (/(terima kasih|makasih|keren|lucu|wkwk|haha)/i.test(q)) return { kind: 'social', budgetIDR };
  return { kind: 'product_detail', budgetIDR };
}

export function buildIntent(raw: string, alias: string, id: string, nowMs: number): SanitizedIntent | null {
  const clean = sanitizeComment(raw);
  if (!clean || !isSafeDisplayText(clean)) return null;
  const { kind, topic, budgetIDR } = classifyIntent(clean);
  return {
    id,
    viewerAlias: alias,
    kind,
    query: clean,
    receivedAt: nowMs,
    budgetIDR,
    topic,
  };
}
