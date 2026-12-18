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

  speak(req: SpeechRequest): void {
    this.onCaption(req.speaker, req.text);
    if (!this.enabled || !this.unlocked || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(req.text);
      u.lang = req.locale ?? 'id-ID';
      u.rate = req.rate ?? 1.02;
      u.pitch = req.pitch ?? 0.95;
      const voice = this.voices.find((v) => v.lang.toLowerCase().startsWith('id'));
      if (voice) u.voice = voice;
      window.speechSynthesis.speak(u);
    } catch {
      // Caption remains as fallback.
    }
  }

  cancel(): void {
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
