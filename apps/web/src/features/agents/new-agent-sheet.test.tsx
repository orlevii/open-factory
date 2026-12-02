import { HARNESSES, type HarnessId } from "@open-factory/shared";
import type { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { notify } from "@/components/ui/toaster";
import { kitsQueryOptions } from "@/features/kits/api";
import { profileQueryOptions, profilesQueryOptions } from "@/features/profiles/api";
import {
  credentialsQueryOptions,
  factorySettingsQueryOptions,
  harnessesQueryOptions,
} from "@/features/settings/api";
import { clearDraft, clearInlineDrafts, hasDraft, resetDrafts } from "@/features/sheets/drafts";
import { closeSheet, getSheetState, openSheet } from "@/features/sheets/sheet-store";
import { hostGroup, library, skill, source, sourceGroup } from "@/features/skills/fixtures";
import {
  agentSummary,
  claudeModelsBody,
  credential,
  harnessesBody,
  harnessesBothBody,
  mockWorld,
  profileConfig,
  profileDetail,
  profileSummary,
  type World,
} from "@/test/agent-screens-fixtures";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { pickComboOption, pickOption } from "@/test/select-helpers";
import { arrivalsSettled } from "./new-agent-sheet";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));
vi.mock("@/components/ui/toaster", async (orig) => ({
  ...(await orig<typeof import("@/components/ui/toaster")>()),
  notify: vi.fn(),
}));

beforeEach(() => {
  fakeMatchMedia.install(false);
  clearDraft("new-agent");
  clearInlineDrafts("new-agent");
  vi.mocked(notify).mockClear();
});
afterEach(async () => {
  act(() => closeSheet());
  // A create's arrival (row or toast) outlives its sheet: let it land here, not in the next test.
  await arrivalsSettled();
  resetDrafts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const me = refFor("alice");
const kitSummary = (name: string) => ({
  name,
  displayName: name,
  description: `The ${name} kit.`,
  valid: true,
  issues: 0,
  carriedBy: { agents: 0, profiles: 0 },
});
const kitsRoute = {
  "GET /api/kits": () => json({ kits: ["default", "github", "design"].map(kitSummary) }),
};

/** The sheet suspends on credentials, profiles and factory settings: fetching them first takes the fixed wait out. */
const warm = (qc: QueryClient, profile?: string) =>
  Promise.all([
    qc.prefetchQuery(credentialsQueryOptions),
    qc.prefetchQuery(profilesQueryOptions),
    qc.prefetchQuery(factorySettingsQueryOptions),
    qc.prefetchQuery(kitsQueryOptions),
    qc.prefetchQuery(harnessesQueryOptions),
    profile ? qc.prefetchQuery(profileQueryOptions(profile)) : undefined,
  ]);

const sheet = () => screen.findByRole("dialog", { name: "New agent" });
const handle = () => screen.getByRole("textbox", { name: "Handle" }) as HTMLInputElement;
const more = () => screen.getByRole("button", { name: "More options" });
const create = () => screen.getByRole("button", { name: /^(Create agent|Create @.+|Creating…)$/ });
const managerTrigger = () => screen.getByRole("combobox", { name: "Manager" });
const openMore = async () => {
  if (more().getAttribute("aria-expanded") !== "true") await userEvent.click(more());
};
const posts = (api: { calls: { method: string; url: string; body: unknown }[] }) =>
  api.calls.filter((c) => c.method === "POST" && c.url === "/api/agents");

type Spec = { profile?: string; manager?: string };
/** Renders /agents and opens New agent over it, once its body has rendered. */
async function open(world: World = {}, spec: Spec = {}) {
  const api = mockWorld({ ...world, extra: { ...kitsRoute, ...world.extra } });
  const utils = renderApp("/agents", alice);
  await screen.findByRole("heading", { level: 1, name: "Agents" });
  await warm(utils.queryClient, spec.profile);
  act(() => openSheet({ kind: "new-agent", ...spec }));
  const dialog = await sheet();
  await within(dialog).findByRole("textbox", { name: "Handle" });
  return { ...utils, api, dialog };
}
const createdRoutes = (h = "dev") => ({
  "POST /api/agents": () => json({ agent: agentSummary({ handle: h }) }, 201),
  [`GET /api/agents/${refFor(h)}/events?`]: () =>
    json({ events: [], hasMore: { before: false, after: false } }),
});

// --- Empty ---

test("the sheet offers no New profile action", async () => {
  const { dialog } = await open();
  expect(within(dialog).queryByRole("button", { name: /new profile/i })).toBeNull();
  expect(within(dialog).queryByText(/new profile/i)).toBeNull();
});

test("empty: Handle is focused, Create agent names no handle yet, Manager is you", async () => {
  await open();
  expect(handle()).toHaveFocus();
  expect(create()).toHaveTextContent("Create agent");
  expect(create()).not.toHaveAttribute("aria-disabled");
  expect(managerTrigger()).toHaveTextContent("You (Alice · @alice)");
  expect(more()).toHaveAttribute("aria-expanded", "false");
});

test("empty: the More options summary reads a line of the defaults, and describes the toggle", async () => {
  await open();
  expect(screen.getByText("Docker · default kit · spawning off")).toBeInTheDocument();
  expect(more()).toHaveAccessibleDescription("Docker · default kit · spawning off");
});

test("with exactly one credential it is preselected and Create sends it", async () => {
  const { api } = await open({ credentials: [credential("solo")], extra: createdRoutes() });
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toMatchObject({ credential: "solo" });
});

test("the summary names a grant: projects and manages the org", async () => {
  await open();
  await openMore();
  await userEvent.click(screen.getByRole("checkbox", { name: "Can manage the org" }));
  expect(screen.getByText(/· manages the org$/)).toBeInTheDocument();
});

// --- Filled ---

test("typing a handle makes the submit Create @dev and the Display name placeholder dev", async () => {
  await open();
  await userEvent.type(handle(), "dev");
  expect(create()).toHaveTextContent("Create @dev");
  await openMore();
  expect(screen.getByRole("textbox", { name: "Display name" })).toHaveAttribute(
    "placeholder",
    "dev",
  );
});

test("Create with one installed harness shows it as a line and sends it", async () => {
  const { api, dialog } = await open({ extra: createdRoutes() });
  const line = await within(dialog).findByText("Harness · Claude Code");
  // First field, ahead of the handle, and not a control.
  expect(line.compareDocumentPosition(handle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(dialog).queryByRole("radiogroup", { name: "Harness" })).toBeNull();
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  // The submitted harness is the displayed one (the line's label is Claude Code's, whose id is claude).
  expect(posts(api)[0]?.body).toMatchObject({ harness: "claude" });
  expect(HARNESSES[((posts(api)[0]?.body ?? {}) as { harness: HarnessId }).harness].label).toBe(
    line.textContent?.replace("Harness · ", ""),
  );
});

test("Create with no harness installed sends nothing, saying it isn't installed", async () => {
  const { api, dialog } = await open({
    extra: {
      ...createdRoutes(),
      "GET /api/harnesses": () =>
        json({ harnesses: [{ ...harnessesBody.harnesses[0], installed: false }] }),
    },
  });
  // On open: the standing condition as a muted warning (the Credentials note's), not the crimson error.
  const note = (
    await within(dialog).findByText("Claude Code isn't installed on this server.")
  ).closest("p");
  expect(note).toHaveAttribute("id", "harness-line-error");
  expect(note).toHaveAttribute("data-tone", "warning");
  // Exposed in the line's live region and described by it.
  const region = note?.closest("[role=status]");
  expect(region).not.toBeNull();
  // The line keeps the harness name, never "None".
  expect(within(dialog).getByText(/^Harness · Claude Code/)).toHaveAttribute(
    "aria-describedby",
    "harness-line-error",
  );
  expect(within(dialog).queryByText(/Harness · None/)).toBeNull();
  expect(within(dialog).queryByText(/Still checking/)).toBeNull();
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  // A press escalates the same sentence to the crimson alert, inside the same region (announced again).
  await waitFor(() =>
    expect(
      within(dialog).getByText("Claude Code isn't installed on this server.").closest("p"),
    ).toHaveAttribute("data-tone", "error"),
  );
  const alert = within(dialog)
    .getByText("Claude Code isn't installed on this server.")
    .closest("p");
  expect(alert).toHaveAttribute("id", "harness-line-error");
  expect(region).toContainElement(alert);
  expect(within(dialog).getAllByText("Claude Code isn't installed on this server.")).toHaveLength(
    1,
  );
  expect(posts(api)).toHaveLength(0);
});

/** Opens New agent with every query warm except the harness list, whose route is the caller's. */
async function openWithoutHarnesses(harnessesRoute: () => Response | Promise<Response>) {
  const api = mockWorld({
    extra: { ...kitsRoute, ...createdRoutes(), "GET /api/harnesses": harnessesRoute },
  });
  const utils = renderApp("/agents", alice);
  await screen.findByRole("heading", { level: 1, name: "Agents" });
  await Promise.all([
    utils.queryClient.prefetchQuery(credentialsQueryOptions),
    utils.queryClient.prefetchQuery(profilesQueryOptions),
    utils.queryClient.prefetchQuery(factorySettingsQueryOptions),
    utils.queryClient.prefetchQuery(kitsQueryOptions),
  ]);
  act(() => openSheet({ kind: "new-agent" }));
  const dialog = await sheet();
  await within(dialog).findByRole("textbox", { name: "Handle" });
  return { ...utils, api, dialog };
}

test("while the harness list loads the line is a quiet placeholder, never the unreachable copy, and Create sends nothing", async () => {
  const { api, dialog } = await openWithoutHarnesses(() => new Promise<Response>(() => {}));
  const plate = within(dialog).getByRole("status", { name: "Loading the harness" });
  expect(plate).toHaveAttribute("aria-busy", "true");
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  expect(
    await within(dialog).findByText(/Still checking the installed harnesses/),
  ).toBeInTheDocument();
  expect(within(dialog).queryByText(/Couldn't reach the server/)).toBeNull();
  expect(posts(api)).toHaveLength(0);
});

test("the refusal while the list loads is the Harness line's inline error, and clears itself when the list lands", async () => {
  let release: (r: Response) => void = () => {};
  const { api, dialog } = await openWithoutHarnesses(
    () => new Promise<Response>((resolve) => (release = resolve)),
  );
  const refusal = "Still checking the installed harnesses. Try again in a moment.";
  // Reserved from the start, empty: nothing jumps when the refusal shows. The live region is mounted before it.
  expect(within(dialog).queryByText(refusal)).toBeNull();
  const region = dialog.querySelector("#harness-line-error")?.closest("[role=status]");
  expect(region).not.toBeNull();
  expect(region).toHaveTextContent("");
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  const note = (await within(dialog).findByText(refusal)).closest("p");
  expect(note).toHaveAttribute("id", "harness-line-error");
  // Announced: the text arrived inside the region that was already there.
  expect(region).toContainElement(note);
  expect(region).toHaveTextContent(refusal);
  expect(dialog.querySelector("p[aria-describedby=harness-line-error]")).toHaveTextContent(
    "Harness ·",
  );
  expect(note).toHaveAttribute("data-shown");
  expect(note).toHaveAttribute("data-tone", "error");
  expect(note?.querySelector("svg")).not.toBeNull();
  // Not only the form-level outcome: nothing else carries the sentence.
  expect(within(dialog).getAllByText(refusal)).toHaveLength(1);
  expect(posts(api)).toHaveLength(0);
  release(json(harnessesBody));
  await within(dialog).findByText("Harness · Claude Code");
  expect(within(dialog).queryByText(refusal)).toBeNull();
  expect(region).not.toBeInTheDocument();
  // Create again without editing anything.
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
});

test("the harness list resolved: the placeholder gives way to the line", async () => {
  const { dialog } = await openWithoutHarnesses(() => json(harnessesBody));
  expect(await within(dialog).findByText("Harness · Claude Code")).toBeInTheDocument();
  expect(within(dialog).queryByRole("status", { name: "Loading the harness" })).toBeNull();
});

test("the harness list failed to reach the server: Create shows the unreachable copy, not the raw fetch error", async () => {
  const { api, dialog } = await openWithoutHarnesses(() =>
    Promise.reject(new TypeError("Failed to fetch")),
  );
  await waitFor(() =>
    expect(within(dialog).queryByRole("status", { name: "Loading the harness" })).toBeNull(),
  );
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  expect(
    await within(dialog).findByText("Couldn't reach the server. Try again."),
  ).toBeInTheDocument();
  expect(within(dialog).queryByText(/Failed to fetch/)).toBeNull();
  expect(posts(api)).toHaveLength(0);
});

test("the harness list failed: Create shows the request's own error and sends nothing", async () => {
  const { api, dialog } = await openWithoutHarnesses(() =>
    json({ error: { code: "internal", message: "The harness probe broke." } }, 500),
  );
  await waitFor(() =>
    expect(within(dialog).queryByRole("status", { name: "Loading the harness" })).toBeNull(),
  );
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  expect(await within(dialog).findByText("The harness probe broke.")).toBeInTheDocument();
  expect(posts(api)).toHaveLength(0);
});

test("a server harness field error (not installed) shows on the form's outcome line", async () => {
  const msg = "Claude Code isn't installed on this server.";
  const { dialog } = await open({
    extra: {
      "POST /api/agents": () =>
        json(
          { error: { code: "harness_not_installed", message: msg, fields: { harness: msg } } },
          409,
        ),
    },
  });
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  expect(await within(dialog).findByText(msg)).toBeInTheDocument();
});

test("a handle and a manager post exactly { harness, handle, reportsTo }", async () => {
  const { api } = await open({ extra: createdRoutes() });
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toEqual({
    harness: "claude",
    handle: "dev",
    credential: "work",
    reportsTo: me,
  });
  await waitFor(() => expect(getSheetState().parent).toBeUndefined());
});

test("a typed field the user set is sent: display name, description, the manage-org grant", async () => {
  const { api } = await open({ extra: createdRoutes() });
  await userEvent.type(handle(), "dev");
  await openMore();
  await userEvent.type(screen.getByRole("textbox", { name: "Display name" }), "Dev One");
  await userEvent.type(screen.getByRole("textbox", { name: "Description" }), "Writes code");
  await userEvent.click(screen.getByRole("checkbox", { name: "Can manage the org" }));
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toEqual({
    harness: "claude",
    handle: "dev",
    credential: "work",
    reportsTo: me,
    displayName: "Dev One",
    description: "Writes code",
    manageOrg: true,
  });
});

test("Enter in a text field submits", async () => {
  const { api } = await open({ extra: createdRoutes() });
  await userEvent.type(handle(), "dev{Enter}");
  await waitFor(() => expect(posts(api)).toHaveLength(1));
});

test("kits and May spawn picked under More options go in the body, the summary follows", async () => {
  const { api } = await open({
    profiles: [profileSummary("lead")],
    extra: createdRoutes(),
  });
  await userEvent.type(handle(), "dev");
  await openMore();
  await userEvent.click(screen.getByRole("button", { name: "Add kit" }));
  await userEvent.click(await screen.findByRole("option", { name: /^github/ }));
  await userEvent.keyboard("{Escape}");
  expect(screen.getByText("Docker · default kit + github · spawning off")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Allow profiles…" }));
  await userEvent.click(await screen.findByRole("option", { name: /^lead/ }));
  await userEvent.keyboard("{Escape}");
  expect(screen.getByText(/may spawn 1 profile$/)).toBeInTheDocument();
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toEqual({
    harness: "claude",
    handle: "dev",
    credential: "work",
    reportsTo: me,
    kits: ["github"],
    maySpawn: ["lead"],
  });
});

// --- Profile ---

test("no profiles exist: From profile isn't rendered and the summary still reads (Review Focus 2)", async () => {
  await open({ profiles: [] });
  expect(screen.queryByRole("combobox", { name: "From profile" })).toBeNull();
  expect(screen.queryByText("No profiles yet.")).toBeNull();
  expect(screen.getByText(/^Docker · /)).toBeInTheDocument();
});

test("with no profile picked the help says None: a blank agent", async () => {
  await open();
  expect(screen.getByText("None: a blank agent. Add its role in Configure.")).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "From profile" })).toHaveTextContent("None");
});

test("picking a profile adds its kits to the summary and fills the description, the body carries only the profile (and docker over its disallowed local)", async () => {
  const { api } = await open({
    details: {
      lead: profileDetail(
        profileConfig({ kits: ["github", "design"], description: "Leads the team" }),
      ),
    },
    extra: createdRoutes(),
  });
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await userEvent.click(await screen.findByRole("option", { name: /Lead|lead/ }));
  expect(await screen.findByText(/default kit \+ github, design/)).toBeInTheDocument();
  await userEvent.type(handle(), "dev");
  await openMore();
  expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Leads the team");
  // A single-line input may cut a long description off: its title carries all of it (D6).
  expect(screen.getByRole("textbox", { name: "Description" })).toHaveAttribute(
    "title",
    "Leads the team",
  );
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  // The fixture profile names local, which this factory disallows: the summary says Docker, so the body does too.
  expect(posts(api)[0]?.body).toEqual({
    handle: "dev",
    credential: "work",
    reportsTo: me,
    profile: "lead",
    runtime: "docker",
  });
});

test("each skill the chosen profile brings is a link to its skill page", async () => {
  await open({
    details: { lead: profileDetail(profileConfig({ skills: ["tdd", "review"] })) },
    extra: {
      "GET /api/library/skills": () =>
        json(library([hostGroup([skill("review")]), sourceGroup(source("s1"), [skill("tdd")])])),
    },
  });
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await userEvent.click(await screen.findByRole("option", { name: /Lead|lead/ }));
  expect(await screen.findByRole("link", { name: "tdd" })).toHaveAttribute(
    "href",
    "/skills/source%3As1/tdd",
  );
  expect(screen.getByRole("link", { name: "review" })).toHaveAttribute(
    "href",
    "/skills/host/review",
  );
});

test("a credential preselected from the profile says so, and the note goes when the user changes it", async () => {
  await open({
    credentials: [credential("work"), credential("prod")],
    details: { lead: profileDetail(profileConfig({ credential: "prod" })) },
  });
  expect(screen.queryByText("From profile lead.")).toBeNull();
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await userEvent.click(await screen.findByRole("option", { name: /Lead|lead/ }));
  expect(await screen.findByText("From profile lead.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("combobox", { name: "Credential" }));
  await userEvent.click(await screen.findByRole("option", { name: /work/ }));
  await waitFor(() => expect(screen.queryByText("From profile lead.")).toBeNull());
});

test("a profile picked, then cleared: what it filled goes, what was typed stays (Review Focus 1)", async () => {
  await open({
    details: {
      lead: profileDetail(profileConfig({ kits: ["github"], description: "Leads the team" })),
    },
  });
  await userEvent.type(handle(), "dev");
  await openMore();
  await userEvent.type(screen.getByRole("textbox", { name: "Display name" }), "Dev One");
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await userEvent.click(await screen.findByRole("option", { name: /Lead|lead/ }));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Leads the team"),
  );
  // A kit the user adds after the pick is theirs.
  await userEvent.click(screen.getByRole("button", { name: "Add kit" }));
  await userEvent.click(await screen.findByRole("option", { name: /design/ }));
  await userEvent.keyboard("{Escape}");
  expect(screen.getByText(/default kit \+ github, design/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await userEvent.click(await screen.findByRole("option", { name: "None" }));
  // What the profile filled goes: its description and its kit.
  expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("");
  expect(screen.getByText(/· default kit \+ design · /)).toBeInTheDocument();
  // What was typed or added stays.
  expect(handle()).toHaveValue("dev");
  expect(screen.getByRole("textbox", { name: "Display name" })).toHaveValue("Dev One");
});

test("Enter in the open profile Combobox picks and doesn't submit (Review Focus 4)", async () => {
  const { api } = await open({ extra: createdRoutes() });
  await userEvent.type(handle(), "dev");
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await screen.findByRole("listbox");
  await userEvent.keyboard("lead{Enter}");
  expect(screen.getByRole("combobox", { name: "From profile" })).toHaveTextContent(/lead/i);
  expect(posts(api)).toHaveLength(0);
  expect(getSheetState().parent).toMatchObject({ kind: "new-agent" });
});

test("a profile prefill from the Profiles page (DR6) applies its kits on open", async () => {
  await open(
    { details: { lead: profileDetail(profileConfig({ kits: ["github"] })) } },
    { profile: "lead" },
  );
  expect(await screen.findByText(/default kit \+ github/)).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "From profile" })).toHaveTextContent(/lead/i);
});

// --- Manager ---

test("a manager passed by the opener is the Manager and is sent", async () => {
  const cto = agentSummary({ handle: "cto", displayName: "CTO" });
  const { api } = await open({ agents: [cto], extra: createdRoutes() }, { manager: cto.ref });
  expect(managerTrigger()).toHaveTextContent(/CTO/);
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toEqual({
    harness: "claude",
    handle: "dev",
    credential: "work",
    reportsTo: cto.ref,
  });
});

// --- Runtime ---

test("Local is aria-disabled when the factory disallows it, and pickable when it allows it", async () => {
  const first = await open({ factory: { allowLocalRuntime: false } });
  await openMore();
  expect(screen.getByRole("radio", { name: "Local" })).toHaveAttribute("aria-disabled", "true");
  act(() => closeSheet());
  first.unmount();
  clearDraft("new-agent");
  await open({ factory: { allowLocalRuntime: true } });
  await openMore();
  expect(screen.getByRole("radio", { name: "Local" })).not.toHaveAttribute("aria-disabled");
});

// --- Errors ---

test("error: Create with an empty handle focuses Handle with its error, and Create is never disabled", async () => {
  const { api } = await open();
  await userEvent.click(create());
  expect(handle()).toHaveFocus();
  expect(screen.getByText("Add a handle.")).toBeInTheDocument();
  expect(create()).not.toHaveAttribute("aria-disabled");
  expect(posts(api)).toHaveLength(0);
});

test("error: a malformed handle is refused on blur", async () => {
  await open();
  await userEvent.type(handle(), "Bad Name");
  await userEvent.tab();
  expect(await screen.findByText("Use a–z, 0–9 and -.")).toBeInTheDocument();
});

test("error: a taken handle is refused on blur", async () => {
  await open({ agents: [agentSummary({ handle: "dev" })] });
  await userEvent.type(handle(), "dev");
  await userEvent.tab();
  expect(await screen.findByText("Handle taken.")).toBeInTheDocument();
});

test("error: a 409 on submit sets Handle taken, focuses Handle and raises no toast", async () => {
  await open({
    extra: {
      "POST /api/agents": () =>
        json(
          {
            error: {
              code: "handle_taken",
              message: "Handle taken.",
              fields: { handle: "Handle taken." },
            },
          },
          409,
        ),
    },
  });
  await userEvent.type(handle(), "dev{Enter}");
  expect(await screen.findByText("Handle taken.")).toBeInTheDocument();
  expect(handle()).toHaveFocus();
  expect(notify).not.toHaveBeenCalled();
  expect(getSheetState().parent).toMatchObject({ kind: "new-agent" });
});

test("a 24-character handle: the button keeps all of it; at 40 it says Create agent (D4)", async () => {
  await open();
  const fits = "a".repeat(24);
  await userEvent.type(handle(), fits);
  expect(create()).toHaveTextContent(`Create @${fits}`);
  await userEvent.type(handle(), "a".repeat(16));
  expect(create()).toHaveTextContent(/^Create agent$/);
});

test("error: a description over the limit uses the agent description's copy", async () => {
  await open();
  await userEvent.type(handle(), "dev");
  await openMore();
  const d = screen.getByRole("textbox", { name: "Description" });
  await userEvent.click(d);
  await userEvent.paste("x".repeat(501));
  await userEvent.tab();
  expect(await screen.findByText("Use 500 characters or fewer.")).toBeInTheDocument();
});

// --- Credentials (DR3, Review Focus 3) ---

test("with two credentials Create needs a pick: Create focuses Credential (under Harness) with Pick a credential. and the long form, and creates nothing", async () => {
  const { api } = await open({ credentials: [credential("work"), credential("prod")] });
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  const trigger = screen.getByRole("combobox", { name: "Credential" });
  expect(trigger).toHaveFocus();
  expect(
    screen.getAllByText("Pick a credential: there are 2 (prod, work).").length,
  ).toBeGreaterThan(0);
  const err = document.getElementById("field-credential-error") as HTMLElement;
  expect(trigger).toHaveAttribute("aria-invalid", "true");
  expect(err.querySelector("svg")).not.toBeNull();
  expect(trigger).toHaveAttribute("aria-invalid", "true");
  // Credential sits directly under Harness, outside More options.
  expect(more()).toHaveAttribute("aria-expanded", "false");
  expect(
    screen.getByText(/^Harness · /).compareDocumentPosition(trigger) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(trigger.compareDocumentPosition(handle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(posts(api)).toHaveLength(0);
});

test("zero credentials: Add credential opens itself and Create is disabled; Cancel keeps Create disabled and Add a credential is the way back", async () => {
  const { api } = await open({ credentials: [] });
  await userEvent.type(handle(), "dev");
  const group = await screen.findByRole("group", { name: "Add credential" });
  // Opened for the user: nothing took focus.
  expect(group.contains(document.activeElement)).toBe(false);
  expect(create()).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add a credential" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await userEvent.click(within(group).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("group", { name: "Add credential" })).toBeNull());
  expect(create()).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Add a credential" }));
  expect(await screen.findByRole("group", { name: "Add credential" })).toBeInTheDocument();
  expect(posts(api)).toHaveLength(0);
});

test("zero credentials: the group sits in the sheet's scrolling body with its own Cancel", async () => {
  await open({ credentials: [] });
  const group = await screen.findByRole("group", { name: "Add credential" });
  expect(within(group).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  expect(screen.queryByText("Add a credential to continue.")).toBeNull();
});

test("Create over a credential expansion that holds input focuses it and says to add or cancel it first", async () => {
  const { api } = await open({ credentials: [credential("work"), credential("prod")] });
  await userEvent.type(handle(), "dev");
  await openMore();
  await userEvent.click(screen.getByRole("button", { name: "New credential" }));
  const group = await screen.findByRole("group", { name: "Add credential" });
  await userEvent.type(within(group).getAllByRole("textbox")[0] as HTMLElement, "extra");
  await userEvent.click(create());
  expect(
    await within(group).findByText(/Add the credential or cancel it first/),
  ).toBeInTheDocument();
  expect(group).toHaveFocus();
  expect(posts(api)).toHaveLength(0);
});

test("Esc in the credential expansion collapses only the expansion", async () => {
  await open({ credentials: [credential("work"), credential("prod")] });
  await openMore();
  await userEvent.click(screen.getByRole("button", { name: "New credential" }));
  const group = await screen.findByRole("group", { name: "Add credential" });
  await userEvent.type(within(group).getAllByRole("textbox")[0] as HTMLElement, "{Escape}");
  await waitFor(() => expect(screen.queryByRole("group", { name: "Add credential" })).toBeNull());
  expect(getSheetState().parent).toMatchObject({ kind: "new-agent" });
});

test("a credential the user picked is sent; the server's 400 on credential opens More and focuses it", async () => {
  await open({
    credentials: [credential("work"), credential("prod")],
    extra: {
      "POST /api/agents": () =>
        json(
          {
            error: {
              code: "invalid_body",
              message: "Bad.",
              fields: { credential: "That credential was deleted." },
            },
          },
          400,
        ),
    },
  });
  await userEvent.type(handle(), "dev");
  await openMore();
  await pickOption(screen.getByRole("combobox", { name: "Credential" }), /^prod/);
  await userEvent.click(create());
  expect(await screen.findByText("That credential was deleted.")).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Credential" })).toHaveFocus();
});

test("picking a profile preselects its credential, which stays changeable", async () => {
  const { api } = await open({
    credentials: [credential("team-key"), credential("ci-key")],
    profiles: [{ ...profileSummary("lead"), credential: "team-key" }],
    details: { lead: profileDetail(profileConfig({ credential: "team-key" })) },
    extra: createdRoutes(),
  });
  await userEvent.type(handle(), "dev");
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await userEvent.click(await screen.findByRole("option", { name: /Lead|lead/ }));
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Credential" })).toHaveTextContent("team-key"),
  );
  await pickOption(screen.getByRole("combobox", { name: "Credential" }), /^ci-key/);
  expect(screen.getByRole("combobox", { name: "Credential" })).toHaveTextContent("ci-key");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toMatchObject({ credential: "ci-key" });
});

test("a profile credential of another harness is never preselected (Review Focus 5)", async () => {
  await open({
    credentials: [credential("team-key", "api_key", "codex"), credential("work"), credential("ci")],
    profiles: [{ ...profileSummary("lead"), credential: "team-key" }],
    details: { lead: profileDetail(profileConfig({ credential: "team-key" })) },
  });
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  await userEvent.click(await screen.findByRole("option", { name: /Lead|lead/ }));
  await screen.findByText(/Team Lead|Leads the team/);
  expect(screen.getByRole("combobox", { name: "Credential" })).not.toHaveTextContent("team-key");
});

const refuse = (error: Record<string, unknown>) => ({
  "POST /api/agents": () => json({ error: { message: "Bad.", ...error } }, 400),
});

test("the server's kits.N issue lands on Kits: More opens, Add kit is invalid and focused, with the message (R9)", async () => {
  await open({
    extra: {
      ...refuse({
        code: "config_invalid",
        message: "The configuration has errors.",
        issues: [
          {
            severity: "error",
            file: "agent.yaml",
            path: "kits.0",
            message: "Kit github is carried by a local agent.",
          },
        ],
      }),
    },
  });
  await userEvent.type(handle(), "dev");
  await openMore();
  await userEvent.click(screen.getByRole("button", { name: "Add kit" }));
  await userEvent.click(await screen.findByRole("option", { name: /github/ }));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(more());
  expect(more()).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(create());
  expect(await screen.findByText("Kit github is carried by a local agent.")).toBeInTheDocument();
  expect(more()).toHaveAttribute("aria-expanded", "true");
  const add = screen.getByRole("button", { name: "Add kit" });
  expect(add).toHaveAttribute("aria-invalid", "true");
  expect(add).toHaveAccessibleDescription("Kit github is carried by a local agent.");
  await waitFor(() => expect(add).toHaveFocus());
  expect(screen.queryByText("The configuration has errors.")).toBeNull();
});

test("the server's maySpawn field error lands on May spawn (R9)", async () => {
  await open({
    extra: refuse({ code: "validation_error", fields: { maySpawn: "No such profile." } }),
  });
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  expect(await screen.findByText("No such profile.")).toBeInTheDocument();
  const add = screen.getByRole("button", { name: /Allow profiles/ });
  expect(add).toHaveAttribute("aria-invalid", "true");
  await waitFor(() => expect(add).toHaveFocus());
});

test("the server's runtime field error lands on Runtime when it is shown, and on the outcome line when not (R9)", async () => {
  const first = await open({
    factory: { allowLocalRuntime: true },
    extra: refuse({ code: "invalid_body", fields: { runtime: "Local runtime is disabled." } }),
  });
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  expect(await screen.findByText("Local runtime is disabled.")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Runtime" })).toHaveAttribute("aria-invalid", "true");
  act(() => closeSheet());
  first.unmount();
  clearDraft("new-agent");
  await open({
    factory: { allowLocalRuntime: false },
    extra: refuse({ code: "invalid_body", fields: { runtime: "Local runtime is disabled." } }),
  });
  await userEvent.type(handle(), "dev2");
  await userEvent.click(create());
  expect(await screen.findByText("Bad.")).toBeInTheDocument();
});

// --- Success (DR1) ---

test("success with the new sidebar row visible: tint and focus on it, no toast", async () => {
  const agents = [agentSummary({ handle: "cto", displayName: "CTO" })];
  const dev = agentSummary({ handle: "dev", displayName: "Dev" });
  let made = false;
  await open({
    agents,
    extra: {
      "GET /api/agents?ended=exclude": () =>
        json({ agents: made ? [...agents, dev] : agents, running: { count: 0 } }),
      "POST /api/agents": () => {
        made = true;
        return json({ agent: dev }, 201);
      },
      [`GET /api/agents/${dev.ref}`]: () => json({ agent: dev, queue: [], lastSeq: 0 }),
      [`GET /api/agents/${dev.ref}/events?`]: () =>
        json({ events: [], hasMore: { before: false, after: false } }),
    },
  });
  await userEvent.type(handle(), "dev{Enter}");
  const row = await waitFor(() => {
    const r = document.querySelector<HTMLElement>(`[data-agent-row="${dev.ref}"]`);
    if (!r) throw new Error("no row");
    return r;
  });
  await waitFor(() => expect(row).toHaveAttribute("data-arrived"));
  expect(row).toHaveFocus();
  expect(notify).not.toHaveBeenCalled();
});

test("success with no visible row (a phone, the sidebar is a closed drawer): a toast Created @dev with Open", async () => {
  fakeMatchMedia.install(true);
  const { api } = await open({ extra: createdRoutes() });
  await userEvent.type(handle(), "dev{Enter}");
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Created @dev",
        action: expect.objectContaining({ label: "Open" }),
      }),
    ),
  );
});

// --- Narrow ---

test("narrow: the sheet is the bottom drawer and focus goes to it, not the keyboard-raising Handle", async () => {
  fakeMatchMedia.install(true);
  await open();
  const content = document.querySelector("[data-slot=drawer-content]");
  expect(content).not.toBeNull();
  expect(handle()).not.toHaveFocus();
  expect(create()).toBeInTheDocument();
});

// --- Draft (DR7) ---

test("a closed sheet keeps its draft and a reopen says Draft kept with Discard", async () => {
  const first = await open();
  await userEvent.type(handle(), "dev");
  act(() => closeSheet());
  first.unmount();
  expect(hasDraft("new-agent")).toBe(true);
  await open();
  expect(handle()).toHaveValue("dev");
  expect(screen.getByText("Draft kept")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(handle()).toHaveValue("");
  expect(screen.queryByText("Draft kept")).toBeNull();
});

test("an explicit manager replaces the draft's manager and keeps the rest", async () => {
  const cto = agentSummary({ handle: "cto", displayName: "CTO" });
  const first = await open({ agents: [cto] });
  await userEvent.type(handle(), "dev");
  act(() => closeSheet());
  first.unmount();
  await open({ agents: [cto] }, { manager: cto.ref });
  expect(handle()).toHaveValue("dev");
  expect(managerTrigger()).toHaveTextContent(/CTO/);
});

test("nothing typed leaves no draft to keep", async () => {
  const first = await open();
  act(() => closeSheet());
  first.unmount();
  expect(hasDraft("new-agent")).toBe(false);
});

test("a profile prefill is not an edit: closed untouched it leaves no draft, and plain New agent starts blank (R4)", async () => {
  const world = { details: { lead: profileDetail(profileConfig({ kits: ["github"] })) } };
  const first = await open(world, { profile: "lead" });
  expect(await screen.findByText(/default kit \+ github/)).toBeInTheDocument();
  act(() => closeSheet());
  first.unmount();
  expect(hasDraft("new-agent")).toBe(false);
  await open(world);
  expect(screen.queryByText("Draft kept")).toBeNull();
  expect(screen.getByRole("combobox", { name: "From profile" })).toHaveTextContent("None");
  expect(screen.getByText(/· default kit · /)).toBeInTheDocument();
});

test("a profile prefill then typing is a draft, and keeps the profile (R4)", async () => {
  const world = { details: { lead: profileDetail(profileConfig({ kits: ["github"] })) } };
  const first = await open(world, { profile: "lead" });
  expect(await screen.findByText(/default kit \+ github/)).toBeInTheDocument();
  await userEvent.type(handle(), "dev");
  act(() => closeSheet());
  first.unmount();
  expect(hasDraft("new-agent")).toBe(true);
  await open(world);
  expect(screen.getByText("Draft kept")).toBeInTheDocument();
  expect(handle()).toHaveValue("dev");
  expect(screen.getByRole("combobox", { name: "From profile" })).toHaveTextContent(/lead/i);
});

// --- Harness first (spec §17.0, §17.1, §17.1a) ---

const RISK = /^Codex will run directly on this machine with full access\./;
const ACK_LABEL =
  "I understand this agent can read and change anything on this machine that the factory's user can.";
const ACK_ERROR = "Confirm that you understand before creating a local Codex agent.";
const ackBox = () => screen.getByRole("checkbox", { name: ACK_LABEL });
const harnessGroup = () => screen.getByRole("radiogroup", { name: "Harness" });
const radio = (name: string) => screen.getByRole("radio", { name });
const codexKey = () => credential("oai", "api_key", "codex");
const codexProfile = { ...profileSummary("codexer"), harness: "codex" as const };
const bothHarnesses = { "GET /api/harnesses": () => json(harnessesBothBody) };

/** Both harnesses installed, local allowed, a Claude credential and a Codex key. */
const bothWorld = (over: World = {}): World => ({
  credentials: [credential("work"), codexKey()],
  factory: { allowLocalRuntime: true },
  ...over,
  extra: { ...bothHarnesses, ...createdRoutes(), ...over.extra },
});

test("with two harnesses installed, Harness is a radiogroup, the first field, and arrows move the selection", async () => {
  const { dialog } = await open(bothWorld());
  const group = harnessGroup();
  expect(group.compareDocumentPosition(handle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(dialog).queryByText(/^Harness · /)).toBeNull();
  expect(radio("Claude Code")).toBeChecked();
  act(() => radio("Claude Code").focus());
  // Roving tabindex: the selected one is the tab stop.
  expect(radio("Claude Code")).toHaveAttribute("tabindex", "0");
  expect(radio("Codex")).toHaveAttribute("tabindex", "-1");
  // Radix moves focus on a timer, so the key is held until it has: selection follows focus while an arrow is down.
  await userEvent.keyboard("{ArrowRight>}");
  await waitFor(() => expect(radio("Codex")).toHaveFocus());
  await userEvent.keyboard("{/ArrowRight}");
  expect(radio("Codex")).toBeChecked();
});

test("selecting Codex with no Codex credential opens Add credential for Codex, Create is disabled until it exists, then it is preselected", async () => {
  const added = credential("fresh-key", "api_key", "codex");
  let have = false;
  const { api } = await open(
    bothWorld({
      credentials: [credential("work")],
      extra: {
        "GET /api/credentials": () =>
          json({ credentials: [credential("work"), ...(have ? [added] : [])] }),
        "POST /api/credentials": () => {
          have = true;
          return json({ credential: added }, 201);
        },
      },
    }),
  );
  await userEvent.type(handle(), "dev");
  await userEvent.click(radio("Codex"));
  const form = await screen.findByRole("group", { name: "Add credential" });
  // Codex has API keys only: no sign-in, no method to choose.
  expect(within(form).queryByRole("radio")).toBeNull();
  expect(create()).toBeDisabled();
  await userEvent.type(within(form).getByRole("textbox", { name: "Name" }), "fresh-key");
  await userEvent.type(within(form).getByLabelText("Key"), "synthetic-value");
  await userEvent.click(within(form).getByRole("button", { name: "Verify and add" }));
  await waitFor(() => expect(create()).toBeEnabled());
  expect(
    api.calls.find((c) => c.method === "POST" && c.url === "/api/credentials")?.body,
  ).toMatchObject({ name: "fresh-key", harness: "codex", kind: "api_key" });
  expect(screen.getByRole("combobox", { name: "Credential" })).toHaveTextContent("fresh-key");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toMatchObject({ harness: "codex", credential: "fresh-key" });
});

test("switching the harness clears From profile and Credential, and says so politely", async () => {
  await open(
    bothWorld({
      credentials: [credential("work"), credential("other"), codexKey()],
      profiles: [profileSummary("lead"), codexProfile],
    }),
  );
  await pickOption(screen.getByRole("combobox", { name: "Credential" }), /^other/);
  await pickComboOption(screen.getByRole("combobox", { name: "From profile" }), /^lead/);
  await userEvent.click(radio("Codex"));
  const status = screen.getByRole("status", { name: "Harness changes" });
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(status).toHaveTextContent("Credential, model and effort were reset.");
  // Codex has one key, so it stands in; the Claude pick is gone; only Codex profiles are listed.
  expect(screen.getByRole("combobox", { name: "Credential" })).toHaveTextContent("oai");
  expect(screen.getByRole("combobox", { name: "From profile" })).toHaveTextContent("None");
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  expect(screen.queryByRole("option", { name: /^lead/ })).toBeNull();
  expect(screen.getByRole("option", { name: /^codexer/ })).toBeInTheDocument();
});

test("local Codex opens the risk block (announced, focus stays), submit asks for the box, then sends the acknowledgement", async () => {
  const { api } = await open(bothWorld());
  await userEvent.type(handle(), "dev");
  await userEvent.click(radio("Codex"));
  await openMore();
  expect(screen.queryByText(RISK)).toBeNull();
  await userEvent.click(radio("Local"));
  expect(screen.getByText(RISK)).toBeInTheDocument();
  expect(radio("Local")).toHaveFocus();
  expect(screen.getByRole("status", { name: "Runtime changes" })).toHaveTextContent(
    "Local runtime needs your confirmation below.",
  );
  expect(ackBox()).not.toBeChecked();
  await userEvent.click(create());
  const note = document.getElementById("field-runtime-error") as HTMLElement;
  expect(note).toHaveTextContent(ACK_ERROR);
  expect(create()).not.toHaveAttribute("aria-disabled");
  expect(posts(api)).toHaveLength(0);
  await userEvent.click(ackBox());
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toMatchObject({
    harness: "codex",
    runtime: "local",
    acknowledgedRisk: "codex-local",
  });
});

test("choosing Docker again removes the block and resets the box; Local asks again", async () => {
  const { api } = await open(bothWorld());
  await userEvent.click(radio("Codex"));
  await openMore();
  await userEvent.click(radio("Local"));
  await userEvent.click(ackBox());
  await userEvent.click(radio("Docker"));
  expect(screen.queryByText(RISK)).toBeNull();
  await userEvent.click(radio("Local"));
  expect(ackBox()).not.toBeChecked();
  await userEvent.click(radio("Docker"));
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).not.toHaveProperty("acknowledgedRisk");
});

test("Local for Claude Code has no risk block", async () => {
  await open(bothWorld());
  await openMore();
  await userEvent.click(radio("Local"));
  expect(screen.queryByText(RISK)).toBeNull();
  expect(screen.queryByRole("checkbox", { name: ACK_LABEL })).toBeNull();
});

test("creating from a local Codex profile preselects Local with the block open and unchecked", async () => {
  const { api } = await open(
    bothWorld({
      profiles: [codexProfile],
      details: {
        codexer: profileDetail(
          profileConfig({ harness: "codex", runtime: "local" }),
          [],
          "codexer",
        ),
      },
    }),
    { profile: "codexer" },
  );
  await waitFor(() => expect(radio("Local")).toBeChecked());
  expect(radio("Codex")).toBeChecked();
  expect(screen.getByText(RISK)).toBeInTheDocument();
  expect(ackBox()).not.toBeChecked();
  await userEvent.type(handle(), "dev");
  await userEvent.click(create());
  expect(document.getElementById("field-runtime-error")).toHaveTextContent(ACK_ERROR);
  expect(posts(api)).toHaveLength(0);
});

test("with local turned off, Local stays visible, aria-disabled, focusable and described", async () => {
  await open(bothWorld({ factory: { allowLocalRuntime: false } }));
  await userEvent.click(radio("Codex"));
  await openMore();
  const local = radio("Local");
  expect(local).toHaveAttribute("aria-disabled", "true");
  expect(local).toHaveAccessibleDescription(/Disabled on this factory/);
  local.focus();
  expect(local).toHaveFocus();
  await userEvent.click(local);
  expect(radio("Docker")).toBeChecked();
  expect(screen.queryByText(RISK)).toBeNull();
});

test("credential options carry the kind on a second line, and a rejected credential can't be picked", async () => {
  await open(
    bothWorld({
      credentials: [
        credential("work"),
        codexKey(),
        { ...credential("bad", "api_key", "codex"), rejected: true },
      ],
    }),
  );
  await userEvent.click(radio("Codex"));
  await userEvent.click(screen.getByRole("combobox", { name: "Credential" }));
  const good = await screen.findByRole("option", { name: /^oai/ });
  expect(good).toHaveTextContent("API key");
  expect(screen.getByRole("option", { name: /^bad/ })).toHaveAttribute("aria-disabled", "true");
  expect(screen.queryByRole("option", { name: /^work/ })).toBeNull();
});

test("the More options summary doesn't list the credential, which sits outside More", async () => {
  await open(bothWorld({ credentials: [credential("work"), codexKey()] }));
  expect(screen.getByText(/^Docker · default kit/).textContent).not.toMatch(/redential/);
});

test("switching to a harness with no credential opens Add credential even when the form was already open for another", async () => {
  await open(bothWorld({ credentials: [credential("work")] }));
  await userEvent.click(screen.getByRole("button", { name: "New credential" }));
  expect(await screen.findByRole("group", { name: "Add credential" })).toBeInTheDocument();
  await userEvent.click(radio("Codex"));
  expect(await screen.findByRole("group", { name: "Add credential" })).toBeInTheDocument();
  expect(create()).toBeDisabled();
  // And back to a harness that has one: the form goes and Create is enabled.
  await userEvent.click(radio("Claude Code"));
  await waitFor(() => expect(screen.queryByRole("group", { name: "Add credential" })).toBeNull());
  expect(create()).toBeEnabled();
});

test("every harness change announces the reset, again on a repeat, and one with no profile or credential picked too", async () => {
  await open(bothWorld({ credentials: [credential("work"), codexKey()] }));
  const status = () => screen.getByRole("status", { name: "Harness changes" });
  await userEvent.click(radio("Codex"));
  expect(status()).toHaveTextContent("Credential, model and effort were reset.");
  const first = status().textContent;
  await userEvent.click(radio("Claude Code"));
  // The same words again must read as a new announcement: the text itself differs.
  expect(status()).toHaveTextContent("Credential, model and effort were reset.");
  expect(status().textContent).not.toBe(first);
});

test("switching to a harness that gates Local, with Local already chosen, announces the risk block", async () => {
  await open(bothWorld());
  await openMore();
  await userEvent.click(radio("Local"));
  expect(screen.queryByText(RISK)).toBeNull();
  await userEvent.click(radio("Codex"));
  expect(screen.getByText(RISK)).toBeInTheDocument();
  expect(screen.getByRole("status", { name: "Runtime changes" })).toHaveTextContent(
    "Local runtime needs your confirmation below.",
  );
});

test("the risk block sits directly under the Runtime control, before its help note", async () => {
  await open(bothWorld());
  await userEvent.click(radio("Codex"));
  await openMore();
  await userEvent.click(radio("Local"));
  const block = document.querySelector("[data-local-risk]") as HTMLElement;
  const control = radio("Docker");
  const help = document.getElementById("field-runtime-help") as HTMLElement;
  expect(control.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(block.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

const modelsRoute = {
  "GET /api/harnesses/claude/models": () => json(claudeModelsBody),
  "GET /api/harnesses/codex/models": () =>
    json({
      models: [
        {
          id: "gpt-6.2-sol",
          label: "GPT-6.2 Sol",
          default: true,
          efforts: ["low", "medium", "high"],
        },
        { id: "gpt-6-luna", label: "GPT-6 Luna", efforts: ["low", "ultra"] },
      ],
    }),
};

test("Codex Model and Effort under More options: the default's id in the placeholder, the model's efforts, both sent", async () => {
  const { api } = await open(bothWorld({ extra: modelsRoute }));
  await userEvent.type(handle(), "dev");
  await userEvent.click(radio("Codex"));
  await openMore();
  const model = screen.getByRole("combobox", { name: "Model" });
  await waitFor(() => expect(model).toHaveTextContent("Codex default (gpt-6.2-sol)"));
  const effort = screen.getByRole("combobox", { name: "Effort" });
  await userEvent.click(effort);
  expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
    "Model default",
    "Low",
    "Medium",
    "High",
  ]);
  await userEvent.keyboard("{Escape}");
  await pickOption(model, "GPT-6 Luna");
  await userEvent.click(effort);
  expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
    "Model default",
    "Low",
    "Ultra",
  ]);
  await userEvent.click(screen.getByRole("option", { name: "Low" }));
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toMatchObject({
    harness: "codex",
    model: "gpt-6-luna",
    effort: "low",
  });
});

test("switching the harness clears the model and effort", async () => {
  const { api } = await open(bothWorld({ extra: modelsRoute }));
  await userEvent.type(handle(), "dev");
  await userEvent.click(radio("Codex"));
  await openMore();
  await pickOption(screen.getByRole("combobox", { name: "Model" }), "GPT-6 Luna");
  await userEvent.click(radio("Claude Code"));
  await userEvent.click(radio("Codex"));
  expect(screen.getByRole("combobox", { name: "Model" })).toHaveTextContent(/^Codex default/);
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).not.toHaveProperty("model");
});

test("Claude Code Model reads Claude Code default and sends the pick", async () => {
  const { api } = await open(bothWorld({ extra: modelsRoute }));
  await userEvent.type(handle(), "dev");
  await openMore();
  const model = screen.getByRole("combobox", { name: "Model" });
  expect(model).toHaveTextContent("Claude Code default");
  await pickOption(model, "opus");
  await userEvent.click(create());
  await waitFor(() => expect(posts(api)).toHaveLength(1));
  expect(posts(api)[0]?.body).toMatchObject({ harness: "claude", model: "opus" });
});

test("a local Codex profile's option carries the Local · full access badge on its second line; a Docker one does not", async () => {
  await open(
    bothWorld({
      profiles: [
        { ...codexProfile, runtime: "local" },
        { ...profileSummary("dockerish"), harness: "codex" as const, runtime: "docker" },
      ],
    }),
  );
  await userEvent.click(radio("Codex"));
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  const local = await screen.findByRole("option", { name: /codexer/ });
  expect(within(local).getByText("Local · full access")).toBeInTheDocument();
  expect(within(local).getByRole("img", { name: "Warning" })).toBeInTheDocument();
  const docker = screen.getByRole("option", { name: /dockerish/ });
  expect(within(docker).queryByText("Local · full access")).toBeNull();
});

test("a local profile of a harness with no localRisk has no badge on its option", async () => {
  await open(bothWorld({ profiles: [profileSummary("lead")] }));
  await userEvent.click(screen.getByRole("combobox", { name: "From profile" }));
  const lead = await screen.findByRole("option", { name: /lead/ });
  expect(within(lead).queryByText("Local · full access")).toBeNull();
});
