import { createFileRoute } from "@tanstack/react-router";
import { factorySettingsQueryOptions } from "@/features/settings/api";
import { FactorySection } from "@/features/settings/factory-section";

export const Route = createFileRoute("/_app/settings/factory")({
  // No search params: an old `?default=model` link lands here with the param dropped.
  validateSearch: () => ({}),
  loader: async ({ context }) => {
    await Promise.allSettled([context.queryClient.ensureQueryData(factorySettingsQueryOptions)]);
  },
  component: FactorySection,
});
