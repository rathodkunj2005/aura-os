import type { AuraDevice, DeviceEvent } from "./types";

/**
 * Even Realities G2: dual MicroLED HUD, BLE-only, no camera, no speakers.
 * For Aura it is a *text display surface* — transcripts and status lines on
 * the waveguide — while voice audio rides a separate BT audio device
 * (earbuds) or the phone itself.
 *
 * Status: skeleton. Wiring it up requires:
 *  1. a BLE stack in the dev build (react-native-ble-plx),
 *  2. the G2 text protocol — either the official Even Hub SDK once its
 *     portal opens, or the community protocol reverse-engineered for the G1
 *     (BLE UART service; left/right arms are separate peripherals).
 * The class exists now so the presentation routing, capability model, and UI
 * don't change when the hardware arrives.
 */
export class EvenRealitiesDevice implements AuraDevice {
  readonly id = "even-g2";
  readonly name = "Even Realities G2 (HUD)";
  readonly capabilities = { audioRoute: false, textDisplay: true, input: true };
  private isConnected = false;

  async connect(): Promise<void> {
    throw new Error(
      "Even G2 support needs a dev build with BLE and the Even Hub SDK / G1 community protocol — see docs/devices.md",
    );
  }

  async disconnect(): Promise<void> {
    this.isConnected = false;
  }

  get connected(): boolean {
    return this.isConnected;
  }

  async present(event: DeviceEvent): Promise<void> {
    if (!this.isConnected) return;
    // TODO(even-hub): chunk text to the HUD's line width and push over BLE.
    void event;
  }
}
