import { VIEWPORT_DEVICE_MAX } from "@open-factory/shared";
import { deviceName } from "@/features/notifications/device-name";

/** This window's label for the audit (spec §4.2: "Mac · Chrome", "iPhone · Home Screen app"), as Settings names
 *  devices, cut to the wire's limit; "a browser" when the browser won't say. */
export function viewportDevice(): string {
  try {
    const name = deviceName();
    return name.length <= VIEWPORT_DEVICE_MAX
      ? name
      : name.slice(0, VIEWPORT_DEVICE_MAX).toWellFormed();
  } catch {
    return "a browser";
  }
}
