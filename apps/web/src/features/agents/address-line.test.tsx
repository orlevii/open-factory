import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { mintLinks } from "@/test/fake-links";
import { json, mockApi } from "@/test/mock-api";
import { agentSummary } from "@/test/session-fixtures";
import { AddressLine } from "./address-line";

afterEach(() => {
  opened.mockClear();
  handleBlur.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function routes(taken: string[] = []) {
  mockApi({
    "POST /api/links": mintLinks(),
    "GET /api/agents?ended=exclude": () =>
      json({
        agents: taken.map((handle) => agentSummary({ handle: handle })),
        running: { count: 0 },
        more: false,
      }),
    "GET /api/agents?ended=only": () => json({ agents: [], running: { count: 0 }, more: false }),
    "GET /api/users": () => json({ users: [] }),
  });
}

const opened = vi.fn();
const handleBlur = vi.fn();

function Harness({
  initialName = "",
  forceOpen = false,
  error,
  suggestion,
}: {
  initialName?: string;
  forceOpen?: boolean;
  error?: string;
  suggestion?: string;
}) {
  const [name, setName] = useState(initialName);
  const [handle, setHandle] = useState("");
  const [touched, setTouched] = useState(false);
  const [force, setForce] = useState(forceOpen);
  return (
    <>
      <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <button type="button" onClick={() => setForce(true)}>
        Force
      </button>
      <AddressLine
        name={name}
        handle={handle}
        handleTouched={touched}
        onHandle={(s) => {
          setHandle(s);
          setTouched(true);
        }}
        onResume={() => setTouched(false)}
        error={error}
        suggestion={suggestion}
        forceOpen={force}
        onBlur={handleBlur}
        onOpened={() => {
          opened();
          setForce(false);
        }}
      />
    </>
  );
}

function setup(props: ComponentProps<typeof Harness> = {}, taken: string[] = []) {
  routes(taken);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
}

const DEFAULT_LINE: ComponentProps<typeof AddressLine> = {
  name: "",
  handle: "",
  handleTouched: false,
  onHandle: () => {},
  onResume: () => {},
};

/** The line alone, with props that can be redrawn (a rerender keeps the query client). */
function renderLine(props: Partial<ComponentProps<typeof AddressLine>> = {}) {
  routes();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let current = { ...DEFAULT_LINE, ...props };
  const tree = () => (
    <QueryClientProvider client={qc}>
      <AddressLine {...current} />
    </QueryClientProvider>
  );
  const r = render(tree());
  return {
    ...r,
    redraw: (next: Partial<ComponentProps<typeof AddressLine>>) => {
      current = { ...current, ...next };
      r.rerender(tree());
    },
  };
}

const line = () => screen.getByText(/^Handle/).closest("p") as HTMLElement;

test("the address follows each keystroke", async () => {
  const user = userEvent.setup();
  setup({ initialName: "" });
  await user.type(screen.getByLabelText("Name"), "Priya");
  await waitFor(() => expect(line()).toHaveTextContent("Handle @priya · Change"));
  await user.type(screen.getByLabelText("Name"), " Nair");
  expect(line()).toHaveTextContent("Handle @priya-nair · Change");
});

test("the handle follows the display name live", () => {
  const { redraw } = renderLine({ name: "" });
  redraw({ name: "Backend dev" });
  expect(line()).toHaveTextContent("Handle @backend-dev · Change");
});

test("a taken derived handle becomes -2 and the line says the base is taken", async () => {
  setup({ initialName: "Priya Nair" }, ["priya-nair"]);
  await waitFor(() =>
    expect(line()).toHaveTextContent("Handle @priya-nair-2 · @priya-nair is taken. · Change"),
  );
});

test("Change opens the input with the derived handle, focused", async () => {
  const user = userEvent.setup();
  setup({ initialName: "Priya Nair" });
  const change = screen.getByRole("button", { name: "Change" });
  expect(change.getAttribute("type")).toBe("button");
  await user.click(change);
  const input = screen.getByLabelText("Handle");
  expect(input).toHaveValue("priya-nair");
  expect(input).toHaveFocus();
});

test("a manual edit stops following; Match name resumes it", async () => {
  const user = userEvent.setup();
  setup({ initialName: "Priya" });
  await user.click(screen.getByRole("button", { name: "Change" }));
  await user.type(screen.getByLabelText("Handle"), "x");
  expect(screen.getByLabelText("Handle")).toHaveValue("priyax");
  await user.type(screen.getByLabelText("Name"), " Nair");
  expect(screen.getByLabelText("Handle")).toHaveValue("priyax");
  await user.click(screen.getByRole("button", { name: "Match name" }));
  expect(screen.getByLabelText("Handle")).toHaveValue("priya-nair");
  expect(screen.queryByRole("button", { name: "Match name" })).toBeNull();
});

test("Esc in the handle field resumes following and collapses the line", async () => {
  const user = userEvent.setup();
  setup({ initialName: "Priya" });
  await user.click(screen.getByRole("button", { name: "Change" }));
  await user.type(screen.getByLabelText("Handle"), "x");
  const outer = vi.fn();
  document.addEventListener("keydown", outer);
  try {
    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("Handle")).toBeNull();
    expect(line()).toHaveTextContent("Handle @priya · Change");
    // The field's Esc stays in the field: the sheet above never sees it.
    expect(outer).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener("keydown", outer);
  }
});

test("emptying the handle field resumes following", async () => {
  const user = userEvent.setup();
  setup({ initialName: "Priya" });
  await user.click(screen.getByRole("button", { name: "Change" }));
  await user.clear(screen.getByLabelText("Handle"));
  expect(screen.getByLabelText("Handle")).toHaveValue("priya");
  expect(screen.queryByRole("button", { name: "Match name" })).toBeNull();
  await user.type(screen.getByLabelText("Name"), "x");
  expect(screen.getByLabelText("Handle")).toHaveValue("priyax");
});

test("a taken manual handle offers the suggestion as a button that applies it", async () => {
  const user = userEvent.setup();
  const onHandle = vi.fn();
  renderLine({
    name: "Priya",
    handle: "ops",
    handleTouched: true,
    onHandle,
    error: "Handle taken.",
    suggestion: "ops-2",
  });
  expect(screen.getByText("Handle taken.")).toBeInTheDocument();
  const offer = screen.getByRole("button", { name: "@ops-2" });
  expect(offer.parentElement).toHaveTextContent("Try @ops-2.");
  // The period sits outside the button, so the button's own text stays just the handle.
  expect(offer).toHaveTextContent(/^@ops-2$/);
  await user.click(offer);
  expect(onHandle).toHaveBeenCalledWith("ops-2");
});

test("a base taken by another address (Dev -> dev) shows -2 and says the base is taken", async () => {
  setup({ initialName: "Dev" }, ["dev"]);
  await waitFor(() => expect(line()).toHaveTextContent("Handle @dev-2 · @dev is taken. · Change"));
});

test("a reserved base (Me -> me) shows -2 and says the base is taken", async () => {
  setup({ initialName: "Me" });
  await waitFor(() => expect(line()).toHaveTextContent("Handle @me-2 · @me is taken. · Change"));
});

test("forceOpen opens the input focused, with its error, and reports it", async () => {
  setup({ initialName: "", forceOpen: true, error: "Pick an address." });
  const input = await screen.findByLabelText("Handle");
  expect(input).toHaveFocus();
  expect(screen.getByText("Pick an address.")).toBeInTheDocument();
  await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
});

test("forceOpen after the Name blurred moves focus to the handle input", async () => {
  const user = userEvent.setup();
  setup({ initialName: "" });
  await user.click(screen.getByLabelText("Name"));
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Force" }));
  expect(await screen.findByLabelText("Handle")).toHaveFocus();
  expect(opened).toHaveBeenCalledTimes(1);
});

test("forceOpen with the field already open (via Change) refocuses it", async () => {
  const user = userEvent.setup();
  setup({ initialName: "Priya" });
  await user.click(screen.getByRole("button", { name: "Change" }));
  await user.click(screen.getByLabelText("Name"));
  expect(screen.getByLabelText("Name")).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Force" }));
  await waitFor(() => expect(screen.getByLabelText("Handle")).toHaveFocus());
  expect(opened).toHaveBeenCalledTimes(1);
});

test("an error opens the field even without forceOpen, in the handle's note", () => {
  setup({ initialName: "Priya", error: "That address is taken." });
  expect(screen.getByLabelText("Handle")).toHaveAccessibleDescription("That address is taken.");
  expect(screen.getByText("That address is taken.").closest(".field-note")).not.toBeNull();
});

test("leaving the handle input passes the blur event on", async () => {
  const user = userEvent.setup();
  setup({ initialName: "Priya" });
  await user.click(screen.getByRole("button", { name: "Change" }));
  await user.click(screen.getByLabelText("Name"));
  expect(handleBlur).toHaveBeenCalledOnce();
  expect(handleBlur.mock.calls[0]?.[0]).toHaveProperty("relatedTarget");
});

test("a new agent's line draws no face: its face comes from the ref the server makes", async () => {
  const user = userEvent.setup();
  setup({ initialName: "Priya" });
  await user.type(screen.getByLabelText("Name"), "x");
  expect(line()).toHaveTextContent("@priyax");
  expect(document.querySelector("[data-agent-avatar]")).toBeNull();
});

test("the edit line draws the agent's own avatar, its avatar.svg when it has one", async () => {
  renderLine({
    name: "Dev",
    handle: "dev",
    handleTouched: true,
    agentRef: "a1b2c3d4",
    avatar: { avatarVersion: "v1", color: 4 },
  });
  await waitFor(() =>
    expect(document.querySelector("[data-agent-avatar] img")?.getAttribute("src")).toMatch(
      /^\/api\/agents\/a1b2c3d4\/avatar\.svg\?v=v1&uid=u1&sid=s1&exp=\d+&sig=sig\d+$/,
    ),
  );
});
