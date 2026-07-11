import type { ConnectOptions, Transport, TransportCallbacks } from "./types";

export class WsTransport implements Transport {
  private ws: WebSocket | null = null;
  readonly carriesAudio = false;

  async connect(opts: ConnectOptions, cb: TransportCallbacks): Promise<void> {
    const url = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(opts.model)}`;
    // React Native's WebSocket supports a headers option at runtime; the TS
    // types only declare the browser two-arg signature, hence the cast.
    const RNWebSocket = WebSocket as unknown as new (
      url: string,
      protocols: string | string[] | null,
      options: { headers: Record<string, string> },
    ) => WebSocket;
    this.ws = new RNWebSocket(url, null, {
      headers: { Authorization: `Bearer ${opts.token}` },
    });
    this.ws.onopen = cb.onOpen;
    this.ws.onclose = cb.onClose;
    this.ws.onerror = () => cb.onError(new Error("realtime socket error"));
    this.ws.onmessage = (e) => {
      try {
        cb.onEvent(JSON.parse(String(e.data)) as Record<string, unknown>);
      } catch (err) {
        cb.onError(err as Error);
      }
    };
  }

  send(event: Record<string, unknown>): void {
    this.ws?.send(JSON.stringify(event));
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}
