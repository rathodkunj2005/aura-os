import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { loadConfig, type GatewayConfig } from "./config.ts";
import { AuditLog } from "./audit.ts";
import { HttpError } from "./errors.ts";
import { LatencyLog, parseTiming, summarize } from "./latency.ts";
import { OpenClawRunner, type AgentRunner } from "./openclaw.ts";
import { checkArgs, findTool, toolDefs } from "./tools.ts";

const { version: VERSION } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

const MAX_BODY_BYTES = 64 * 1024;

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
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "request body is too large");
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "request body is not valid JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed) return;
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Compares digests, so neither the length nor the first wrong character shows in the timing. */
function isPaired(req: IncomingMessage, pairToken: string): boolean {
  const given = req.headers["x-aura-token"];
  if (!pairToken || typeof given !== "string") return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(pairToken));
}

async function mintClientSecret(
  deps: GatewayDeps,
  mode: "ptt" | "handsfree",
): Promise<Record<string, unknown>> {
  const { config, fetchImpl = fetch } = deps;
  if (!config.openaiApiKey) {
    throw new HttpError(503, "OPENAI_API_KEY is not set on the gateway machine");
  }
  // ptt: the puck commits audio buffers manually. handsfree: server-side
  // semantic VAD detects turns on the continuous WebRTC mic track.
  const turnDetection =
    mode === "handsfree" ? { type: "semantic_vad", interrupt_response: true } : null;
  let resp: Response;
  try {
    resp = await fetchImpl("https://api.openai.com/v1/realtime/client_secrets", {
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
            input: {
              turn_detection: turnDetection,
              // Off unless asked for; without it the puck never hears back what the user said.
              transcription: config.transcribeModel ? { model: config.transcribeModel } : null,
            },
            output: { voice: config.voice },
          },
        },
      }),
    });
  } catch {
    throw new HttpError(502, "the gateway couldn't reach OpenAI");
  }
  if (!resp.ok) {
    // OpenAI's own message can quote part of the key, so it stays on this machine.
    console.error(`OpenAI token mint failed (${resp.status}): ${await resp.text()}`);
    const hint =
      resp.status === 401 ? "OpenAI rejected the API key" : `OpenAI refused (${resp.status})`;
    throw new HttpError(502, `${hint}; see the gateway log`);
  }
  return (await resp.json()) as Record<string, unknown>;
}

export function buildServer(deps: GatewayDeps) {
  const { config, audit, agent } = deps;
  const latency = new LatencyLog(config.dataDir);

  async function mint(mode: "ptt" | "handsfree"): Promise<Record<string, unknown>> {
    const receipt = {
      event: "token-mint",
      destination: "api.openai.com",
      summary: `ephemeral realtime session (${config.realtimeModel}, ${mode}), 600s TTL`,
    };
    try {
      const secret = await mintClientSecret(deps, mode);
      await audit.append({ ...receipt, ok: true });
      return { ...secret, model: config.realtimeModel };
    } catch (err) {
      await audit.append({ ...receipt, ok: false });
      throw err;
    }
  }

  async function runTool(name: string, raw: Record<string, unknown>): Promise<string> {
    const tool = findTool(name);
    const args = checkArgs(tool.def, raw);
    await audit.append({
      event: "tool-call",
      destination: tool.runsOn,
      summary: `${name}(${Object.keys(args).join(", ")})`,
      ok: true,
    });
    // The puck hands every result to the voice model, so that is where it ends up.
    const receipt = { event: "tool-result", destination: "puck, then api.openai.com" };
    try {
      const result = await tool.handler(args, { agent, dataDir: config.dataDir });
      await audit.append({ ...receipt, summary: `${name}: ${result.length} characters`, ok: true });
      return result;
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      await audit.append({ ...receipt, summary: `${name} failed (${status})`, ok: false });
      throw err;
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Fixed base: the Host header is the caller's to write, and a bad one throws.
    const url = URL.parse(req.url ?? "/", "http://gateway");
    if (!url) throw new HttpError(400, "bad request URL");
    const route = `${req.method} ${url.pathname}`;

    if (route === "GET /health") {
      return send(res, 200, { ok: true, service: "aura-gateway", version: VERSION });
    }

    // Everything below requires pairing.
    if (!isPaired(req, config.pairToken)) {
      throw new HttpError(401, "missing or invalid X-Aura-Token");
    }

    if (route === "POST /token") {
      const mode = url.searchParams.get("mode") === "handsfree" ? "handsfree" : "ptt";
      return send(res, 200, await mint(mode));
    }
    if (route.startsWith("POST /tools/")) {
      const name = url.pathname.slice("/tools/".length);
      return send(res, 200, { result: await runTool(name, await readJson(req)) });
    }
    if (route === "GET /audit") {
      return send(res, 200, { entries: await audit.read() });
    }
    if (route === "POST /latency") {
      await latency.append(parseTiming(await readJson(req)));
      return send(res, 200, { ok: true });
    }
    if (route === "GET /latency") {
      return send(res, 200, { groups: summarize(await latency.read()) });
    }
    throw new HttpError(404, "not found");
  }

  return createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      console.error(err);
      send(res, 500, { error: "gateway error; see the gateway log" });
    });
  });
}

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i!.address);
}

const isMain =
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  const config = loadConfig();
  const server = buildServer({
    config,
    audit: new AuditLog(config.dataDir),
    agent: new OpenClawRunner(),
  });
  server.listen(config.port, "0.0.0.0", () => {
    console.log(`aura-gateway ${VERSION} listening on :${config.port}`);
    console.log(`pairing token: ${config.pairToken}`);
    for (const addr of lanAddresses()) {
      console.log(`puck config → gateway URL http://${addr}:${config.port}`);
    }
    if (!config.openaiApiKey) {
      console.warn("WARNING: OPENAI_API_KEY not set — /token will return 503 until it is.");
    }
  });
}
