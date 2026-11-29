import {
  apiFetch,
  type CreateKitBody,
  kitDetailResponseSchema,
  kitsListResponseSchema,
} from "@open-factory/shared";
import { queryOptions, useQuery } from "@tanstack/react-query";

/** No WebSocket event invalidates the list: it refetches on focus and mount (like Profiles). */
export const kitsQueryOptions = queryOptions({
  queryKey: ["kits"],
  staleTime: 0,
  queryFn: () => apiFetch("/api/kits", { schema: kitsListResponseSchema }),
});

/** 201 with the new kit's detail. A taken folder is a 409 `folder_exists` naming the `name` field. */
export const createKit = (body: CreateKitBody) =>
  apiFetch("/api/kits", { method: "POST", body, schema: kitDetailResponseSchema }).then(
    (r) => r.kit,
  );

export const useKits = () => useQuery(kitsQueryOptions);
