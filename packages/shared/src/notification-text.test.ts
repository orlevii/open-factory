import { describe, expect, test } from "vitest";
import { mentionRefs, NOTIFICATION_TEXT_MAX, notificationText } from "./notification-text.ts";

const handles = new Map([
  ["a1b2c3d4", "dev"],
  ["e5f6g7h8", "maya"],
]);

describe("notificationText: markdown", () => {
  test.each([
    ["**bold** and _it_ and `code`", "bold and it and code"],
    ["[the PR](https://x/y) is up", "the PR is up"],
    ["# Title\n- one\n- two", "Title: one, two"],
    ["1. first\n2. second", "first, second"],
    ["> quoted\nreply", "quoted reply"],
    ["~~old~~ new", "old new"],
    ["see <https://example.com/a>", "see https://example.com/a"],
    ["snake_case_name stays", "snake_case_name stays"],
    ["  lots   of\n\n space  ", "lots of space"],
    ["above\n\n* * *\n\nbelow", "above below"],
    ["- [ ] todo\n- [x] done", "todo, done"],
    ["| a | b |\n|---|:--:|\n| 1 | 2 |", "| a | b | | 1 | 2 |"],
  ])("%j reads %j", (md, out) => expect(notificationText(md)).toBe(out));
});

describe("notificationText: headings and lists read as a sentence", () => {
  test.each([
    ["## Status\nI rewrote the dismiss logic", "Status: I rewrote the dismiss logic"],
    ["# Done!\nShip it", "Done! Ship it"],
    ["### Next steps:\nreview", "Next steps: review"],
    ["# Why?\nBecause", "Why? Because"],
    ["# Only a title", "Only a title"],
    ["## Status ##\nok", "Status: ok"],
    [
      "QA found two issues on Android:\n1. title cut\n2. no badge",
      "QA found two issues on Android: title cut, no badge",
    ],
    ["- Fixed it.\n- Shipped\n- Tested!\n- Done", "Fixed it. Shipped, Tested! Done"],
    ["- one\n- two\n\nThanks", "one, two Thanks"],
    ["* a\n  * nested\n* b", "a, nested, b"],
  ])("%j reads %j", (md, out) => expect(notificationText(md)).toBe(out));
});

describe("notificationText: code", () => {
  test("a fenced block becomes one [code] marker", () => {
    expect(notificationText("Fixed it:\n```ts\nconst a = 1;\nconst b = 2;\n```\nShip?")).toBe(
      "Fixed it: [code] Ship?",
    );
  });

  test("a tilde fence too, and a fence never closed (a cut body) runs to the end", () => {
    expect(notificationText("Log:\n~~~\nerror\n~~~")).toBe("Log: [code]");
    expect(notificationText("Here:\n```\nconst a = 1;\nconst b")).toBe("Here: [code]");
  });

  test("only code is no text: the caller falls back to its count", () => {
    expect(notificationText("```\nconst a = 1;\n```")).toBe("");
    expect(notificationText("```\nx\n```\n\n```\ny\n```")).toBe("");
  });

  test("code blocks in a row are one [code]", () => {
    expect(notificationText("Before\n```\nx\n```\n\n```\ny\n```\n~~~\nz\n~~~\nAfter")).toBe(
      "Before [code] After",
    );
    expect(notificationText("a\n```\nx\n```\nb\n```\ny\n```")).toBe("a [code] b [code]");
  });

  test("text that merely says [code] stays", () => {
    expect(notificationText("[code]")).toBe("[code]");
  });
});

describe("notificationText: mentions", () => {
  test("a mention reads @handle, from the lookup first, then its own label", () => {
    expect(notificationText("<@a1b2c3d4> and <@zzzzzzzz|ana>, look", { handles })).toBe(
      "@dev and @ana, look",
    );
    expect(notificationText("thanks <@e5f6g7h8|old-name>", { handles })).toBe("thanks @maya");
  });

  test("a mention nobody holds reads @unknown", () => {
    expect(notificationText("ask <@zzzzzzzz>")).toBe("ask @unknown");
  });

  test("a mention cut off at the end of a prefix is dropped", () => {
    expect(notificationText("ping <@a1b2c", { handles })).toBe("ping");
  });

  test("a leading mention of the person notified is dropped, with its punctuation; elsewhere it stays", () => {
    const drop = "a1b2c3d4";
    expect(notificationText("<@a1b2c3d4> can you look?", { handles, drop })).toBe("can you look?");
    expect(notificationText("  <@a1b2c3d4|dev>, ping", { handles, drop })).toBe("ping");
    expect(notificationText("<@e5f6g7h8> and <@a1b2c3d4>", { handles, drop })).toBe(
      "@maya and @dev",
    );
    expect(notificationText("<@a1b2c3d4>", { handles, drop })).toBe("");
  });

  test("mentionRefs lists each ref once, lowercased", () => {
    expect(mentionRefs(["<@a1b2c3d4> <@A1B2C3D4|dev>", "<@e5f6g7h8>", "no mention"])).toEqual([
      "a1b2c3d4",
      "e5f6g7h8",
    ]);
  });
});

describe("notificationText: length", () => {
  test("text at the cap is whole; past it, cut with an ellipsis inside the cap", () => {
    const whole = "a".repeat(NOTIFICATION_TEXT_MAX);
    expect(notificationText(whole)).toBe(whole);
    const out = notificationText("a".repeat(NOTIFICATION_TEXT_MAX + 1));
    expect(Array.from(out)).toHaveLength(NOTIFICATION_TEXT_MAX);
    expect(out.endsWith("…")).toBe(true);
  });

  test("the cut drops the trailing space before the ellipsis", () => {
    expect(notificationText("word word word", { max: 6 })).toBe("word…");
  });

  test("the cut backs up to the last space when one is within 15 characters", () => {
    expect(notificationText("alpha beta gamma delta", { max: 15 })).toBe("alpha beta…");
    const long = `go ${"x".repeat(40)}`;
    expect(notificationText(long, { max: 30 })).toBe(`go ${"x".repeat(26)}…`);
  });

  test("an emoji is never split mid-surrogate, and a joined emoji stays whole", () => {
    const family = "👨‍👩‍👧";
    const out = notificationText(`${"😀".repeat(10)}${family.repeat(5)}`, { max: 12 });
    expect(out).toBe(`${"😀".repeat(10)}${family}…`);
    expect(out.isWellFormed()).toBe(true);
  });

  test("a cut never lands inside the [code] marker", () => {
    const out = notificationText(`${"a".repeat(8)}\n\`\`\`\nx\n\`\`\`\nmore text`, { max: 12 });
    expect(out).toBe("aaaaaaaa…");
  });

  test("a grapheme of many combining marks keeps only its first code points", () => {
    const zalgo = `a${"\u0301".repeat(500)}`;
    const out = notificationText(`${zalgo} tail`);
    expect(out).toBe(`a${"\u0301".repeat(15)} tail`);
  });

  test("the whole text is capped in UTF-16 units too, so the push payload stays small", () => {
    const heavy = `a${"\u0301".repeat(9)}`; // one grapheme, 10 units
    const out = notificationText(heavy.repeat(100));
    expect(out.length).toBeLessThanOrEqual(480);
    expect(out).toBe(`${heavy.repeat(47)}…`);
    expect(out.isWellFormed()).toBe(true);
  });

  test("RTL text passes through, cut by characters like any other", () => {
    expect(notificationText("**שלום** לכולם")).toBe("שלום לכולם");
    expect(notificationText("مرحبا بالعالم", { max: 6 })).toBe("مرحبا…");
  });
});
