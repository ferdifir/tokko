import type { SanitizedIntent, ServiceDraft } from '../config/types';
import type { CommentDirection } from './commentReview';

export const CONVERSATION_GRACE_MS = 4000;
const OLD_QUESTION_MS = 25_000;

export interface ReadyQuestion {
  direction: CommentDirection;
  priority: number;
  batchAt: number;
  answerKey: string | null;
  service?: ServiceDraft;
}

export function sharedAnswerKey(intent: SanitizedIntent, draft?: ServiceDraft): string | null {
  if (intent.kind === 'store_info') return `store:${intent.topic ?? 'all'}`;
  if ((intent.kind !== 'product_detail' && intent.kind !== 'compare') || !draft?.offers.length) return null;
  // Merge only if the local resolver produced the same offer and explanation.
  return JSON.stringify([draft.speech, draft.extraLines, draft.notes, draft.offers.map((offer) => offer.items)]);
}

export function nextViewerTurn(
  pending: readonly SanitizedIntent[], ready: ReadonlyMap<string, ReadyQuestion>, now: number, activeAlias: string | null,
): SanitizedIntent[] {
  const active = activeAlias && pending.find((intent) => intent.viewerAlias === activeAlias);
  if (active && !ready.has(active.id)) return [];
  const available = pending.filter((intent) => ready.has(intent.id));
  const first = active || available.find((intent) => now - intent.receivedAt >= OLD_QUESTION_MS)
    || available.sort((a, b) => {
      const left = ready.get(a.id)!;
      const right = ready.get(b.id)!;
      return left.batchAt - right.batchAt || right.priority - left.priority || a.receivedAt - b.receivedAt;
    })[0];
  if (!first) return [];
  const key = ready.get(first.id)?.answerKey;
  return [first, ...available.filter((intent) => intent.id !== first.id && key && ready.get(intent.id)?.answerKey === key)];
}
