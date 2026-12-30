import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LatencyLog, parseTiming, percentile, summarize, type TurnTiming } from "../src/latency.ts";

test("percentiles are real turns (nearest rank)", () => {
  const values = [50, 10, 40, 20, 30];
  assert.equal(percentile(values, 50), 30);
  assert.equal(percentile(values, 95), 50);
  assert.equal(percentile([7], 50), 7);
  assert.deepEqual(values, [50, 10, 40, 20, 30], "input is left alone");
});

test("tool turns are judged on the confirmation, apart from plain answers", () => {
  const turns: TurnTiming[] = [
    { mode: "ptt", tools: [], firstAudioMs: 700 },
    { mode: "ptt", tools: ["create_note"], firstAudioMs: 500, confirmMs: 1900 },
    { mode: "ptt", tools: ["delegate_task"], firstAudioMs: 500, confirmMs: 2000 },
  ];
  assert.deepEqual(summarize(turns), [
    { label: "ptt, plain answer", turns: 1, p50: 700, p95: 700, withinTarget: 1 },
    { label: "ptt, with a tool", turns: 2, p50: 1900, p95: 2000, withinTarget: 1 },
  ]);
  assert.deepEqual(summarize([]), []);
});

test("timings are checked before they're kept", () => {
  const good = { mode: "handsfree", tools: ["create_note"], firstAudioMs: 100.4, confirmMs: 900 };
  assert.deepEqual(parseTiming({ ...good, extra: "dropped" }), { ...good, firstAudioMs: 100 });
  for (const bad of [
    { mode: "other" },
    { tools: "create_note" },
    { tools: ["what the user said"] },
    { firstAudioMs: "100" },
    { firstAudioMs: -1 },
    { firstAudioMs: Number.NaN },
    { confirmMs: undefined },
  ]) {
    assert.throws(() => parseTiming({ ...good, ...bad }), { status: 400 }, JSON.stringify(bad));
  }
});

test("the log survives a restart", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "aura-lat-"));
  t.after(() => rm(dir, { recursive: true }));
  await new LatencyLog(dir).append({ mode: "ptt", tools: [], firstAudioMs: 5 });
  assert.equal(summarize(await new LatencyLog(dir).read())[0].p50, 5);
});
