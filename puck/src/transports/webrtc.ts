import type { ConnectOptions, Transport, TransportCallbacks } from "./types.ts";

interface TrackLike {
  stop(): void;
}

interface EventTargetLike {
  addEventListener(type: string, listener: (ev: { data?: unknown }) => void): void;
}

interface DataChannelLike extends EventTargetLike {
  readyState: string;
  send(data: string): void;
}

interface PeerConnectionLike extends EventTargetLike {
  connectionState: string;
  addTrack(track: unknown, stream: unknown): void;
  createDataChannel(label: string): DataChannelLike;
  createOffer(options?: unknown): Promise<{ sdp: string; type: string }>;
  setLocalDescription(desc: unknown): Promise<void>;
  setRemoteDescription(desc: unknown): Promise<void>;
  close(): void;
}

/** The part of react-native-webrtc used here. */
export interface WebRtcModule {
  RTCPeerConnection: new (config: unknown) => PeerConnectionLike;
  mediaDevices: { getUserMedia(c: unknown): Promise<{ getAudioTracks(): TrackLike[] }> };
}

function loadWebRtc(): WebRtcModule {
  try {
    return require("react-native-webrtc");
  } catch {
    throw new Error("hands-free needs a dev build (react-native-webrtc); use PTT in Expo Go");
  }
}

/**
 * Full-duplex transport: mic and speaker ride the WebRTC media track (the
 * phone routes both to paired glasses/earbuds automatically), JSON events
 * ride the "oai-events" data channel, and server-side VAD handles turns —
 * no push-to-talk. Requires react-native-webrtc, i.e. an Expo dev build:
 *   npx expo prebuild && npx expo run:ios
 * The module is loaded lazily so Expo Go can still import this file.
 */
export class WebRtcTransport implements Transport {
  private readonly load: () => WebRtcModule;
  private pc: PeerConnectionLike | null = null;
  private dc: DataChannelLike | null = null;
  private mic: TrackLike[] = [];
  private closed = false;
  readonly carriesAudio = true;

  constructor(load: () => WebRtcModule = loadWebRtc) {
    this.load = load;
  }

  async connect(opts: ConnectOptions, cb: TransportCallbacks): Promise<void> {
    try {
      await this.negotiate(opts, cb);
    } catch (err) {
      this.close(); // never leave the mic open behind a failed connection
      throw err;
    }
  }

  private async negotiate(opts: ConnectOptions, cb: TransportCallbacks): Promise<void> {
    const webrtc = this.load();
    const pc = new webrtc.RTCPeerConnection({ iceServers: [] });
    this.pc = pc;

    const stream = await webrtc.mediaDevices.getUserMedia({ audio: true });
    this.mic = stream.getAudioTracks();
    if (this.closed) throw new Error("connection was closed");
    for (const track of this.mic) pc.addTrack(track, stream);

    const dropped = () => {
      if (this.closed) return; // our own close(), or already reported
      this.close();
      cb.onClose();
    };
    // Losing the network kills the peer connection without closing the channel.
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") dropped();
    });

    const dc = pc.createDataChannel("oai-events");
    this.dc = dc;
    dc.addEventListener("open", cb.onOpen);
    dc.addEventListener("close", dropped);
    dc.addEventListener("message", (ev) => {
      try {
        cb.onEvent(JSON.parse(String(ev.data)) as Record<string, unknown>);
      } catch (err) {
        cb.onError(err as Error);
      }
    });

    const offer = await pc.createOffer({});
    await pc.setLocalDescription(offer);

    const resp = await fetch(
      `https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(opts.model)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.token}`,
          "content-type": "application/sdp",
        },
        body: offer.sdp,
      },
    );
    if (!resp.ok) throw new Error(`realtime SDP exchange failed (${resp.status})`);
    const answer = await resp.text();
    if (this.closed) throw new Error("connection was closed");
    await pc.setRemoteDescription({ type: "answer", sdp: answer });
  }

  send(event: Record<string, unknown>): void {
    if (this.connected) this.dc?.send(JSON.stringify(event));
  }

  close(): void {
    this.closed = true;
    // Closing the connection alone leaves the phone recording.
    for (const track of this.mic) track.stop();
    this.mic = [];
    this.pc?.close();
    this.pc = null;
    this.dc = null;
  }

  get connected(): boolean {
    return this.dc?.readyState === "open";
  }
}
