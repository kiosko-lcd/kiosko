// Kiosko remote screens (docs/remote-screen.md): what the server and the CLI use.
export { PORT as REMOTE_PORT, PROTO as REMOTE_PROTO, PROTO_V1_END as REMOTE_PROTO_V1_END } from './crypto.ts';
export { Pairing, ScreenError, probe, type ScreenInfo } from './link.ts';
export { RemoteDevice, type RemoteStatus, type RemoteConfig } from './device.ts';
export { browser as remoteBrowser, type FoundScreen } from './mdns.ts';
export { otaUpdate, screenLogs, unpairScreen } from './ops.ts';
export { posixTz } from './tz.ts';
export { dimFor, nightOf, type NightBacklight } from './backlight.ts';
export { SCREEN_FIRMWARE, downloadFirmware, firmwareFiles, firmwareOffer } from './firmware.ts';
