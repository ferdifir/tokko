import { parseLinkTokEvent, type ParseResult } from './parser';

export interface LinkTokClientCallbacks {
  onStatus: (text: string) => void;
  onOpen: (port: number) => void;
  onClose: () => void;
  onEvent: (result: ParseResult, raw: string) => void;
}

export class LinkTokClient {
  private enabled = false;
  private ws: WebSocket | null = null;
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ports: number[] = [];

  constructor(private readonly callbacks: LinkTokClientCallbacks) {
    const arr: number[] = [];
    if (typeof location !== 'undefined' && location.hostname === '127.0.0.1' && /^808[0-9]$/.test(location.port)) {
      arr.push(Number(location.port));
    }
    for (let i = 8080; i <= 8089; i++) if (!arr.includes(i)) arr.push(i);
    this.ports = arr;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.connect(0);
  }

  stop(): void {
    this.enabled = false;
    this.generation += 1;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onClose();
    this.callbacks.onStatus('Mode demo lokal • tidak terhubung');
  }

  private connect(i: number): void {
    if (!this.enabled) return;
    const gen = ++this.generation;
    if (i >= this.ports.length) {
      this.callbacks.onStatus('LinkTok belum ditemukan; coba ulang…');
      this.timer = setTimeout(() => this.connect(0), 2500);
      return;
    }
    const port = this.ports[i]!;
    this.callbacks.onStatus(`Mencoba LinkTok port ${port}…`);
    let socket: WebSocket;
    try {
      socket = new WebSocket(`ws://127.0.0.1:${port}/live`);
    } catch {
      this.timer = setTimeout(() => this.connect(i + 1), 400);
      return;
    }
    this.ws = socket;
    let opened = false;
    let done = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const fail = (): void => {
      if (done || gen !== this.generation || !this.enabled) return;
      done = true;
      if (timeout) clearTimeout(timeout);
      try {
        socket.close();
      } catch {
        // ignore
      }
      this.timer = setTimeout(() => this.connect(opened ? 0 : i + 1), opened ? 2500 : 180);
    };
    timeout = setTimeout(fail, 1500);
    socket.onopen = () => {
      if (gen !== this.generation) return;
      opened = true;
      if (timeout) clearTimeout(timeout);
      this.callbacks.onStatus(`Terhubung ke LinkTok :${port} • simulasi visual`);
      this.callbacks.onOpen(port);
    };
    socket.onclose = fail;
    socket.onerror = fail;
    socket.onmessage = (e) => {
      if (gen !== this.generation) return;
      if (typeof e.data !== 'string') return;
      const result = parseLinkTokEvent(e.data);
      this.callbacks.onEvent(result, e.data);
    };
  }
}
