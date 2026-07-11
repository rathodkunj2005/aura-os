import type { AuraDevice, DeviceEvent } from "./types";

/**
 * Ray-Ban Meta glasses, and any BT earbuds/headset. Deliberately passive:
 * once the glasses are paired in iOS Settings, the OS routes mic capture and
 * speaker playback to them automatically — for both the PTT recorder and the
 * WebRTC media track. There is no vendor SDK in the loop and none is needed;
 * this adapter exists so the device shows up uniformly in the OGX model.
 */
export class BtAudioDevice implements AuraDevice {
  readonly id = "bt-audio";
  readonly name = "Bluetooth audio glasses (Ray-Ban Meta, earbuds)";
  readonly capabilities = { audioRoute: true, textDisplay: false, input: false };
  readonly connected = true; // pairing is owned by the phone OS, not the app

  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  async present(_event: DeviceEvent): Promise<void> {
    // Audio is the surface, and it is already routed by the OS.
  }
}
