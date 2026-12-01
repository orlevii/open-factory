import { expect, test } from "vitest";
import {
  CONFIG_FIELD_MSG,
  CONFIG_PAGE_COPY,
  CONFIG_PAGE_MSG,
  fileHasEdits,
  INVALID_SECRET_ENTRY,
  PROFILE_TAB_COPY,
  restartsWhenIdle,
  secretNotSet,
  terminatedLine,
} from "./messages";

test.each([
  ["field", CONFIG_FIELD_MSG],
  ["page", CONFIG_PAGE_MSG],
])("every configuration %s message is at most 40 characters", (_name, msgs) => {
  for (const [k, m] of Object.entries(msgs)) expect(m.length, k).toBeLessThanOrEqual(40);
});

test("the Configure page's lines (spec §13.0, §13.3)", () => {
  expect(restartsWhenIdle("ana")).toBe("Restarts @ana when idle.");
  expect(CONFIG_PAGE_MSG.appliesAtNextStart).toBe("Applies at next start.");
  expect(CONFIG_PAGE_MSG.restartingWhenIdle).toBe("Restarting when idle.");
  expect(CONFIG_PAGE_COPY.nextStart).toBe("Changes apply at next start");
  expect(CONFIG_PAGE_COPY.stale).toBe(
    "This configuration changed since you opened it. Reload to see the change.",
  );
  expect(terminatedLine("dev")).toBe("@dev was terminated. Its configuration is gone.");
});

test("the profile tab's copy (spec §12.5)", () => {
  expect(fileHasEdits("settings.json")).toBe(
    "settings.json has unsaved edits. Save or discard them first.",
  );
  expect(PROFILE_TAB_COPY.formHasEdits).toBe("Unsaved changes in Configuration.");
});

test("a missing secret names its env var only when it is plain upper case (spec §6)", () => {
  expect(secretNotSet("GH_TOKEN")).toBe("Secret for GH_TOKEN isn't set");
  for (const n of ["ghp_abc123", "Gh_Token", `A${"B".repeat(64)}`])
    expect(secretNotSet(n)).toBe(INVALID_SECRET_ENTRY);
});
