import { expect, test } from "vitest";
import { workspaceOwner } from "./workspace-owner.ts";

test("the workspace owner of a session is its reports_to; any other agent owns its own", () => {
  expect(workspaceOwner({ id: "b1", kind: "session", reportsTo: "p1" })).toBe("p1");
  expect(workspaceOwner({ id: "p1", kind: "persistent", reportsTo: "h1" })).toBe("p1");
  expect(workspaceOwner({ id: "e1", kind: "ephemeral", reportsTo: "p1" })).toBe("e1");
});
