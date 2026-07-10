# OGX — Open Glasses eXchange (draft 0.1)

New OSes don't become standards; interfaces with certification programs do. AOSP, USB-IF, and
the Bluetooth SIG all won the same way: an open spec anyone can implement, a controlled
compliance mark, and a neutral body holding the pen. OGX is that layer for smart glasses.

OGX specifies the contract between glasses hardware and any OS above it, plus the
certification gates a device must pass to carry the mark. Aura is the reference
implementation, not the standard itself.

## Scope (audio-first profile, v0)

The v0 profile deliberately covers only display-less devices. A display profile (waveguide
timing, reprojection contracts) is out of scope until v1.

### Hardware interface classes

| Class | Contract |
|---|---|
| `ogx.audio.mic` | mic array: channel count, geometry, raw PCM access, hardware mute state |
| `ogx.audio.out` | speaker / bone conduction: latency class, duty limits |
| `ogx.input.touch` | temple touch surface: tap/swipe/hold events |
| `ogx.input.imu` | 6-axis IMU at declared rate; head-gesture events optional |
| `ogx.radio` | BT Classic + LE Audio mandatory; Wi-Fi optional |
| `ogx.indicator` | capture-state indicator (see certification gate 1) |
| `ogx.power` | battery state, thermal state, per-subsystem power gating |
| `ogx.camera` (optional) | frame access gated through the privacy kernel only |

Each class is a versioned message schema over a transport-agnostic channel (BLE GATT for
low-rate, LE Audio / BT Classic for audio, USB/Wi-Fi for bulk).

### Certification gates

A device may carry the OGX mark only if:

1. **Hardwired capture indicator.** The recording indicator is physically tied to the
   sensor power rail. Software cannot capture with the indicator off. Verified by teardown.
2. **Hardware mute.** A physical control cuts mic power, not just the stream.
3. **Egress transparency.** The device exposes hardware mute and capture state to the OS
   truthfully; no side-channel capture paths.
4. **No lock-in.** The device pairs with any OGX-compliant host. Vendor apps may add value;
   they may not be required for core function.
5. **Declared power envelope.** Sustained skin-adjacent dissipation ≤ 1 W; declared duty
   cycles for each subsystem are accurate within 10%.

Gate 1 is the wedge: it constrains data-hungry business models, which is precisely why an
incumbent won't lead with it and why regulators (EU AI Act, state biometric laws) will
eventually mandate something like it. Certification turns compliance into distribution.

## Adoption strategy

Target the OEMs who cannot build this themselves: the Xreal/Rokid/Brilliant-Labs tier,
eyewear brands, and enterprise/medical vendors. They need an OS the way phone makers needed
Android. Meta, Apple, and Google are not the audience; the rest of the industry is.

Spec is Apache-2.0. The mark and test suite move to a neutral foundation before any single
vendor ships — the moment this looks like one company's OS, everyone forks.

Open question: whether v0 should mandate LE Audio (cleaner, lower power, but patchy silicon
support in 2026) or allow BT Classic fallback and accept the latency penalty.
