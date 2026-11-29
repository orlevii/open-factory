import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  ColourField,
  DescriptionField,
  DisplayNameField,
  HandleField,
  ManageOrgField,
  ManagerField,
  StaticValue,
  useCanManage,
} from "@/features/agents/identity";
import { agentSummary, mockWorld } from "@/test/agent-screens-fixtures";
import { refFor } from "@/test/refs";
import { comboOptionNames } from "@/test/select-helpers";

const line = () =>
  screen
    .getByText((_, el) => el?.tagName === "P" && !!el.textContent?.startsWith("Handle @"))
    .textContent?.trim();

function EditHandle() {
  const [v, setV] = useState("dev");
  return <HandleField mode="edit" original="dev" value={v} onChange={setV} />;
}

test("HandleField edit mode: Change opens the input, a new value shows was @old, Esc restores", async () => {
  const user = userEvent.setup();
  render(<EditHandle />);
  expect(line()).toBe("Handle @dev · Change");
  const change = screen.getByRole("button", { name: "Change" });
  expect(change.className).toContain("text-foreground");
  expect(change.className).toContain("underline");
  await user.click(change);
  const input = screen.getByRole("textbox", { name: "Handle" });
  await user.clear(input);
  await user.type(input, "builder");
  expect(line()).toBe("Handle @builder · was @dev");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("textbox", { name: "Handle" })).not.toBeInTheDocument();
  expect(line()).toBe("Handle @dev · Change");
});

test("HandleField: Esc returns focus to Change", async () => {
  const user = userEvent.setup();
  render(<EditHandle />);
  await user.click(screen.getByRole("button", { name: "Change" }));
  await user.type(screen.getByRole("textbox", { name: "Handle" }), "x");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Change" })).toHaveFocus();
});

/** A handle the server refused: the error keeps the input open until Clear. */
function Errored() {
  const [v, setV] = useState("dev");
  const [error, setError] = useState<string | undefined>("Handle taken.");
  return (
    <>
      <HandleField mode="edit" original="dev" value={v} onChange={setV} error={error} />
      <button type="button" onClick={() => setError(undefined)}>
        Clear
      </button>
    </>
  );
}

test("HandleField: Esc while an error keeps the input open leaves no focus jump for later", async () => {
  const user = userEvent.setup();
  render(<Errored />);
  await user.click(screen.getByRole("textbox", { name: "Handle" }));
  await user.keyboard("{Escape}");
  // The error keeps the input open: nothing to focus yet.
  expect(screen.getByRole("textbox", { name: "Handle" })).toBeInTheDocument();
  const clear = screen.getByRole("button", { name: "Clear" });
  await user.click(clear);
  // The line comes back later: focus stays where the user put it, not on Change.
  expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument();
  expect(clear).toHaveFocus();
});

test("HandleField create mode is a plain input", () => {
  render(<HandleField mode="create" value="" onChange={() => {}} error="Handle taken." />);
  expect(screen.getByRole("textbox", { name: "Handle" })).toBeInTheDocument();
  expect(screen.getByText("Handle taken.")).toBeInTheDocument();
});

test("ColourField with an avatar says the colour isn't offered", () => {
  render(
    <TooltipProvider>
      <ColourField agentRef={refFor("dev")} avatarVersion="v1" value={null} onChange={() => {}} />
    </TooltipProvider>,
  );
  expect(screen.getByText("Colour isn't offered")).toBeInTheDocument();
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

test("ColourField for a spawned agent is Auto and read-only", () => {
  render(
    <TooltipProvider>
      <ColourField
        agentRef={refFor("dev")}
        avatarVersion={null}
        spawned
        value={4}
        onChange={() => {}}
      />
    </TooltipProvider>,
  );
  // The label over the value, like every read-only field.
  expect(screen.getByText("Colour", { selector: "dt" }).nextElementSibling).toHaveTextContent(
    /^Auto \(\w+\)$/,
  );
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

test("ManageOrgField shows the help line with the handle", () => {
  render(
    <ManageOrgField
      variant={{ kind: "configure", handle: "dev" }}
      value={false}
      onChange={() => {}}
    />,
  );
  expect(screen.getByRole("checkbox")).toHaveAccessibleDescription(
    /^Gives @dev the org tools: create and configure agents, kits and profiles\./,
  );
});

test("ManageOrgField in Create never names a handle: the note speaks of this agent", () => {
  render(<ManageOrgField variant={{ kind: "create" }} value={false} onChange={() => {}} />);
  expect(screen.getByRole("checkbox")).toHaveAccessibleDescription(
    "Gives this agent the org tools: create and configure agents, kits and profiles. Grant it like admin access.",
  );
});

test("useCanManage excludes the agent and its descendants", () => {
  const cto = agentSummary({ handle: "cto" });
  const lead = agentSummary({
    handle: "lead",
    reportsTo: { kind: "agent", ref: cto.ref, handle: "cto" },
  });
  const dev = agentSummary({
    handle: "dev",
    reportsTo: { kind: "agent", ref: lead.ref, handle: "lead" },
  });
  const other = agentSummary({ handle: "other" });
  const client = new QueryClient();
  client.setQueryData(["agents", "exclude"], [cto, lead, dev, other]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useCanManage(lead.ref), { wrapper });
  expect(result.current(lead.ref)).toBe(false);
  expect(result.current(dev.ref)).toBe(false);
  expect(result.current(cto.ref)).toBe(true);
  expect(result.current(other.ref)).toBe(true);
});

test("ManageOrgField is a checkbox with one note: the org tools, then the caution, as its description", () => {
  render(
    <ManageOrgField
      variant={{ kind: "configure", handle: "dev" }}
      value={false}
      onChange={() => {}}
    />,
  );
  const note =
    "Gives @dev the org tools: create and configure agents, kits and profiles. Grant it like admin access.";
  expect(screen.getByText(note)).toBeInTheDocument();
  const box = screen.getByRole("checkbox", { name: "Can manage the org" });
  expect(box).toHaveAccessibleDescription(note);
  expect(screen.queryByRole("switch")).toBeNull();
});

test("two ManageOrgFields on one page: each checkbox has its own label and note ids", () => {
  render(
    <>
      <ManageOrgField
        variant={{ kind: "configure", handle: "dev" }}
        value={false}
        onChange={() => {}}
      />
      <ManageOrgField
        variant={{ kind: "configure", handle: "ops" }}
        value={true}
        onChange={() => {}}
      />
    </>,
  );
  const [a, b] = screen.getAllByRole("checkbox", { name: "Can manage the org" });
  expect(a?.id).not.toBe(b?.id);
  expect(a?.getAttribute("aria-describedby")).not.toBe(b?.getAttribute("aria-describedby"));
  expect(a).toHaveAccessibleDescription(/^Gives @dev/);
  expect(b).toHaveAccessibleDescription(/^Gives @ops/);
  expect(b).toBeChecked();
});

test("DescriptionField defaults its help and lets a prop override it", () => {
  const { rerender } = render(<DescriptionField value="" onChange={() => {}} />);
  expect(
    screen.getByText("How others see it. Its instructions are in Persona."),
  ).toBeInTheDocument();
  rerender(<DescriptionField value="" onChange={() => {}} help="Custom." />);
  expect(screen.getByText("Custom.")).toBeInTheDocument();
});

test("ManagerField with an agentRef doesn't offer the agent or its descendants", async () => {
  const cto = agentSummary({ handle: "cto", displayName: "CTO" });
  const lead = agentSummary({
    handle: "lead",
    displayName: "Lead",
    reportsTo: { kind: "agent", ref: cto.ref, handle: "cto" },
  });
  const dev = agentSummary({
    handle: "dev",
    displayName: "Dev",
    reportsTo: { kind: "agent", ref: lead.ref, handle: "lead" },
  });
  mockWorld({ agents: [cto, lead, dev], users: [] });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ManagerField agentRef={lead.ref} value={null} onChange={() => {}} />
    </QueryClientProvider>,
  );
  const combo = await screen.findByRole("combobox", { name: "Manager" });
  await vi.waitFor(() => expect(combo).toBeEnabled());
  const names = await comboOptionNames(combo);
  expect(names.some((n) => n.includes("CTO"))).toBe(true);
  expect(names.some((n) => n.includes("Lead"))).toBe(false);
  expect(names.some((n) => n.includes("Dev"))).toBe(false);
});

/** A read-only value: its label (a term) and the text beside it. */
const staticValue = (label: string) =>
  screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;

test("read-only parts show their values as text, never disabled inputs (DA7)", async () => {
  const cto = agentSummary({ handle: "cto", displayName: "CTO" });
  mockWorld({ agents: [cto], users: [] });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <DisplayNameField readOnly value="Ana" onChange={() => {}} />
      <DescriptionField readOnly value="" onChange={() => {}} />
      <ManagerField readOnly value={cto.ref} onChange={() => {}} />
      <ManageOrgField
        readOnly
        variant={{ kind: "configure", handle: "ana" }}
        value
        onChange={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(staticValue("Display name")).toHaveTextContent("Ana");
  expect(staticValue("Description")).toHaveTextContent("None");
  await vi.waitFor(() => expect(staticValue("Manager")).toHaveTextContent("@cto"));
  expect(staticValue("Can manage the org")).toHaveTextContent("On");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByText("How others see it. Its instructions are in Persona.")).toBeNull();
});

test("StaticValue: the label as a term, the value as text, and a field's issue still shown under it", () => {
  render(
    <StaticValue label="Model" name="model" mono error="Not a model.">
      bad
    </StaticValue>,
  );
  const value = screen.getByText("Model", { selector: "dt" }).nextElementSibling;
  expect(value).toHaveTextContent("bad");
  expect(value).toHaveClass("font-mono");
  expect(screen.getByText("Not a model.")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
});
