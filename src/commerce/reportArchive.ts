import type { ReportCounts, ReportEventName } from './reporting';

const KEY = 'tokko.m5.aggregate-reports';
const SESSION_LIMIT = 20;
const EVENT_NAMES: ReportEventName[] = [
  'offer_resolved', 'product_exposure_started', 'product_exposed', 'service_ack', 'service_completed',
  'cta_displayed', 'cart_draft', 'ai_fallback',
];
const SKU = /^(?:mini|regular|bakpia)-[a-z0-9-]{1,70}$/;
const SESSION = /^session-[a-z0-9-]{1,60}$/;

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function parseSession(value: unknown): ReportCounts | null {
  const input = object(value);
  const session = Array.isArray(input.sessions) ? input.sessions[0] : null;
  if (typeof session !== 'string' || !SESSION.test(session)) return null;
  const byName = Object.fromEntries(EVENT_NAMES.map((name) => [name, count(object(input.byName)[name])]));
  const exposuresBySku = Object.fromEntries(Object.entries(object(input.exposuresBySku))
    .filter(([id]) => SKU.test(id)).slice(0, 100).map(([id, value]) => [id, count(value)]));
  const events = Object.values(byName).reduce((sum, value) => sum + value, 0);
  return { sessions: [session], events, byName, exposuresBySku, note: 'Display and service counts only.' };
}

export class ReportArchive {
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {}

  private read(): ReportCounts[] | null {
    try {
      const raw = this.storage?.getItem(KEY);
      const data = raw && raw.length <= 120_000 ? JSON.parse(raw) as unknown : null;
      return Array.isArray(data) ? data.slice(-SESSION_LIMIT).flatMap((value) => parseSession(value) ?? []) : null;
    } catch {
      return null;
    }
  }

  get enabled(): boolean {
    return this.read() !== null;
  }

  save(current: ReportCounts): boolean {
    if (!this.storage) return false;
    try {
      this.storage.setItem(KEY, JSON.stringify(this.sessions(current)));
      return true;
    } catch {
      return false;
    }
  }

  clear(): boolean {
    if (!this.storage) return false;
    try {
      this.storage.removeItem(KEY);
      return true;
    } catch {
      return false;
    }
  }

  sessions(current: ReportCounts): ReportCounts[] {
    const previous = this.read() ?? [];
    return [...previous.filter((session) => session.sessions[0] !== current.sessions[0]), current].slice(-SESSION_LIMIT);
  }
}

export function reportFile(sessions: ReportCounts[], format: 'json' | 'csv'): string {
  if (format === 'json') return JSON.stringify({ version: 1, sessions }, null, 2);
  const rows = ['session,metric,key,count'];
  for (const report of sessions) {
    const session = report.sessions[0];
    if (!SESSION.test(session ?? '')) continue;
    for (const name of EVENT_NAMES) rows.push(`${session},event,${name},${count(report.byName[name])}`);
    for (const [sku, n] of Object.entries(report.exposuresBySku)) {
      if (SKU.test(sku)) rows.push(`${session},sku_exposure,${sku},${count(n)}`);
    }
  }
  return rows.join('\r\n') + '\r\n';
}
