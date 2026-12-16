import { createFileRoute, redirect } from "@tanstack/react-router";
import { appStepArmed } from "@/features/shell-app/app-step";
import { AppStepPage } from "@/features/shell-app/app-step-page";
import { sessionQueryOptions } from "@/lib/session";

/** `/sign-up/app`: the one-time "Open in the Brownie app" step after an invite sign-up (design §9.3). Outside the
 *  sign-up route's own guard, which sends a signed-in person to the Inbox. Only a sign-up that just happened gets in. */
export const Route = createFileRoute("/sign-up_/app")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions);
    if (!session || !appStepArmed()) throw redirect({ to: "/", replace: true });
  },
  component: AppStepPage,
});
