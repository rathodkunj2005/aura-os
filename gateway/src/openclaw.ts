import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HttpError } from "./errors.ts";

const execFileAsync = promisify(execFile);

export interface AgentRunner {
  run(message: string): Promise<string>;
}

/**
 * Adapter to a local OpenClaw install via its CLI (`openclaw agent`), which
 * talks to the running gateway on 127.0.0.1. The CLI is the stable surface;
 * OpenClaw's WebSocket protocol is not a published contract.
 */
export class OpenClawRunner implements AgentRunner {
  private readonly sessionId: string;
  private readonly timeoutSec: number;
  private readonly command: string;

  constructor(sessionId = "aura-glasses", timeoutSec = 120, command = "openclaw") {
    this.sessionId = sessionId;
    this.timeoutSec = timeoutSec;
    this.command = command;
  }

  async run(message: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync(
        this.command,
        [
          "agent",
          "--session-id",
          this.sessionId,
          "--message",
          message,
          "--json",
          "--timeout",
          String(this.timeoutSec),
        ],
        { timeout: (this.timeoutSec + 10) * 1000, maxBuffer: 4 * 1024 * 1024 },
      );
      return extractReply(stdout);
    } catch (err) {
      throw describeFailure(err);
    }
  }
}

/**
 * execFile errors quote the whole command line, which holds what the user said.
 * Never let that text travel; say what went wrong instead.
 */
function describeFailure(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  const { code, killed } = err as { code?: unknown; killed?: boolean };
  if (code === "ENOENT") {
    return new HttpError(503, "OpenClaw isn't installed, or isn't on the gateway's PATH");
  }
  if (killed) {
    return new HttpError(504, "OpenClaw took too long. The task may still be running");
  }
  return new HttpError(502, "OpenClaw couldn't finish that task");
}

/** Pull the reply text out of `openclaw agent --json` output. */
export function extractReply(stdout: string): string {
  // Older CLIs print a banner line before the JSON body; find the first '{'.
  const start = stdout.indexOf("{");
  if (start === -1) return stdout.trim();
  let parsed;
  try {
    parsed = JSON.parse(stdout.slice(start));
  } catch {
    return stdout.trim();
  }
  if (parsed?.status === "in_flight") {
    throw new HttpError(409, "OpenClaw is still busy with an earlier task");
  }
  if (parsed?.ok === false) throw new HttpError(502, "OpenClaw couldn't finish that task");

  const payloads = parsed?.result?.payloads ?? parsed?.payloads;
  const texts = (Array.isArray(payloads) ? payloads : [])
    .map((p) => p?.text)
    .filter((t) => typeof t === "string" && t);
  if (texts.length > 0) return texts.join("\n");
  if (typeof parsed?.result?.text === "string") return parsed.result.text;
  // The reply is read aloud, so never fall back to raw JSON.
  return "OpenClaw finished, but sent no reply text.";
}
