import { MSG } from "@open-factory/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { clearDraft } from "@/features/sheets/drafts";
import { FORM_MSG } from "@/lib/form-messages.ts";
import { createQueryClient } from "@/lib/query-client";
import { harnessesBody, harnessesBothBody } from "@/test/agent-screens-fixtures";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi as mockRoutes } from "@/test/mock-api";
import { SetupProbe } from "@/test/setup-probe";
import { profilesQueryOptions } from "./api";
import { NewProfileForm } from "./new-profile-form";

/** Claude Code is installed on every server these forms run against: a blank profile names it. */
const mockApi: typeof mockRoutes = (routes, ...rest) =>
  mockRoutes(
    {
      "GET /api/harnesses": () => json(harnessesBody),
      "GET /api/credentials": () => json({ credentials: [] }),
      ...routes,
    },
    ...rest,
  );

beforeEach(() => {
  fakeMatchMedia.install(false);
  clearDraft("new-profile");
  localStorage.removeItem("of-last-harness");
});
afterEach(() => vi.unstubAllGlobals());

const list =
  (...names: string[]) =>
  () =>
    json({
      dir: "/d",
      profiles: names.map((name) => ({
        name,
        displayName: name,
        description: `The ${name} role.`,
        errors: 0,
        warnings: 0,
        spawnableBy: 0,
        secretEnvNames: [],
      })),
    });
const created = (name: string) => () =>
  json(
    {
      profile: {
        name,
        path: `/d/${name}`,
        files: [],
        issues: [],
        spawnableBy: [],
        avatar: { version: null, tooLarge: false },
      },
    },
    201,
  );

function mount(extra = {}) {
  const onDone = vi.fn();
  const onCancel = vi.fn();
  const client = createQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <Sheet open onOpenChange={() => {}}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>New profile</SheetTitle>
          </SheetHeader>
          <NewProfileForm frame="sheet" onDone={onDone} onCancel={onCancel} {...extra} />
        </SheetContent>
      </Sheet>
    </QueryClientProvider>,
  );
  return { onDone, onCancel, client, unmount: view.unmount };
}
const dialog = () => screen.findByRole("dialog", { name: "New profile" });

test("phones: the footer stacks Create profile first and Close last; wide, Close comes first", async () => {
  fakeMatchMedia.install(true);
  mockApi({ "GET /api/profiles": list() });
  const phone = mount();
  const d = await dialog();
  const order = (footer: HTMLElement) =>
    within(footer)
      .getAllByRole("button")
      .map((b) => b.textContent);
  expect(order(d.querySelector("[data-slot=drawer-footer]") as HTMLElement)).toEqual([
    "Create profile",
    "Close",
  ]);
  phone.unmount();
  fakeMatchMedia.install(false);
  mount();
  const wide = await dialog();
  const buttons = within(wide.querySelector("[data-slot=sheet-footer]") as HTMLElement)
    .getAllByRole("button")
    .map((b) => b.textContent);
  expect(buttons).toEqual(["Close", "Create profile"]);
});

test("fields: Display name, the folder line, Description, Copy from; the folder follows the display name", async () => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  const labels = within(d)
    .getAllByRole("textbox")
    .map((e) => e.getAttribute("id"));
  // Prefixed: stacked over New agent, that form's Display name and Description are on the page too.
  expect(labels).toEqual(["field-profile-displayName", "field-profile-description"]);
  expect(within(d).getByRole("combobox", { name: "Copy from" })).toHaveTextContent("None");
  expect(within(d).queryByLabelText("Folder name")).toBeNull();
  await userEvent.type(within(d).getByLabelText("Display name"), "Design Reviewer");
  const folder = within(d).getByText("design-reviewer");
  expect(folder.parentElement).toHaveTextContent("design-reviewerCan't be changed later.Change");
  expect(within(d).getByRole("button", { name: "Change" })).toBeInTheDocument();
});

test("the created profile joins the list as a summary row, with no agent count", async () => {
  mockApi({
    "GET /api/profiles": list("dev"),
    "POST /api/profiles": created("priya-nair"),
  });
  // Read when the form reports the name: the list then refetches from the server.
  let row: unknown;
  const onDone = vi.fn(() => {
    row = client
      .getQueryData(profilesQueryOptions.queryKey)
      ?.profiles.find((t) => t.name === "priya-nair");
  });
  const { client } = mount({ onDone });
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Description"), "Designs things.");
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair{Enter}");
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(row).toStrictEqual({
    name: "priya-nair",
    displayName: "priya-nair",
    description: "",
    errors: 0,
    warnings: 0,
    spawnableBy: 0,
    secretEnvNames: [],
  });
});

test("a taken folder gets -2", async () => {
  mockApi({ "GET /api/profiles": list("priya-nair") });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair");
  await waitFor(() => expect(within(d).getByText("priya-nair-2")).toBeInTheDocument());
});

test("Change makes the folder name editable, with its help, holding the derived name", async () => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Design Reviewer");
  await userEvent.click(within(d).getByRole("button", { name: "Change" }));
  const name = within(d).getByLabelText("Folder name");
  expect(name).toHaveValue("design-reviewer");
  expect(name).toHaveAccessibleDescription("Can't be changed later.");
  await userEvent.clear(name);
  await userEvent.type(name, "reviewer");
  expect(name).toHaveValue("reviewer");
});

test("submit sends the derived name once and reports it", async () => {
  let posts = 0;
  const api = mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": () => {
      posts++;
      return created("priya-nair")();
    },
  });
  const { onDone } = mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair");
  await userEvent.type(within(d).getByLabelText("Description"), "Reviews");
  await userEvent.type(within(d).getByLabelText("Display name"), "{Enter}");
  await waitFor(() => expect(onDone).toHaveBeenCalledWith("priya-nair", expect.anything()));
  expect(posts).toBe(1);
  expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
    name: "priya-nair",
    harness: "claude",
    displayName: "Priya Nair",
    description: "Reviews",
  });
});

test("Create while the harness list loads refuses inline under the Harness line, and clears when it lands", async () => {
  let release: (r: Response) => void = () => {};
  const api = mockApi({
    "GET /api/profiles": list(),
    "GET /api/harnesses": () => new Promise<Response>((resolve) => (release = resolve)),
    "POST /api/profiles": created("priya-nair"),
  });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair");
  await userEvent.type(within(d).getByLabelText("Description"), "Reviews");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  const refusal = "Still checking the installed harnesses. Try again in a moment.";
  const note = (await within(d).findByText(refusal)).closest("p");
  expect(note).toHaveAttribute("id", "harness-line-error");
  expect(note?.closest("[role=status]")).toHaveTextContent(refusal);
  expect(note?.querySelector("svg")).not.toBeNull();
  expect(within(d).getAllByText(refusal)).toHaveLength(1);
  expect(api.calls.some((c) => c.method === "POST")).toBe(false);
  release(json(harnessesBody));
  await within(d).findByText("Harness · Claude Code");
  expect(within(d).queryByText(refusal)).toBeNull();
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await waitFor(() => expect(api.calls.some((c) => c.method === "POST")).toBe(true));
});

test("submit without a description focuses it with Add a one-line description., nothing sent", async () => {
  const api = mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Design Reviewer");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  const description = within(d).getByLabelText("Description");
  await waitFor(() => expect(description).toHaveFocus());
  expect(description).toHaveAccessibleDescription("Add a one-line description.");
  expect(api.calls.some((c) => c.method === "POST")).toBe(false);
});

test("a description over 200 characters says so on blur", async () => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  const description = within(d).getByLabelText("Description");
  await userEvent.click(description);
  await userEvent.paste("x".repeat(201));
  await userEvent.tab();
  expect(description).toHaveAccessibleDescription("200 characters at most.");
});

test("Copy from lists the valid profiles with their descriptions and sends the pick as from", async () => {
  const api = mockApi({
    "GET /api/profiles": () =>
      json({
        dir: "/d",
        profiles: [
          {
            name: "dev",
            displayName: "Dev",
            description: "Implements tasks.",
            errors: 0,
            warnings: 0,
            spawnableBy: 0,
            secretEnvNames: [],
          },
          {
            name: "broken",
            displayName: "Broken",
            description: "Has errors.",
            errors: 2,
            warnings: 0,
            spawnableBy: 0,
            secretEnvNames: [],
          },
        ],
      }),
    "POST /api/profiles": created("design-reviewer"),
  });
  const { onDone } = mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Design Reviewer");
  await userEvent.type(within(d).getByLabelText("Description"), "Reviews UI.");
  await userEvent.click(within(d).getByRole("combobox", { name: "Copy from" }));
  const list = await screen.findByRole("listbox");
  expect(within(list).getByText("Implements tasks.")).toBeInTheDocument();
  // A profile with errors can't be copied: it isn't offered.
  expect(within(list).queryByText("Broken")).toBeNull();
  await userEvent.click(within(list).getByRole("option", { name: /Dev/ }));
  expect(within(d).getByRole("combobox", { name: "Copy from" })).toHaveTextContent("Dev");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
    name: "design-reviewer",
    displayName: "Design Reviewer",
    description: "Reviews UI.",
    from: "dev",
  });
});

test("a missing display name is an error on submit and sends nothing, the folder name stays folded", async () => {
  const api = mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  expect(await within(d).findByText("Enter a display name.")).toBeInTheDocument();
  expect(within(d).queryByLabelText("Folder name")).toBeNull();
  expect(within(d).getByLabelText("Display name")).toHaveFocus();
  expect(api.calls.some((c) => c.method === "POST")).toBe(false);
});

test("server folder_exists opens the folder name with the error", async () => {
  mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": () =>
      json(
        {
          error: {
            code: "folder_exists",
            message: "A profile with this name exists.",
            fields: { name: "A profile with this name exists." },
          },
        },
        409,
      ),
  });
  const { onDone } = mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Lead");
  await userEvent.type(within(d).getByLabelText("Description"), "Leads.");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  const name = await within(d).findByLabelText("Folder name");
  // The server's message names the value; the note uses the short constant (spec §8).
  expect(name).toHaveAccessibleDescription(FORM_MSG.nameTaken);
  expect(name).toHaveFocus();
  expect(onDone).not.toHaveBeenCalled();
});

test("a hand-typed reserved name is refused with the reserved message, nothing sent", async () => {
  const api = mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "New");
  expect(within(d).getByText("new-2")).toBeInTheDocument();
  await userEvent.click(within(d).getByRole("button", { name: "Change" }));
  const name = within(d).getByLabelText("Folder name");
  await userEvent.clear(name);
  await userEvent.type(name, "new");
  await userEvent.tab();
  // On blur, before any submit.
  expect(await within(d).findByText("That name is reserved.")).toBeInTheDocument();
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  expect(api.calls.some((c) => c.method === "POST")).toBe(false);
});

test("blur validates a typed name, not while typing", async () => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  await userEvent.click(within(d).getByRole("button", { name: "Change" }));
  const name = within(d).getByLabelText("Folder name");
  await userEvent.type(name, "Bad Name");
  expect(within(d).queryByText(MSG.startLetter)).not.toBeInTheDocument();
  await userEvent.tab();
  expect(await within(d).findByText(MSG.startLetter)).toBeInTheDocument();
});

test("a late failure goes to onLateError instead of the form", async () => {
  mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": () => json({ error: { code: "boom", message: "Disk full." } }, 500),
  });
  const onLateError = vi.fn();
  mount({ stillOpen: () => false, onLateError });
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Lead");
  await userEvent.type(within(d).getByLabelText("Description"), "Leads.");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await waitFor(() => expect(onLateError).toHaveBeenCalledWith("Disk full."));
});

test("a draft is kept for the editor sheet and announced with Discard, never for the stacked one", async () => {
  mockApi({ "GET /api/profiles": list() });
  const first = mount();
  let d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Draft me");
  first.unmount();
  const second = mount();
  d = await dialog();
  expect(within(d).getByLabelText("Display name")).toHaveValue("Draft me");
  expect(within(d).getByText(/Draft restored/)).toBeInTheDocument();
  await userEvent.click(within(d).getByRole("button", { name: "Discard" }));
  expect(within(d).getByLabelText("Display name")).toHaveValue("");
  await userEvent.type(within(d).getByLabelText("Display name"), "Again");
  second.unmount();
});

test("a display name with no usable letters opens Name with the length rule", async () => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "!!!");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  const name = await within(d).findByLabelText("Folder name");
  expect(name).toHaveAccessibleDescription(MSG.nameLength);
  expect(name).toHaveFocus();
});

test("an error that reveals Name keeps the revealed name in the draft", async () => {
  mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": () =>
      json(
        { error: { code: "folder_exists", message: "Taken.", fields: { name: "Taken." } } },
        409,
      ),
  });
  const first = mount();
  let d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Lead");
  await userEvent.type(within(d).getByLabelText("Description"), "Leads.");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await within(d).findByLabelText("Folder name");
  first.unmount();
  mount();
  d = await dialog();
  expect(within(d).getByLabelText("Folder name")).toHaveValue("lead");
});

test("a blur on untouched fields stays clean", async () => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  const display = within(d).getByLabelText("Display name");
  await userEvent.click(display);
  await userEvent.click(within(d).getByLabelText("Description"));
  await userEvent.click(display);
  expect(display).not.toHaveAttribute("aria-invalid");
  expect(within(d).getByLabelText("Description")).not.toHaveAttribute("aria-invalid");
  expect(within(d).queryByText("Enter a display name.")).toBeNull();
});

test("a changed display name that is emptied shows its error on blur", async () => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  const display = within(d).getByLabelText("Display name");
  await userEvent.type(display, "a");
  await userEvent.clear(display);
  await userEvent.click(within(d).getByLabelText("Description"));
  expect(await within(d).findByText("Enter a display name.")).toBeInTheDocument();
});

test("a server failure shows in the footer alert", async () => {
  mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": () => json({ error: { code: "boom", message: "Disk full." } }, 500),
  });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Lead");
  await userEvent.type(within(d).getByLabelText("Description"), "Leads.");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  const alert = (await within(d).findByText("Disk full.")).closest("[role=alert]");
  expect(alert).not.toBeNull();
  expect(within(d).getByRole("button", { name: "Create profile" })).toBeEnabled();
});

test("a name error from the server reveals Name once, with the value kept", async () => {
  mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": () =>
      json(
        {
          error: {
            code: "validation_error",
            message: "Invalid.",
            fields: { name: "That name is taken." },
          },
        },
        400,
      ),
  });
  mount();
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Lead");
  await userEvent.type(within(d).getByLabelText("Description"), "Leads.");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  const name = await within(d).findByLabelText("Folder name");
  expect(name).toHaveValue("lead");
  expect(name).toHaveAccessibleDescription("That name is taken.");
  expect(name).toHaveFocus();
});

test.each([
  ["Bad", MSG.startLetter],
  ["a", MSG.nameLength],
  ["ab_c", MSG.nameChars],
  ["abc-", MSG.noTrailingHyphen],
])("a typed name %s shows one rule: %s", async (typed, message) => {
  mockApi({ "GET /api/profiles": list() });
  mount();
  const d = await dialog();
  await userEvent.click(within(d).getByRole("button", { name: "Change" }));
  const name = within(d).getByLabelText("Folder name");
  await userEvent.type(name, typed);
  await userEvent.tab();
  expect(name).toHaveAccessibleDescription(message);
});

test("Discard clears a failure line along with the draft", async () => {
  mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": () => json({ error: { code: "boom", message: "Disk full." } }, 500),
  });
  const first = mount();
  let d = await dialog();
  await userEvent.type(within(d).getByLabelText("Display name"), "Lead");
  await userEvent.type(within(d).getByLabelText("Description"), "Leads.");
  first.unmount();
  mount();
  d = await dialog();
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  expect(await within(d).findByText("Disk full.")).toBeInTheDocument();
  await userEvent.click(within(d).getByRole("button", { name: "Discard" }));
  expect(within(d).queryByText("Disk full.")).toBeNull();
});

test.each(["Discard", "Change"])(
  "pressing %s doesn't count as leaving a changed, emptied Display name",
  async (button) => {
    mockApi({ "GET /api/profiles": list() });
    const first = mount();
    let d = await dialog();
    await userEvent.type(within(d).getByLabelText("Display name"), "x");
    first.unmount();
    mount();
    d = await dialog();
    const display = within(d).getByLabelText("Display name");
    await userEvent.type(display, "y");
    await userEvent.clear(display);
    await userEvent.click(within(d).getByRole("button", { name: button }));
    expect(display).not.toHaveAttribute("aria-invalid");
    expect(within(d).queryByText(FORM_MSG.enterDisplayName)).toBeNull();
  },
);

test("a profile created leaves the setup answer stale: a mounted reader refetches it", async () => {
  let setupAnswer = { hasCredential: true, hasProfile: false, hasAgent: false };
  mockApi({
    "GET /api/profiles": list(),
    "POST /api/profiles": created("priya-nair"),
    "GET /api/setup": () => json(setupAnswer),
  });
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <SetupProbe />
      <Sheet open onOpenChange={() => {}}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>New profile</SheetTitle>
          </SheetHeader>
          <NewProfileForm frame="sheet" onDone={onDone} onCancel={vi.fn()} />
        </SheetContent>
      </Sheet>
    </QueryClientProvider>,
  );
  const setup = await screen.findByLabelText("Setup");
  await waitFor(() => expect(setup).toHaveTextContent('"hasProfile":false'));
  setupAnswer = { ...setupAnswer, hasProfile: true };
  const d = await dialog();
  await userEvent.type(within(d).getByLabelText("Description"), "Designs things.");
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair{Enter}");
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(setup).toHaveTextContent('"hasProfile":true'));
});

test("with two harnesses installed New profile offers both as cards and sends the picked one", async () => {
  const api = mockApi({
    "GET /api/profiles": list(),
    "GET /api/harnesses": () => json(harnessesBothBody),
    "POST /api/profiles": created("priya-nair"),
  });
  const { onDone } = mount();
  const d = await dialog();
  const group = await within(d).findByRole("radiogroup", { name: "Harness" });
  expect(within(group).getAllByRole("radio")).toHaveLength(2);
  await userEvent.click(within(group).getByRole("radio", { name: "Codex" }));
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair");
  await userEvent.type(within(d).getByLabelText("Description"), "Reviews");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
    name: "priya-nair",
    harness: "codex",
    displayName: "Priya Nair",
    description: "Reviews",
  });
});

test("with no harness installed, Create's refusal under the cards is linked to the Harness group", async () => {
  const [claude, codex] = harnessesBothBody.harnesses;
  const api = mockApi({
    "GET /api/profiles": list(),
    "GET /api/harnesses": () =>
      json({
        harnesses: [
          { ...claude, installed: false },
          { ...codex, installed: false },
        ],
      }),
  });
  mount();
  const d = await dialog();
  const group = await within(d).findByRole("radiogroup", { name: "Harness" });
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair");
  await userEvent.type(within(d).getByLabelText("Description"), "Reviews");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await within(d).findByText("Pick a harness.");
  expect(group.getAttribute("aria-describedby")).toBe("harness-line-error");
  expect(api.calls.some((c) => c.method === "POST")).toBe(false);
});

test("Copy from locks the harness to the source profile's", async () => {
  const api = mockApi({
    "GET /api/harnesses": () => json(harnessesBothBody),
    "GET /api/profiles": () =>
      json({
        dir: "/d",
        profiles: [
          {
            name: "dev",
            displayName: "Dev",
            description: "Implements tasks.",
            harness: "codex",
            errors: 0,
            warnings: 0,
            spawnableBy: 0,
            secretEnvNames: [],
          },
        ],
      }),
    "POST /api/profiles": created("design-reviewer"),
  });
  const { onDone } = mount();
  const d = await dialog();
  await within(d).findByRole("radiogroup", { name: "Harness" });
  await userEvent.type(within(d).getByLabelText("Display name"), "Design Reviewer");
  await userEvent.type(within(d).getByLabelText("Description"), "Reviews UI.");
  await userEvent.click(within(d).getByRole("combobox", { name: "Copy from" }));
  await userEvent.click(
    within(await screen.findByRole("listbox")).getByRole("option", { name: /Dev/ }),
  );
  expect(within(d).queryByRole("radiogroup", { name: "Harness" })).toBeNull();
  expect(await within(d).findByText("Harness · Codex")).toBeInTheDocument();
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
    name: "design-reviewer",
    displayName: "Design Reviewer",
    description: "Reviews UI.",
    from: "dev",
  });
});

test("creating a profile remembers its harness for the next create form", async () => {
  mockApi({
    "GET /api/profiles": list(),
    "GET /api/harnesses": () => json(harnessesBothBody),
    "POST /api/profiles": created("priya-nair"),
  });
  const { onDone } = mount();
  const d = await dialog();
  const group = await within(d).findByRole("radiogroup", { name: "Harness" });
  await userEvent.click(within(group).getByRole("radio", { name: "Codex" }));
  await userEvent.type(within(d).getByLabelText("Display name"), "Priya Nair");
  await userEvent.type(within(d).getByLabelText("Description"), "Reviews");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(localStorage.getItem("of-last-harness")).toBe("codex");
});
