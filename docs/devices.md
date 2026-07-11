# Device support

One fact drives this table: glasses without a display are, to the phone, a Bluetooth headset.
Aura exploits the audio route for voice and treats everything vendor-specific (HUDs, rings,
touch bars) as additional *surfaces* behind the OGX device model
(`puck/src/devices/types.ts`).

| Device | Voice loop | Extra surface | Status |
|---|---|---|---|
| Any BT earbuds | ✅ audio route | — | works today |
| Ray-Ban Meta (any gen) | ✅ audio route (5-mic array + speakers) | camera — locked to Meta AI, no third-party access | works today for voice |
| Even Realities G2 | via separate earbuds/phone mic (G2 has **no speakers**) | dual MicroLED HUD + R1 ring | HUD adapter skeleton; blocked on Even Hub SDK |
| Meta Ray-Ban Display | ✅ audio route | display + EMG band — closed | voice only |

## Ray-Ban Meta — setup when it arrives

1. Pair the glasses in **iOS Settings → Bluetooth** (they present as a standard headset).
2. Start the gateway on the Mac, open the puck, connect, pick **hands-free**.
3. Audio routes automatically: the glasses' mic array feeds the WebRTC track, replies play
   on the glasses' speakers. Nothing Meta-specific is required or used.

Two hard limits, both Meta's policy rather than ours: the camera streams only to Meta AI
(no third-party frame access), and "Hey Meta" can't launch third-party apps. The wake path
that works: raise phone → tap connect once at the start of the day → hands-free session
stays open; speak whenever.

## Even Realities G2 — setup when it arrives

The G2 is a *display* peripheral for Aura, not a headset: BLE-only, no camera, no speakers,
~40 g, two-day battery ([Even Realities](https://www.evenrealities.com/smart-glasses)).

1. Voice: pair earbuds (or use the phone mic) — same loop as above.
2. HUD: `puck/src/devices/evenRealities.ts` is the adapter point. It needs:
   - a dev build with BLE (`npx expo install react-native-ble-plx`, add its plugin),
   - the text protocol: official **Even Hub** SDK once the portal opens, or the
     community-documented G1 BLE protocol (each arm is a separate BLE peripheral; text is
     chunked to the display width) as the interim.
3. Result: live transcripts and tool confirmations on the waveguide while audio plays in
   your ears — the first two-surface Aura configuration.

## Why there is no "Meta SDK adapter"

Betting the stack on vendor SDK access reproduces the lock-in OGX exists to break. Aura uses
only standard radio profiles (BT audio today, LE Audio + BLE GATT next) and treats vendor
SDKs as optional surface plugins. A device earns first-class support by speaking open
protocols — that's certification gate 4 in [ogx-spec.md](ogx-spec.md).

Open question: whether the G2's mic can be exposed to third parties through Even Hub — if
yes, G2 + earbuds collapses to G2 alone for the full loop, and it becomes the first
OGX-certifiable device on the market.
