import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, test, vi } from "vitest";
import { SMALL, SMALL_VIEWBOX } from "@/components/brand-paths";

const html = readFileSync(resolve(import.meta.dirname, "../public/offline.html"), "utf8");

interface Options {
  theme?: string | null;
  prefersDark?: boolean;
  finePointer?: boolean;
  fetch?: () => Promise<{ status: number }>;
}

/** Opens offline.html the way a browser would, with the network, storage and reload stubbed. */
function openPage({ theme = null, prefersDark = false, finePointer = true, fetch }: Options = {}) {
  const fetchStub = vi.fn(fetch ?? (() => Promise.resolve({ status: 200 })));
  // location.reload is unforgeable in jsdom; reloading is observed as the (unimplemented) navigation it starts.
  const reload = vi.fn();
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => {
    if (error.message.includes("navigation")) reload();
  });
  const dom = new JSDOM(html, {
    virtualConsole,
    runScripts: "dangerously",
    url: "https://f.example/x",
    beforeParse(window) {
      Object.assign(window, {
        fetch: fetchStub,
        matchMedia: (query: string) => ({
          matches: query.includes("pointer: fine")
            ? finePointer
            : prefersDark && query.includes("dark"),
        }),
      });
      Object.defineProperty(window, "localStorage", {
        value: { getItem: (key: string) => (key === "bwn-theme" ? theme : null) },
      });
    },
  });
  const { document } = dom.window;
  const retry = document.querySelector("button") as HTMLButtonElement;
  return { dom, document, retry, fetchStub, reload };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("offline page", () => {
  test("it says Can't reach Brownie and focuses Retry for a fine pointer", () => {
    const { document, retry } = openPage();
    expect(document.querySelector("h1")?.textContent).toBe("Can't reach Brownie");
    expect(document.querySelector("main p")?.textContent).toBe(
      "Check your connection. Brownie needs to be online to show your agents and messages.",
    );
    expect(retry.textContent?.trim()).toBe("Retry");
    expect(document.activeElement).toBe(retry);
  });

  test("a coarse pointer leaves focus alone", () => {
    const { document, retry } = openPage({ finePointer: false });
    expect(document.activeElement).not.toBe(retry);
  });

  test("Retry reloads once Brownie answers", async () => {
    const { retry, fetchStub, reload } = openPage();
    retry.click();
    await settle();
    expect(fetchStub).toHaveBeenCalledWith("/", { cache: "no-store" });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("Retry that still fails says Still can't reach it and gives the button back", async () => {
    let fail: (error: Error) => void = () => {};
    const { document, retry, reload } = openPage({
      fetch: () => new Promise((_, reject) => (fail = reject)),
    });
    retry.click();
    expect(retry.textContent?.trim()).toBe("Retrying…");
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(retry);
    fail(new TypeError("Failed to fetch"));
    await settle();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Still can't reach it.");
    expect(retry.textContent?.trim()).toBe("Retry");
    expect(retry.getAttribute("aria-disabled")).not.toBe("true");
    expect(document.activeElement).toBe(retry);
    expect(reload).not.toHaveBeenCalled();
  });

  test("clicks are ignored while a retry is pending", () => {
    const { retry, fetchStub } = openPage({ fetch: () => new Promise(() => {}) });
    retry.click();
    retry.click();
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  test("a server error still counts as unreachable", async () => {
    const { document, retry, reload } = openPage({ fetch: () => Promise.resolve({ status: 503 }) });
    retry.click();
    await settle();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Still can't reach it.");
    expect(reload).not.toHaveBeenCalled();
  });

  test("the online event retries once", async () => {
    const { dom, fetchStub, reload } = openPage();
    dom.window.dispatchEvent(new dom.window.Event("online"));
    await settle();
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("the page does not poll while Brownie stays unreachable", async () => {
    vi.useFakeTimers();
    try {
      const { fetchStub } = openPage({ fetch: () => Promise.reject(new TypeError("down")) });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(fetchStub).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ["dark", "dark", false],
    ["light", "light", true],
    [null, "dark", true],
    [null, "light", false],
  ])(
    "theme from bwn-theme %s resolves %s (OS prefers dark: %s)",
    (theme, expected, prefersDark) => {
      const { document } = openPage({ theme, prefersDark });
      expect(document.documentElement.dataset.theme).toBe(expected);
    },
  );

  test("the offline mark is unlit: the small hood and both eyes, nothing lit", () => {
    const { document } = openPage();
    const svg = document.querySelector("main svg");
    expect(svg?.getAttribute("viewBox")).toBe(SMALL_VIEWBOX);
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(SMALL.d);
    const eyes = [...(svg?.querySelectorAll("circle") ?? [])].map((c) => ({
      cx: Number(c.getAttribute("cx")),
      cy: Number(c.getAttribute("cy")),
      r: Number(c.getAttribute("r")),
    }));
    expect(eyes).toEqual(SMALL.eyes);
    // Nothing in it is lit: no element carries the signal, the ring or caramel.
    const fills = [...(svg?.querySelectorAll("*") ?? []), svg].map((el) =>
      el?.getAttribute("fill"),
    );
    for (const fill of fills) {
      expect(fill ?? "").not.toMatch(/--ring|--signal|caramel|#E8973F/i);
    }
    // The page is static.
    expect(svg?.querySelector("animate, animateTransform, set")).toBeNull();
  });

  test.each([
    ["dark", "#1A100C"],
    ["light", "#FBF6F0"],
  ])("theme %s sets theme-color %s before any app script", (theme, colour) => {
    const { document } = openPage({ theme });
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute("content")).toBe(
      colour,
    );
  });
  test("no stored theme and the OS prefers dark: theme-color #1A100C", () => {
    const { document } = openPage({ theme: null, prefersDark: true });
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute("content")).toBe(
      "#1A100C",
    );
  });
});
