import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface AuditEntry {
  ts: string;
  /** What crossed the boundary: token-mint | tool-call | tool-result */
  event: string;
  /** Where it went (or came from). */
  destination: string;
  /** Human-readable summary. Never raw payloads — receipts, not copies. */
  summary: string;
  ok: boolean;
}

/**
 * Append-only egress log. Every byte that leaves the user's machine gets a
 * receipt here; GET /audit serves it back to the user. Seed of the privacy
 * kernel's "receipts" principle (docs/privacy.md).
 */
export class AuditLog {
  private readonly file: string;
  private ready: Promise<unknown> | null = null;

  constructor(dataDir: string) {
    this.file = join(dataDir, "audit.jsonl");
    this.ready = mkdir(dataDir, { recursive: true });
  }

  async append(entry: Omit<AuditEntry, "ts">): Promise<void> {
    await this.ready;
    const full: AuditEntry = { ts: new Date().toISOString(), ...entry };
    await appendFile(this.file, JSON.stringify(full) + "\n", "utf8");
  }

  async read(limit = 200): Promise<AuditEntry[]> {
    await this.ready;
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch {
      return [];
    }
    return raw
      .split("\n")
      .filter(Boolean)
      .slice(-limit)
      .map((line) => JSON.parse(line) as AuditEntry);
  }
}
