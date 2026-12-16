import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { openStore } from "~/lib/store.ts";
import { StoreProvider } from "~/workspaces/store-context.tsx";
import { AddForm } from "./add-form.tsx";
import { FirstRun } from "./first-run.tsx";

const info = (over: Record<string, unknown> = {}) => ({
  contract: { version: 1, min: 1 },
  server: { version: "1.4.0" },
  origin: "https://a.example",
  team: { name: "Team A", iconUrl: null, maskableIconUrl: null },
  push: { key: "k" },
  allowed: true,
  apps: { origins: [] },
  ...over,
});

/** The network is the one boundary faked: the real checks, discovery and store run. */
function serving(body: unknown) {
  const fetchMock = vi.fn<typeof fetch>(async () => {
    if (body === "down") throw new TypeError("Failed to fetch");
    return Response.json(body);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function setup(ui: (p: { onAdded: () => void }) => React.ReactElement) {
  const store = await openStore();
  const onAdded = vi.fn();
  render(<StoreProvider store={store}>{ui({ onAdded })}</StoreProvider>);
  return { onAdded, user: userEvent.setup() };
}

const form = (onAdded: () => void, over: Partial<Parameters<typeof AddForm>[0]> = {}) => (
  <AddForm onAdded={onAdded} onOpenExisting={() => {}} {...over} />
);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AddForm", () => {
  test("a failed check shows its sentence on the note line and keeps the field", async () => {
    serving("down");
    const { onAdded, user } = await setup(({ onAdded }) => form(onAdded));
    await user.type(screen.getByLabelText("Server address"), "a.example");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      await screen.findByText(
        "Can't reach a.example. Check the address, and that the server is running.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Server address")).toHaveValue("a.example");
    expect(onAdded).not.toHaveBeenCalled();
  });

  test("not allowed offers Open host in its own tab", async () => {
    serving(info({ allowed: false }));
    const { user } = await setup(({ onAdded }) => form(onAdded));
    await user.type(screen.getByLabelText("Server address"), "a.example");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    const link = await screen.findByRole("link", { name: "Open a.example" });
    expect(link).toHaveAttribute("href", "https://a.example");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(
      screen.getByText(
        "a.example doesn't allow this app. An admin can allow web.usebrownie.co in the server's configuration.",
      ),
    ).toBeVisible();
  });

  test("Use https://host rewrites the field without submitting", async () => {
    const fetchMock = serving(info());
    const { onAdded, user } = await setup(({ onAdded }) => form(onAdded));
    await user.type(screen.getByLabelText("Server address"), "http://a.example");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Use https://a.example" }));
    expect(screen.getByLabelText("Server address")).toHaveValue("https://a.example");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAdded).not.toHaveBeenCalled();
    // The note slot keeps the last message hidden (it holds the line's height); it is no longer shown.
    expect(screen.getByText("The app connects over https only.").closest("p")).not.toHaveAttribute(
      "data-shown",
    );
  });

  test("a passing server calls onAdded with the checked result", async () => {
    serving(info());
    const { onAdded, user } = await setup(({ onAdded }) => form(onAdded));
    await user.type(screen.getByLabelText("Server address"), "a.example");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() =>
      expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ host: "a.example", v: 1 })),
    );
  });

  test("an address from the link is checked on load without a click", async () => {
    const fetchMock = serving(info());
    const { onAdded } = await setup(({ onAdded }) => form(onAdded, { initialServer: "a.example" }));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("the field is read-only while the checks run", async () => {
    let release: () => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(
        () => new Promise<Response>((r) => (release = () => r(Response.json(info())))),
      ),
    );
    const { user } = await setup(({ onAdded }) => form(onAdded));
    await user.type(screen.getByLabelText("Server address"), "a.example");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByLabelText("Server address")).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
    release();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
  });
});

describe("FirstRun", () => {
  test("shows the heading and the address field, with no Cancel", async () => {
    await setup(() => <FirstRun onOpenExisting={() => {}} />);
    expect(screen.getByRole("heading", { name: "Add your Brownie server" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Brownie" })).toBeInTheDocument();
    expect(screen.getByLabelText("Server address")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});
