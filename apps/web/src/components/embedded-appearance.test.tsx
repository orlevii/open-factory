import { act, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { renderEmbedded } from "@/test/render-embedded";
import { EmbeddedAppearance } from "./embedded-bridge";

const insets = { top: 47, right: 0, bottom: 34, left: 0 };
const root = document.documentElement;

afterEach(() => {
  root.removeAttribute("style");
  delete root.dataset.theme;
});

test("embedded, the shell's theme and insets apply on every shell-state", () => {
  const { sendState } = renderEmbedded(<EmbeddedAppearance />, { theme: "light", insets });
  expect(root.dataset.theme).toBe("light");
  expect(root.style.getPropertyValue("--safe-top")).toBe("47px");
  expect(root.style.getPropertyValue("--safe-bottom")).toBe("34px");
  expect(root.style.getPropertyValue("--safe-left")).toBe("0px");
  sendState({ theme: "dark", insets: { top: 0, right: 5, bottom: 0, left: 6 } });
  expect(root.dataset.theme).toBe("dark");
  expect(root.style.getPropertyValue("--safe-top")).toBe("0px");
  expect(root.style.getPropertyValue("--safe-right")).toBe("5px");
  expect(root.style.getPropertyValue("--safe-left")).toBe("6px");
});

test("the shell's theme is not stored as the server's own preference", () => {
  localStorage.clear();
  renderEmbedded(<EmbeddedAppearance />, { theme: "dark" });
  expect(localStorage.getItem("bwn-theme")).toBeNull();
});

test("unmounting gives the insets back to the browser", () => {
  const { unmount } = renderEmbedded(<EmbeddedAppearance />, { insets });
  act(() => unmount());
  expect(root.style.getPropertyValue("--safe-top")).toBe("");
  expect(screen.queryByRole("alert")).toBeNull();
});
