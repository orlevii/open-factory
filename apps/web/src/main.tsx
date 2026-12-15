import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startInstallWatch } from "./features/install/install-state";
import { installInputModality } from "./lib/input-modality";
import { createQueryClient } from "./lib/query-client";
import { isHosted } from "./lib/runtime-config";
import { registerServiceWorker } from "./lib/service-worker";
import { initTheme } from "./lib/theme";
import { createAppRouter } from "./router";
import "./styles.css";

initTheme();
installInputModality();
startInstallWatch();

const queryClient = createQueryClient();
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

// The hosted client shell owns the service workers (one per workspace scope).
if (!isHosted) registerServiceWorker();
