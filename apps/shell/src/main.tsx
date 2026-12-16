import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { openStore } from "./lib/store.ts";
import { createShellRouter } from "./router.tsx";
import { StoreProvider } from "./workspaces/store-context.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");
// The store is opened once; the router's context and the React context both carry this instance.
const store = await openStore();
const router = createShellRouter(store);
createRoot(root).render(
  <StrictMode>
    <StoreProvider store={store}>
      <RouterProvider router={router} />
    </StoreProvider>
  </StrictMode>,
);
