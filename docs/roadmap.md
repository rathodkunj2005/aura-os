# Roadmap

The bet: prove the loop on hardware people already own, then extract the OS from the working
system — not the other way around. Kernels designed before their first app are museum pieces.

## Phase 0 — the loop (this repo, now)

Speak into BT earbuds or Ray-Ban Metas → phone puck app → realtime voice model → tool call →
gateway on your own machine → OpenClaw executes → spoken confirmation. Target: <2 s
end-to-end for a tool-calling turn.

- [x] Gateway: ephemeral token mint, tool dispatch, audit log, pairing auth
- [x] Puck: Expo app, realtime session, tool bridge
- [x] Hands-free: WebRTC transport + server semantic VAD (dev build)
- [x] OGX device layer: BT-audio adapter (Ray-Ban Meta), Even G2 HUD skeleton
- [x] Gateway as always-on macOS service (`install-service.sh`)
- [x] Latency measurement harness (speak→action→speech, p50/p95): the puck times each turn,
      `npm run latency` in `gateway/` sums them up. No real turns measured yet.
- [ ] Live end-to-end run (needs `OPENAI_API_KEY` on the gateway machine)
- [ ] Even G2 HUD as an Even Hub web app that talks to the gateway ([devices.md](devices.md))
- [ ] GPT-Live for hands-free. Its API is open (`gpt-live-1.2`). What changes: the gateway creates
      the session and trades the phone's WebRTC offer for an answer, so no ephemeral token; tools
      run through a second, delegated model; there is no push-to-talk; and it bills by the minute,
      idle time included, which matters for a session meant to stay open.
      See OpenAI's [migration guide](https://developers.openai.com/api/docs/guides/live-migration)
      and [prices](https://developers.openai.com/api/docs/models/gpt-live-1.2).

Hands-free timings start when the server decides you have stopped talking, so they leave out the
wait it adds to be sure. Push-to-talk timings start when you let go of the button.

## Phase 1 — context graph

- Persistent typed graph on the phone: utterances, tasks, places, people (wearer-declared)
- Capabilities registry: tools become declared capabilities matched by intent
- Session memory that survives app restarts; graph queries exposed to the agent as a tool
  (first step done: `recall_notes` searches saved notes by keyword, across sessions)

## Phase 2 — privacy kernel, for real

- Sensitivity labels on audio at capture; wearer-voice detection (beamforming/diarization)
- Policy engine gating egress by label; local-only lane for sensitive labels
- Audit UI in the puck app — receipts a human actually reads

## Phase 3 — split compute

- On-phone STT/small-model lane (offline + sensitive traffic)
- Placement manifests (latency budget, power cost, sensitivity) and per-invocation routing
- Power governor: degrade perception under thermal/battery pressure, never the voice path

## Phase 4 — OGX hardware

- v0 spec frozen after two independent device bring-ups (target: Brilliant Labs-class open
  hardware + one audio-only reference design)
- Compliance test suite; certification gates verified by teardown
- Neutral foundation owns the mark before any vendor ships

## Explicit non-goals

- Displays/waveguides (until OGX v1)
- Replacing the phone — the phone is the puck for the foreseeable thermal future
- Training models — Aura orchestrates; it does not pretrain

Open question: which vertical proves the consumer loop first — commerce ("what am I looking
at, buy it"), memory ("what did she say her name was"), or communication (glanceless
messaging). Phase 1's graph design differs meaningfully depending on the answer.
