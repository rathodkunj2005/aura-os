import type { TurnTiming } from "./turnTimer.ts";

export interface GatewayConn {
  url: string;
  pairToken: string;
}

async function gatewayFetch(
  conn: GatewayConn,
  path: string,
  init: RequestInit = {},
): Promise<Record<string, unknown>> {
  const res = await fetch(`${conn.url}${path}`, {
    ...init,
    headers: {
      "X-Aura-Token": conn.pairToken,
      "content-type": "application/json",
      ...init.headers,
    },
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error((body.error as string) ?? `gateway ${res.status}`);
  return body;
}

export async function checkHealth(conn: GatewayConn): Promise<boolean> {
  const res = await fetch(`${conn.url}/health`);
  return res.ok;
}

/** Mint an ephemeral realtime session token; the API key never leaves the gateway machine. */
export async function mintToken(
  conn: GatewayConn,
  mode: "ptt" | "handsfree" = "ptt",
): Promise<{ value: string; model: string }> {
  const body = await gatewayFetch(conn, `/token?mode=${mode}`, { method: "POST" });
  const value = (body.value as string) ?? ((body.client_secret as { value: string })?.value);
  if (!value) throw new Error("gateway returned no client secret");
  return { value, model: (body.model as string) ?? "gpt-realtime-2.1" };
}

/** Execute a function call on the gateway; returns the tool's spoken-back result. */
export async function callTool(
  conn: GatewayConn,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const body = await gatewayFetch(conn, `/tools/${name}`, {
    method: "POST",
    body: JSON.stringify(args),
  });
  return body.result as string;
}

/** Hand one turn's timing to the gateway, for `npm run latency` there. */
export async function reportTiming(conn: GatewayConn, timing: TurnTiming): Promise<void> {
  await gatewayFetch(conn, "/latency", { method: "POST", body: JSON.stringify(timing) });
}
