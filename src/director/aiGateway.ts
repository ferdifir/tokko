import { GROUNDED_REPLY_INSTRUCTION } from './groundedReply';
import { FRAME_LIMITS } from './framing';
import type { CommentSignal } from './commentReview';
import type { DirectorInput } from './aiStory';

const RESPONSE_LIMIT = 16 * 1024;
const REQUEST_LIMIT = 12 * 1024;

export class GatewayError extends Error {
  constructor(readonly kind: 'invalid' | 'auth' | 'rate' | 'network' | 'unsupported', readonly retryMs = 0) {
    super(kind);
  }
}

export function parseGatewayUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

async function readScene(response: Response): Promise<unknown> {
  const body = response.body;
  if (!body) throw new GatewayError('invalid');
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    await body.cancel();
    throw new GatewayError('invalid');
  }
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let json = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > RESPONSE_LIMIT) {
        await reader.cancel();
        throw new GatewayError('invalid');
      }
      try {
        json += decoder.decode(value, { stream: true });
      } catch {
        await reader.cancel();
        throw new GatewayError('invalid');
      }
    }
    try {
      return JSON.parse(json + decoder.decode()) as unknown;
    } catch {
      throw new GatewayError('invalid');
    }
  } finally {
    reader.releaseLock();
  }
}

export interface SceneGateway {
  plan(input: DirectorInput, repair: boolean, signal: AbortSignal): Promise<unknown>;
  reviewComments?(comments: CommentSignal[], signal: AbortSignal): Promise<unknown>;
}

export class HttpsSceneGateway implements SceneGateway {
  private readonly url: string;

  constructor(endpoint: string, private readonly sessionToken: string, private readonly request = fetch) {
    const url = parseGatewayUrl(endpoint);
    if (!url || !/^[A-Za-z0-9._~+/-]{1,2048}={0,2}$/.test(sessionToken)) {
      throw new Error('Gateway HTTPS atau token sesi tidak valid.');
    }
    this.url = url;
  }

  plan(input: DirectorInput, repair: boolean, signal: AbortSignal): Promise<unknown> {
    return this.post({
      protocol: 'tokko-director-v1',
      repair,
      limits: { maxInputTokens: 2500, maxOutputTokens: 1000 },
      input,
    }, signal);
  }

  reviewComments(comments: CommentSignal[], signal: AbortSignal): Promise<unknown> {
    return this.post({
      protocol: 'tokko-director-v1',
      operation: 'review_comments',
      limits: { maxInputTokens: 1400, maxOutputTokens: 600 },
      input: {
        comments,
        direction: {
          frame: FRAME_LIMITS,
          reply: GROUNDED_REPLY_INSTRUCTION,
          line: 'Optional original Indonesian cashier dialogue only for greeting or social. No names, contact, prices, or claims.',
        },
      },
    }, signal, true);
  }

  private async post(payload: object, signal: AbortSignal, commentReview = false): Promise<unknown> {
    const body = JSON.stringify(payload);
    if (new TextEncoder().encode(body).byteLength > REQUEST_LIMIT) throw new GatewayError('invalid');
    const response = await this.request.call(globalThis, this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.sessionToken}` },
      body,
      signal,
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (commentReview && [400, 404, 405, 422, 501].includes(response.status)) throw new GatewayError('unsupported');
      if (response.status === 401 || response.status === 403) throw new GatewayError('auth');
      if (response.status === 429) {
        const value = response.headers.get('retry-after') ?? '';
        const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
        throw new GatewayError('rate', Number.isNaN(ms) ? 60_000 : Math.min(3_600_000, Math.max(60_000, ms)));
      }
      throw new GatewayError('network');
    }
    return readScene(response);
  }
}
