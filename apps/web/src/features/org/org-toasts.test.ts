import type { ActionSubjectKind, ActionVerb } from "@open-factory/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createOrgToasts, type OwnChief } from "@/features/org/org-toasts";
import { refFor } from "@/test/refs";

/** The handles the principals cache knows, by ref. */
const HANDLES: Record<string, string> = Object.fromEntries(
  ["hr", "cto", "dev", "a", "b", "c"].map((h) => [refFor(h), h]),
);
const notify = vi.fn();
const navigate = vi.fn();
const toasts = () => createOrgToasts({ notify, navigate, handleOf: (ref) => HANDLES[ref] });

beforeEach(() => {
  vi.useFakeTimers();
  notify.mockReset();
  navigate.mockReset();
});
afterEach(() => vi.useRealTimers());

test("a single frame toasts at 2,000 ms, not before, and Open goes to the agent's chat", () => {
  const t = toasts();
  t.onOrgAction({
    type: "org_action",
    action: "agent_created",
    subjectKind: "agent",
    by: refFor("hr"),
    subject: refFor("dev"),
  });
  vi.advanceTimersByTime(1999);
  expect(notify).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(notify).toHaveBeenCalledTimes(1);
  const n = notify.mock.calls[0]?.[0];
  expect(n.text).toBe("@hr created @dev");
  n.action.run();
  expect(navigate).toHaveBeenCalledWith(`/agents/${refFor("dev")}/chat`);
});

test("an actor and a subject the principals cache doesn't know yet read as words, not a handle", () => {
  const t = toasts();
  t.onOrgAction({
    type: "org_action",
    action: "agent_created",
    subjectKind: "agent",
    by: refFor("stranger"),
    subject: refFor("newcomer"),
  });
  vi.advanceTimersByTime(2000);
  expect(notify.mock.calls[0]?.[0].text).toBe("An agent created an agent");
});

test("three created frames from one actor in the window give one toast to the list", () => {
  const t = toasts();
  for (const subject of ["a", "b", "c"].map(refFor)) {
    t.onOrgAction({
      type: "org_action",
      action: "agent_created",
      subjectKind: "agent",
      by: refFor("hr"),
      subject,
    });
    vi.advanceTimersByTime(500);
  }
  // The window is fixed: frames later in it don't extend it.
  vi.advanceTimersByTime(500);
  expect(notify).toHaveBeenCalledTimes(1);
  const n = notify.mock.calls[0]?.[0];
  expect(n.text).toBe("@hr created 3 agents");
  n.action.run();
  expect(navigate).toHaveBeenCalledWith("/agents");
});

test("a profile toast opens the profile", () => {
  const t = toasts();
  t.onOrgAction({
    type: "org_action",
    action: "profile_created",
    subjectKind: "profile",
    by: refFor("hr"),
    subject: "x",
  });
  vi.advanceTimersByTime(2000);
  const n = notify.mock.calls[0]?.[0];
  expect(n.text).toBe("@hr created profile x");
  n.action.run();
  expect(navigate).toHaveBeenCalledWith("/profiles/x");
});

test("archive and unarchive read as themselves", () => {
  const t = toasts();
  t.onOrgAction({
    type: "org_action",
    action: "agent_archived",
    subjectKind: "agent",
    by: refFor("hr"),
    subject: refFor("dev"),
  });
  t.onOrgAction({
    type: "org_action",
    action: "agent_unarchived",
    subjectKind: "agent",
    by: refFor("hr"),
    subject: refFor("dev"),
  });
  vi.advanceTimersByTime(2000);
  expect(notify.mock.calls.map((c) => c[0].text)).toEqual([
    "@hr archived @dev",
    "@hr unarchived @dev",
  ]);
});

test("two actors give two toasts", () => {
  const t = toasts();
  t.onOrgAction({
    type: "org_action",
    action: "agent_created",
    subjectKind: "agent",
    by: refFor("hr"),
    subject: refFor("a"),
  });
  t.onOrgAction({
    type: "org_action",
    action: "agent_created",
    subjectKind: "agent",
    by: refFor("cto"),
    subject: refFor("b"),
  });
  vi.advanceTimersByTime(2000);
  expect(notify.mock.calls.map((c) => c[0].text)).toEqual(["@hr created @a", "@cto created @b"]);
});

test("a frame after the window opens a new one", () => {
  const t = toasts();
  t.onOrgAction({
    type: "org_action",
    action: "agent_created",
    subjectKind: "agent",
    by: refFor("hr"),
    subject: refFor("a"),
  });
  vi.advanceTimersByTime(2000);
  t.onOrgAction({
    type: "org_action",
    action: "agent_created",
    subjectKind: "agent",
    by: refFor("hr"),
    subject: refFor("b"),
  });
  vi.advanceTimersByTime(2000);
  expect(notify).toHaveBeenCalledTimes(2);
});

test("dispose before the window ends cancels the pending toast", () => {
  const t = toasts();
  t.onOrgAction({
    type: "org_action",
    action: "agent_created",
    subjectKind: "agent",
    by: refFor("hr"),
    subject: refFor("dev"),
  });
  t.dispose();
  vi.advanceTimersByTime(5000);
  expect(notify).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test("several profiles toast with the count and Open goes to the Profiles list", () => {
  const t = toasts();
  for (const subject of ["a", "b"])
    t.onOrgAction({
      type: "org_action",
      action: "profile_created",
      subjectKind: "profile",
      by: refFor("hr"),
      subject,
    });
  vi.advanceTimersByTime(2000);
  const n = notify.mock.calls[0]?.[0];
  expect(n.text).toBe("@hr created 2 profiles");
  n.action.run();
  expect(navigate).toHaveBeenCalledWith("/profiles");
});

// Spec §6.3: a Chief of Staff's toasts. Its owner's: one per turn, updated in place; another human's: the owner label.
const CHIEF = refFor("chief");
const OTHERS_CHIEF = refFor("or-chief");
const frame = (
  action: ActionVerb,
  subject: string,
  subjectKind: ActionSubjectKind = "agent",
  by = CHIEF,
) => ({ type: "org_action", action, subjectKind, by, subject }) as const;
const chiefToasts = (o: { turn?: () => string | null; chatOpen?: boolean } = {}) =>
  createOrgToasts({
    notify,
    navigate,
    handleOf: (ref) => HANDLES[ref],
    ownChief: (ref): OwnChief | undefined =>
      ref === CHIEF
        ? { displayName: "Chief of Staff", turnKey: o.turn?.() ?? "turn-1" }
        : undefined,
    ownerLabelOf: (ref) => (ref === OTHERS_CHIEF ? "Or's Chief of Staff" : undefined),
    chatOpen: (ref) => ref === CHIEF && o.chatOpen === true,
  });
const calls = () => notify.mock.calls.map((c) => c[0]);

test("six owner actions in one turn make one toast that reads 'Chief of Staff made 6 changes'", () => {
  const t = chiefToasts();
  t.onOrgAction(frame("agent_created", refFor("a")));
  vi.advanceTimersByTime(2000);
  expect(calls().at(-1).text).toBe("Chief of Staff created @a");
  for (const f of [
    frame("agent_created", refFor("b")),
    frame("profile_created", "dev", "profile"),
    frame("task_created", "T-12", "task"),
    frame("settings_changed", "factory", "settings"),
    frame("browser_on", refFor("dev")),
  ])
    t.onOrgAction(f);
  const last = calls().at(-1);
  expect(last.text).toBe("Chief of Staff made 6 changes");
  // Every update is the same toast: one id, counting up in place.
  expect(new Set(calls().map((n) => n.id)).size).toBe(1);
  expect(last.action.label).toBe("Open chat");
  last.action.run();
  expect(navigate).toHaveBeenCalledWith(`/agents/${CHIEF}/chat`);
});

test("frames inside the window make one first toast with the count", () => {
  const t = chiefToasts();
  for (const s of ["a", "b", "c"]) t.onOrgAction(frame("agent_created", refFor(s)));
  vi.advanceTimersByTime(1999);
  expect(notify).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(calls().map((n) => n.text)).toEqual(["Chief of Staff made 3 changes"]);
});

test("a second turn makes a new toast", () => {
  let turn = "turn-1";
  const t = chiefToasts({ turn: () => turn });
  t.onOrgAction(frame("agent_created", refFor("a")));
  vi.advanceTimersByTime(2000);
  turn = "turn-2";
  t.onOrgAction(frame("agent_created", refFor("b")));
  vi.advanceTimersByTime(2000);
  const [first, second] = calls();
  expect([first.text, second.text]).toEqual([
    "Chief of Staff created @a",
    "Chief of Staff created @b",
  ]);
  expect(first.id).not.toBe(second.id);
});

test("no toast while the Chief of Staff's chat is open", () => {
  const t = chiefToasts({ chatOpen: true });
  t.onOrgAction(frame("agent_created", refFor("a")));
  t.onOrgAction(frame("task_created", "T-12", "task"));
  vi.advanceTimersByTime(5000);
  expect(notify).not.toHaveBeenCalled();
});

test.each([
  [
    frame("agent_created", refFor("dev")),
    "Chief of Staff created @dev",
    `/agents/${refFor("dev")}/chat`,
  ],
  [
    frame("agent_restarted", refFor("dev")),
    "Chief of Staff restarted @dev",
    `/agents/${refFor("dev")}/chat`,
  ],
  [
    frame("profile_updated", "dev", "profile"),
    "Chief of Staff updated profile dev",
    "/profiles/dev",
  ],
  [frame("kit_deleted", "github", "kit"), "Chief of Staff deleted kit github", "/kits/github"],
  [
    frame("project_created", "site", "project"),
    "Chief of Staff added project site",
    "/settings/projects",
  ],
  [frame("task_status", "T-12", "task"), "Chief of Staff moved T-12", "/tasks/T-12"],
  [
    frame("schedule_created", "S-3", "schedule"),
    "Chief of Staff scheduled a message",
    "/schedules",
  ],
  [
    frame("settings_changed", "factory", "settings"),
    "Chief of Staff changed factory settings",
    "/settings/factory",
  ],
] as const)("one owner change toasts as itself and Open goes to its subject: %#", (f, text, to) => {
  const t = chiefToasts();
  t.onOrgAction(f);
  vi.advanceTimersByTime(2000);
  const n = calls()[0];
  expect(n.text).toBe(text);
  expect(n.action.label).toBe("Open");
  n.action.run();
  expect(navigate).toHaveBeenCalledWith(to);
});

test("another human's toast reads 'Or's Chief of Staff created @x' and opens @x", () => {
  const t = chiefToasts();
  t.onOrgAction(frame("agent_created", refFor("dev"), "agent", OTHERS_CHIEF));
  vi.advanceTimersByTime(2000);
  const n = calls()[0];
  expect(n.text).toBe("Or's Chief of Staff created @dev");
  n.action.run();
  expect(navigate).toHaveBeenCalledWith(`/agents/${refFor("dev")}/chat`);
  expect(navigate).not.toHaveBeenCalledWith(`/agents/${OTHERS_CHIEF}/chat`);
});
