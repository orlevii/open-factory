import { createFileRoute } from "@tanstack/react-router";
import { teamSettingsQueryOptions } from "@/features/settings/api";
import { TeamSection } from "@/features/settings/team-section";

export const Route = createFileRoute("/_app/settings/team")({
  loader: async ({ context }) => {
    await Promise.allSettled([context.queryClient.ensureQueryData(teamSettingsQueryOptions)]);
  },
  component: TeamSection,
});
