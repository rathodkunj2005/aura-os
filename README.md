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
                                             │ audit log — a receipt for every token and tool call
                                             └── OpenClaw ── real-world actions
```

Speak; the model answers or calls a tool; the gateway executes it through your local
[OpenClaw](https://openclaw.ai) agent; you hear the confirmation. The OpenAI key never leaves
your machine: the phone gets 600-second ephemeral session tokens, and `GET /audit` returns a
receipt for every token and tool call that went through the gateway. Your voice itself goes
straight from the phone to OpenAI, so it is not in that log ([docs/privacy.md](docs/privacy.md)).

## Run it

**Gateway** (any machine with Node 22.18+ or 23.6+; zero runtime dependencies):

```sh
cd gateway
OPENAI_API_KEY=sk-... npm start
# prints the pairing token and the LAN URL for the puck
```

Or install it as an always-on macOS service (stable pairing token, survives reboots,
secrets in `~/.aura/env`):

```sh
bash gateway/install-service.sh
```

**Puck** (iPhone, via an Expo Go that supports SDK 58; pair your earbuds/glasses to the phone first):

```sh
cd puck
npm install
npm start          # scan the QR code with the phone
```

Enter the gateway URL and pairing token, connect, hold to talk.

**Hands-free (for actual glasses use)** — push-to-talk defeats the point once the phone is
in your pocket. Hands-free mode runs a full-duplex WebRTC session with server-side semantic
VAD: pair your glasses/earbuds, connect once, then just speak. OpenAI ends every session at
60 minutes; the puck then reconnects by itself, but the new session doesn't remember the old
one. It needs a dev build (WebRTC isn't in Expo Go):

```sh
cd puck
npx expo prebuild && npx expo run:ios --device
```

Device-specific setup (Ray-Ban Meta, Even Realities G2): [docs/devices.md](docs/devices.md).

**Ask for your notes.** "Note that I parked on level 3", then later, in any session, "where did
I park?" Notes stay in `gateway/data/notes.md` on your machine; the ones that match a question
are sent to the voice model so it can answer.

**See how fast it is.** The puck times every turn, from the end of your speech to the spoken
reply. After a few turns:

```sh
cd gateway
npm run latency    # p50 and p95, against the 2-second target in docs/roadmap.md
```

**Gateway settings** (environment variables): `AURA_PORT`, `AURA_PAIR_TOKEN`, `AURA_DATA_DIR`,
`AURA_REALTIME_MODEL`, `AURA_VOICE`, and `AURA_TRANSCRIBE_MODEL` (writes the "you:" lines in the
puck; `off` turns that off).

**Prerequisites for the full action loop:**
- `OPENAI_API_KEY` set on the gateway machine (realtime API access)
- a working local OpenClaw install — `openclaw agent --message "hi" --json` must return a
  reply. The `create_note` and `recall_notes` tools work without OpenClaw.

## Layout

| Path | What |
|---|---|
| `docs/architecture.md` | The two-clock model, context graph, kernel primitives |
| `docs/ogx-spec.md` | OGX draft 0.1 — hardware interface classes + certification gates |
| `docs/privacy.md` | Privacy kernel: provenance, single egress choke point, receipts, and the gaps today |
| `docs/devices.md` | Hardware support matrix — Ray-Ban Meta, Even Realities G2 |
| `docs/roadmap.md` | Phase 0 (this loop) → OGX hardware |
| `gateway/` | Token mint, tool dispatch, notes, audit log, turn timings, service installer — `npm test` |
| `puck/` | Expo app: WS + WebRTC transports, device layer, tool bridge — `npm test` |

## Current honest limits

- The full loop has not been run on a phone or glasses yet. The gateway is tested against a
  stand-in for OpenAI, and the puck's session logic against a stand-in for the realtime API;
  both app bundles build. Microphone, Bluetooth routing, hands-free with the phone locked and
  the macOS service still need a real device.
- Hands-free (WebRTC + server VAD) requires a dev build; Expo Go only does push-to-talk over
  WebSocket.
- Push-to-talk is iPhone only (Android's recorder can't produce PCM16 WAV); hands-free mode is
  the Android path once built.
- The Even Realities G2 HUD adapter is a skeleton, and Even Hub changes how it should be built
  ([docs/devices.md](docs/devices.md)).
- `gpt-realtime-2.1` today. GPT-Live's API is open now, but moving to it is a rewrite of the
  session layer, not a model name ([docs/roadmap.md](docs/roadmap.md)).

License: Apache-2.0. The OGX mark and test suite are intended for a neutral foundation once
two independent device bring-ups exist (docs/roadmap.md).

Open question: whether the first vertical that proves the consumer loop is commerce, memory,
or messaging — the context graph design differs meaningfully depending on the answer.
