import { join } from "node:path";
import { HttpError } from "./errors.ts";
import { JsonlFile } from "./jsonl.ts";

/** docs/roadmap.md, phase 0: a tool-calling turn, end to end. */
export const TARGET_MS = 2000;

/** One spoken turn, timed on the puck. All times count from when the wearer stopped talking. */
export interface TurnTiming {
  mode: "ptt" | "handsfree";
  /** Tools the turn called, in order. Empty for a plain answer. */
  tools: string[];
  /** First reply audio of any kind, which may be just "let me check". */
  firstAudioMs: number;
  /** First reply audio after the last tool finished: the spoken confirmation. Tool turns only. */
  confirmMs?: number;
}

export interface LatencyGroup {
  label: string;
  turns: number;
  p50: number;
  p95: number;
  withinTarget: number;
}

const MAX_MS = 10 * 60 * 1000;

function ms(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_MS) {
    throw new HttpError(400, `${name} must be a number of milliseconds`);
  }
  return Math.round(value);
}

export function parseTiming(body: Record<string, unknown>): TurnTiming {
  const { mode, tools } = body;
  if (mode !== "ptt" && mode !== "handsfree") {
    throw new HttpError(400, "mode must be ptt or handsfree");
  }
  if (
    !Array.isArray(tools) ||
    tools.length > 20 ||
    !tools.every((t) => typeof t === "string" && /^\w{1,64}$/.test(t))
  ) {
    throw new HttpError(400, "tools must be a list of tool names");
  }
  const timing: TurnTiming = { mode, tools, firstAudioMs: ms(body.firstAudioMs, "firstAudioMs") };
  if (tools.length > 0) timing.confirmMs = ms(body.confirmMs, "confirmMs");
  return timing;
}

/** Nearest-rank percentile: always a turn that really happened, never an average of two. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) throw new Error("percentile of nothing");
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** Plain answers and tool turns are different problems, so they never share a percentile. */
export function summarize(timings: TurnTiming[]): LatencyGroup[] {
  const groups = new Map<string, number[]>();
  for (const t of timings) {
    const label = `${t.mode}, ${t.tools.length > 0 ? "with a tool" : "plain answer"}`;
    const value = t.confirmMs ?? t.firstAudioMs;
    groups.set(label, [...(groups.get(label) ?? []), value]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, values]) => ({
      label,
      turns: values.length,
      p50: percentile(values, 50),
      p95: percentile(values, 95),
      withinTarget: values.filter((v) => v < TARGET_MS).length,
    }));
}

export class LatencyLog {
  private readonly log: JsonlFile<TurnTiming & { ts: string }>;

  constructor(dataDir: string) {
    this.log = new JsonlFile(join(dataDir, "latency.jsonl"));
  }

  append(timing: TurnTiming): Promise<void> {
    return this.log.append({ ts: new Date().toISOString(), ...timing });
  }

  read(limit = 1000): Promise<TurnTiming[]> {
    return this.log.read(limit);
  }
}
