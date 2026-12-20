import type { ReplyFacts } from './groundedReply';
import type { CameraFrame, Catalog, SanitizedIntent, SanitizedIntentKind, StoreInfoTopic } from '../config/types';
import { matchProductsByName } from '../commerce/resolver';
import { isCameraFrame } from './framing';

export type CommentDecision = 'respond' | 'skip';

export interface CommentDirection {
  frame?: CameraFrame;
  line?: string;
  groundedLine?: string;
}

export interface ReviewedComment extends CommentDirection {
  decision: CommentDecision;
  priority?: number;
  reply?: string;
}

export interface CommentSignal {
  index: number;
  kind: SanitizedIntentKind;
  topic?: StoreInfoTopic;
  mentionsProduct: boolean;
  readsAsQuestion: boolean;
  hasWords: boolean;
  activeConversation?: boolean;
  onStage?: boolean;
  waitingSeconds?: number;
  sameAnswerAs?: number;
  skuIds?: string[];
  facts?: ReplyFacts;
}

export function commentSignal(intent: SanitizedIntent, index: number, catalog: Catalog): CommentSignal {
  return {
    index,
    kind: intent.kind,
    topic: intent.topic,
    mentionsProduct: matchProductsByName(catalog, intent.query).length > 0,
    readsAsQuestion: /\?|\b(?:apa|apakah|berapa|gimana|bagaimana|boleh|bisa|what|how|is there)\b/i.test(intent.query),
    hasWords: /\p{L}{2}/u.test(intent.query) && !/^(.)\1{3,}[\s!?.]*$/iu.test(intent.query),
  };
}

export function localCommentDecision(signal: CommentSignal): CommentDecision {
  if (!signal.hasWords) return 'skip';
  if (signal.mentionsProduct || signal.readsAsQuestion) return 'respond';
  return signal.kind === 'product_detail' || signal.kind === 'clarify' ? 'skip' : 'respond';
}

export function parseCommentDecisions(value: unknown, count: number): ReviewedComment[] | null {
  if (!value || typeof value !== 'object' || !('decisions' in value)) return null;
  const decisions = value.decisions;
  if (!Array.isArray(decisions) || decisions.length !== count) return null;
  const ordered = new Map<number, ReviewedComment>();
  for (const item of decisions) {
    if (!item || !Number.isInteger(item.index) || item.index < 0 || item.index >= count
      || ordered.has(item.index) || (item.decision !== 'respond' && item.decision !== 'skip')) return null;
    const result: ReviewedComment = { decision: item.decision };
    if (item.decision === 'respond') {
      if (typeof item.priority === 'number' && Number.isInteger(item.priority) && item.priority >= 0 && item.priority <= 9) {
        result.priority = item.priority;
      }
      const frame: unknown = item.frame;
      if (frame && typeof frame === 'object' && !Array.isArray(frame) && isCameraFrame(frame as Record<string, unknown>)) {
        const { azimuth, sweep, elevation, distance, fov } = frame as CameraFrame;
        result.frame = { azimuth, sweep, elevation, distance, fov };
      }
      if (typeof item.reply === 'string' && item.reply.trim() && item.reply.length <= 220) result.reply = item.reply.trim();
      if (typeof item.line === 'string' && item.line.trim() && item.line.length <= 140) result.line = item.line.trim();
    }
    ordered.set(item.index, result);
  }
  return Array.from({ length: count }, (_, index) => ordered.get(index)!);
}
