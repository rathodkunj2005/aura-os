import type { AuraDevice, DeviceEvent } from "./types";

/**
 * Even Realities G2: dual MicroLED HUD, BLE-only, no camera, no speakers.
 * For Aura it is a *text display surface* — transcripts and status lines on
 * the waveguide — while voice audio rides a separate BT audio device
 * (earbuds) or the phone itself.
 *
 * Status: placeholder. Even Hub apps are web pages inside Even's own phone app
 * and get no direct Bluetooth access, so the HUD can't be driven from here with
 * the official SDK; docs/devices.md has the plan. The class keeps the
 * presentation routing and capability model honest about a second surface.
 */
export class EvenRealitiesDevice implements AuraDevice {
  readonly id = "even-g2";
  readonly name = "Even Realities G2 (HUD)";
  readonly capabilities = { audioRoute: false, textDisplay: true, input: true };
  private isConnected = false;

  async connect(): Promise<void> {
    throw new Error(
      "Even G2 support is not built yet — see docs/devices.md",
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
    // TODO(even-hub): hand the text to the Even Hub page through the gateway.
    void event;
  }
}
