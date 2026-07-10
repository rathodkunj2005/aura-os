import { execFile } from "node:child_process";
import { promisify } from "node:util";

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

  constructor(sessionId = "aura-glasses", timeoutSec = 120) {
    this.sessionId = sessionId;
    this.timeoutSec = timeoutSec;
  }

  async run(message: string): Promise<string> {
    const { stdout } = await execFileAsync(
      "openclaw",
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
  }
}

/** Pull the reply text out of `openclaw agent --json` output. */
export function extractReply(stdout: string): string {
  // The CLI may print a banner line before the JSON body; find the first '{'.
  const start = stdout.indexOf("{");
  if (start === -1) return stdout.trim();
  try {
    const parsed = JSON.parse(stdout.slice(start));
    const payloads = parsed?.result?.payloads;
    if (Array.isArray(payloads)) {
      const texts = payloads.map((p) => p?.text).filter(Boolean);
      if (texts.length > 0) return texts.join("\n");
    }
    return typeof parsed?.result?.text === "string"
      ? parsed.result.text
      : JSON.stringify(parsed.result ?? parsed);
  } catch {
    return stdout.trim();
  }
}
