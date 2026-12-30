import { test } from "node:test";
import assert from "node:assert/strict";
import { RealtimeSession, type SessionMode } from "../src/realtime.ts";
import type { Transport, TransportCallbacks } from "../src/transports/types.ts";
import type { TurnTiming } from "../src/turnTimer.ts";

type Event = Record<string, unknown>;

/** Lets promise chains started by the last event run to the end. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * Stands in for the realtime API, including the rule that caused the bug:
 * `response.create` during a response is an error.
 */
class FakeApi implements Transport {
  sent: Event[] = [];
  connected = false;
  responding = false;
  cb!: TransportCallbacks;
  private responses = 0;
  readonly carriesAudio: boolean;

  constructor(carriesAudio: boolean) {
    this.carriesAudio = carriesAudio;
  }

  async connect(_opts: unknown, cb: TransportCallbacks): Promise<void> {
    this.cb = cb;
    this.connected = true;
    cb.onOpen();
  }

  send(event: Event): void {
    this.sent.push(event);
    if (event.type === "response.create") {
      assert.ok(!this.responding, "response.create sent while a response was active");
      this.startResponse();
    }
    if (event.type === "conversation.item.create") {
      this.emit({ type: "conversation.item.added", item: event.item });
    }
  }

  close(): void {
    this.connected = false;
  }

  drop(): void {
    this.connected = false;
    this.cb.onClose();
  }

  emit(event: Event): void {
    this.cb.onEvent(event);
  }

  startResponse(): void {
    this.responding = true;
    this.emit({ type: "response.created", response: { id: `resp_${++this.responses}` } });
  }

  finishResponse(): void {
    this.responding = false;
    this.emit({ type: "response.done", response: { id: `resp_${this.responses}` } });
  }

  callTool(callId: string, name: string, args: unknown = {}): void {
    this.emit({
      type: "response.output_item.added",
      item: { type: "function_call", call_id: callId, name },
    });
    this.emit({
      type: "response.function_call_arguments.done",
      call_id: callId,
      arguments: JSON.stringify(args),
    });
  }

  say(base64 = "AAAA"): void {
    this.emit({ type: "response.output_audio.delta", delta: base64 });
  }

  /** What was sent, in short: event types, with call ids for tool results. */
  log(): string[] {
    return this.sent.map((e) => {
      const item = e.item as { call_id?: string } | undefined;
      return item?.call_id ? `result ${item.call_id}` : String(e.type);
    });
  }
}

async function start(
  mode: SessionMode,
  callTool: (name: string) => Promise<string> = async () => "ok",
) {
  const apis: FakeApi[] = [];
  const statuses: string[] = [];
  const lines: string[] = [];
  const errors: string[] = [];
  const played: number[] = [];
  const timings: TurnTiming[] = [];
  const slept: number[] = [];
  const clock = { now: 0 };
  const mint = { fail: false, count: 0 };
  const session = new RealtimeSession(
    { url: "http://gateway", pairToken: "t" },
    {
      onStatus: (s) => statuses.push(s),
      onTranscript: (role, text) => lines.push(`${role}: ${text}`),
      onAudioReply: async (pcm) => void played.push(pcm.length),
      onError: (err) => errors.push(err.message),
    },
    mode,
    {
      gateway: {
        mintToken: async () => {
          mint.count++;
          if (mint.fail) throw new Error("gateway unreachable");
          return { value: "ek_test", model: "gpt-realtime-2.1" };
        },
        callTool: async (_conn, name) => callTool(name),
        reportTiming: async (_conn, timing) => void timings.push(timing),
      },
      makeTransport: (m) => {
        const api = new FakeApi(m === "handsfree");
        apis.push(api);
        return api;
      },
      now: () => clock.now,
      sleep: async (ms) => void slept.push(ms),
    },
  );
  await session.connect();
  const api = () => apis.at(-1)!;
  return { session, api, apis, statuses, lines, errors, played, timings, slept, clock, mint };
}

test("a tool that finishes before its response does waits for response.done", async () => {
  const { session, api, errors, statuses } = await start("ptt");
  session.sendUtterance("AAAA");
  api().callTool("c1", "create_note");
  await settle();
  assert.deepEqual(api().log().slice(-2), ["response.create", "result c1"]);
  api().finishResponse();
  assert.equal(api().log().at(-1), "response.create");
  api().finishResponse();
  assert.equal(statuses.at(-1), "ready — hold to talk");
  assert.deepEqual(errors, []);
});

test("two tools in one turn get one spoken reply, after both are in", async () => {
  const slow = deferred<string>();
  const { session, api, statuses } = await start("ptt", (name) =>
    name === "delegate_task" ? slow.promise : Promise.resolve("ok"),
  );
  session.sendUtterance("AAAA");
  api().callTool("c1", "create_note");
  api().callTool("c2", "delegate_task");
  api().finishResponse();
  await settle();
  assert.equal(api().log().at(-1), "result c1");
  assert.equal(statuses.at(-1), "running delegate_task…", "not idle while a tool runs");
  slow.resolve("done");
  await settle();
  assert.deepEqual(api().log().slice(-3), ["result c1", "result c2", "response.create"]);
});

test("push to talk: talking over a reply cancels it and drops its audio", async () => {
  const { session, api, played } = await start("ptt");
  session.sendUtterance("AAAA");
  api().say();
  session.interrupt();
  session.interrupt();
  api().say();
  session.sendUtterance("BBBB");
  assert.deepEqual(api().log(), [
    "input_audio_buffer.append",
    "input_audio_buffer.commit",
    "response.create",
    "response.cancel",
    "input_audio_buffer.append",
    "input_audio_buffer.commit",
  ]);
  api().finishResponse(); // the cancelled one
  assert.equal(api().log().at(-1), "response.create");
  api().say();
  api().finishResponse();
  await settle();
  assert.deepEqual(played, [3], "only the second reply is played");
});

test("push to talk: a new question doesn't wait for a slow tool", async () => {
  const slow = deferred<string>();
  const { session, api } = await start("ptt", () => slow.promise);
  session.sendUtterance("AAAA");
  api().callTool("c1", "delegate_task");
  api().finishResponse();
  session.sendUtterance("BBBB");
  assert.equal(api().log().at(-1), "response.create");
  slow.resolve("done");
  await settle();
  assert.equal(api().log().at(-1), "result c1");
  api().finishResponse();
  assert.equal(api().log().at(-1), "response.create", "the late result is still spoken");
});

test("hands-free: a result isn't spoken over the wearer, or spoken twice", async () => {
  const slow = deferred<string>();
  const { api } = await start("handsfree", () => slow.promise);
  api().startResponse();
  api().callTool("c1", "delegate_task");
  api().finishResponse();
  api().emit({ type: "input_audio_buffer.speech_started" });
  slow.resolve("done");
  await settle();
  assert.deepEqual(api().log(), ["result c1"]);
  api().emit({ type: "input_audio_buffer.speech_stopped" });
  api().startResponse(); // the API answers speech by itself
  api().finishResponse();
  assert.deepEqual(api().log(), ["result c1"]);
});

test("losing a race with the API's own response asks again after it", async () => {
  const { session, api, errors } = await start("ptt");
  session.sendUtterance("AAAA");
  api().emit({
    type: "error",
    error: { code: "conversation_already_has_active_response", message: "busy" },
  });
  api().finishResponse();
  assert.equal(api().log().at(-1), "response.create");
  assert.deepEqual(errors, []);
  api().emit({ type: "error", error: { code: "other", message: "real problem" } });
  assert.deepEqual(errors, ["real problem"]);
});

test("both sides of the conversation reach the transcript", async () => {
  const { api, lines } = await start("ptt");
  api().emit({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "save a note",
  });
  api().emit({ type: "response.output_audio_transcript.done", transcript: "Saved." });
  assert.deepEqual(lines, ["user: save a note", "aura: Saved."]);
});

test("a failed tool is reported to the model, not dropped", async () => {
  const { session, api } = await start("ptt", async () => {
    throw new Error("OpenClaw isn't installed");
  });
  session.sendUtterance("AAAA");
  api().callTool("c1", "delegate_task");
  await settle();
  const item = api().sent.at(-1)!.item as { output: string };
  assert.equal(item.output, "Tool failed: OpenClaw isn't installed");
});

test("hands-free comes back after the 60-minute limit; push to talk says so", async () => {
  const hands = await start("handsfree");
  hands.clock.now = 60 * 60 * 1000;
  hands.api().drop();
  await settle();
  assert.equal(hands.apis.length, 2);
  assert.equal(hands.statuses.at(-1), "listening (hands-free)");
  assert.deepEqual(hands.slept, [0]);

  const ptt = await start("ptt");
  ptt.api().drop();
  await settle();
  assert.equal(ptt.apis.length, 1);
  assert.equal(ptt.statuses.at(-1), "disconnected");
});

test("reconnecting backs off, gives up, and starts afresh by hand", async () => {
  const t = await start("handsfree");
  t.mint.fail = true;
  t.api().drop();
  await settle();
  assert.deepEqual(t.slept, [0, 1000, 2000, 5000, 10_000, 30_000, 30_000, 30_000]);
  assert.equal(t.statuses.at(-1), "disconnected — tap connect");
  t.mint.fail = false;
  await t.session.connect();
  assert.equal(t.statuses.at(-1), "listening (hands-free)");
});

test("a connection that opens and drops at once doesn't reconnect forever", async () => {
  const t = await start("handsfree");
  for (let i = 0; i < 20 && t.statuses.at(-1) !== "disconnected — tap connect"; i++) {
    t.api().drop();
    await settle();
  }
  assert.equal(t.statuses.at(-1), "disconnected — tap connect");
  assert.equal(t.slept.length, 8);
});

test("closing stops everything, including a reconnect under way", async () => {
  const slow = deferred<string>();
  const t = await start("handsfree", () => slow.promise);
  const first = t.api();
  first.callTool("c1", "delegate_task");
  first.drop();
  t.session.close();
  await settle();
  assert.equal(t.apis.length, 1);
  slow.resolve("late");
  await settle();
  assert.ok(!first.log().includes("result c1"));
});

test("timing: a tool turn counts to the confirmation, not to 'let me check'", async () => {
  const slow = deferred<string>();
  const { session, api, clock, timings } = await start("ptt", () => slow.promise);
  clock.now = 1000;
  session.sendUtterance("AAAA");
  api().say();
  api().callTool("c1", "delegate_task");
  clock.now = 1400;
  api().finishResponse();
  await settle(); // "let me check" starts playing
  assert.deepEqual(timings, []);
  clock.now = 2500;
  slow.resolve("done");
  await settle();
  api().say();
  clock.now = 2900;
  api().finishResponse();
  await settle();
  assert.deepEqual(timings, [
    { mode: "ptt", tools: ["delegate_task"], firstAudioMs: 400, confirmMs: 1900 },
  ]);
});

test("timing: hands-free counts from end of speech to sound", async () => {
  const { api, clock, timings } = await start("handsfree");
  clock.now = 500;
  api().emit({ type: "input_audio_buffer.speech_stopped" });
  api().startResponse();
  clock.now = 1100;
  api().emit({ type: "output_audio_buffer.started", response_id: "resp_1" });
  api().finishResponse();
  api().emit({ type: "output_audio_buffer.started", response_id: "resp_1" });
  assert.deepEqual(timings, [{ mode: "handsfree", tools: [], firstAudioMs: 600 }]);
});
