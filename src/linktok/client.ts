import { parseLinkTokEvent, type ParseResult } from './parser';

type ConnectionState = 'connecting' | 'open' | 'closed';

export interface LinkTokClientCallbacks {
  onLog?: (level: 'info' | 'warn', message: string) => void;
  onStatus: (text: string) => void;
  onState: (state: ConnectionState, port?: number) => void;
  onEvent: (result: ParseResult) => void;
}

const PORT_KEY = 'tokko.linktok.port';
const PORTS = Array.from({ length: 10 }, (_, i) => 8080 + i);

function savedPort(): number {
  try {
    return Number(localStorage.getItem(PORT_KEY));
  } catch {
    return 0;
  }
}

export class LinkTokClient {
  private enabled = false;
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly callbacks: LinkTokClientCallbacks) {}

  get isEnabled(): boolean {
    return this.enabled;
  }

  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.scan();
  }

  stop(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.closeSocket();
    this.callbacks.onState('closed');
    this.callbacks.onStatus('Mode demo lokal');
  }

  private closeSocket(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const socket = this.ws;
    this.ws = null;
    socket?.close();
  }

  private scan(): void {
    const originPort = location.hostname === '127.0.0.1' ? Number(location.port) : 0;
    const ports = [...new Set([originPort, savedPort(), ...PORTS])].filter((port) => PORTS.includes(port));
    this.callbacks.onState('connecting');
    this.probe(ports, 0);
  }

  private probe(ports: number[], index: number): void {
    if (!this.enabled) return;
    const port = ports[index];
    if (port === undefined) {
      this.callbacks.onStatus('LinkTok belum ditemukan. Mencoba lagi…');
      this.timer = setTimeout(() => this.scan(), 2500);
      return;
    }

    this.callbacks.onStatus(`Mencoba LinkTok port ${port}…`);
    let socket: WebSocket;
    try {
      socket = new WebSocket(`ws://127.0.0.1:${port}/live`);
    } catch {
      this.timer = setTimeout(() => this.probe(ports, index + 1), 180);
      return;
    }

    this.ws = socket;
    let opened = false;
    const fail = (): void => {
      if (this.ws !== socket) return;
      this.closeSocket();
      if (opened) {
        this.callbacks.onState('closed');
        this.callbacks.onStatus('LinkTok terputus. Menyambungkan ulang…');
        this.timer = setTimeout(() => this.scan(), 2500);
      } else {
        this.timer = setTimeout(() => this.probe(ports, index + 1), 180);
      }
    };
    this.timer = setTimeout(fail, 1500);
    socket.onopen = () => {
      if (this.ws !== socket || opened) return;
      opened = true;
      clearTimeout(this.timer);
      try {
        localStorage.setItem(PORT_KEY, String(port));
      } catch {
        // Storage can be unavailable in private browsing.
      }
      this.callbacks.onStatus(`LinkTok :${port} tersambung`);
      this.callbacks.onState('open', port);
    };
    socket.onclose = fail;
    socket.onerror = fail;
    socket.onmessage = ({ data }) => {
      if (this.ws !== socket || !opened) return;
      if (typeof data === 'string') {
        this.callbacks.onLog?.('info', `<- ${data.slice(0, 200)}`);
        this.callbacks.onEvent(parseLinkTokEvent(data));
      } else {
        this.callbacks.onLog?.('warn', '<- non-text frame');
        this.callbacks.onEvent({ ok: false, kind: 'invalid', reason: 'expected text frame' });
      }
    };
  }
}
