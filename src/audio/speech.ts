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
  private utterance: SpeechSynthesisUtterance | null = null;
  private readonly engine: SpeechSynthesis | undefined;
  private readonly loadVoices = (): void => {
    try {
      this.voices = this.engine?.getVoices() ?? [];
    } catch {
      this.voices = [];
    }
  };

  constructor(private readonly onCaption: (speaker: string, text: string) => void) {
    this.engine = window.speechSynthesis;
    this.loadVoices();
    this.engine?.addEventListener?.('voiceschanged', this.loadVoices);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isSpeaking(): boolean {
    return this.finishPending !== null;
  }

  get hasIndonesianVoice(): boolean {
    return this.voices.some((voice) => /^id(?:[-_]|$)/i.test(voice.lang));
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.unlock();
      this.loadVoices();
    } else {
      this.cancel();
    }
  }

  unlock(): void {
    this.unlocked = true;
  }

  /** Finish a readable caption even if the native engine never starts or errors. */
  speak(req: SpeechRequest): Promise<void> {
    this.cancel();
    const voice = this.voices.find((item) => /^id(?:[-_]|$)/i.test(item.lang));
    this.onCaption(req.speaker, req.text);
    const captionMs = Math.min(12_000, Math.max(1800, req.text.length * 70));

    return new Promise((resolve) => {
      let timer = 0;
      let done = false;
      const startedAt = performance.now();
      const finish = (): void => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (this.utterance) {
          this.utterance.onend = null;
          this.utterance.onerror = null;
          this.utterance = null;
        }
        if (this.finishPending === finish) this.finishPending = null;
        resolve();
      };
      const captionOnly = (): void => {
        window.clearTimeout(timer);
        timer = window.setTimeout(finish, Math.max(0, captionMs - (performance.now() - startedAt)));
      };
      this.finishPending = finish;
      if (!this.enabled || !this.unlocked || !this.engine || !voice) {
        captionOnly();
        return;
      }
      try {
        const utterance = new SpeechSynthesisUtterance(req.text);
        this.utterance = utterance;
        utterance.lang = req.locale ?? 'id-ID';
        utterance.voice = voice;
        const rate = req.rate ?? 1.02;
        utterance.rate = req.text.length > 110 ? Math.max(rate, 1.4) : rate;
        utterance.pitch = req.pitch ?? 0.95;
        utterance.onend = finish;
        utterance.onerror = captionOnly;
        timer = window.setTimeout(() => this.cancel(), Math.min(12_000, Math.max(5000, req.text.length * 130 + 2500)));
        this.engine.speak(utterance);
      } catch {
        captionOnly();
      }
    });
  }

  cancel(): void {
    const hadAudio = this.utterance !== null;
    this.finishPending?.();
    if (hadAudio) {
      try {
        this.engine?.cancel();
      } catch {
        // A failed platform bridge must leave caption-only mode available.
      }
    }
  }

  dispose(): void {
    this.cancel();
    this.engine?.removeEventListener?.('voiceschanged', this.loadVoices);
    this.onCaption('', '');
  }
}
