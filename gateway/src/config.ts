import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

export interface GatewayConfig {
  port: number;
  openaiApiKey: string | undefined;
  /** Pairing token the puck must present in X-Aura-Token. Per boot unless AURA_PAIR_TOKEN is set. */
  pairToken: string;
  dataDir: string;
  realtimeModel: string;
  /** Model that writes the "you:" lines in the puck. null turns transcription off. */
  transcribeModel: string | null;
  voice: string;
}

function parsePort(raw: string | undefined): number {
  if (!raw) return 8787;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`AURA_PORT must be a port number between 1 and 65535, got "${raw}"`);
  }
  return port;
}

// `||` rather than `??` throughout: the env file ships with empty values
// (`OPENAI_API_KEY=`), and an empty AURA_PAIR_TOKEN must never become the token.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const transcribe = env.AURA_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe";
  return {
    port: parsePort(env.AURA_PORT),
    openaiApiKey: env.OPENAI_API_KEY || undefined,
    pairToken: env.AURA_PAIR_TOKEN || randomBytes(16).toString("hex"),
    dataDir: env.AURA_DATA_DIR || fileURLToPath(new URL("../data", import.meta.url)),
    realtimeModel: env.AURA_REALTIME_MODEL || "gpt-realtime-2.1",
    transcribeModel: transcribe === "off" ? null : transcribe,
    voice: env.AURA_VOICE || "marin",
  };
}
