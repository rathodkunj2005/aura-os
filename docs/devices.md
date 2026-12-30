# Device support

One fact drives this table: glasses without a display are, to the phone, a Bluetooth headset.
Aura exploits the audio route for voice and treats everything vendor-specific (HUDs, rings,
touch bars) as additional *surfaces* behind the OGX device model
(`puck/src/devices/types.ts`).

| Device | Voice loop | Extra surface | Status |
|---|---|---|---|
| Any BT earbuds | ✅ audio route | — | should work; not tried yet |
| Ray-Ban Meta (any gen) | ✅ audio route (5-mic array + speakers) | camera — open to third-party apps through Meta's toolkit; not used by Aura | should work for voice; not tried yet |
| Even Realities G2 | via separate earbuds/phone mic (G2 has **no speakers**) | dual MicroLED HUD + R1 ring | HUD adapter skeleton; Even Hub is open, see below |
| Meta Ray-Ban Display | ✅ audio route | display + EMG band — closed | voice only |

## Ray-Ban Meta — setup when it arrives

1. Pair the glasses in **iOS Settings → Bluetooth** (they present as a standard headset).
2. Start the gateway on the Mac, open the puck, connect, pick **hands-free**.
3. Audio routes automatically: the glasses' mic array feeds the WebRTC track, replies play
   on the glasses' speakers. Nothing Meta-specific is required or used.

"Hey Meta" can't launch Aura, so the wake path is: raise phone → tap connect once at the start
of the day → speak whenever. The puck asks iOS to keep the session alive with the phone locked,
and reconnects when OpenAI's 60-minute limit ends it. Neither has been tried on a real phone.

The camera is no longer limited to Meta AI: Meta's
[Wearables Device Access Toolkit](https://developers.meta.com/wearables/faq/) gives third-party
apps photos and video. Aura doesn't use it. It would be an optional surface plugin, and camera
frames would need the privacy kernel's labels first.

## Even Realities G2 — setup when it arrives

The G2 is a *display* peripheral for Aura, not a headset: BLE-only, no camera, no speakers,
~40 g, two-day battery ([Even Realities](https://www.evenrealities.com/smart-glasses)).

1. Voice: pair earbuds (or use the phone mic) — same loop as above.
2. HUD: the July plan was to drive it from the puck over BLE. **Even Hub** has opened since, and
   works differently: an app is a web page inside Even's own phone app, reaching the glasses
   through a bridge (`@evenrealities/even_hub_sdk`), with
   [no direct Bluetooth access](https://hub.evenrealities.com/docs/build/device-apis). So the HUD
   should be a small Even Hub page that gets its text from the Aura gateway, and
   `puck/src/devices/evenRealities.ts` stays a placeholder until that exists. Even's
   [simulator](https://hub.evenrealities.com/docs/get-started/quickstart/first-app) runs such a
   page without glasses.
3. Result: live transcripts and tool confirmations on the waveguide while audio plays in
   your ears — the first two-surface Aura configuration.

## Why there is no "Meta SDK adapter"

Betting the stack on vendor SDK access reproduces the lock-in OGX exists to break. Aura uses
only standard radio profiles (BT audio today, LE Audio + BLE GATT next) and treats vendor
SDKs as optional surface plugins. A device earns first-class support by speaking open
protocols — that's certification gate 4 in [ogx-spec.md](ogx-spec.md).

Answered since July: Even Hub does give third-party pages the G2's microphone (16 kHz PCM). Replies
still need earbuds or the phone, because the G2 has no speakers and Even Hub has no audio output.

Open question: whether a G2-only loop, with speech in and text out on the HUD, is a better first
display configuration than G2 plus earbuds.
