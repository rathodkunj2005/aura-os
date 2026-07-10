import { randomBytes } from "node:crypto";

export interface GatewayConfig {
  port: number;
  openaiApiKey: string | undefined;
  /** Per-boot pairing token the puck must present in X-Aura-Token. */
  pairToken: string;
  dataDir: string;
  realtimeModel: string;
  voice: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  return {
    port: Number(env.AURA_PORT ?? 8787),
    openaiApiKey: env.OPENAI_API_KEY,
    pairToken: env.AURA_PAIR_TOKEN ?? randomBytes(16).toString("hex"),
    dataDir: env.AURA_DATA_DIR ?? new URL("../data", import.meta.url).pathname,
    realtimeModel: env.AURA_REALTIME_MODEL ?? "gpt-realtime-2.1",
    voice: env.AURA_VOICE ?? "marin",
  };
}
