import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { type HarnessProps, ScopeHarness } from "@/test/config-harness";
import type { IdentityDraft } from "./identity";
import { PermissionsSection } from "./permissions-section";
import type { RawTarget } from "./scope";

function show(
  props: HarnessProps & {
    onShowRaw?: (at: RawTarget) => void;
    identity?: IdentityDraft;
    readOnly?: boolean;
  } = {},
) {
  const { onShowRaw, identity, readOnly, ...draft } = props;
  return render(
    <ScopeHarness
      yaml={{ runtime: "docker" }}
      onShowRaw={onShowRaw}
      identity={identity}
      readOnly={readOnly}
      {...draft}
    >
      <PermissionsSection />
    </ScopeHarness>,
  );
}

test("Permission mode reads auto when unset; Bypass writes permission_mode", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  expect(screen.getByRole("heading", { name: "Permissions and harness settings" })).toBeVisible();
  expect(screen.getByRole("radio", { name: "Auto" })).toBeChecked();
  await userEvent.click(screen.getByRole("radio", { name: "Bypass" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", permission_mode: "bypass" });
});

test("a local agent can't pick Bypass", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "local" }, onYaml });
  expect(screen.getByText("Bypass needs Docker")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: "Bypass" }));
  expect(onYaml).not.toHaveBeenCalled();
});

test("rules and hooks are edited in settings.json: Show in file opens it", async () => {
  const onShowRaw = vi.fn();
  show({ onShowRaw });
  await userEvent.click(screen.getByRole("button", { name: "Show in file" }));
  expect(onShowRaw).toHaveBeenCalledWith({ file: "settings.json" });
});

const values = {
  displayName: "Ana",
  handle: "ana",
  description: "",
  reportsTo: "k7x2m9qd",
  color: null,
  manageOrg: false,
};
const identity = (set = vi.fn()): IdentityDraft => ({
  agentRef: "a1b2c3d4",
  values,
  saved: values,
  set,
  changed: [],
  refused: null,
});

test("an agent's form: Can manage the org comes first, with its help; checking it sets the identity draft", async () => {
  const set = vi.fn();
  show({ identity: identity(set) });
  const org = screen.getByRole("checkbox", { name: "Can manage the org" });
  const radio = screen.getByRole("radio", { name: "Auto" });
  expect(org.compareDocumentPosition(radio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    screen.getByText(
      "Gives @ana the org tools: create and configure agents, kits and profiles. Grant it like admin access, and keep sensitive values in secrets.",
    ),
  ).toBeInTheDocument();
  await userEvent.click(org);
  expect(set).toHaveBeenCalledWith("manageOrg", true);
});

test("Can manage the org is absent without an identity (a profile or kit form)", () => {
  show();
  expect(screen.queryByRole("checkbox", { name: "Can manage the org" })).toBeNull();
  expect(screen.queryByText("Can manage the org")).toBeNull();
});

test("on a read-only page Can manage the org is its value as text, with no checkbox and no help", () => {
  show({ identity: identity(), readOnly: true });
  expect(screen.queryByRole("checkbox", { name: "Can manage the org" })).toBeNull();
  const term = screen.getByText("Can manage the org", { selector: "dt" });
  expect(term.nextElementSibling).toHaveTextContent("Off");
  expect(screen.queryByText(/Gives @ana the org tools/)).toBeNull();
});

test("on a read-only page Permission mode is its value as text, with no radios", () => {
  show({ yaml: { runtime: "docker", permission_mode: "bypass" }, readOnly: true });
  expect(screen.queryAllByRole("radio")).toEqual([]);
  expect(
    screen.getByText("Permission mode", { selector: "dt" }).nextElementSibling,
  ).toHaveTextContent("Bypass");
});
