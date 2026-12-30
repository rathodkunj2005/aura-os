import { join } from "node:path";
import { JsonlFile } from "./jsonl.ts";

export interface AuditEntry {
  ts: string;
  /** What crossed the boundary: token-mint | tool-call | tool-result */
  event: string;
  /** Where it went (or came from). */
  destination: string;
  /** Human-readable summary. Never raw payloads: receipts, not copies. */
  summary: string;
  ok: boolean;
}

/**
 * Append-only log of what passes through the gateway; GET /audit serves it back
 * to the user. Seed of the privacy kernel's "receipts" principle
 * (docs/privacy.md, which also says what this log cannot see).
 */
export class AuditLog {
  private readonly log: JsonlFile<AuditEntry>;

  constructor(dataDir: string) {
    this.log = new JsonlFile(join(dataDir, "audit.jsonl"));
  }

  append(entry: Omit<AuditEntry, "ts">): Promise<void> {
    return this.log.append({ ts: new Date().toISOString(), ...entry });
  }

  read(limit = 200): Promise<AuditEntry[]> {
    return this.log.read(limit);
  }
}
