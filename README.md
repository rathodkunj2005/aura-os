# aura-os

Smart glasses have shipped for a decade and still have no operating system — every pair is a
closed peripheral of one company's app. Aura is an open, audio-first OS layer for no-display
glasses, built on one observation: at the audio level, glasses without a screen *are* a
Bluetooth headset, so the OS can be built and proven today on hardware people already own.

This repo contains the architecture ([docs/](docs/)), a draft open hardware standard
([OGX](docs/ogx-spec.md)), and a working voice loop:

```
BT earbuds / Ray-Ban Meta ── Bluetooth ── phone puck (Expo app)
                                             │ realtime voice (OpenAI gpt-realtime, WS)
                                             │ tool calls
                                       Aura Gateway (your machine, zero-dep Node)
                                             │ egress audit log — every byte gets a receipt
                                             └── OpenClaw ── real-world actions
```

Speak; the model answers or calls a tool; the gateway executes it through your local
[OpenClaw](https://openclaw.ai) agent; you hear the confirmation. The OpenAI key never leaves
your machine — the phone gets 600-second ephemeral session tokens, and `GET /audit` returns
receipts for everything that crossed the boundary.

## Run it

**Gateway** (any machine with Node ≥ 23.6; zero runtime dependencies):

```sh
cd gateway
OPENAI_API_KEY=sk-... npm start
# prints the pairing token and the LAN URL for the puck
```

**Puck** (iOS via Expo Go; pair your earbuds/glasses to the phone first):

```sh
cd puck
npm install
npm start          # scan the QR code with the phone
```

Enter the gateway URL and pairing token, connect, hold to talk.

**Prerequisites for the full action loop:**
- `OPENAI_API_KEY` set on the gateway machine (realtime API access)
- a working local OpenClaw install — `openclaw agent --message "hi" --json` must return a
  reply. The `create_note` tool works without OpenClaw (fully local).

## Layout

| Path | What |
|---|---|
| `docs/architecture.md` | The two-clock model, context graph, kernel primitives |
| `docs/ogx-spec.md` | OGX draft 0.1 — hardware interface classes + certification gates |
| `docs/privacy.md` | Privacy kernel: provenance, single egress choke point, receipts |
| `docs/roadmap.md` | Phase 0 (this loop) → OGX hardware |
| `gateway/` | Token mint, tool dispatch, audit log — `npm test` (9 tests) |
| `puck/` | Expo app: push-to-talk WS transport, tool bridge — `npm test` |

## Current honest limits

- Push-to-talk half-duplex: WebSocket transport works in Expo Go with no native modules.
  True full-duplex needs WebRTC via a dev build — the documented upgrade path.
- iOS only for capture (Android's MediaRecorder can't produce PCM16 WAV).
- `gpt-realtime-2.1` today; GPT-Live when its API opens.

License: Apache-2.0. The OGX mark and test suite are intended for a neutral foundation once
two independent device bring-ups exist (docs/roadmap.md).

Open question: whether the first vertical that proves the consumer loop is commerce, memory,
or messaging — the context graph design differs meaningfully depending on the answer.
