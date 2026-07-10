import { callTool, mintToken, type GatewayConn } from "./toolBridge";
import { concatBytes } from "./wav";
import { base64ToBytes } from "./base64";

export interface RealtimeCallbacks {
  onStatus: (status: string) => void;
  onTranscript: (role: "user" | "aura", text: string) => void;
  /** Full PCM16@24kHz reply audio, ready to wrap as WAV and play. */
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

/**
 * WebSocket transport to the OpenAI Realtime API, authenticated with an
 * ephemeral token minted by the Aura gateway. Push-to-talk half-duplex:
 * WS works inside Expo Go with no native modules. WebRTC (true full-duplex,
 * lower latency) needs a dev build and is the documented upgrade path.
 */
export class RealtimeSession {
  private ws: WebSocket | null = null;
  private audioChunks: Uint8Array[] = [];
  private pendingCalls = new Map<string, string>(); // call_id -> tool name

  constructor(
    private conn: GatewayConn,
    private cb: RealtimeCallbacks,
  ) {}

  async connect(): Promise<void> {
    this.cb.onStatus("minting session token…");
    const { value, model } = await mintToken(this.conn);
    this.cb.onStatus("connecting to realtime…");
    const url = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`;
    // React Native's WebSocket supports a headers option at runtime; the TS
    // types only declare the browser two-arg signature, hence the cast.
    const RNWebSocket = WebSocket as unknown as new (
      url: string,
      protocols: string | string[] | null,
      options: { headers: Record<string, string> },
    ) => WebSocket;
    this.ws = new RNWebSocket(url, null, {
      headers: { Authorization: `Bearer ${value}` },
    });
    this.ws.onopen = () => this.cb.onStatus("ready — hold to talk");
    this.ws.onerror = () => this.cb.onError(new Error("realtime socket error"));
    this.ws.onclose = () => this.cb.onStatus("disconnected");
    this.ws.onmessage = (e) => {
      try {
        this.handleEvent(JSON.parse(String(e.data)) as ServerEvent);
      } catch (err) {
        this.cb.onError(err as Error);
      }
    };
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Send one push-to-talk utterance (raw PCM16@24kHz mono, base64). */
  sendUtterance(pcmBase64: string): void {
    if (!this.connected) throw new Error("not connected");
    this.send({ type: "input_audio_buffer.append", audio: pcmBase64 });
    this.send({ type: "input_audio_buffer.commit" });
    this.send({ type: "response.create" });
    this.cb.onStatus("thinking…");
  }

  private send(event: Record<string, unknown>): void {
    this.ws?.send(JSON.stringify(event));
  }

  private handleEvent(ev: ServerEvent): void {
    switch (ev.type) {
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
        if (this.pendingCalls.size === 0) this.cb.onStatus("ready — hold to talk");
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
