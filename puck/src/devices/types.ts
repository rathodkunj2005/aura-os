/**
 * Puck-side projection of the OGX hardware interface classes
 * (docs/ogx-spec.md). A device declares which surfaces it offers; the puck
 * routes conversation events to every attached device that can present them.
 */
export interface DeviceCapabilities {
  /** Mic/speaker audio arrives via the OS Bluetooth audio route (HFP/A2DP/LE Audio). */
  audioRoute: boolean;
  /** Device can render short text (HUD, ticker). Maps to a future ogx.display.text class. */
  textDisplay: boolean;
  /** Device reports touch/ring input events. */
  input: boolean;
}

export type DeviceEvent =
  | { type: "transcript"; role: "user" | "aura"; text: string }
  | { type: "status"; text: string };

export interface AuraDevice {
  readonly id: string;
  readonly name: string;
  readonly capabilities: DeviceCapabilities;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  readonly connected: boolean;
  /** Present a conversation event on whatever surface the device has. */
  present(event: DeviceEvent): Promise<void>;
}
