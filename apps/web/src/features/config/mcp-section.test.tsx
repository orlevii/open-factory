import { CONFIG_LIMITS, type ProfileIssue } from "@brownie/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { resetSheets } from "@/features/sheets/sheet-store";
import { installInputModality } from "@/lib/input-modality";
import { ScopeHarness, yamlText } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { McpSection } from "./mcp-section";
import { CONFIG_COPY, CONFIG_FIELD_MSG } from "./messages";

// Secret-shaped fixtures: a row must never show any of these.
const ANT = "sk-ant-api03-Zx9QkLmNoPqRsTuVwXyZ0123456789";
const GHP = "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const USER_URL = `https://user:${GHP}@mcp.acme.dev/v1/stream?key=${ANT}`;

let off = () => {};
beforeEach(() => {
  off = installInputModality();
  resetSheets();
  mockApi({
    "GET /api/secrets": () =>
      json({
        secrets: [
          {
            key: "acme-bot-token",
            displayName: "Acme bot token",
            updatedAt: "2026-11-01T00:00:00Z",
            usedBy: { kits: [], profiles: [], agents: [] },
          },
        ],
      }),
  });
});
afterEach(() => off());

type View = { yaml?: Record<string, unknown>; mcp?: unknown };

/** The MCP section over agent.yaml and mcp.json; `onValue` hears both parsed after every change (empty ones left out). */
function Form({
  start,
  onValue,
  issues = [],
}: {
  start: View;
  onValue?: (v: View) => void;
  issues?: ProfileIssue[];
}) {
  return (
    <ScopeHarness
      files={{
        "agent.yaml": yamlText(start.yaml ?? {}),
        "mcp.json": start.mcp === undefined ? "" : JSON.stringify(start.mcp),
      }}
      issues={issues}
      onFiles={(f) => {
        const yaml = f["agent.yaml"]
          ? (parseYaml(f["agent.yaml"]) as Record<string, unknown>)
          : undefined;
        const mcp = f["mcp.json"] ? JSON.parse(f["mcp.json"]) : undefined;
        onValue?.({ ...(yaml ? { yaml } : {}), ...(mcp ? { mcp } : {}) });
      }}
    >
      <McpSection />
    </ScopeHarness>
  );
}

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];
const mcpGroup = () => screen.getByRole("group", { name: "MCP servers" });
const dialog = () => screen.getByRole("dialog");
const rowOf = (name: string) => {
  const row = document.querySelector<HTMLElement>(`[data-mcp-row="${CSS.escape(name)}"]`);
  if (!row) throw new Error(`no row ${name}`);
  return row;
};

test("an MCP row never renders args, the full URL, headers or env values", () => {
  render(
    <Form
      start={{
        mcp: {
          mcpServers: {
            gh: {
              command: "npx",
              args: ["-y", "@acme/gh-mcp", `--token=${ANT}`],
              env: { GH_TOKEN: GHP },
            },
            remote: { type: "http", url: USER_URL, headers: { Authorization: `Bearer ${GHP}` } },
          },
        },
      }}
    />,
  );
  const group = mcpGroup();
  expect(within(group).getByText("npx · 3 args")).toBeInTheDocument();
  expect(within(group).getByText("mcp.acme.dev")).toBeInTheDocument();
  expect(within(group).getByRole("button", { name: "gh" })).toBeInTheDocument();
  expect(within(group).getByRole("button", { name: "Remove gh" })).toBeInTheDocument();
  // Not in the text, and not in any attribute (labels, descriptions) either.
  const html = document.body.innerHTML;
  for (const leak of [
    ANT,
    GHP,
    "sk-ant",
    "ghp_",
    "user:",
    "/v1",
    "stream",
    "@acme/gh-mcp",
    "--token",
    "Bearer",
  ])
    expect(html, leak).not.toContain(leak);
});

test("a command that isn't a bare program name never shows in its row", () => {
  render(<Form start={{ mcp: { mcpServers: { x: { command: `run --key ${ANT}` } } } }} />);
  expect(within(mcpGroup()).getByText("Command", { selector: "p" })).toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain("sk-ant");
});

test("a command row says Runs code and shows the executable in full, never its args", () => {
  render(
    <Form
      start={{
        mcp: {
          mcpServers: {
            a: { command: "npx", args: ["-y", `--token=${ANT}`, GHP], env: { T: GHP } },
            b: { command: "/usr/bin/foo" },
          },
        },
      }}
    />,
  );
  for (const [name, exe] of [
    ["a", "npx"],
    ["b", "/usr/bin/foo"],
  ] as const) {
    const row = within(rowOf(name));
    expect(row.getByText("Runs code")).toBeInTheDocument();
    expect(row.getByText(exe, { selector: "bdi" })).toBeInTheDocument();
  }
  const html = document.body.innerHTML;
  for (const leak of [ANT, GHP, "--token", "sk-ant", "ghp_"])
    expect(html, leak).not.toContain(leak);
});

test("an executable that could carry a secret gets the label alone", () => {
  render(
    <Form
      start={{
        mcp: {
          mcpServers: {
            t: { command: `\${TOKEN}` },
            k: { command: `run --key ${ANT}` },
            g: { command: GHP },
            p: { command: `/opt/${GHP}/bin` },
          },
        },
      }}
    />,
  );
  for (const name of ["t", "k", "g", "p"]) {
    const row = within(rowOf(name));
    expect(row.getByText("Runs code")).toBeInTheDocument();
    expect(rowOf(name).querySelector("bdi")).toBeNull();
  }
  const html = document.body.innerHTML;
  for (const leak of ["${", "TOKEN", ANT, GHP]) expect(html, leak).not.toContain(leak);
});

test("a remote server shows no Runs code label and no executable", () => {
  render(<Form start={{ mcp: { mcpServers: { r: { type: "http", url: USER_URL } } } }} />);
  expect(within(rowOf("r")).queryByText("Runs code")).toBeNull();
  expect(rowOf("r").querySelector("bdi")).toBeNull();
});

test("Add server: the dialog opens with focus on Name, and switching kind keeps the other kind's fields", async () => {
  const onValue = vi.fn();
  render(<Form start={{}} onValue={onValue} />);
  await userEvent.click(screen.getByRole("button", { name: CONFIG_COPY.addServer }));
  const name = screen.getByRole("textbox", { name: "Name" });
  await waitFor(() => expect(name).toHaveFocus());
  await userEvent.type(name, "gh");
  await userEvent.type(screen.getByRole("textbox", { name: "Command" }), "npx");
  await userEvent.type(screen.getByRole("textbox", { name: "Arguments" }), "-y{Enter}pkg");
  await userEvent.click(screen.getByRole("radio", { name: "URL" }));
  expect(screen.queryByRole("textbox", { name: "Command" })).toBeNull();
  await userEvent.type(screen.getByRole("textbox", { name: "URL" }), "https://mcp.acme.dev/x");
  await userEvent.click(screen.getByRole("radio", { name: "Command" }));
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("npx");
  expect(screen.getByRole("textbox", { name: "Arguments" })).toHaveValue("-y\npkg");
  await userEvent.click(screen.getByRole("radio", { name: "URL" }));
  expect(screen.getByRole("textbox", { name: "URL" })).toHaveValue("https://mcp.acme.dev/x");
  await userEvent.click(within(dialog()).getByRole("button", { name: CONFIG_COPY.addServer }));
  // Only the chosen kind is saved.
  expect(last(onValue)).toEqual({
    mcp: { mcpServers: { gh: { type: "http", url: "https://mcp.acme.dev/x" } } },
  });
  await waitFor(() => expect(rowOf("gh")).toHaveFocus());
});

test("the editor refuses a missing command, the reserved name and a bad env name", async () => {
  const onValue = vi.fn();
  render(<Form start={{}} onValue={onValue} />);
  await userEvent.click(screen.getByRole("button", { name: CONFIG_COPY.addServer }));
  await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "brownie");
  await userEvent.click(within(dialog()).getByRole("button", { name: CONFIG_COPY.addServer }));
  expect(document.getElementById("field-mcp-name-error")).toHaveTextContent(
    CONFIG_FIELD_MSG.brownieServer,
  );
  expect(document.getElementById("field-mcp-command-error")).toHaveTextContent(
    CONFIG_FIELD_MSG.enterCommand,
  );
  expect(onValue).not.toHaveBeenCalled();
  const name = screen.getByRole("textbox", { name: "Name" });
  await userEvent.clear(name);
  await userEvent.type(name, "gh");
  await userEvent.type(screen.getByRole("textbox", { name: "Command" }), "npx");
  await userEvent.click(screen.getByRole("button", { name: "Add variable" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Name, env variable 1" }), "A-B");
  await userEvent.click(within(dialog()).getByRole("button", { name: CONFIG_COPY.addServer }));
  expect(screen.getByRole("textbox", { name: "Name, env variable 1" })).toHaveFocus();
  expect(screen.getByText(CONFIG_FIELD_MSG.envName)).toBeInTheDocument();
  expect(onValue).not.toHaveBeenCalled();
});

test(`an env row offers Insert secret: this agent's secret env names (GH_TOKEN, not its key) go in as \${GH_TOKEN} at the caret; the yaml is untouched`, async () => {
  const onValue = vi.fn();
  render(
    <Form
      start={{
        yaml: { secrets: { GH_TOKEN: "acme-bot-token" } },
        mcp: { mcpServers: { gh: { command: "npx", env: { T: "x" } } } },
      }}
      onValue={onValue}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "gh" }));
  const value = screen.getByRole("textbox", { name: "Value, env variable 1" }) as HTMLInputElement;
  await userEvent.clear(value);
  await userEvent.type(value, "Bearer !");
  value.setSelectionRange(7, 7); // after "Bearer "
  await userEvent.click(screen.getByRole("button", { name: "Insert secret, env variable 1" }));
  const pop = await screen.findByRole("dialog", { name: CONFIG_COPY.insertSecret });
  expect(within(pop).queryByText(/acme-bot-token/)).toBeNull();
  await userEvent.click(within(pop).getByRole("button", { name: "GH_TOKEN" }));
  expect(value).toHaveValue(`Bearer \${GH_TOKEN}!`);
  expect(value).toHaveFocus();
  expect(value.selectionStart).toBe(`Bearer \${GH_TOKEN}`.length);
  await userEvent.click(screen.getByRole("button", { name: CONFIG_COPY.applyChanges }));
  expect(last(onValue)).toEqual({
    yaml: { secrets: { GH_TOKEN: "acme-bot-token" } },
    mcp: { mcpServers: { gh: { command: "npx", env: { T: `Bearer \${GH_TOKEN}!` } } } },
  });
});

test("a header row offers no Insert secret", async () => {
  render(
    <Form
      start={{
        yaml: { secrets: { GH_TOKEN: "acme-bot-token" } },
        mcp: { mcpServers: { gh: { url: "https://x.dev" } } },
      }}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "gh" }));
  await userEvent.click(screen.getByRole("button", { name: "Add header" }));
  expect(screen.getByRole("textbox", { name: "Value, header 1" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Insert secret/ })).toBeNull();
});

/** jsdom has no layout: pin the structure the alignment rests on (Or's misaligned GH_TOKEN row, Edit gh). */
test.each([
  ["an env pair", { command: "npx", env: { GH_TOKEN: "x" } }, "env variable 1"],
  ["a header pair", { url: "https://x.dev", headers: { A: "b" } }, "header 1"],
])(
  "%s's Name and Value share their label, input and note rows; Remove sits in the inputs' row",
  async (_, server, n) => {
    render(<Form start={{ mcp: { mcpServers: { gh: server } } }} />);
    await userEvent.click(screen.getByRole("button", { name: "gh" }));
    const fields = [`Name, ${n}`, `Value, ${n}`].map(
      (name) => screen.getByRole("textbox", { name }).closest("[data-field]") as HTMLElement,
    );
    for (const f of fields) {
      // A subgrid over three rows: label row (with or without Insert secret), input, note. A fourth child would shift
      // the input out of the shared row.
      expect(f).toHaveClass("row-span-3", "grid-rows-subgrid");
      expect(f.children).toHaveLength(3);
    }
    expect(fields[0]?.parentElement).toBe(fields[1]?.parentElement);
    const remove = screen.getByRole("button", { name: `Remove ${n}` });
    expect(remove.parentElement).toBe(fields[0]?.parentElement);
    // In the inputs' row, centred: stacked beside Value's input (row 5), side by side beside both (row 2). No guessed margin.
    expect(remove).toHaveClass("row-start-5", "@lg:row-start-2", "self-center");
    expect(remove.className).not.toMatch(/\bmt-/);
  },
);

test("Insert secret with no saved caret appends", async () => {
  const onValue = vi.fn();
  render(
    <Form
      start={{
        yaml: { secrets: { GH_TOKEN: "acme-bot-token" } },
        mcp: { mcpServers: { gh: { command: "npx", env: { T: "x" } } } },
      }}
      onValue={onValue}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "gh" }));
  await userEvent.click(screen.getByRole("button", { name: "Insert secret, env variable 1" }));
  await userEvent.click(await screen.findByRole("button", { name: "GH_TOKEN" }));
  expect(screen.getByRole("textbox", { name: "Value, env variable 1" })).toHaveValue(
    `x\${GH_TOKEN}`,
  );
  expect(onValue).not.toHaveBeenCalled();
});

test("with no secrets set here, Insert secret says so and offers no keys", async () => {
  render(<Form start={{ mcp: { mcpServers: { gh: { command: "npx", env: { T: "x" } } } } }} />);
  await userEvent.click(screen.getByRole("button", { name: "gh" }));
  await userEvent.click(screen.getByRole("button", { name: "Insert secret, env variable 1" }));
  const pop = await screen.findByRole("dialog", { name: CONFIG_COPY.insertSecret });
  expect(within(pop).getByText(CONFIG_COPY.noSecretEnv)).toBeInTheDocument();
  expect(within(pop).queryByRole("button")).toBeNull();
});

test("removing a server moves focus to the next row's remove button", async () => {
  const onValue = vi.fn();
  render(
    <Form
      start={{ mcp: { mcpServers: { a: { command: "x" }, b: { command: "y" } } } }}
      onValue={onValue}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Remove a" }));
  expect(last(onValue)).toEqual({ mcp: { mcpServers: { b: { command: "y" } } } });
  expect(screen.getByRole("button", { name: "Remove b" })).toHaveFocus();
  await userEvent.click(screen.getByRole("button", { name: "Remove b" }));
  expect(last(onValue)).toEqual({ mcp: { mcpServers: {} } });
  expect(screen.getByRole("button", { name: CONFIG_COPY.addServer })).toHaveFocus();
});

test.each([
  ["an agent's", undefined],
  ["a profile's", { kind: "profile", name: "dev" }],
  ["a kit's", { kind: "kit", name: "k1" }],
] as const)(
  'removing the only server in %s form saves mcp.json as {"mcpServers": {}} (the server refuses {})',
  async (_, scopeRef) => {
    const onFiles = vi.fn();
    render(
      <ScopeHarness
        files={{ "mcp.json": JSON.stringify({ mcpServers: { gh: { command: "x" } } }) }}
        scopeRef={scopeRef}
        onFiles={onFiles}
      >
        <McpSection />
      </ScopeHarness>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Remove gh" }));
    expect(JSON.parse(last(onFiles)["mcp.json"])).toEqual({ mcpServers: {} });
  },
);

test("an issue on a server lands under its row", () => {
  render(
    <Form
      start={{ mcp: { mcpServers: { gh: { command: "npx", env: { T: `\${NOPE}` } } } } }}
      issues={[
        {
          severity: "warning",
          file: "mcp.json",
          message: "NOPE isn't a secret or env var here.",
          path: "mcpServers.gh.env.T",
        },
      ]}
    />,
  );
  expect(within(rowOf("gh")).getByText("NOPE isn't a secret or env var here.")).toBeInTheDocument();
});

const mcpIssue = (path: string, message: string, severity: "error" | "warning" = "error") => ({
  severity,
  file: "mcp.json" as const,
  message,
  path,
});

test("an issue on a dotted server name lands under that server's row", () => {
  render(
    <Form
      start={{ mcp: { mcpServers: { ctx: { command: "a" }, "ctx.io": { url: "https://x.dev" } } } }}
      issues={[mcpIssue("mcpServers.ctx.io.headers.A", "Bad header.")]}
    />,
  );
  const rows = within(screen.getByRole("group", { name: "MCP servers" })).getAllByRole("listitem");
  expect(rows[1]).toHaveTextContent("Bad header.");
  expect(rows[0]).not.toHaveTextContent("Bad header.");
  expect(document.getElementById("field-mcp-error")).not.toHaveTextContent("Bad header.");
});

test("an issue on an unknown server falls to the field's note", () => {
  render(
    <Form
      start={{ mcp: { mcpServers: { remote: { type: "http", url: "https://x.dev" } } } }}
      issues={[mcpIssue("mcpServers.ghost.env.T", "Unknown server issue.")]}
    />,
  );
  const fieldNote = document.getElementById("field-mcp-error");
  expect(fieldNote).toHaveTextContent("Unknown server issue.");
  expect(fieldNote).toHaveAttribute("data-tone", "error");
  expect(screen.queryByRole("region", { name: "Issues the form can't show" })).toBeNull();
});

test("Edit opens the dialog on the stored server and Apply changes writes it in place, keeping its place and the other keys", async () => {
  const onValue = vi.fn();
  render(
    <Form
      start={{
        mcp: {
          mcpServers: {
            a: { command: "x" },
            gh: { command: "npx", args: ["-y"], timeout: 5 },
            z: { command: "z" },
          },
        },
      }}
      onValue={onValue}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "gh" }));
  expect(within(dialog()).getByText("Edit gh", { selector: "h2" })).toBeInTheDocument();
  const command = screen.getByRole("textbox", { name: "Command" });
  expect(command).toHaveValue("npx");
  await userEvent.type(command, "x");
  await userEvent.click(screen.getByRole("button", { name: CONFIG_COPY.applyChanges }));
  expect(Object.keys((last(onValue) as { mcp: { mcpServers: object } }).mcp.mcpServers)).toEqual([
    "a",
    "gh",
    "z",
  ]);
  expect(last(onValue)).toMatchObject({
    mcp: { mcpServers: { gh: { command: "npxx", args: ["-y"], timeout: 5 } } },
  });
  await waitFor(() => expect(rowOf("gh")).toHaveFocus());
  expect(rowOf("gh")).toHaveAttribute("data-arrived");
});

test("an edit of a server whose command is empty opens with focus on Command", async () => {
  render(<Form start={{ mcp: { mcpServers: { gh: { command: "" } } } }} />);
  await userEvent.click(screen.getByRole("button", { name: "gh" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Command" })).toHaveFocus());
});

test.each([
  ["Cancel", async () => userEvent.click(screen.getByRole("button", { name: "Cancel" }))],
  ["Escape", async () => userEvent.keyboard("{Escape}")],
])(
  "dismissing the dialog with %s keeps each server's draft, never asks, and changes nothing",
  async (_how, dismiss) => {
    const onValue = vi.fn();
    render(
      <Form
        start={{ mcp: { mcpServers: { a: { command: "x" }, b: { command: "y" } } } }}
        onValue={onValue}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "a" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Command" }), "-draft");
    await dismiss();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Focus returns to the edited row; nothing reached the draft.
    await waitFor(() => expect(rowOf("a")).toHaveFocus());
    expect(onValue).not.toHaveBeenCalled();
    // A new server has its own draft, and b is untouched by a's.
    await userEvent.click(screen.getByRole("button", { name: CONFIG_COPY.addServer }));
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "fresh");
    await dismiss();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "b" }));
    expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("y");
    await dismiss();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "a" }));
    expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("x-draft");
    await dismiss();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: CONFIG_COPY.addServer }));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("fresh");
  },
);

test("applying a server drops its kept draft", async () => {
  render(<Form start={{ mcp: { mcpServers: { a: { command: "x" } } } }} />);
  await userEvent.click(screen.getByRole("button", { name: "a" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Command" }), "1");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: "a" }));
  await userEvent.click(screen.getByRole("button", { name: CONFIG_COPY.applyChanges }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: "a" }));
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("x1");
});

test("at the server limit Add server is aria-disabled with its reason, and opens nothing", async () => {
  const servers = Object.fromEntries(
    Array.from({ length: CONFIG_LIMITS.mcpServers }, (_, i) => [`s${i}`, { command: "x" }]),
  );
  render(<Form start={{ mcp: { mcpServers: servers } }} />);
  const add = screen.getByRole("button", { name: CONFIG_COPY.addServer });
  expect(add).toHaveAttribute("aria-disabled", "true");
  expect(add).toHaveAccessibleDescription(CONFIG_FIELD_MSG.tooManyServers);
  await userEvent.click(add);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a row's Remove is a sibling of its name button, not inside it", () => {
  render(<Form start={{ mcp: { mcpServers: { gh: { command: "npx" } } } }} />);
  const name = screen.getByRole("button", { name: "gh" });
  const remove = screen.getByRole("button", { name: "Remove gh" });
  expect(name).not.toContainElement(remove);
  expect(remove.parentElement?.closest("button")).toBeNull();
});

test("one This agent group, counted; Add server sits on its row", () => {
  render(<Form start={{}} />);
  const label = within(mcpGroup()).getByText(`${CONFIG_COPY.thisAgent} · 0`);
  expect(label.parentElement).toContainElement(
    screen.getByRole("button", { name: CONFIG_COPY.addServer }),
  );
});
