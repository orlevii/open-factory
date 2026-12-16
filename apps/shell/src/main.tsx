// First: configures zod before anything parses.
import "./lib/zod-jitless.ts";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { captureArrivalCode } from "./features/add/arrival-code.ts";
import { StorageFailed } from "./features/storage-failed.tsx";
import { captureInstallPrompt } from "./lib/install-prompt.ts";
import { openStore, type Workspace } from "./lib/store.ts";
import { refreshWorkspaces, registerApp } from "./push/registrations.ts";
import { createShellRouter } from "./router.tsx";
import { WorkspacesProvider } from "./workspaces/provider.tsx";
import "./styles.css";

// First, before the router reads the address or anything awaits: an add code leaves the address bar at once and is
// held in memory until Continue (spec §5.3).
captureArrivalCode();
// Before anything awaits: the browser may offer to install while the store opens (the app menu's Install app).
captureInstallPrompt();

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");
// The store is opened, and its workspaces read, once; the router's context and the workspaces provider both
// carry this instance. If it won't open, the app has nothing to run on: it says so instead of a blank page.
let stored: Workspace[] = [];
const app = await openStore()
  .then(async (store) => {
    const initial = await store.list();
    stored = initial;
    const router = createShellRouter(store);
    return (
      <WorkspacesProvider store={store} router={router} initial={initial}>
        <RouterProvider router={router} />
      </WorkspacesProvider>
    );
  })
  .catch(() => <StorageFailed />);
createRoot(root).render(<StrictMode>{app}</StrictMode>);

// The app's worker at `/`: the offline launch of the installed app. Workspaces register their own when they turn on
// notifications; each start registers those again, so they update to this build with the app's (whose worker drops
// the older build's cache). A browser without service workers, or a refused registration, runs the app as before.
if ("serviceWorker" in navigator)
  registerApp()
    .catch(() => {})
    .then(() => refreshWorkspaces(stored))
    .catch(() => {});
