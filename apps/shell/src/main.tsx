import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StorageFailed } from "./features/storage-failed.tsx";
import { openStore } from "./lib/store.ts";
import { createShellRouter } from "./router.tsx";
import { StoreProvider } from "./workspaces/store-context.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");
// The store is opened once; the router's context and the React context both carry this instance. If it
// won't open, the app has nothing to run on: it says so instead of a blank page.
const app = await openStore().then(
  (store) => (
    <StoreProvider store={store}>
      <RouterProvider router={createShellRouter(store)} />
    </StoreProvider>
  ),
  () => <StorageFailed />,
);
createRoot(root).render(<StrictMode>{app}</StrictMode>);
