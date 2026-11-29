import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { factorySettingsQueryOptions } from "@/features/settings/api";
import { FactorySection } from "@/features/settings/factory-section";

/** `?default=model`: the run setting a Configure row's "Factory default" link arrives for (spec §13.3). */
const searchSchema = z.object({
  default: z
    .enum(["model", "effort", "credential", "image", "warmWindowMinutes"])
    .optional()
    .catch(undefined),
});

export const Route = createFileRoute("/_app/settings/factory")({
  validateSearch: searchSchema,
  loader: async ({ context }) => {
    await Promise.allSettled([context.queryClient.ensureQueryData(factorySettingsQueryOptions)]);
  },
  component: FactorySection,
});
