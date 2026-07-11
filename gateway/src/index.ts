import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { loadConfig, type GatewayConfig } from "./config.ts";
import { AuditLog } from "./audit.ts";
import { OpenClawRunner, type AgentRunner } from "./openclaw.ts";
import { dispatchTool, toolDefs } from "./tools.ts";

const INSTRUCTIONS = `You are Aura, a voice assistant living in the user's glasses.
Audio is your only surface: answer in one or two short spoken sentences.
For anything requiring real-world action, call a tool; confirm out loud what you did.
If a task will take a while, say so and keep the user posted rather than going silent.`;

export interface GatewayDeps {
  config: GatewayConfig;
  audit: AuditLog;
  agent: AgentRunner;
  /** Injected so tests can mock the OpenAI call. */
  fetchImpl?: typeof fetch;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(json);
}

async function mintClientSecret(
  deps: GatewayDeps,
  mode: "ptt" | "handsfree",
): Promise<Record<string, unknown>> {
  const { config, fetchImpl = fetch } = deps;
  if (!config.openaiApiKey) {
    throw Object.assign(new Error("OPENAI_API_KEY is not set on the gateway machine"), {
      status: 503,
    });
  }
  // ptt: the puck commits audio buffers manually. handsfree: server-side
  // semantic VAD detects turns on the continuous WebRTC mic track.
  const turnDetection =
    mode === "handsfree" ? { type: "semantic_vad", interrupt_response: true } : null;
  const resp = await fetchImpl("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.openaiApiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      expires_after: { anchor: "created_at", seconds: 600 },
      session: {
        type: "realtime",
        model: config.realtimeModel,
        instructions: INSTRUCTIONS,
        tools: toolDefs(),
        audio: {
          input: { turn_detection: turnDetection },
          output: { voice: config.voice },
        },
      },
    }),
  });
  if (!resp.ok) {
    const detail = await resp.text();
    throw Object.assign(new Error(`OpenAI token mint failed (${resp.status}): ${detail}`), {
      status: 502,
    });
  }
  return (await resp.json()) as Record<string, unknown>;
}

export function buildServer(deps: GatewayDeps) {
  const { config, audit, agent } = deps;

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        return send(res, 200, { ok: true, service: "aura-gateway", version: "0.1.0" });
      }

      // Everything below requires pairing.
      if (req.headers["x-aura-token"] !== config.pairToken) {
        return send(res, 401, { error: "missing or invalid X-Aura-Token" });
      }

      if (req.method === "POST" && url.pathname === "/token") {
        const mode = url.searchParams.get("mode") === "handsfree" ? "handsfree" : "ptt";
        const secret = await mintClientSecret(deps, mode);
        await audit.append({
          event: "token-mint",
          destination: "api.openai.com",
          summary: `ephemeral realtime session (${config.realtimeModel}, ${mode}), 600s TTL`,
          ok: true,
        });
        return send(res, 200, { ...secret, model: config.realtimeModel });
      }

      if (req.method === "POST" && url.pathname.startsWith("/tools/")) {
        const name = url.pathname.slice("/tools/".length);
        const args = (await readJson(req)) as Record<string, string>;
        await audit.append({
          event: "tool-call",
          destination: name === "create_note" ? "local" : "openclaw(local)",
          summary: `${name}(${Object.keys(args).join(", ")})`,
          ok: true,
        });
        try {
          const result = await dispatchTool(name, args, { agent, dataDir: config.dataDir });
          await audit.append({
            event: "tool-result",
            destination: "puck",
            summary: `${name}: ${result.slice(0, 120)}`,
            ok: true,
          });
          return send(res, 200, { result });
        } catch (err) {
          await audit.append({
            event: "tool-result",
            destination: "puck",
            summary: `${name} failed: ${(err as Error).message}`,
            ok: false,
          });
          throw err;
        }
      }

      if (req.method === "GET" && url.pathname === "/audit") {
        return send(res, 200, { entries: await audit.read() });
      }

      return send(res, 404, { error: "not found" });
    } catch (err) {
      const status = (err as { status?: number }).status ?? 500;
      return send(res, status, { error: (err as Error).message });
    }
  });
}

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i!.address);
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!);
if (isMain) {
  const config = loadConfig();
  const server = buildServer({
    config,
    audit: new AuditLog(config.dataDir),
    agent: new OpenClawRunner(),
  });
  server.listen(config.port, "0.0.0.0", () => {
    console.log(`aura-gateway listening on :${config.port}`);
    console.log(`pairing token: ${config.pairToken}`);
    for (const addr of lanAddresses()) {
      console.log(`puck config → gateway URL http://${addr}:${config.port}`);
    }
    if (!config.openaiApiKey) {
      console.warn("WARNING: OPENAI_API_KEY not set — /token will return 503 until it is.");
    }
  });
}
