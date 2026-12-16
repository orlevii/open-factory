import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startInstallWatch } from "./features/install/install-state";
import { bootEmbedded } from "./lib/embedded";
import { installInputModality } from "./lib/input-modality";
import { createQueryClient } from "./lib/query-client";
import { registerServiceWorker } from "./lib/service-worker";
import { teamIdentityQueryOptions, watchTeamIdentityMeta } from "./lib/team-identity";
import { initTheme } from "./lib/theme";
import { createAppRouter } from "./router";
import "./styles.css";

initTheme();
installInputModality();
startInstallWatch();

const queryClient = createQueryClient();
// Before render, which doesn't wait for it: a framed candidate's first session check does (spec §7.1).
void bootEmbedded(() => queryClient.fetchQuery(teamIdentityQueryOptions));
watchTeamIdentityMeta(queryClient);
const router = createAppRouter(queryClient);

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);

registerServiceWorker();
