export interface SpeechRequest {
  speaker: string;
  text: string;
  pitch?: number;
  rate?: number;
  locale?: string;
}

export class SpeechService {
  private enabled = false;
  private unlocked = false;
  private voices: SpeechSynthesisVoice[] = [];
  private finishPending: (() => void) | null = null;

  constructor(private readonly onCaption: (speaker: string, text: string) => void) {
    if ('speechSynthesis' in window) {
      const load = () => {
        this.voices = window.speechSynthesis.getVoices();
      };
      load();
      window.speechSynthesis.addEventListener?.('voiceschanged', load);
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) this.unlocked = true;
    if (!enabled) this.cancel();
  }

  unlock(): void {
    this.unlocked = true;
  }

  /**
   * Speaks the line and resolves when the utterance actually finishes (or after
   * a readable caption duration when TTS is unavailable/disabled). Callers can
   * await this so the next line or scene never cuts an explanation short.
   */
  speak(req: SpeechRequest): Promise<void> {
    this.onCaption(req.speaker, req.text);
    this.resolvePending();
    if (!this.enabled || !this.unlocked || !('speechSynthesis' in window)) {
      const captionMs = Math.min(12000, Math.max(1800, req.text.length * 70));
      return new Promise((resolve) => {
        let timer = 0;
        const finish = (): void => {
          window.clearTimeout(timer);
          if (this.finishPending === finish) this.finishPending = null;
          resolve();
        };
        timer = window.setTimeout(finish, captionMs);
        this.finishPending = finish;
      });
    }
    return new Promise((resolve) => {
      let done = false;
      let timer = 0;
      const finish = (): void => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (this.finishPending === finish) this.finishPending = null;
        resolve();
      };
      this.finishPending = finish;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(req.text);
        u.lang = req.locale ?? 'id-ID';
        const baseRate = req.rate ?? 1.02;
        u.rate = req.text.length > 110 ? Math.max(baseRate, 1.4) : baseRate;
        u.pitch = req.pitch ?? 0.95;
        const voice = this.voices.find((v) => v.lang.toLowerCase().startsWith('id'));
        if (voice) u.voice = voice;
        u.onend = finish;
        u.onerror = finish;
        const safetyMs = Math.max(5000, req.text.length * 180 + 3000);
        timer = window.setTimeout(finish, safetyMs);
        window.speechSynthesis.speak(u);
      } catch {
        finish();
      }
    });
  }

  private resolvePending(): void {
    const pending = this.finishPending;
    this.finishPending = null;
    if (pending) pending();
  }

  cancel(): void {
    this.resolvePending();
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  dispose(): void {
    this.cancel();
    this.onCaption('', '');
  }
}
