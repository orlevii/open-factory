import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { type HintRecord, readHint } from "./hint-policy";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID_TEXT = "Install Open Factory for one-tap access and notifications.";
const IPHONE_TEXT = "Add Open Factory to your Home Screen for notifications and one-tap access.";

const twoDays: HintRecord = { days: ["2026-11-18", "2026-11-19"], dismissals: 0 };
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 19, 15, 0));
  localStorage.clear();
  fakeMatchMedia.installWidth(390);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.matchMedia = originalMatchMedia;
});

function seed(record: HintRecord = twoDays) {
  localStorage.setItem("bwn-install-hint", JSON.stringify(record));
}

function promptEvent(outcome: "accepted" | "dismissed" = "accepted") {
  const e = new Event("beforeinstallprompt", { cancelable: true });
  const prompt = vi.fn(async () => {});
  Object.assign(e, { prompt, userChoice: Promise.resolve({ outcome, platform: "web" }) });
  return { e, prompt };
}

/** A fresh install store per test, started the way main.tsx starts it. */
async function load(ua: string) {
  vi.stubGlobal("navigator", { userAgent: ua, maxTouchPoints: ua === IPHONE ? 5 : 0 });
  vi.resetModules();
  const state = await import("./install-state");
  state.startInstallWatch();
  const { InstallStrip } = await import("./install-strip");
  const { AddToHomeDrawer } = await import("./add-to-home-drawer");
  return { state, InstallStrip, AddToHomeDrawer };
}

const strip = () => screen.queryByRole("region", { name: "Suggestion" });

test("on Android, a second day of use shows the install strip with Not now and Install", async () => {
  seed();
  const { InstallStrip } = await load(ANDROID);
  window.dispatchEvent(promptEvent().e);
  render(<InstallStrip />);
  const region = screen.getByRole("region", { name: "Suggestion" });
  expect(region).toHaveTextContent(ANDROID_TEXT);
  expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Install" })).toBeInTheDocument();
});

test("Install calls the browser prompt; accepted removes the strip for good", async () => {
  seed();
  const { InstallStrip } = await load(ANDROID);
  const { e, prompt } = promptEvent("accepted");
  window.dispatchEvent(e);
  render(<InstallStrip />);
  await userEvent.click(screen.getByRole("button", { name: "Install" }));
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(strip()).toBeNull();
  expect(readHint("bwn-install-hint").done).toBe(true);
});

test("dismissing the native dialog counts as Not now", async () => {
  seed();
  const { InstallStrip } = await load(ANDROID);
  window.dispatchEvent(promptEvent("dismissed").e);
  render(<InstallStrip />);
  await userEvent.click(screen.getByRole("button", { name: "Install" }));
  expect(strip()).toBeNull();
  const record = readHint("bwn-install-hint");
  expect(record.dismissals).toBe(1);
  expect(record.snoozedUntil).toBe(Date.now() + 14 * 86_400_000);
});

test("Not now hides the strip and snoozes it", async () => {
  seed();
  const { InstallStrip } = await load(ANDROID);
  window.dispatchEvent(promptEvent().e);
  render(<InstallStrip />);
  await userEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(strip()).toBeNull();
  expect(readHint("bwn-install-hint").dismissals).toBe(1);
});

test("on iPhone the strip says Add to Home Screen and Show me opens the steps", async () => {
  seed();
  const { InstallStrip, AddToHomeDrawer } = await load(IPHONE);
  render(
    <>
      <InstallStrip />
      <AddToHomeDrawer />
    </>,
  );
  expect(screen.getByRole("region", { name: "Suggestion" })).toHaveTextContent(IPHONE_TEXT);
  expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Show me" }));
  expect(await screen.findByRole("dialog", { name: "Add to Home Screen" })).toBeInTheDocument();
});

test("the first day of use shows nothing", async () => {
  seed({ days: ["2026-11-19"], dismissals: 0 });
  const { InstallStrip } = await load(ANDROID);
  window.dispatchEvent(promptEvent().e);
  render(<InstallStrip />);
  expect(strip()).toBeNull();
});

test("desktop widths never show the strip", async () => {
  seed();
  fakeMatchMedia.installWidth(1280);
  const { InstallStrip } = await load(ANDROID);
  window.dispatchEvent(promptEvent().e);
  render(<InstallStrip />);
  expect(strip()).toBeNull();
});

test("a strip that becomes due after first paint does not appear in this visit", async () => {
  seed();
  const { InstallStrip } = await load(ANDROID);
  render(<InstallStrip />);
  act(() => void window.dispatchEvent(promptEvent().e));
  expect(strip()).toBeNull();
});

test("the installed app never shows the install strip", async () => {
  seed();
  vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
  vi.resetModules();
  const state = await import("./install-state");
  state.startInstallWatch();
  const { InstallStrip } = await import("./install-strip");
  render(<InstallStrip />);
  expect(strip()).toBeNull();
});
