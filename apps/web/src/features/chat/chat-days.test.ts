import type { ChatEntry } from "@open-factory/shared";
import { afterEach, expect, test } from "vitest";
import { dayBreaks, dayLabel } from "./chat-days";

type Message = Extract<ChatEntry, { kind: "message" }>;
const local = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo, d, h, mi);
const msg = (id: string, at: Date): Message => ({
  kind: "message",
  id,
  from: { kind: "agent", ref: "ada00000" },
  body: id,
  recipients: [{ ref: "0r000000" }],
  urgent: false,
  createdAt: at.toISOString(),
  state: "delivered",
});
const act = (id: string, at: Date): ChatEntry => ({
  kind: "action",
  id,
  turnId: "t1",
  verb: "agent_created",
  subjectKind: "agent",
  subject: "ops00000",
  subjectExists: true,
  effect: null,
  detail: null,
  handle: "ops",
  change: null,
  object: null,
  target: null,
  count: null,
  failed: false,
  reason: null,
  createdAt: at.toISOString(),
  placedAt: at.toISOString(),
  rank: 1,
});
const outcome = (key: string, at: Date) =>
  ({
    kind: "turn_outcome",
    key,
    endedAt: at.toISOString(),
    outcome: "no_reply",
    eventSeq: 1,
  }) as unknown as ChatEntry;

const today = local(2026, 11, 9, 0, 0).getTime();
const labels = (entries: ChatEntry[], day = today) =>
  [...dayBreaks(entries, day)].map(
    ([i, l]) => `${entries[i]?.kind === "message" ? (entries[i] as Message).id : i}:${l}`,
  );

const tz = process.env.TZ;
afterEach(() => {
  process.env.TZ = tz;
});

test("labels: Today, Yesterday, the day, the day with its year", () => {
  expect(dayLabel(local(2026, 11, 9, 23, 59).getTime(), today)).toBe("Today");
  expect(dayLabel(local(2026, 11, 8, 0, 1).getTime(), today)).toBe("Yesterday");
  expect(dayLabel(local(2026, 11, 2).getTime(), today)).toBe("2 Dec");
  expect(dayLabel(local(2025, 11, 2).getTime(), today)).toBe("2 Dec 2025");
});

test("an all-today thread has one Today at the top", () => {
  expect(labels([msg("a", local(2026, 11, 9, 9)), msg("b", local(2026, 11, 9, 10))])).toEqual([
    "a:Today",
  ]);
});

test("a divider at the top and wherever the day changes, never repeated within a day", () => {
  expect(
    labels([
      msg("a", local(2025, 11, 2, 9)),
      msg("b", local(2026, 11, 2, 9)),
      msg("c", local(2026, 11, 2, 18)),
      msg("d", local(2026, 11, 8, 23, 50)),
      msg("e", local(2026, 11, 9, 0, 5)),
    ]),
  ).toEqual(["a:2 Dec 2025", "b:2 Dec", "d:Yesterday", "e:Today"]);
});

test("rows that belong to a message take its day: no divider among a turn's action rows or above its outcome", () => {
  const entries = [
    msg("a", local(2026, 11, 8, 23, 58)),
    act("x1", local(2026, 11, 8, 23, 59)),
    act("x2", local(2026, 11, 9, 0, 1)),
    outcome("t1", local(2026, 11, 9, 0, 2)),
    msg("b", local(2026, 11, 9, 0, 3)),
  ];
  expect(labels(entries)).toEqual(["a:Yesterday", "b:Today"]);
});

test("a form request starts a speaker line, so it can carry a divider", () => {
  const form = { ...msg("f", local(2026, 11, 9, 8)), kind: "form_request" } as unknown as ChatEntry;
  expect([...dayBreaks([msg("a", local(2026, 11, 8, 8)), form], today)]).toEqual([
    [0, "Yesterday"],
    [1, "Today"],
  ]);
});

test("Load earlier on the same day moves the top label up, never repeats it", () => {
  const later = [msg("b", local(2026, 11, 8, 9)), msg("c", local(2026, 11, 8, 10))];
  expect(labels(later)).toEqual(["b:Yesterday"]);
  expect(labels([msg("a", local(2026, 11, 8, 8)), ...later])).toEqual(["a:Yesterday"]);
});

test("days are local, across a DST change where local midnight doesn't exist (Santiago, 6 Sep 2026)", () => {
  process.env.TZ = "America/Santiago";
  // The clocks go from 00:00 to 01:00 on 6 Sep 2026, so that day is 23 hours long and starts at 01:00.
  const sep7 = new Date(2026, 8, 7).getTime();
  expect(dayLabel(new Date(2026, 8, 6, 10).getTime(), sep7)).toBe("Yesterday");
  expect(dayLabel(new Date(2026, 8, 5, 23, 30).getTime(), sep7)).toBe("5 Sep");
  expect(dayLabel(new Date(2026, 8, 6, 1, 0).getTime(), new Date(2026, 8, 6).getTime())).toBe(
    "Today",
  );
});

test("the top always has a label, even when the loaded window starts mid-turn", () => {
  const entries = [
    act("x1", local(2026, 11, 8, 23, 59)),
    outcome("t1", local(2026, 11, 9, 0, 2)),
    msg("b", local(2026, 11, 9, 9)),
  ];
  expect([...dayBreaks(entries, today)]).toEqual([
    [0, "Yesterday"],
    [2, "Today"],
  ]);
  // Same day: the message under it gets no second label.
  expect([
    ...dayBreaks([act("x1", local(2026, 11, 9, 8)), msg("b", local(2026, 11, 9, 9))], today),
  ]).toEqual([[0, "Today"]]);
});
