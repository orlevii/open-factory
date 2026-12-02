import { expect, test } from "vitest";
import { countHidden, remarkHide, total } from "./hidden";

test("a comment counts as a comment", () => {
  expect(countHidden("a<!-- x -->b")).toEqual({ comments: 1, html: 0, invisible: 0 });
});

test("other raw html counts as html", () => {
  const h = countHidden("<div>x</div>\n\n<img src=x onerror=alert(1)>");
  expect(h).toEqual({ comments: 0, html: 2, invisible: 0 });
  expect(total(h)).toBe(2);
});

test("bidi and zero-width characters in text are counted", () => {
  expect(countHidden("a‮b‍c").invisible).toBe(2);
});

test("invisible characters in inline code are counted", () => {
  expect(countHidden("`code​`").invisible).toBe(1);
});

test("invisible characters in link titles and image alts are counted", () => {
  expect(countHidden('[a](./b.md "t‮") ![al​t](./c.png)').invisible).toBe(2);
});

test("plain text hides nothing", () => {
  const h = countHidden("# Title\n\nSome **text** and `code`.\n");
  expect(h).toEqual({ comments: 0, html: 0, invisible: 0 });
  expect(total(h)).toBe(0);
});

test("the plugin removes html nodes from the tree and strips characters from text", () => {
  const tree = {
    type: "root",
    children: [
      { type: "html", value: "<script>x</script>" },
      {
        type: "paragraph",
        children: [
          { type: "text", value: "a\u200Bb" },
          { type: "html", value: "<!-- c -->" },
        ],
      },
    ],
  };
  const count = { comments: 0, html: 0, invisible: 0 };
  remarkHide(count)()(tree);
  expect(JSON.stringify(tree)).toBe(
    JSON.stringify({
      type: "root",
      children: [{ type: "paragraph", children: [{ type: "text", value: "ab" }] }],
    }),
  );
  expect(count).toEqual({ comments: 1, html: 1, invisible: 1 });
});

test("invisible characters in fenced code blocks, their lang and meta are counted and stripped", () => {
  expect(countHidden("```ts\nconst a = 1;\u202E\n```").invisible).toBe(1);
  expect(countHidden("```t\u200Bs m\u202Ee\u200Bta\nx\n```").invisible).toBe(3);
});

test("invisible characters in indented code blocks are counted", () => {
  expect(countHidden("    if (a\u202E) {}\n").invisible).toBe(1);
});

test("the plugin strips characters from code node value, lang and meta", () => {
  const tree = {
    type: "root",
    children: [{ type: "code", value: "a\u202Eb", lang: "t\u200Bs", meta: "m\u202Ex" }],
  };
  const count = { comments: 0, html: 0, invisible: 0 };
  remarkHide(count)()(tree);
  expect(tree.children[0]).toEqual({ type: "code", value: "ab", lang: "ts", meta: "mx" });
  expect(count.invisible).toBe(3);
});

test("a comment followed by more html counts as html, not a comment", () => {
  expect(countHidden("<!-- a --><div>x</div>")).toEqual({ comments: 0, html: 1, invisible: 0 });
  expect(countHidden("<!-- a --><div>x</div><!-- b -->")).toEqual({
    comments: 0,
    html: 1,
    invisible: 0,
  });
});

test("a block made only of comments counts as a comment", () => {
  expect(countHidden("<!-- a --> <!-- b -->")).toEqual({ comments: 1, html: 0, invisible: 0 });
  expect(countHidden("  <!-- a -->")).toEqual({ comments: 1, html: 0, invisible: 0 });
});
