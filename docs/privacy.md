# Privacy kernel

Always-on mics pointed at other people are why smart glasses get banned from bars, not why
they sell. Bystander trust is an architectural property, not a policy document: if raw sensor
egress is impossible by construction, the trust story survives subpoenas, acquisitions, and
bad quarters.

## Principles

1. **Provenance at birth.** Every sensor frame is tagged at capture: source, timestamp,
   sensitivity label (speech-own, speech-other, ambient, biometric).
2. **Single egress choke point.** All data leaving the device boundary passes one mediation
   layer. No app or agent holds raw network access to sensor data.
3. **Receipts.** Every egress event lands in an append-only, user-readable audit log:
   what left, where it went, which policy allowed it.
4. **Local-first for sensitive labels.** Biometric- and bystander-tagged data is pinned
   on-device; the split-compute scheduler is forbidden from placing it in cloud.
5. **Capabilities, not sensor grants.** Apps never get "microphone permission." They get
   "may query the graph for what-the-user-said," served by the kernel without raw audio.
6. **Hardware honesty.** Capture indicators wired to power rails; mute cuts power. These are
   OGX certification gates (see [ogx-spec.md](ogx-spec.md)), not software promises.

## What the MVP implements today

The gateway in this repo is the seed of principle 2 and 3:

- The OpenAI API key lives only on the gateway machine. The phone receives short-lived
  ephemeral session tokens (`/token`), so a lost or compromised phone leaks nothing durable.
- Every token mint and every tool dispatch is appended to `gateway/data/audit.jsonl` with
  timestamp, destination, and argument summary. `GET /audit` returns the user's own receipts.
- The phone pairs to the gateway with a per-boot pairing token; unauthenticated LAN clients
  get nothing.

What it does not yet implement: sensitivity labels on audio frames, bystander detection, or
policy-gated placement. Those land with the perception layer, not before — labels without
enforcement are theater.

Open question: whether bystander speech detection (diarization: "this voice is not the
wearer") is reliable enough on-phone in 2026 to make label-based egress blocking real, or
whether v0 must fall back to wearer-voice-only capture via beamforming.
