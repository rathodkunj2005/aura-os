import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Everything in the data dir is personal, so only the owner can read it. */
export const PRIVATE_DIR = 0o700;
export const PRIVATE_FILE = 0o600;

/** Append-only JSON-lines file. */
export class JsonlFile<T> {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  async append(entry: T): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true, mode: PRIVATE_DIR });
    await appendFile(this.file, JSON.stringify(entry) + "\n", {
      encoding: "utf8",
      mode: PRIVATE_FILE,
    });
  }

  /** The last `limit` entries. A line cut short by a crash is skipped, not fatal. */
  async read(limit: number): Promise<T[]> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    const entries: T[] = [];
    for (const line of raw.split("\n")) {
      if (!line) continue;
      try {
        entries.push(JSON.parse(line) as T);
      } catch {
        // half-written line
      }
    }
    return entries.slice(-limit);
  }
}
