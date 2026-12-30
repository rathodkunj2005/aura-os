import * as gateway from "./toolBridge.ts";
import type { GatewayConn } from "./toolBridge.ts";
import { concatBytes } from "./wav.ts";
import { base64ToBytes } from "./base64.ts";
import { TurnTimer } from "./turnTimer.ts";
import type { Transport } from "./transports/types.ts";
import { WsTransport } from "./transports/ws.ts";
import { WebRtcTransport } from "./transports/webrtc.ts";

export type SessionMode = "ptt" | "handsfree";

export interface RealtimeCallbacks {
  onStatus: (status: string) => void;
  onTranscript: (role: "user" | "aura", text: string) => void;
  /**
   * Full PCM16@24kHz reply audio (ws mode only; webrtc plays via media track).
   * Resolves once the sound has started.
   */
  onAudioReply: (pcm: Uint8Array) => Promise<void>;
  onError: (err: Error) => void;
}

interface ServerEvent {
  type: string;
  delta?: string;
  transcript?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  response_id?: string;
  response?: { id?: string; status?: string };
  item?: { type?: string; call_id?: string; name?: string };
  error?: { message?: string; code?: string };
}

/** What the session needs from outside; tests swap these. */
export interface SessionDeps {
  gateway: Pick<typeof gateway, "mintToken" | "callTool" | "reportTiming">;
  makeTransport: (mode: SessionMode) => Transport;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const DEFAULT_DEPS: SessionDeps = {
  gateway,
  makeTransport: (mode) => (mode === "handsfree" ? new WebRtcTransport() : new WsTransport()),
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const RECONNECT_DELAYS_MS = [0, 1000, 2000, 5000, 10_000, 30_000, 30_000, 30_000];
/** A connection that lasted this long was a good one, so the next drop starts counting afresh. */
const STABLE_AFTER_MS = 60_000;

/**
 * One conversation with the realtime API.
 *
 * The API allows one response at a time, and refuses `response.create` while
 * one is running. Tool results and new speech both arrive whenever they like,
 * so nothing here sends `response.create` directly: it records what is waiting
 * to be answered, and `respondIfDue` asks once the API is free.
 */
export class RealtimeSession {
  private readonly conn: GatewayConn;
  private readonly cb: RealtimeCallbacks;
  private readonly mode: SessionMode;
  private readonly deps: SessionDeps;
  private readonly idleStatus: string;

  private transport: Transport | null = null;
  /** Goes up whenever a connection starts or ends, so late events from an old one are ignored. */
  private epoch = 0;
  /** Goes up only when the wearer connects or closes, which calls off any reconnecting. */
  private intent = 0;
  private drops = 0;
  private openedAt: number | null = null;

  private responseActive = false;
  private cancelling = false;
  private userSpeaking = false;
  /** Push-to-talk speech that no response has covered yet. */
  private utteranceWaiting = false;
  /** call_id -> tool name, from the call being announced to its result being sent. */
  private runningCalls = new Map<string, string>();
  /** Results sent but not yet covered by a response -> whether the API has confirmed them. */
  private unspokenResults = new Map<string, boolean>();

  private audioChunks: Uint8Array[] = [];
  private readonly timer: TurnTimer;
  /** response id -> whether it came after every tool of the turn had finished. */
  private confirming = new Map<string, boolean>();
  private currentResponse = "";

  constructor(
    conn: GatewayConn,
    cb: RealtimeCallbacks,
    mode: SessionMode = "ptt",
    deps: Partial<SessionDeps> = {},
  ) {
    this.conn = conn;
    this.cb = cb;
    this.mode = mode;
    this.deps = { ...DEFAULT_DEPS, ...deps };
    this.timer = new TurnTimer(mode);
    this.idleStatus = mode === "ptt" ? "ready — hold to talk" : "listening (hands-free)";
  }

  async connect(): Promise<void> {
    this.intent++;
    this.drops = 0;
    await this.open();
  }

  close(): void {
    this.intent++;
    this.teardown();
  }

  private async open(): Promise<void> {
    this.teardown();
    const epoch = this.epoch;
    const live = () => epoch === this.epoch;

    this.cb.onStatus("minting session token…");
    const { value, model } = await this.deps.gateway.mintToken(this.conn, this.mode);
    if (!live()) return;
    this.cb.onStatus("connecting to realtime…");
    const transport = this.deps.makeTransport(this.mode);
    this.transport = transport;
    try {
      await transport.connect(
        { token: value, model },
        {
          onOpen: () => {
            if (!live()) return;
            this.openedAt = this.deps.now();
            this.cb.onStatus(this.idleStatus);
          },
          onClose: () => live() && this.handleDrop(),
          onError: (err) => live() && this.cb.onError(err),
          onEvent: (ev) => live() && this.handleEvent(ev as unknown as ServerEvent),
        },
      );
    } catch (err) {
      if (live()) this.teardown();
      throw err;
    }
    if (!live()) transport.close();
  }

  private teardown(): void {
    this.epoch++;
    this.openedAt = null;
    this.transport?.close();
    this.transport = null;
    this.responseActive = false;
    this.cancelling = false;
    this.userSpeaking = false;
    this.utteranceWaiting = false;
    this.runningCalls.clear();
    this.unspokenResults.clear();
    this.audioChunks = [];
    this.confirming.clear();
    this.timer.reset();
  }

  get connected(): boolean {
    return this.transport?.connected ?? false;
  }

  /** Stop the reply in progress, because the wearer started talking. PTT mode only. */
  interrupt(): void {
    this.audioChunks = [];
    this.timer.reset();
    if (this.responseActive && !this.cancelling) {
      this.cancelling = true;
      this.send({ type: "response.cancel" });
    }
  }

  /** Send one push-to-talk utterance (raw PCM16@24kHz mono, base64). PTT mode only. */
  sendUtterance(pcmBase64: string): void {
    if (!this.transport?.connected) throw new Error("not connected");
    if (this.transport.carriesAudio) return; // hands-free: the media track is the mic
    this.interrupt();
    this.timer.start(this.deps.now());
    this.send({ type: "input_audio_buffer.append", audio: pcmBase64 });
    this.send({ type: "input_audio_buffer.commit" });
    this.utteranceWaiting = true;
    this.cb.onStatus("thinking…");
    this.respondIfDue();
  }

  private send(event: Record<string, unknown>): void {
    this.transport?.send(event);
  }

  /**
   * Ask for a response if something is waiting for one and the API is free.
   * New speech is answered at once, even with a slow tool still running. Tool
   * results wait for each other, and for the wearer to finish talking.
   */
  private respondIfDue(): void {
    if (this.responseActive) return;
    const resultsDue =
      this.unspokenResults.size > 0 && this.runningCalls.size === 0 && !this.userSpeaking;
    if (!this.utteranceWaiting && !resultsDue) return;
    // The API handles our events in order, so this response covers all we've sent.
    this.utteranceWaiting = false;
    this.unspokenResults.clear();
    this.responseActive = true;
    this.send({ type: "response.create" });
  }

  private handleEvent(ev: ServerEvent): void {
    switch (ev.type) {
      case "input_audio_buffer.speech_started":
        this.userSpeaking = true;
        this.cb.onStatus("hearing you…");
        break;

      case "input_audio_buffer.speech_stopped":
        this.userSpeaking = false;
        this.timer.start(this.deps.now());
        // The API answers this speech itself, and any confirmed results with it.
        break;

      case "conversation.item.added":
      case "conversation.item.created":
        if (
          ev.item?.type === "function_call_output" &&
          ev.item.call_id &&
          this.unspokenResults.has(ev.item.call_id)
        ) {
          this.unspokenResults.set(ev.item.call_id, true);
        }
        break;

      case "response.created":
        this.responseActive = true;
        // Started by the API: it covers the results it had already confirmed.
        for (const [callId, confirmed] of this.unspokenResults) {
          if (confirmed) this.unspokenResults.delete(callId);
        }
        this.currentResponse = ev.response?.id ?? "";
        this.confirming.set(
          this.currentResponse,
          this.runningCalls.size === 0 && this.unspokenResults.size === 0,
        );
        break;

      case "response.output_audio.delta":
        if (ev.delta && !this.cancelling) this.audioChunks.push(base64ToBytes(ev.delta));
        break;

      // WebRTC only: the reply is now coming out of the speaker.
      case "output_audio_buffer.started":
        this.markAudio(ev.response_id ?? this.currentResponse);
        break;

      case "response.output_audio_transcript.done":
        if (ev.transcript) this.cb.onTranscript("aura", ev.transcript);
        break;

      case "conversation.item.input_audio_transcription.completed":
        if (ev.transcript) this.cb.onTranscript("user", ev.transcript);
        break;

      case "response.output_item.added":
        if (ev.item?.type === "function_call" && ev.item.call_id && ev.item.name) {
          this.runningCalls.set(ev.item.call_id, ev.item.name);
          // Anything this response says is said before the tool has run.
          this.confirming.set(ev.response_id ?? this.currentResponse, false);
        }
        break;

      case "response.function_call_arguments.done":
        if (ev.call_id) void this.runTool(ev.call_id, ev.arguments ?? "{}", ev.name);
        break;

      case "response.done":
        this.handleResponseDone(ev.response?.id ?? this.currentResponse);
        break;

      case "error":
        this.handleError(ev.error ?? {});
        break;
    }
  }

  private handleResponseDone(responseId: string): void {
    this.responseActive = false;
    this.cancelling = false;
    if (this.audioChunks.length > 0) {
      const pcm = concatBytes(this.audioChunks);
      this.audioChunks = [];
      const epoch = this.epoch;
      this.cb.onAudioReply(pcm).then(
        () => epoch === this.epoch && this.markAudio(responseId),
        (err: Error) => epoch === this.epoch && this.cb.onError(err),
      );
    }
    this.respondIfDue();
    if (this.isIdle()) this.cb.onStatus(this.idleStatus);
    this.finishTurn();
  }

  private handleError(error: { message?: string; code?: string }): void {
    if (error.code === "conversation_already_has_active_response") {
      // Lost a race with a response the API started by itself. Ask again after it.
      this.responseActive = true;
      this.utteranceWaiting = true;
      return;
    }
    if (error.code === "response_cancel_not_active") return; // it finished first
    this.cb.onError(new Error(error.message ?? "realtime error"));
  }

  private isIdle(): boolean {
    return (
      !this.responseActive &&
      !this.userSpeaking &&
      this.runningCalls.size === 0 &&
      this.unspokenResults.size === 0
    );
  }

  private markAudio(responseId: string): void {
    this.timer.audioStarted(this.deps.now(), this.confirming.get(responseId) ?? false);
    this.finishTurn();
  }

  private finishTurn(): void {
    if (!this.isIdle()) return;
    const timing = this.timer.finish();
    if (!timing) return;
    this.confirming.clear();
    // Only a measurement: losing one must never bother the wearer.
    this.deps.gateway.reportTiming(this.conn, timing).catch(() => {});
  }

  private async runTool(callId: string, rawArgs: string, name?: string): Promise<void> {
    const toolName = name ?? this.runningCalls.get(callId);
    if (!toolName) {
      this.cb.onError(new Error(`function call ${callId} with unknown tool name`));
      return;
    }
    const epoch = this.epoch;
    this.runningCalls.set(callId, toolName);
    this.timer.toolCalled(toolName);
    this.cb.onStatus(`running ${toolName}…`);
    let output: string;
    try {
      output = await this.deps.gateway.callTool(this.conn, toolName, JSON.parse(rawArgs));
    } catch (err) {
      output = `Tool failed: ${(err as Error).message}`;
    }
    this.cb.onTranscript("aura", `[${toolName}] ${output}`);
    if (epoch !== this.epoch) return; // the conversation that asked is gone
    this.runningCalls.delete(callId);
    this.unspokenResults.set(callId, false);
    this.send({
      type: "conversation.item.create",
      item: { type: "function_call_output", call_id: callId, output },
    });
    this.respondIfDue();
  }

  /**
   * The connection ended and nobody asked it to. OpenAI closes every session
   * at 60 minutes, so hands-free has to come back by itself: the phone is in a
   * pocket. Push-to-talk has the wearer looking at the button, so it just says so.
   */
  private handleDrop(): void {
    const lasted = this.openedAt === null ? 0 : this.deps.now() - this.openedAt;
    if (lasted > STABLE_AFTER_MS) this.drops = 0;
    this.teardown();
    if (this.mode === "handsfree") void this.reconnect();
    else this.cb.onStatus("disconnected");
  }

  private async reconnect(): Promise<void> {
    const intent = this.intent;
    while (this.drops < RECONNECT_DELAYS_MS.length) {
      this.cb.onStatus("reconnecting…");
      await this.deps.sleep(RECONNECT_DELAYS_MS[this.drops++]);
      if (intent !== this.intent) return;
      try {
        await this.open();
        return; // if this one drops too, handleDrop carries on from the same count
      } catch {
        if (intent !== this.intent) return;
      }
    }
    this.cb.onStatus("disconnected — tap connect");
  }
}
