import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkTokClient } from '../../src/linktok/client';
import { LinkTokReactions } from '../../src/linktok/reactions';

class TestSocket {
  static instances: TestSocket[] = [];
  closed = false;
  onopen?: () => void;
  onclose?: () => void;
  onerror?: () => void;
  onmessage?: (event: { data: unknown }) => void;

  constructor(readonly url: string) {
    expect(TestSocket.instances.every((s) => s.closed)).toBe(true);
    TestSocket.instances.push(this);
  }

  close(): void {
    this.closed = true;
    this.onclose?.();
  }
}

describe('LinkTok loopback transport', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    TestSocket.instances = [];
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal('location', { hostname: '127.0.0.1', port: '8084' });
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => '8087'), setItem: vi.fn() });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('probes origin then saved port, stores only an open port, and resets on disconnect', () => {
    const onState = vi.fn();
    const onEvent = vi.fn();
    const client = new LinkTokClient({ onStatus: vi.fn(), onState, onEvent });
    client.start();
    expect(onState).toHaveBeenCalledWith('connecting');
    const first = TestSocket.instances[0]!;
    expect(first.url).toBe('ws://127.0.0.1:8084/live');
    expect(localStorage.setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1680);
    expect(first.closed).toBe(true);
    first.onopen?.();
    const second = TestSocket.instances[1]!;
    expect(second.url).toBe('ws://127.0.0.1:8087/live');
    second.onopen?.();
    expect(onState).toHaveBeenLastCalledWith('open', 8087);
    expect(localStorage.setItem).toHaveBeenCalledTimes(1);
    expect(localStorage.setItem).toHaveBeenCalledWith('tokko.linktok.port', '8087');
    second.onmessage?.({ data: '{"type":"room","count":0}' });
    expect(onEvent).toHaveBeenLastCalledWith({ ok: true, event: { type: 'room', count: 0 } });
    second.onerror?.();
    second.onclose?.();
    second.onmessage?.({ data: '{"type":"room","count":7}' });
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onState).toHaveBeenLastCalledWith('closed');
    vi.advanceTimersByTime(2499);
    expect(TestSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(TestSocket.instances).toHaveLength(3);
    expect(onState).toHaveBeenLastCalledWith('connecting');
    client.stop();
    expect(vi.getTimerCount()).toBe(0);
    TestSocket.instances[2]!.onopen?.();
    expect(onState).toHaveBeenLastCalledWith('closed');
  });

  it('scans the remaining allowed ports once, then waits before starting over', () => {
    vi.stubGlobal('location', { hostname: 'example.com', port: '8082' });
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => '9000'), setItem: vi.fn() });
    const client = new LinkTokClient({ onStatus: vi.fn(), onState: vi.fn(), onEvent: vi.fn() });
    client.start();
    for (let port = 8080; port <= 8089; port++) {
      const socket = TestSocket.instances.at(-1)!;
      expect(socket.url).toBe(`ws://127.0.0.1:${port}/live`);
      socket.onerror?.();
      vi.advanceTimersByTime(180);
    }
    vi.advanceTimersByTime(2499);
    expect(TestSocket.instances).toHaveLength(10);
    vi.advanceTimersByTime(1);
    expect(TestSocket.instances).toHaveLength(11);
    client.stop();
  });
});

describe('LinkTok reactions', () => {
  it('rate-limits like, gift, and support feedback independently while preserving counts', () => {
    const reactions = new LinkTokReactions();
    expect(reactions.receive({ type: 'gift', username: '@viewer', giftName: 'Rose', count: 3, coins: 9 }, 0, true)).toBeTruthy();
    expect(reactions.receive({ type: 'follow', username: '@viewer' }, 1, true)).toBe(true);
    expect(reactions.receive({ type: 'share', username: '@viewer' }, 9999, true)).toBe(false);
    expect(reactions.receive({ type: 'gift', username: '@viewer', giftName: 'Rose', count: 1, coins: 3 }, 3000, true)).toBe(false);
    expect(reactions.receive({ type: 'share', username: '@viewer' }, 10000, false)).toBe(false);
    expect(reactions.receive({ type: 'share', username: '@viewer' }, 10001, true)).toBeTruthy();
    expect(reactions.receive({ type: 'like', username: '@viewer', count: 4 }, 0, true)).toBeTruthy();
    expect(reactions.receive({ type: 'like', username: '@viewer', count: 8 }, 3000, true)).toBe(false);
    expect(reactions.receive({ type: 'like', username: '@viewer', count: 2 }, 5000, true)).toBeTruthy();
    expect(reactions.snapshot()).toEqual({ likes: 14, totalCoins: 12 });
  });
});
