import type { AuraDevice, DeviceEvent } from "./types";
import { BtAudioDevice } from "./btAudio";
import { EvenRealitiesDevice } from "./evenRealities";

export type { AuraDevice, DeviceEvent } from "./types";
export { BtAudioDevice } from "./btAudio";
export { EvenRealitiesDevice } from "./evenRealities";

/** Devices the puck knows how to drive. BT audio is always present. */
export function availableDevices(): AuraDevice[] {
  return [new BtAudioDevice(), new EvenRealitiesDevice()];
}

/** Fan a conversation event out to every connected device surface. */
export async function presentToDevices(
  devices: AuraDevice[],
  event: DeviceEvent,
): Promise<void> {
  await Promise.all(devices.filter((d) => d.connected).map((d) => d.present(event)));
}
