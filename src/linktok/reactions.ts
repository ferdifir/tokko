import type { LinkTokEvent } from '../config/types';

export type ReactionEvent = Extract<LinkTokEvent, { type: 'gift' | 'like' | 'follow' | 'share' }>;

export class LinkTokReactions {
  private lastThanksAt = -Infinity;
  private lastLikeAt = -Infinity;
  private likes = 0;
  private totalCoins = 0;

  receive(event: ReactionEvent, now: number, canShow: boolean): string | null {
    if (event.type === 'gift') this.totalCoins += event.coins;
    if (event.type === 'like') {
      this.likes += event.count;
      if (!canShow || event.count === 0 || now - this.lastLikeAt < 5000) return null;
      this.lastLikeAt = now;
      return '♥ Terima kasih sudah menyukai siaran ini.';
    }
    if (!canShow || now - this.lastThanksAt < 10_000) return null;
    if (event.type === 'gift' && event.count === 0) return null;
    this.lastThanksAt = now;
    return event.type === 'gift' ? 'Terima kasih atas hadiahnya.' : 'Terima kasih sudah mendukung toko virtual.';
  }

  snapshot(): { likes: number; totalCoins: number } {
    return { likes: this.likes, totalCoins: this.totalCoins };
  }
}
