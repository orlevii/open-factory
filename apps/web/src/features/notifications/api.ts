import { apiFetch, pushDevicesSchema } from "@brownie/shared";
import { queryOptions } from "@tanstack/react-query";

/** The signed-in user's devices that take push (Settings lists them). */
export const pushDevicesQueryOptions = queryOptions({
  queryKey: ["push-devices"],
  queryFn: () => apiFetch("/api/push/subscriptions", { schema: pushDevicesSchema }),
});
