import { createRoute, redirect, useNavigate } from "@tanstack/react-router";
import { FirstRun } from "~/features/add/first-run.tsx";
import { rootRoute } from "./__root.tsx";

// `/` is first run when the store is empty, else the workspace of the lowest order.
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async ({ context }) => {
    const [first] = await context.store.list();
    // The workspace route comes with the frames (PR3b), so this is an href, not a typed route.
    if (first) throw redirect({ href: `/w/${first.host}`, replace: true });
  },
  component: Index,
});

function Index() {
  const navigate = useNavigate();
  return <FirstRun onOpenExisting={(host) => navigate({ href: `/w/${host}` })} />;
}
