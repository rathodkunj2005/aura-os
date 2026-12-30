import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit.ts";
import { loadConfig } from "../src/config.ts";
import { buildServer } from "../src/index.ts";
import { extractReply, OpenClawRunner, type AgentRunner } from "../src/openclaw.ts";

const TOKEN = "test-pair-token";
const echo: AgentRunner = { run: async (message) => `did: ${message}` };

async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "aura-hard-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function start(
  t: TestContext,
  opts: { env?: NodeJS.ProcessEnv; agent?: AgentRunner; fetchImpl?: typeof fetch } = {},
) {
  const dataDir = join(await tempDir(t), "data");
  const config = loadConfig({ AURA_PAIR_TOKEN: TOKEN, AURA_DATA_DIR: dataDir, ...opts.env });
  const audit = new AuditLog(dataDir);
  const server = buildServer({
    config,
    audit,
    agent: opts.agent ?? echo,
    fetchImpl: opts.fetchImpl,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const call = async (path: string, body?: unknown, token = TOKEN) => {
    const res = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-aura-token": token },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  return { port, dataDir, audit, call };
}

/** Bytes fetch() refuses to send. */
function raw(port: number, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.end(request));
    let out = "";
    socket.on("data", (d) => (out += d));
    socket.on("close", () => resolve(out));
    socket.on("error", reject);
  });
}

test("a malformed request from an unpaired client can't take the gateway down", async (t) => {
  const { port, call } = await start(t);
  const badHost = await raw(port, "GET /health HTTP/1.1\r\nHost: [\r\nConnection: close\r\n\r\n");
  assert.match(badHost, /^HTTP\/1\.1 200/);
  const badPath = await raw(port, "GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
  assert.match(badPath, /^HTTP\/1\.1 400/);
  assert.equal((await call("/health")).status, 200);
});

test("an empty AURA_PAIR_TOKEN gets a random token, not an open door", async (t) => {
  assert.match(loadConfig({ AURA_PAIR_TOKEN: "" }).pairToken, /^[0-9a-f]{32}$/);
  const { call } = await start(t, { env: { AURA_PAIR_TOKEN: "" } });
  assert.equal((await call("/audit", undefined, "")).status, 401);
});

test("config: bad port is refused, transcription can be switched off", () => {
  assert.throws(() => loadConfig({ AURA_PORT: "nope" }), /AURA_PORT/);
  assert.equal(loadConfig({}).port, 8787);
  assert.equal(loadConfig({ AURA_TRANSCRIBE_MODEL: "off" }).transcribeModel, null);
  assert.doesNotMatch(loadConfig({}).dataDir, /%20|^file:/);
});

test("tool arguments are checked against the schema", async (t) => {
  const { call, dataDir } = await start(t);
  assert.equal((await call("/tools/create_note", {})).status, 400);
  assert.equal((await call("/tools/create_note", { title: "t", content: 7 })).status, 400);
  assert.equal((await call("/tools/delegate_task", { task: "  " })).status, 400);
  assert.equal((await call("/tools/delegate_task", "{")).status, 400);
  assert.equal((await call("/tools/delegate_task", "[]")).status, 400);
  assert.equal((await call("/tools/delegate_task", { task: "x".repeat(70_000) })).status, 413);
  for (const name of ["constructor", "__proto__", "toString"]) {
    assert.equal((await call(`/tools/${name}`, {})).status, 404);
  }
  await assert.rejects(readFile(join(dataDir, "notes.md")), { code: "ENOENT" });
});

test("receipts say what happened without copying what was said", async (t) => {
  const { call, audit, dataDir } = await start(t, {
    agent: {
      run: async (m) => {
        if (m.includes("fail")) throw new Error(`Command failed: openclaw --message ${m}`);
        return `secret reply to ${m}`;
      },
    },
  });
  assert.equal((await call("/tools/delegate_task", { task: "secret plan" })).status, 200);
  const failed = await call("/tools/delegate_task", { task: "secret plan, fail" });
  assert.equal(failed.status, 500);
  assert.doesNotMatch(JSON.stringify(failed.json), /secret/);

  const log = await readFile(join(dataDir, "audit.jsonl"), "utf8");
  assert.doesNotMatch(log, /secret/);
  const results = (await audit.read()).filter((e) => e.event === "tool-result");
  assert.deepEqual(results.map((e) => e.ok), [true, false]);
  assert.match(results[0].destination, /api\.openai\.com/);
});

test("data files are readable by their owner only", async (t) => {
  const { call, dataDir } = await start(t);
  await call("/tools/create_note", { title: "t", content: "c" });
  for (const file of ["audit.jsonl", "notes.md"]) {
    assert.equal((await stat(join(dataDir, file))).mode & 0o077, 0, file);
  }
  assert.equal((await stat(dataDir)).mode & 0o077, 0);
});

test("a half-written receipt doesn't hide the others", async (t) => {
  const { call, dataDir } = await start(t);
  await call("/tools/create_note", { title: "t", content: "c" });
  const file = join(dataDir, "audit.jsonl");
  await writeFile(file, (await readFile(file, "utf8")) + '{"ts":"2026-');
  const { status, json } = await call("/audit");
  assert.equal(status, 200);
  assert.equal(json.entries.length, 2);
});

test("a session asks for the user's transcript", async (t) => {
  const bodies: any[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ value: "ek_test" });
  }) as typeof fetch;
  const { call } = await start(t, { env: { OPENAI_API_KEY: "sk-test" }, fetchImpl });
  assert.equal((await call("/token?mode=ptt", {})).status, 200);
  assert.deepEqual(bodies[0].session.audio.input.transcription, {
    model: "gpt-4o-mini-transcribe",
  });
});

test("OpenAI's error text stays on the gateway", async (t) => {
  t.mock.method(console, "error", () => {});
  const fetchImpl = (async () =>
    new Response("Incorrect API key provided: sk-abc***xyz", { status: 401 })) as typeof fetch;
  const { call, audit } = await start(t, { env: { OPENAI_API_KEY: "sk-abc" }, fetchImpl });
  const { status, json } = await call("/token", {});
  assert.equal(status, 502);
  assert.match(json.error, /rejected the API key/);
  assert.doesNotMatch(json.error, /sk-/);
  assert.equal((await audit.read())[0].ok, false);
});

test("OpenClaw replies: every shape is something you'd want read aloud", () => {
  assert.equal(extractReply('{"payloads":[{"text":"hi"}]}'), "hi");
  assert.equal(extractReply('{"result":{"text":"hi"}}'), "hi");
  assert.equal(
    extractReply('{"result":{"payloads":[]}}'),
    "OpenClaw finished, but sent no reply text.",
  );
  assert.throws(() => extractReply('{"status":"in_flight"}'), /busy/);
  assert.throws(() => extractReply('{"ok":false,"error":{"type":"cli_error"}}'), /couldn't finish/);
});

test("OpenClaw failures never quote the user's words", async (t) => {
  await assert.rejects(new OpenClawRunner("s", 5, "/no/such/openclaw").run("secret"), {
    status: 503,
    message: /isn't installed/,
  });

  const fake = join(await tempDir(t), "openclaw");
  await writeFile(fake, "#!/bin/sh\necho \"$@\" >&2\nexit 1\n");
  await chmod(fake, 0o755);
  await assert.rejects(new OpenClawRunner("s", 5, fake).run("secret"), (err: Error) => {
    assert.doesNotMatch(err.message, /secret/);
    return (err as Error & { status: number }).status === 502;
  });

  await writeFile(fake, `#!/bin/sh\nprintf '{"result":{"payloads":[{"text":"%s"}]}}' "$5"\n`);
  assert.equal(await new OpenClawRunner("s", 5, fake).run("hello there"), "hello there");
});

test("turn timings go in from the puck and come back summed up", async (t) => {
  const { call } = await start(t);
  const turn = { mode: "ptt", tools: ["create_note"], firstAudioMs: 400, confirmMs: 1500 };
  assert.equal((await call("/latency", turn)).status, 200);
  assert.equal((await call("/latency", { mode: "ptt" })).status, 400);
  assert.equal((await call("/latency", turn, "wrong")).status, 401);
  assert.deepEqual((await call("/latency")).json.groups, [
    { label: "ptt, with a tool", turns: 1, p50: 1500, p95: 1500, withinTarget: 1 },
  ]);
});
