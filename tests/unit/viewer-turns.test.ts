import { describe, expect, it } from 'vitest';
import type { SanitizedIntent } from '../../src/config/types';
import { nextViewerTurn, sharedAnswerKey, type ReadyQuestion } from '../../src/director/viewerTurns';

function question(id: string, viewerAlias: string, topic: SanitizedIntent['topic'], receivedAt: number): SanitizedIntent {
  return { id, viewerAlias, receivedAt, topic, kind: 'store_info', query: id };
}

function approve(intent: SanitizedIntent, priority: number): ReadyQuestion {
  return { priority, batchAt: 2000, direction: {}, answerKey: sharedAnswerKey(intent) };
}

describe('viewer conversation turns', () => {
  it('finishes a current viewer follow-up, then respects AI priority and merges questions with the same answer', () => {
    const address = question('address', 'visitor B', 'address', 1200);
    const hours = question('hours', 'visitor C', 'hours', 1300);
    const followup = question('follow-up', 'visitor A', 'contact', 1400);
    const closingTime = question('closing-time', 'visitor D', 'hours', 1500);
    const pending = [address, hours, followup, closingTime];
    const ready = new Map([
      [address.id, approve(address, 2)], [hours.id, approve(hours, 8)], [closingTime.id, approve(closingTime, 5)],
    ]);
    expect(nextViewerTurn(pending, ready, 3000, 'visitor A')).toEqual([]);
    ready.set(followup.id, approve(followup, 1));
    expect(nextViewerTurn(pending, ready, 3000, 'visitor A')).toEqual([followup]);
    expect(nextViewerTurn([address, hours, closingTime], ready, 3000, null)).toEqual([hours, closingTime]);
    expect(nextViewerTurn([address, hours, closingTime], ready, 26250, null)).toEqual([address]);
  });

  it('keeps private basket actions and unresolved products out of shared answers', () => {
    const base = question('private', 'visitor A', undefined, 0);
    expect(sharedAnswerKey({ ...base, kind: 'cart_draft' })).toBeNull();
    expect(sharedAnswerKey({ ...base, kind: 'product_detail' })).toBeNull();
  });
});
