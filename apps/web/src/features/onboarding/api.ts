import {
  type AgentSummary,
  agentResponseSchema,
  type CreateChiefOfStaffBody,
  onboardingSchema,
} from "@brownie/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/lib/api-fetch";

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

/** `POST /api/me/chief-of-staff` (spec §3.2): the signed-in human's own Chief of Staff. */
export const createChiefOfStaff = (body: CreateChiefOfStaffBody): Promise<AgentSummary> =>
  apiFetch(CREATE_CHIEF, {
    method: "POST",
    body,
    schema: agentResponseSchema,
  }).then((r) => r.agent);
const CREATE_CHIEF = "/api/me/chief-of-staff";

/** `POST /api/onboarding/skip` (spec §7.5): the flag becomes `skipped`. */
export const skipOnboarding = (): Promise<undefined> =>
  apiFetch("/api/onboarding/skip", { method: "POST", schema: z.undefined() });
