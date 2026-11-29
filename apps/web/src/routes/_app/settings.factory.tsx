import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { factorySettingsQueryOptions } from "@/features/settings/api";
import { FACTORY_ARRIVALS, FactorySection } from "@/features/settings/factory-section";

/** `?default=model`: the run setting a Configure row's "Factory default" link arrives for (spec §13.3). */
const searchSchema = z.object({
  default: z.enum(FACTORY_ARRIVALS).optional().catch(undefined),
});

export const Route = createFileRoute("/_app/settings/factory")({
  validateSearch: searchSchema,
  loader: async ({ context }) => {
    await Promise.allSettled([context.queryClient.ensureQueryData(factorySettingsQueryOptions)]);
  },
  component: function FactoryPage() {
    const arriveAt = Route.useSearch({ select: (s) => s.default });
    return <FactorySection arriveAt={arriveAt} />;
  },
});
