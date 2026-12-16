// First: configures zod before anything parses.
import "./lib/zod-jitless.ts";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StorageFailed } from "./features/storage-failed.tsx";
import { captureInstallPrompt } from "./lib/install-prompt.ts";
import { openStore } from "./lib/store.ts";
import { createShellRouter } from "./router.tsx";
import { WorkspacesProvider } from "./workspaces/provider.tsx";
import "./styles.css";

// Before anything awaits: the browser may offer to install while the store opens (the app menu's Install app).
captureInstallPrompt();

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");
// The store is opened, and its workspaces read, once; the router's context and the workspaces provider both
// carry this instance. If it won't open, the app has nothing to run on: it says so instead of a blank page.
const app = await openStore()
  .then(async (store) => {
    const initial = await store.list();
    const router = createShellRouter(store);
    return (
      <WorkspacesProvider store={store} router={router} initial={initial}>
        <RouterProvider router={router} />
      </WorkspacesProvider>
    );
  })
  .catch(() => <StorageFailed />);
createRoot(root).render(<StrictMode>{app}</StrictMode>);
