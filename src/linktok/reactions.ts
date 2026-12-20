import type { LinkTokEvent } from '../config/types';

export type ReactionEvent = Extract<LinkTokEvent, { type: 'gift' | 'like' | 'follow' | 'share' }>;

export class LinkTokReactions {
  private lastShownAt: Record<'gift' | 'like' | 'support', number> = {
    gift: -Infinity, like: -Infinity, support: -Infinity,
  };
  private likes = 0;
  private totalCoins = 0;

  receive(event: ReactionEvent, now: number, canShow: boolean): boolean {
    if (event.type === 'gift') this.totalCoins += event.coins;
    if (event.type === 'like') this.likes += event.count;
    if (!canShow || ('count' in event && event.count === 0)) return false;
    const key = event.type === 'like' || event.type === 'gift' ? event.type : 'support';
    if (now - this.lastShownAt[key] < (key === 'support' ? 10_000 : 5000)) return false;
    this.lastShownAt[key] = now;
    return true;
  }

  snapshot(): { likes: number; totalCoins: number } {
    return { likes: this.likes, totalCoins: this.totalCoins };
  }
}
