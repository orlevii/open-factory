import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");
// A placeholder until the shell's routes land (the plan's later tasks).
createRoot(root).render(
  <StrictMode>
    <main className="grid h-full place-items-center">
      <h1 className="font-heading text-2xl">Brownie</h1>
    </main>
  </StrictMode>,
);
