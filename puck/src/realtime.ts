import { callTool, mintToken, type GatewayConn } from "./toolBridge";
import { concatBytes } from "./wav";
import { base64ToBytes } from "./base64";
import type { Transport, TransportKind } from "./transports/types";
import { WsTransport } from "./transports/ws";
import { WebRtcTransport } from "./transports/webrtc";

export type SessionMode = "ptt" | "handsfree";

export interface RealtimeCallbacks {
  onStatus: (status: string) => void;
  onTranscript: (role: "user" | "aura", text: string) => void;
  /** Full PCM16@24kHz reply audio (ws mode only; webrtc plays via media track). */
  onAudioReply: (pcm: Uint8Array) => void;
  onError: (err: Error) => void;
}

interface ServerEvent {
  type: string;
  delta?: string;
  transcript?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  item?: { type?: string; call_id?: string; name?: string };
  error?: { message?: string };
}

const TRANSPORT_FOR_MODE: Record<SessionMode, TransportKind> = {
  ptt: "ws",
  handsfree: "webrtc",
};

export class RealtimeSession {
  private transport: Transport | null = null;
  private audioChunks: Uint8Array[] = [];
  private pendingCalls = new Map<string, string>(); // call_id -> tool name
  private readonly idleStatus: string;

  constructor(
    private conn: GatewayConn,
    private cb: RealtimeCallbacks,
    private mode: SessionMode = "ptt",
  ) {
    this.idleStatus = mode === "ptt" ? "ready — hold to talk" : "listening (hands-free)";
  }

  async connect(): Promise<void> {
    this.cb.onStatus("minting session token…");
    const { value, model } = await mintToken(this.conn, this.mode);
    this.cb.onStatus("connecting to realtime…");
    this.transport =
      TRANSPORT_FOR_MODE[this.mode] === "webrtc" ? new WebRtcTransport() : new WsTransport();
    await this.transport.connect(
      { token: value, model },
      {
        onOpen: () => this.cb.onStatus(this.idleStatus),
        onClose: () => this.cb.onStatus("disconnected"),
        onError: (err) => this.cb.onError(err),
        onEvent: (ev) => this.handleEvent(ev as unknown as ServerEvent),
      },
    );
  }

  close(): void {
    this.transport?.close();
    this.transport = null;
  }

  get connected(): boolean {
    return this.transport?.connected ?? false;
  }

  /** Send one push-to-talk utterance (raw PCM16@24kHz mono, base64). PTT mode only. */
  sendUtterance(pcmBase64: string): void {
    if (!this.transport?.connected) throw new Error("not connected");
    if (this.transport.carriesAudio) return; // hands-free: the media track is the mic
    this.send({ type: "input_audio_buffer.append", audio: pcmBase64 });
    this.send({ type: "input_audio_buffer.commit" });
    this.send({ type: "response.create" });
    this.cb.onStatus("thinking…");
  }

  private send(event: Record<string, unknown>): void {
    this.transport?.send(event);
  }

  private handleEvent(ev: ServerEvent): void {
    switch (ev.type) {
      case "input_audio_buffer.speech_started":
        this.cb.onStatus("hearing you…");
        break;

      case "response.output_audio.delta":
        if (ev.delta) this.audioChunks.push(base64ToBytes(ev.delta));
        break;

      case "response.output_audio_transcript.done":
        if (ev.transcript) this.cb.onTranscript("aura", ev.transcript);
        break;

      case "conversation.item.input_audio_transcription.completed":
        if (ev.transcript) this.cb.onTranscript("user", ev.transcript);
        break;

      case "response.output_item.added":
        if (ev.item?.type === "function_call" && ev.item.call_id && ev.item.name) {
          this.pendingCalls.set(ev.item.call_id, ev.item.name);
        }
        break;

      case "response.function_call_arguments.done":
        if (ev.call_id) void this.runTool(ev.call_id, ev.arguments ?? "{}", ev.name);
        break;

      case "response.done":
        if (this.audioChunks.length > 0) {
          this.cb.onAudioReply(concatBytes(this.audioChunks));
          this.audioChunks = [];
        }
        if (this.pendingCalls.size === 0) this.cb.onStatus(this.idleStatus);
        break;

      case "error":
        this.cb.onError(new Error(ev.error?.message ?? "realtime error"));
        break;
    }
  }

  private async runTool(callId: string, rawArgs: string, name?: string): Promise<void> {
    const toolName = name ?? this.pendingCalls.get(callId);
    this.pendingCalls.delete(callId);
    if (!toolName) {
      this.cb.onError(new Error(`function call ${callId} with unknown tool name`));
      return;
    }
    this.cb.onStatus(`running ${toolName}…`);
    let output: string;
    try {
      output = await callTool(this.conn, toolName, JSON.parse(rawArgs));
    } catch (err) {
      output = `Tool failed: ${(err as Error).message}`;
    }
    this.cb.onTranscript("aura", `[${toolName}] ${output}`);
    this.send({
      type: "conversation.item.create",
      item: { type: "function_call_output", call_id: callId, output },
    });
    this.send({ type: "response.create" });
  }
}
