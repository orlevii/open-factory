import { expect, test } from "vitest";
import {
  agentsPhrase,
  archivedLine,
  CONFIG_FIELD_MSG,
  CONFIG_PAGE_COPY,
  CONFIG_PAGE_MSG,
  fileHasEdits,
  restartsWhenIdle,
  TEMPLATE_TAB_COPY,
  templateUsageLine,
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
  expect(archivedLine("ana")).toBe("@ana is archived. Changes apply when it's restored.");
});

test("the template tab's copy and plurals (spec §12.5)", () => {
  expect(agentsPhrase(0)).toBe("No agents");
  expect(agentsPhrase(1)).toBe("1 agent");
  expect(agentsPhrase(3)).toBe("3 agents");
  expect(templateUsageLine(3, 0, true)).toBe(
    "Used by 3 agents. Saving restarts the ones whose configuration changes, when idle.",
  );
  expect(templateUsageLine(1, 0, true)).toBe(
    "Used by 1 agent. Saving restarts the ones whose configuration changes, when idle.",
  );
  expect(templateUsageLine(0, 0, true)).toBe("No agents use this template.");
  expect(templateUsageLine(3, 3, false)).toBe("3 agents can't start until this is fixed.");
  expect(templateUsageLine(1, 1, false)).toBe("1 agent can't start until this is fixed.");
  expect(fileHasEdits("settings.json")).toBe(
    "settings.json has unsaved edits. Save or discard them first.",
  );
  expect(TEMPLATE_TAB_COPY.formHasEdits).toBe("Unsaved changes in Configuration.");
});
