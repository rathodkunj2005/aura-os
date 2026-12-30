# Aura architecture

The phone OS model — a grid of apps you launch — fails on your face. On glasses the scarce
resources are thermal watts (~1 W sustained near skin) and bystander trust, not screen real
estate. Aura's central abstraction is therefore not the process or the window but **context**:
a live, on-device world model that apps subscribe to and contribute capabilities to.

Aura targets **no-display, audio-first consumer glasses**. Dropping the waveguide removes the
hard-real-time reprojection layer entirely and roughly halves the systems complexity; audio is
the whole presentation surface.

## The two clocks

There are two latency domains, and the kernel keeps them isolated:

| Clock | Budget | Runs on | Examples |
|---|---|---|---|
| Hard (local) | <20 ms | glasses DSP | wake word, VAD, beamforming, echo cancel |
| Soft (distributed) | 300–800 ms conversational | phone + cloud | perception, agent turns, voice synthesis |

A slow cloud call must never glitch the local audio path. On display-less hardware the hard
clock is small enough to fit in a BLE-audio-class SoC — which is why the MVP can use
off-the-shelf glasses (Ray-Ban Meta) or plain BT earbuds as the hardware layer with zero
custom firmware: at the audio level, no-display glasses *are* a Bluetooth headset.

## Layer stack

```
┌──────────────────────────────────────────────────────────┐
│  PRESENTATION   voice · earcon audio · haptics            │
├──────────────────────────────────────────────────────────┤
│  COGNITION      agents · memory · tool-use · long-horizon │  phone + cloud (soft clock)
│                 (OpenClaw-class agents, realtime voice)   │
├──────────────────────────────────────────────────────────┤
│  PERCEPTION     audio scene · speech · (later: camera)    │  phone (duty-cycled)
├──────────────────────────────────────────────────────────┤
│ ═══ AURA KERNEL ═════════════════════════════════════════ │
│  · Context Graph      (the central data structure)        │
│  · Privacy Kernel     (mediates ALL sensor egress)        │
│  · Split-Compute Sched (glasses|phone|cloud placement)    │
│  · Power Governor     (thermal/battery = 1st-class)       │
├──────────────────────────────────────────────────────────┤
│  RT LAYER       VAD · wake-word · mic array · BT audio    │  glasses DSP (hard clock)
├──────────────────────────────────────────────────────────┤
│  HAL / OGX      mic-array · speaker · touch · IMU · radios│  ← the standard lives here
└──────────────────────────────────────────────────────────┘
```

The HAL/OGX line is the actual standard (see [ogx-spec.md](ogx-spec.md)). Everything above it
is reference implementation.

## Kernel primitives

**Context Graph.** A live, typed, on-device graph: recent utterances, active tasks, location,
time, people and objects recognized. Perception writes to it; cognition queries it;
presentation renders from it. Apps register *capabilities* ("I can add things to a cart") and
*context providers* ("I recognize wine labels") instead of owning screens. The OS matches
spoken intent against registered capabilities.

**Privacy Kernel.** Every sensor frame is born with a provenance and sensitivity label.
Nothing crosses to cloud without a policy check, and every byte that leaves the device lands
in an append-only audit log the user can read. Details in [privacy.md](privacy.md).

**Split-Compute Scheduler.** Every task carries a manifest: latency budget, power cost,
privacy sensitivity, connectivity. The scheduler places it per-invocation on glasses, phone,
or cloud. Wake word: always glasses. PII-tagged transcription: phone. Open-domain reasoning:
cloud. The "computer" is three devices with wildly different clocks; placement is an OS
decision, not an app decision.

**Power Governor.** Thermal headroom and battery state are first-class scheduling inputs.
Under pressure the governor degrades perception fidelity before it touches the hard-clock
audio path. Invariant: the conversation never stutters; perception gracefully gets dumber.

## Programming model

Developers ship three object types, not apps:

- **Context Providers** — "I can recognize/interpret X"; feed the graph.
- **Capabilities** — "I can do Y"; invoked by the OS on intent match.
- **Surfaces** — "here's how to present Z" (spoken summary, earcon, haptic tap); the OS picks
  based on user state (walking, in a meeting, driving).

The user never "opens" anything. Agents are capability-orchestrators over the context graph,
which is why OpenClaw-class frameworks plug in as the cognition layer rather than being
reinvented.

## MVP topology (what runs today)

```
BT earbuds / Ray-Ban Meta ── Bluetooth audio ── Phone puck (Expo app)
                                                    │ realtime voice session (OpenAI gpt-realtime)
                                                    │ tool calls
                                              Aura Gateway (user's own machine)
                                                    │ audit log (privacy-kernel seed)
                                                    └── OpenClaw ── real actions
```

The gateway mints ephemeral voice-session tokens so the long-lived API key never leaves the
user's machine, and it is the choke point for every tool call, which the audit log wraps — the
privacy kernel starting as a few hundred lines of code rather than a whitepaper. Microphone audio
does not pass through it yet ([privacy.md](privacy.md)).

Open question: how much of the context graph can live on the phone before cross-device sync
becomes the hard problem — and whether CRDTs or a single-writer phone-primary model wins.
