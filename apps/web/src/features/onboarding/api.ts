import { apiFetch, onboardingSchema } from "@open-factory/shared";
import { queryOptions } from "@tanstack/react-query";

/** `GET /api/onboarding` (spec §7.5): step 2's face, handle and options for a credential and the name being previewed. */
export const onboardingQueryOptions = (credential: string, name?: string) =>
  queryOptions({
    queryKey: ["onboarding", credential, name ?? ""],
    queryFn: ({ signal }) => {
      const q = new URLSearchParams({ credential });
      if (name) q.set("name", name);
      return apiFetch(`/api/onboarding?${q}`, { schema: onboardingSchema, signal });
    },
  });
