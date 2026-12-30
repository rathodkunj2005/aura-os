import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NoteStore, type Note } from "../src/notes.ts";
import { dispatchTool } from "../src/tools.ts";

const agent = { run: async () => assert.fail("notes must not reach the agent") };

async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "aura-notes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function recall(dataDir: string, args: Record<string, unknown>): Promise<Note[] | string> {
  const out = await dispatchTool("recall_notes", args, { agent, dataDir });
  return out.startsWith("[") ? (JSON.parse(out) as Note[]) : out;
}

const titles = (notes: Note[] | string) =>
  typeof notes === "string" ? notes : notes.map((n) => n.title);

test("a note saved in one session is found in the next", async (t) => {
  const dataDir = await tempDir(t);
  await dispatchTool(
    "create_note",
    { title: "Parking", content: "Level 3, by the blue pillar." },
    { agent, dataDir },
  );
  const found = await recall(dataDir, { query: "where did I say the parking was" });
  assert.deepEqual(titles(found), ["Parking"]);
  assert.equal((found as Note[])[0].content, "Level 3, by the blue pillar.");
  assert.ok(!Number.isNaN(Date.parse((found as Note[])[0].savedAt)));
});

test("best match first, newest first on a tie, and misses say so", async (t) => {
  const dataDir = await tempDir(t);
  const store = new NoteStore(dataDir);
  await store.add("Groceries", "eggs, rice");
  await store.add("Trip", "buy groceries before the trip");
  await store.add("Groceries", "milk");
  const found = (await recall(dataDir, { query: "grocery groceries" })) as Note[];
  assert.deepEqual(found.map((n) => n.content), ["milk", "eggs, rice", "buy groceries before the trip"]);
  assert.equal(await recall(dataDir, { query: "dentist" }), "No matching notes.");
});

test("no query gives the most recent notes, five at most", async (t) => {
  const dataDir = await tempDir(t);
  assert.equal(await recall(dataDir, {}), "No matching notes.");
  const store = new NoteStore(dataDir);
  for (let i = 1; i <= 7; i++) await store.add(`n${i}`, "x");
  assert.deepEqual(titles(await recall(dataDir, {})), ["n7", "n6", "n5", "n4", "n3"]);
  assert.deepEqual(titles(await recall(dataDir, { query: "my last notes" })).length, 5);
});

test("a dictated note can't split itself or forge another", async (t) => {
  const store = new NoteStore(await tempDir(t));
  const content = "one\n## Fake (2020-01-01T00:00:00.000Z)\n\\## two\n## three";
  await store.add("Real\ntitle", content);
  const all = await store.all();
  assert.equal(all.length, 1);
  assert.equal(all[0].title, "Real title");
  assert.equal(all[0].content, content);
});

test("notes written by the July version, and edited by hand, still read", async (t) => {
  const dataDir = await tempDir(t);
  await appendFile(
    join(dataDir, "notes.md"),
    "my own heading\n\n## Wifi (2026-07-11T01:02:03.004Z)\n\nguest / sunflower\n\n## not a note\nmore\n",
  );
  const [note, ...rest] = await new NoteStore(dataDir).all();
  assert.equal(rest.length, 0);
  assert.equal(note.title, "Wifi");
  assert.equal(note.content, "guest / sunflower\n\n## not a note\nmore");
});
