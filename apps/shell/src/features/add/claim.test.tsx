// The one-time add code (spec §5.3, R17): `/add?server=<host>#code=<code>` from a server's "Open in the Brownie
// app". The router runs on the real browser history (jsdom's), as in the app, so the address bar the tests read is
// the one the router writes.
import { createBrowserHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openStore } from "~/lib/store.ts";
import { createShellRouter } from "~/router.tsx";
import { discovery, msg, post, resetDb, SHELL_ORIGIN } from "~/test-shell.tsx";
import { WorkspacesProvider } from "~/workspaces/provider.tsx";
import { captureArrivalCode } from "./arrival-code.ts";

const CODE = "Zm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";
const CLAIMED = { token: "claimed-token", user: { name: "Dana", email: "dana@example.com" } };
const TOAST = "Added Team a.example · signed in as Dana (dana@example.com).";

/** Discovery answers for any host (the add checks call the global fetch). */
function serveDiscovery() {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const host = new URL(String(input)).host;
    return Response.json(discovery(host));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The shell's own calls (the claim): records where the address bar was when each went out. */
function serveClaim(answer: () => Response | Promise<Response>) {
  const seen: { url: string; body: unknown; hash: string; href: string; state: unknown }[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    seen.push({
      url: String(input),
      body: init?.body ? JSON.parse(String(init.body)) : null,
      hash: window.location.hash,
      href: window.location.href,
      state: window.history.state,
    });
    return answer();
  });
  return { fetchImpl, seen };
}

/** A page load at `url`: the arrival code is captured first (as main.tsx does), then the app starts. */
async function arrive(url: string, claim = serveClaim(() => Response.json(CLAIMED))) {
  window.history.replaceState(null, "", url);
  captureArrivalCode();
  const store = await openStore();
  const router = createShellRouter(store, { history: createBrowserHistory() });
  render(
    <StrictMode>
      <WorkspacesProvider
        store={store}
        router={router}
        initial={[]}
        shellOrigin={SHELL_ORIGIN}
        fetch={claim.fetchImpl}
      >
        <RouterProvider router={router} />
      </WorkspacesProvider>
    </StrictMode>,
  );
  await act(() => router.load());
  return { store, claim, user: userEvent.setup() };
}

const continueButton = () => screen.getByRole("button", { name: "Continue" });
const frameA = () => screen.getByTitle("Team a.example") as HTMLIFrameElement;

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  // Sonner keeps its toasts in a module: one test's toast must not show in the next.
  toast.dismiss();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("an add code from a link", () => {
  test("a #code= link claims nothing before Continue", async () => {
    const discover = serveDiscovery();
    const { store, claim } = await arrive(`/add?server=a.example#code=${CODE}`);
    expect(await screen.findByLabelText("Server address")).toHaveValue("a.example");
    // Gone from the address bar at load, and from the history entry.
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain(CODE);
    expect(JSON.stringify(window.history.state ?? null)).not.toContain(CODE);
    expect(claim.fetchImpl).not.toHaveBeenCalled();
    expect(discover).not.toHaveBeenCalled();
    expect(await store.list()).toEqual([]);
  });

  test("the code leaves the address bar before it is claimed", async () => {
    serveDiscovery();
    const { claim, user } = await arrive(`/add?server=a.example#code=${CODE}`);
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    await waitFor(() => expect(claim.fetchImpl).toHaveBeenCalled());
    const [sent] = claim.seen;
    expect(sent?.hash).toBe("");
    expect(sent?.href).not.toContain(CODE);
    expect(JSON.stringify(sent?.state ?? null)).not.toContain(CODE);
    // To the origin that passed the checks, with the code in the body only.
    expect(sent?.url).toBe("https://a.example/api/shell/claim");
    expect(sent?.body).toEqual({ code: CODE });
  });

  test("after Continue it is claimed once", async () => {
    serveDiscovery();
    const { claim, user } = await arrive(`/add?server=a.example#code=${CODE}`);
    await screen.findByLabelText("Server address");
    await user.dblClick(continueButton());
    await waitFor(() => expect(window.location.pathname).toBe("/w/a.example/"));
    expect(claim.fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("Cancel during the claim stores nothing and ends the session it made", async () => {
    serveDiscovery();
    let release: (r: Response) => void = () => {};
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let first = true;
    const { store, claim, user } = await arrive(
      `/add?server=a.example#code=${CODE}`,
      serveClaim(() => {
        if (!first) return new Response(null, { status: 204 });
        first = false;
        return gate;
      }),
    );
    await screen.findByLabelText("Server address");
    await user.click(continueButton());
    await waitFor(() => expect(claim.fetchImpl).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    release(Response.json(CLAIMED));
    // The claimed session is signed out on its server, and nothing is stored or opened.
    await waitFor(() =>
      expect(claim.seen.map((c) => c.url)).toContain("https://a.example/api/auth/sign-out"),
    );
    expect(await store.list()).toEqual([]);
    expect(window.location.pathname).not.toBe("/w/a.example/");
  });

  test("a claimed code opens the workspace signed in", async () => {
    serveDiscovery();
    const { store, user } = await arrive(`/add?server=a.example#code=${CODE}`);
    await screen.findByLabelText("Server address");
    await user.click(continueButton());
    await waitFor(() => expect(window.location.pathname).toBe("/w/a.example/"));
    expect((await store.get("a.example"))?.token).toBe("claimed-token");
    // The frame's ready gets the claimed token, on its own origin.
    const posts = vi.spyOn(frameA().contentWindow as Window, "postMessage");
    post(msg("ready", { contract: { version: 1, min: 1 } }), {
      origin: "https://a.example",
      source: frameA().contentWindow,
    });
    expect(posts.mock.calls[0]).toEqual([
      { brownie: "shell", v: 1, type: "token", token: "claimed-token" },
      "https://a.example",
    ]);
  });

  test("a claimed code says which account it signed in as", async () => {
    serveDiscovery();
    const { user } = await arrive(`/add?server=a.example#code=${CODE}`);
    await screen.findByLabelText("Server address");
    await user.click(continueButton());
    expect(await screen.findByText(TOAST)).toBeInTheDocument();
  });

  test("an expired code falls back to the server's sign-in", async () => {
    serveDiscovery();
    const { store, user } = await arrive(
      `/add?server=a.example#code=${CODE}`,
      serveClaim(() =>
        Response.json(
          {
            error: { code: "code_invalid", message: "This link has expired or was already used." },
          },
          { status: 400 },
        ),
      ),
    );
    await screen.findByLabelText("Server address");
    await user.click(continueButton());
    // The pending add: the frame's own sign-in under the trust bar, nothing stored, no token.
    expect(await screen.findByText("Signing in to Team a.example")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/w/a.example/");
    expect(await store.get("a.example")).toBeUndefined();
    // Silently: no toast.
    expect(screen.queryByText(/signed in as/)).not.toBeInTheDocument();
    expect(screen.queryByText(/expired/)).not.toBeInTheDocument();
  });

  test.each([
    ["rate limited", () => Response.json({}, { status: 429 })],
    [
      "unreachable",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("a failed claim adds the server signed out (%s)", async (_, answer) => {
    serveDiscovery();
    const { store, claim, user } = await arrive(
      `/add?server=a.example#code=${CODE}`,
      serveClaim(answer),
    );
    await screen.findByLabelText("Server address");
    await user.click(continueButton());
    expect(await screen.findByText("Signing in to Team a.example")).toBeInTheDocument();
    expect(claim.fetchImpl).toHaveBeenCalledTimes(1);
    expect(await store.get("a.example")).toBeUndefined();
    expect(screen.queryByText(/signed in as/)).not.toBeInTheDocument();
  });

  test("a code is not sent to a server the person typed instead of the link's", async () => {
    serveDiscovery();
    const { claim, user } = await arrive(`/add?server=a.example#code=${CODE}`);
    const field = await screen.findByLabelText("Server address");
    await user.clear(field);
    await user.type(field, "b.example");
    await user.click(continueButton());
    expect(await screen.findByText("Signing in to Team b.example")).toBeInTheDocument();
    expect(claim.fetchImpl).not.toHaveBeenCalled();
  });

  test.each([
    ["without ?server=", `/add#code=${CODE}`, "a.example"],
    ["malformed", "/add?server=a.example#code=<b>%20x", ""],
  ])("a code %s is stripped and ignored", async (_, url, typed) => {
    serveDiscovery();
    const { claim, user } = await arrive(url);
    const field = await screen.findByLabelText("Server address");
    expect(window.location.hash).toBe("");
    if (typed) await user.type(field, typed);
    await user.click(continueButton());
    expect(await screen.findByText("Signing in to Team a.example")).toBeInTheDocument();
    expect(claim.fetchImpl).not.toHaveBeenCalled();
  });
});
