import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { displayAddress } from "~/features/trust-bar.tsx";
import {
  discovery,
  frameOf,
  fromFrame,
  msg,
  post,
  resetDb,
  setupShell,
  workspace,
} from "~/test-shell.tsx";

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

const A = workspace("a.example", 0, { name: "mindmount", token: "ta" });
const B = workspace("b.example", 1, { name: "other" });

/** A pending add of `host` (not stored), as the add form leaves it. */
async function addPending(
  value: () => { actions: { add: (r: never) => Promise<void> } },
  host: string,
) {
  await act(() =>
    value().actions.add({
      ok: true,
      host,
      origin: `https://${host}`,
      info: discovery(host, { team: { name: "mindmount", iconUrl: null, maskableIconUrl: null } }),
      v: 1,
    } as never),
  );
}

describe("the trust bar", () => {
  test("a pending add reads Signing in to, with the stored origin, and Cancel", async () => {
    const { value, store, history } = await setupShell("/w/b.example/", [B]);
    await addPending(value, "a.example");
    const bar = screen.getByRole("region", { name: "a.example" });
    expect(within(bar).getByText("Signing in to mindmount")).toBeVisible();
    expect(within(bar).getByText("a.example")).toBeVisible();
    // The frame's `ready` and a hostile title change nothing the bar shows.
    post(msg("ready", { contract: { version: 1, min: 1 } }), {
      origin: "https://a.example",
      source: frameOf(A).contentWindow,
    });
    post(msg("title", { title: "Signing in to evil.example" }), {
      origin: "https://a.example",
      source: frameOf(A).contentWindow,
    });
    expect(within(bar).getByText("a.example")).toBeVisible();
    expect(within(bar).queryByText(/evil/)).toBeNull();
    // Nothing is stored until it signs in; Cancel leaves it.
    expect(await store.get("a.example")).toBeUndefined();
    await act(async () => within(bar).getByRole("button", { name: "Cancel" }).click());
    await waitFor(() => expect(history.location.pathname).toBe("/w/b.example/"));
    expect(screen.queryByRole("region", { name: "a.example" })).toBeNull();
  });

  test("it shows the stored origin even when a message claims another", async () => {
    await setupShell("/w/a.example/", [A, B]);
    post(msg("signed-out"), fromFrame(A));
    const bar = await screen.findByRole("region", { name: "a.example" });
    // A message from another origin, claiming a.example's window, is dropped; the bar is unchanged.
    post(msg("signed-out"), { origin: "https://evil.example", source: frameOf(A).contentWindow });
    post(msg("title", { title: "Signed out of evil.example" }), fromFrame(A));
    expect(within(bar).getByText("a.example")).toBeVisible();
    expect(within(bar).queryByText(/evil/)).toBeNull();
  });

  test("signed out reads Signed out of, without Cancel", async () => {
    await setupShell("/w/a.example/", [A]);
    post(msg("signed-out"), fromFrame(A));
    const bar = await screen.findByRole("region", { name: "a.example" });
    expect(within(bar).getByText("Signed out of mindmount")).toBeVisible();
    expect(within(bar).queryByRole("button")).toBeNull();
  });

  test("a ready workspace has no bar, and it leaves for another workspace", async () => {
    const { value } = await setupShell("/w/a.example/", [A, B]);
    expect(screen.queryByRole("region", { name: /a\.example/ })).toBeNull();
    post(msg("signed-out"), fromFrame(A));
    await screen.findByRole("region", { name: "a.example" });
    act(() => value().actions.open("b.example"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "a.example" })).toBeNull());
  });

  test("the bar's live regions are in place before a popup, and only their text changes", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await setupShell("/w/a.example/", [A]);
    post(msg("signed-out"), fromFrame(A));
    const bar = await screen.findByRole("region", { name: "a.example" });
    const status = within(bar).getByRole("status");
    const alert = within(bar).getByRole("alert");
    expect(status).toHaveTextContent("");
    expect(alert).toHaveTextContent("");
    post(msg("open-popup", { path: "/sign-in" }), fromFrame(A));
    await waitFor(() => expect(alert).toHaveTextContent(/blocked the sign-in window/));
    const popup = { closed: false, opener: {}, location: { href: "" }, close: vi.fn() };
    open.mockReturnValue(popup as unknown as Window);
    await act(async () => within(bar).getByRole("button", { name: "Try again" }).click());
    expect(status).toHaveTextContent("Waiting for the sign-in window…");
    expect(alert).toHaveTextContent("");
  });

  test("a blocked popup shows the blocked line and Try again", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await setupShell("/w/a.example/", [A]);
    post(msg("signed-out"), fromFrame(A));
    await screen.findByRole("region", { name: "a.example" });
    post(msg("open-popup", { path: "/sign-in" }), fromFrame(A));
    expect(
      await screen.findByText(
        "Your browser blocked the sign-in window. Allow pop-ups for this app, then try again.",
      ),
    ).toBeVisible();
    await act(async () => screen.getByRole("button", { name: "Try again" }).click());
    expect(open).toHaveBeenCalledTimes(2);
  });

  test("a popup in progress shows the waiting line, with Cancel", async () => {
    const popup = { closed: false, opener: {}, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    await setupShell("/w/a.example/", [A]);
    post(msg("signed-out"), fromFrame(A));
    await screen.findByRole("region", { name: "a.example" });
    post(msg("open-popup", { path: "/sign-in" }), fromFrame(A));
    expect(await screen.findByText("Waiting for the sign-in window…")).toBeVisible();
    await act(async () => screen.getByRole("button", { name: "Cancel" }).click());
    expect(popup.close).toHaveBeenCalled();
    expect(screen.queryByText("Waiting for the sign-in window…")).toBeNull();
    expect(screen.getByText("Signed out of mindmount")).toBeVisible();
  });

  test("the bar is one 40px row that never wraps; the name gives way, the address does not", async () => {
    await setupShell("/w/a.example/", [A]);
    post(msg("signed-out"), fromFrame(A));
    const bar = await screen.findByRole("region", { name: "a.example" });
    expect(bar).toHaveClass("h-10");
    expect(bar.className).not.toMatch(/flex-wrap|min-h-10/);
    const row = bar.firstElementChild as HTMLElement;
    expect(row).toHaveClass("flex-nowrap");
    const name = within(bar).getByText("Signed out of mindmount");
    expect(name).toHaveClass("min-w-16", "truncate", "shrink-[100000]");
  });

  test("the address drops https:// and keeps the scheme for http", () => {
    expect(displayAddress("https://mindmount.example.com")).toBe("mindmount.example.com");
    expect(displayAddress("http://localhost:4000")).toBe("http://localhost:4000");
  });

  test("a long address is cut in the middle, the end stays whole, and the full value is the title", async () => {
    const host = "mindmount.example.com.evil-lookalike.io";
    const L = workspace(host, 0, { name: "mindmount" });
    await setupShell(`/w/${host}/`, [L]);
    post(msg("signed-out"), fromFrame(L));
    const bar = await screen.findByRole("region", { name: host });
    const full = within(bar).getByTitle(host);
    expect(full).toHaveTextContent(host);
    const [head, tail] = Array.from(full.children) as [HTMLElement, HTMLElement];
    expect(head).toHaveClass("truncate");
    expect(tail).toHaveClass("shrink-0");
    expect(tail.textContent).toBe(host.slice(-14));
    expect(`${head.textContent}${tail.textContent}`).toBe(host);
  });

  test("the icon is the default tile when there is none, the team icon when there is", async () => {
    await setupShell("/w/a.example/", [A]);
    post(msg("signed-out"), fromFrame(A));
    const bar = await screen.findByRole("region", { name: "a.example" });
    expect(bar.querySelector("img")).toBeNull();
    expect(bar.querySelector("svg")).not.toBeNull();
  });

  test("a stored icon url shows at 20px with a 21% radius", async () => {
    const I = workspace("i.example", 0, {
      name: "withicon",
      iconUrl: "https://i.example/icon.png",
    });
    await setupShell("/w/i.example/", [I]);
    post(msg("signed-out"), fromFrame(I));
    const bar = await screen.findByRole("region", { name: "i.example" });
    const img = bar.querySelector("img");
    expect(img).toHaveAttribute("src", "https://i.example/icon.png");
    expect(img).toHaveClass("size-5", "rounded-[21%]");
  });
});
