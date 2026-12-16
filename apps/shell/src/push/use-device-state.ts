import { useWorkspaces } from "~/workspaces/provider.tsx";
import type { DeviceState } from "./device-state.ts";

/**
 * The device's notification state, kept current: the provider re-reads it when the device switch changes, the
 * permission changes (the Permissions API's `change`, and the page coming back to the front) and the display mode
 * changes, and it is what every frame is told in `shell-state.notifications`. Kept apart from device-state.ts, which
 * the frames' state builder imports and so can't import the provider.
 */
export function useDeviceState(): DeviceState {
  return useWorkspaces().state.device;
}
