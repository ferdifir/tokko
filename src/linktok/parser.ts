import type { LinkTokEvent } from '../config/types';

export const MAX_PAYLOAD_BYTES = 16 * 1024;
export const MAX_MESSAGE_LENGTH = 4096;

export type ParseResult =
  | { ok: true; event: LinkTokEvent }
  | { ok: false; kind: 'unknown' | 'malformed' | 'invalid' | 'oversize'; reason: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isIntIn(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function str(v: unknown, min: number, max: number): string | null {
  if (typeof v !== 'string') return null;
  const len = v.length;
  if (len < min || len > max) return null;
  return v;
}

function optionalTs(v: unknown): number | undefined | null {
  if (v === undefined) return undefined;
  if (!isIntIn(v, 0, Number.MAX_SAFE_INTEGER)) return null;
  return v;
}

export function parseLinkTokEvent(input: unknown): ParseResult {
  let raw: unknown = input;
  if (typeof input === 'string') {
    if (input.length > MAX_PAYLOAD_BYTES) return { ok: false, kind: 'oversize', reason: 'payload > 16KB' };
    const byteLen = new TextEncoder().encode(input).length;
    if (byteLen > MAX_PAYLOAD_BYTES) return { ok: false, kind: 'oversize', reason: 'payload > 16KB' };
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, kind: 'malformed', reason: 'invalid JSON' };
    }
  } else {
    try {
      const size = new TextEncoder().encode(JSON.stringify(input) ?? '').length;
      if (size > MAX_PAYLOAD_BYTES) return { ok: false, kind: 'oversize', reason: 'payload > 16KB' };
    } catch {
      return { ok: false, kind: 'malformed', reason: 'not serializable' };
    }
  }
  if (!isRecord(raw)) return { ok: false, kind: 'invalid', reason: 'not an object' };
  if (typeof raw.type !== 'string') return { ok: false, kind: 'invalid', reason: 'missing type' };

  const type = raw.type;
  if (type === 'server' || !['join', 'comment', 'gift', 'like', 'follow', 'share', 'room', 'status'].includes(type)) {
    return { ok: false, kind: 'unknown', reason: `unknown type ${type.slice(0, 32)}` };
  }

  const ts = optionalTs(raw.ts);
  if (ts === null) return { ok: false, kind: 'invalid', reason: 'bad ts' };

  switch (type) {
    case 'join':
    case 'follow':
    case 'share': {
      const username = str(raw.username, 1, 128);
      if (username === null) return { ok: false, kind: 'invalid', reason: 'bad username' };
      const event: LinkTokEvent = { type, username };
      if (ts !== undefined) event.ts = ts;
      return { ok: true, event };
    }
    case 'comment': {
      const username = str(raw.username, 1, 128);
      const message = str(raw.message, 0, MAX_MESSAGE_LENGTH);
      if (username === null || message === null) return { ok: false, kind: 'invalid', reason: 'bad comment' };
      const event: LinkTokEvent = { type: 'comment', username, message };
      if (ts !== undefined) event.ts = ts;
      return { ok: true, event };
    }
    case 'gift': {
      const username = str(raw.username, 1, 128);
      const giftName = str(raw.giftName, 1, 128);
      if (username === null || giftName === null || !isIntIn(raw.count, 0, 1_000_000) || !isIntIn(raw.coins, 0, 1_000_000_000)) {
        return { ok: false, kind: 'invalid', reason: 'bad gift' };
      }
      const event: LinkTokEvent = { type: 'gift', username, giftName, count: raw.count, coins: raw.coins };
      if (ts !== undefined) event.ts = ts;
      return { ok: true, event };
    }
    case 'like': {
      const username = str(raw.username, 1, 128);
      if (username === null || !isIntIn(raw.count, 0, 1_000_000)) {
        return { ok: false, kind: 'invalid', reason: 'bad like' };
      }
      const event: LinkTokEvent = { type: 'like', username, count: raw.count };
      if (ts !== undefined) event.ts = ts;
      return { ok: true, event };
    }
    case 'room': {
      if (!isIntIn(raw.count, 0, 100_000_000)) return { ok: false, kind: 'invalid', reason: 'bad room count' };
      const event: LinkTokEvent = { type: 'room', count: raw.count };
      if (ts !== undefined) event.ts = ts;
      return { ok: true, event };
    }
    case 'status': {
      const state = str(raw.state, 1, 128);
      if (state === null) return { ok: false, kind: 'invalid', reason: 'bad status state' };
      const message = raw.message === undefined ? undefined : str(raw.message, 0, MAX_MESSAGE_LENGTH);
      if (message === null) return { ok: false, kind: 'invalid', reason: 'bad status message' };
      const event: LinkTokEvent = { type: 'status', state };
      if (message !== undefined) event.message = message;
      if (ts !== undefined) event.ts = ts;
      return { ok: true, event };
    }
  }
  return { ok: false, kind: 'invalid', reason: 'unreachable' };
}
