export interface TransportCallbacks {
  onOpen: () => void;
  onEvent: (event: Record<string, unknown>) => void;
  onClose: () => void;
  onError: (err: Error) => void;
}

export interface ConnectOptions {
  token: string;
  model: string;
}

/**
 * A realtime session transport. Two implementations:
 * - ws: half-duplex push-to-talk; runs in Expo Go, no native modules
 * - webrtc: full-duplex hands-free with server VAD; needs a dev build
 */
export interface Transport {
  connect(opts: ConnectOptions, cb: TransportCallbacks): Promise<void>;
  send(event: Record<string, unknown>): void;
  close(): void;
  readonly connected: boolean;
  /** True when the transport carries mic/speaker audio itself (WebRTC media track). */
  readonly carriesAudio: boolean;
}

export type TransportKind = "ws" | "webrtc";
