/** Same shape the gateway's POST /latency takes; see gateway/src/latency.ts. */
export interface TurnTiming {
  mode: "ptt" | "handsfree";
  tools: string[];
  firstAudioMs: number;
  confirmMs?: number;
}

/**
 * Times one spoken turn, from the wearer going quiet to hearing a reply.
 * A turn that calls tools isn't over at the first sound, which may only be
 * "let me check", so the confirmation after the last tool is timed as well.
 */
export class TurnTimer {
  private readonly mode: TurnTiming["mode"];
  private startedAt: number | null = null;
  private tools: string[] = [];
  private firstAudioMs: number | undefined;
  private confirmMs: number | undefined;

  constructor(mode: TurnTiming["mode"]) {
    this.mode = mode;
  }

  /** The wearer stopped talking. Drops an unfinished turn: they talked over it. */
  start(now: number): void {
    this.reset();
    this.startedAt = now;
  }

  reset(): void {
    this.startedAt = null;
    this.tools = [];
    this.firstAudioMs = undefined;
    this.confirmMs = undefined;
  }

  toolCalled(name: string): void {
    this.tools.push(name);
    this.confirmMs = undefined; // whatever was said so far, this tool came after it
  }

  /** @param confirms the reply was generated after every tool so far had finished */
  audioStarted(now: number, confirms: boolean): void {
    if (this.startedAt === null) return;
    const elapsed = Math.max(0, now - this.startedAt);
    this.firstAudioMs ??= elapsed;
    if (confirms) this.confirmMs ??= elapsed;
  }

  /** Call when nothing more is coming. Returns the turn once, if it was fully heard. */
  finish(): TurnTiming | null {
    if (this.startedAt === null || this.firstAudioMs === undefined) return null;
    const { mode, tools, firstAudioMs, confirmMs } = this;
    if (tools.length > 0 && confirmMs === undefined) return null;
    this.reset();
    return tools.length > 0
      ? { mode, tools, firstAudioMs, confirmMs }
      : { mode, tools, firstAudioMs };
  }
}
