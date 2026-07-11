import type { ConnectOptions, Transport, TransportCallbacks } from "./types";

interface RTCDataChannelLike {
  readyState: string;
  send(data: string): void;
  addEventListener(type: string, listener: (ev: { data?: unknown }) => void): void;
}

interface RTCPeerConnectionLike {
  addTrack(track: unknown, stream: unknown): void;
  createDataChannel(label: string): RTCDataChannelLike;
  createOffer(options?: unknown): Promise<{ sdp: string; type: string }>;
  setLocalDescription(desc: unknown): Promise<void>;
  setRemoteDescription(desc: unknown): Promise<void>;
  close(): void;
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
  private pc: RTCPeerConnectionLike | null = null;
  private dc: RTCDataChannelLike | null = null;
  private open = false;
  readonly carriesAudio = true;

  async connect(opts: ConnectOptions, cb: TransportCallbacks): Promise<void> {
    let webrtc: {
      RTCPeerConnection: new (config: unknown) => RTCPeerConnectionLike;
      mediaDevices: { getUserMedia(c: unknown): Promise<{ getAudioTracks(): unknown[] }> };
    };
    try {
      webrtc = require("react-native-webrtc");
    } catch {
      throw new Error("hands-free needs a dev build (react-native-webrtc); use PTT in Expo Go");
    }

    const pc = new webrtc.RTCPeerConnection({ iceServers: [] });
    this.pc = pc;

    const stream = await webrtc.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);

    const dc = pc.createDataChannel("oai-events");
    this.dc = dc;
    dc.addEventListener("open", () => {
      this.open = true;
      cb.onOpen();
    });
    dc.addEventListener("close", () => {
      this.open = false;
      cb.onClose();
    });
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
    await pc.setRemoteDescription({ type: "answer", sdp: answer });
  }

  send(event: Record<string, unknown>): void {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(event));
  }

  close(): void {
    this.pc?.close();
    this.pc = null;
    this.dc = null;
    this.open = false;
  }

  get connected(): boolean {
    return this.open;
  }
}
