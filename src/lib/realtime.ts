import { getInMemoryAuthToken } from './api';

export type RealtimeEventHandler = (event: string, payload: unknown) => void;

export class RealtimeClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private pollTimer: number | null = null;
  private closedManually = false;
  private attempt = 0;
  private consecutiveWsFailures = 0;
  private pollMode = false;
  private onEvent: RealtimeEventHandler;
  private onStatusChange?: (connected: boolean) => void;
  private onReconnect?: () => void;
  private hasConnectedOnce = false;

  constructor(options: {
    onEvent: RealtimeEventHandler;
    onStatusChange?: (connected: boolean) => void;
    onReconnect?: () => void;
  }) {
    this.onEvent = options.onEvent;
    this.onStatusChange = options.onStatusChange;
    this.onReconnect = options.onReconnect;
  }

  connect(): void {
    this.closedManually = false;
    void this.initTransport();
  }

  private async initTransport(): Promise<void> {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (this.closedManually) return;
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; realtime?: string };
        if (data.realtime === 'poll') {
          this.startPolling();
          return;
        }
      }
    } catch {
      // Fall back to trying WebSocket first
    }

    if (!this.closedManually) {
      this.openSocket();
    }
  }

  private startPolling(): void {
    if (this.closedManually || this.pollTimer !== null) return;
    this.pollMode = true;
    this.onStatusChange?.(true);

    this.pollTimer = window.setInterval(() => {
      if (this.closedManually) return;
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        this.onReconnect?.();
      }
    }, 2500);
  }

  private openSocket(): void {
    if (this.pollMode || this.closedManually) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getInMemoryAuthToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    const url = `${proto}//${window.location.host}/ws${qs}`;

    const ws = new WebSocket(url);
    this.ws = ws;
    let opened = false;

    ws.onopen = () => {
      opened = true;
      this.consecutiveWsFailures = 0;
      const wasReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.attempt = 0;
      this.onStatusChange?.(true);

      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25_000);

      if (wasReconnect) {
        this.onReconnect?.();
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as { event: string; payload: unknown };
        if (msg.event && msg.event !== 'pong') {
          this.onEvent(msg.event, msg.payload);
        }
      } catch {
        // Ignore invalid frames
      }
    };

    ws.onclose = () => {
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.ws = null;

      if (!opened) {
        this.consecutiveWsFailures += 1;
      }

      if (this.closedManually) {
        this.onStatusChange?.(false);
        return;
      }

      // If WebSockets are unavailable (e.g., serverless deployment), switch cleanly to polling
      if (this.consecutiveWsFailures >= 2) {
        this.startPolling();
        return;
      }

      this.onStatusChange?.(false);
      const delayMs = Math.min(15_000, 1000 * Math.pow(1.5, this.attempt));
      this.attempt += 1;
      this.reconnectTimer = window.setTimeout(() => this.openSocket(), delayMs);
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  sendTyping(isTyping: boolean): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'chat:typing', isTyping }));
    }
  }

  disconnect(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
