import { hostInfoSchema } from "@brownie/shared";
import { queryOptions } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-fetch";

/** The server machine's platform, hostname and home (path help). Constant while the server runs. */
export const hostQueryOptions = queryOptions({
  queryKey: ["host"],
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  queryFn: () => apiFetch("/api/host", { schema: hostInfoSchema }),
});
