import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PRIVATE_DIR, PRIVATE_FILE } from "./jsonl.ts";

export interface Note {
  title: string;
  content: string;
  /** ISO timestamp. */
  savedAt: string;
}

const HEADING = /^## (.*) \((\d{4}-\d\d-\d\dT[\d:.]+Z)\)$/;

/**
 * Voice notes in one Markdown file the user can open and edit themselves.
 * Content lines that would read as a note heading are backslash-escaped, so a
 * dictated note can't split itself in two or fake another note's date.
 */
export class NoteStore {
  private readonly dataDir: string;
  private readonly file: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.file = join(dataDir, "notes.md");
  }

  async add(title: string, content: string): Promise<Note> {
    const note: Note = {
      title: title.replace(/\s+/g, " ").trim(),
      content: content.trim(),
      savedAt: new Date().toISOString(),
    };
    const body = note.content.replace(/^(\\*## )/gm, "\\$1");
    await mkdir(this.dataDir, { recursive: true, mode: PRIVATE_DIR });
    await appendFile(this.file, `\n## ${note.title} (${note.savedAt})\n\n${body}\n`, {
      encoding: "utf8",
      mode: PRIVATE_FILE,
    });
    return note;
  }

  async all(): Promise<Note[]> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    const notes: Note[] = [];
    let body: string[] = [];
    const finish = () => {
      const last = notes.at(-1);
      if (last) last.content = body.join("\n").replace(/^\\(\\*## )/gm, "$1").trim();
      body = [];
    };
    for (const line of raw.split(/\r?\n/)) {
      const heading = HEADING.exec(line);
      if (heading) {
        finish();
        notes.push({ title: heading[1], savedAt: heading[2], content: "" });
      } else {
        body.push(line);
      }
    }
    finish();
    return notes;
  }

  /** Best matches first; newest first among equals. No usable words means the newest notes. */
  async search(query: string, limit = 5): Promise<Note[]> {
    const notes = (await this.all()).reverse();
    const wanted = new Set(words(query));
    if (wanted.size === 0) return notes.slice(0, limit);
    return notes
      .map((note) => ({ note, score: score(note, wanted) }))
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((hit) => hit.note);
  }
}

// Words people say around the thing they want ("what did I note about the …").
const FILLER = new Set(
  ("a about all an and any are did do for from have i in is it last me my note notes of on or " +
    "recent remember remind said save saved say tell that the this to was what when where which who with")
    .split(" "),
);

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => !FILLER.has(w))
    .map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
}

/** Distinct query words found; a hit in the title counts double. */
function score(note: Note, wanted: Set<string>): number {
  const title = new Set(words(note.title));
  const content = new Set(words(note.content));
  let total = 0;
  for (const w of wanted) total += title.has(w) ? 2 : content.has(w) ? 1 : 0;
  return total;
}
