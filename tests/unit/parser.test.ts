import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { parseLinkTokEvent, MAX_PAYLOAD_BYTES } from '../../src/linktok/parser';

const events = fs.readFileSync('fixtures/linktok-events.jsonl', 'utf8').split('\n').filter(Boolean);
const invalid = fs.readFileSync('fixtures/linktok-invalid.jsonl', 'utf8').split('\n').filter(Boolean);

describe('LinkTok typed parser', () => {
  it('accepts all 8 fixture event types and preserves extras tolerance', () => {
    const types = new Set<string>();
    for (const line of events) {
      const res = parseLinkTokEvent(line);
      expect(res.ok, line).toBe(true);
      if (res.ok) types.add(res.event.type);
    }
    expect(types).toEqual(new Set(['join', 'comment', 'gift', 'like', 'follow', 'share', 'room', 'status']));
    const withExtra = parseLinkTokEvent('{"type":"join","username":"@a","extra":123}');
    expect(withExtra.ok).toBe(true);
  });

  it('rejects invalid fixture lines without throwing', () => {
    for (const line of invalid) {
      const res = parseLinkTokEvent(line);
      expect(res.ok, line).toBe(false);
    }
    const unknown = parseLinkTokEvent('{"type":"server","state":"ready"}');
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.kind).toBe('unknown');
  });

  it('rejects oversized payloads and enforces bounds', () => {
    const big = JSON.stringify({ type: 'comment', username: '@a', message: 'x'.repeat(MAX_PAYLOAD_BYTES) });
    const res = parseLinkTokEvent(big);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.kind).toBe('oversize');
    expect(parseLinkTokEvent({ type: 'room', count: -1 }).ok).toBe(false);
    expect(parseLinkTokEvent({ type: 'gift', username: '@a', giftName: 'Rose', count: 1, coins: -5 }).ok).toBe(false);
    expect(parseLinkTokEvent({ type: 'status', state: '' }).ok).toBe(false);
  });

  it('does not multiply gift coins by count', () => {
    const res = parseLinkTokEvent({ type: 'gift', username: '@a', giftName: 'Rose', count: 3, coins: 3 });
    expect(res.ok).toBe(true);
    if (res.ok && res.event.type === 'gift') {
      expect(res.event.coins).toBe(3);
      expect(res.event.count).toBe(3);
    }
  });
});
