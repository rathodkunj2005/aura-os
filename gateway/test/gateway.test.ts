import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { AuditLog } from "../src/audit.ts";
import { extractReply } from "../src/openclaw.ts";
import { dispatchTool, toolDefs } from "../src/tools.ts";
import { buildServer, type GatewayDeps } from "../src/index.ts";
import type { GatewayConfig } from "../src/config.ts";

function testConfig(dataDir: string, overrides: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    port: 0,
    openaiApiKey: undefined,
    pairToken: "test-pair-token",
    dataDir,
    realtimeModel: "gpt-realtime-2.1",
    transcribeModel: "gpt-4o-mini-transcribe",
    voice: "marin",
    ...overrides,
  };
}

const mockAgent = {
  calls: [] as string[],
  async run(message: string) {
    this.calls.push(message);
    return `did: ${message}`;
  },
};

async function withServer(
  deps: Partial<GatewayDeps> & { config: GatewayConfig },
  fn: (base: string) => Promise<void>,
) {
  const server = buildServer({
    audit: new AuditLog(deps.config.dataDir),
    agent: mockAgent,
    ...deps,
  } as GatewayDeps);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
}

test("audit log appends and reads back receipts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-audit-"));
  const log = new AuditLog(dir);
  await log.append({ event: "token-mint", destination: "api.openai.com", summary: "x", ok: true });
  await log.append({ event: "tool-call", destination: "local", summary: "y", ok: true });
  const entries = await log.read();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].event, "token-mint");
  assert.ok(entries[1].ts);
  await rm(dir, { recursive: true });
});

test("extractReply handles banner + payloads JSON", () => {
  const stdout = 'Some banner\n{"result":{"payloads":[{"text":"done"},{"text":"more"}]}}';
  assert.equal(extractReply(stdout), "done\nmore");
  assert.equal(extractReply("plain text"), "plain text");
});

test("tool defs are valid realtime function schemas", () => {
  const defs = toolDefs();
  assert.ok(defs.length >= 3);
  for (const def of defs) {
    assert.equal(def.type, "function");
    assert.ok(def.name && def.description);
    assert.equal((def.parameters as { type: string }).type, "object");
  }
});

test("create_note writes locally without touching the agent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-notes-"));
  const before = mockAgent.calls.length;
  const result = await dispatchTool(
    "create_note",
    { title: "t", content: "c" },
    { agent: mockAgent, dataDir: dir },
  );
  assert.match(result, /Saved note/);
  assert.equal(mockAgent.calls.length, before);
  await rm(dir, { recursive: true });
});

test("requests without pairing token are rejected", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-srv-"));
  await withServer({ config: testConfig(dir) }, async (base) => {
    const res = await fetch(`${base}/token`, { method: "POST" });
    assert.equal(res.status, 401);
  });
  await rm(dir, { recursive: true });
});

test("/token returns 503 when OPENAI_API_KEY is missing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-srv-"));
  await withServer({ config: testConfig(dir) }, async (base) => {
    const res = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "x-aura-token": "test-pair-token" },
    });
    assert.equal(res.status, 503);
  });
  await rm(dir, { recursive: true });
});

test("/token mints via OpenAI and audits the egress", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-srv-"));
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), "https://api.openai.com/v1/realtime/client_secrets");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.session.type, "realtime");
    assert.ok(Array.isArray(body.session.tools));
    return new Response(JSON.stringify({ value: "ek_test", expires_at: 123 }), { status: 200 });
  }) as typeof fetch;
  const audit = new AuditLog(dir);
  await withServer(
    { config: testConfig(dir, { openaiApiKey: "sk-test" }), audit, fetchImpl },
    async (base) => {
      const res = await fetch(`${base}/token`, {
        method: "POST",
        headers: { "x-aura-token": "test-pair-token" },
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as { value: string };
      assert.equal(json.value, "ek_test");
    },
  );
  const entries = await audit.read();
  assert.ok(entries.some((e) => e.event === "token-mint" && e.destination === "api.openai.com"));
  await rm(dir, { recursive: true });
});

test("/token?mode=handsfree enables semantic VAD; ptt disables turn detection", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-srv-"));
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ value: "ek_test" }), { status: 200 });
  }) as typeof fetch;
  await withServer(
    { config: testConfig(dir, { openaiApiKey: "sk-test" }), fetchImpl },
    async (base) => {
      for (const mode of ["handsfree", "ptt"]) {
        const res = await fetch(`${base}/token?mode=${mode}`, {
          method: "POST",
          headers: { "x-aura-token": "test-pair-token" },
        });
        assert.equal(res.status, 200);
      }
    },
  );
  const [handsfree, ptt] = bodies.map(
    (b) => (b as { session: { audio: { input: { turn_detection: unknown } } } }).session.audio
      .input.turn_detection,
  );
  assert.deepEqual(handsfree, { type: "semantic_vad", interrupt_response: true });
  assert.equal(ptt, null);
  await rm(dir, { recursive: true });
});

test("tool dispatch routes through the agent and returns the result", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-srv-"));
  await withServer({ config: testConfig(dir) }, async (base) => {
    const res = await fetch(`${base}/tools/delegate_task`, {
      method: "POST",
      headers: { "x-aura-token": "test-pair-token", "content-type": "application/json" },
      body: JSON.stringify({ task: "check the weather" }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as { result: string };
    assert.equal(json.result, "did: check the weather");
  });
  await rm(dir, { recursive: true });
});

test("unknown tool returns 404", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aura-srv-"));
  await withServer({ config: testConfig(dir) }, async (base) => {
    const res = await fetch(`${base}/tools/nope`, {
      method: "POST",
      headers: { "x-aura-token": "test-pair-token", "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 404);
  });
  await rm(dir, { recursive: true });
});
