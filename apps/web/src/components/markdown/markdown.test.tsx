import type { LinkOptions } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { resolveRelative } from "@/features/files/paths";
import { mintLinks } from "@/test/fake-links";
import { mockApi } from "@/test/mock-api";
import { renderInRouter } from "@/test/render-in-router";
import { total } from "./hidden";
import { Markdown, type MarkdownLinks } from "./markdown";

// Counts ReactMarkdown calls while still rendering for real, so the other tests keep their output.
const markdownCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("react-markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-markdown")>();
  const Counting: typeof actual.default = (props) => {
    markdownCalls.n++;
    return actual.default(props);
  };
  return { ...actual, default: Counting };
});

// "bad" sources fail with a multi-line parser-style error; "slow" sources never resolve.
vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (_id: string, source: string) => {
      if (source.includes("bad"))
        throw new Error(`Parse error on line 1:\n${"-".repeat(300)}\nExpecting 'NODE'`);
      if (source.includes("slow")) return new Promise(() => {});
      return { svg: '<svg data-testid="mermaid-svg"></svg>' };
    }),
  },
}));

test("renders GFM tables and task lists", () => {
  render(<Markdown source={"| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo"} />);
  expect(screen.getByRole("table")).toBeInTheDocument();
  const boxes = screen.getAllByRole("checkbox");
  expect(boxes).toHaveLength(2);
  expect(boxes[0]).toBeChecked();
});

describe("line breaks (T-10)", () => {
  /** The rendered block structure: each top-level element's tag. */
  const tags = (el: Element) => [...el.children].map((c) => c.tagName.toLowerCase());
  const body = (source: string) => {
    const { container } = render(<Markdown source={source} />);
    return container.firstElementChild as Element;
  };

  test("a single newline inside a paragraph is a line break", () => {
    const b = body("line one\nline two\nline three");
    expect(tags(b)).toEqual(["p"]);
    const p = b.querySelector("p") as Element;
    expect(p.querySelectorAll("br")).toHaveLength(2);
    expect(p).toHaveTextContent("line one line two line three");
  });

  test("a hard break (two spaces or a backslash) is still exactly one break", () => {
    for (const source of ["a  \nb", "a\\\nb"])
      expect(body(source).querySelectorAll("br"), JSON.stringify(source)).toHaveLength(1);
  });

  test("a blank line still makes two paragraphs, with no break", () => {
    const b = body("one\n\ntwo");
    expect(tags(b)).toEqual(["p", "p"]);
    expect(b.querySelector("br")).toBeNull();
  });

  test("a list is unchanged: its items have no breaks", () => {
    const b = body("- one\n- two\n- three");
    expect(tags(b)).toEqual(["ul"]);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(b.querySelector("br")).toBeNull();
  });

  test("text, then ---, then more is a paragraph, a separator and a paragraph, never a heading", () => {
    const b = body("some text\n---\nmore");
    expect(tags(b)).toEqual(["p", "hr", "p"]);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });

  test("an === underline is plain text, never a heading", () => {
    const b = body("Title\n===");
    expect(tags(b)).toEqual(["p"]);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(b.querySelector("p")).toHaveTextContent("Title ===");
  });

  test("# headings still work", () => {
    body("# Heading\nbody");
    expect(screen.getByRole("heading", { level: 1, name: "Heading" })).toBeInTheDocument();
  });

  test("a fenced code block keeps its newlines in the <pre>, with no <br>", () => {
    const b = body("```\na\nb\n```");
    const pre = b.querySelector("pre") as Element;
    expect(pre.textContent).toBe("a\nb");
    expect(pre.querySelector("br")).toBeNull();
  });

  test("a table is unchanged", () => {
    const b = body("| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(b.querySelector("br")).toBeNull();
  });

  test("a line break inside a blockquote is a break", () => {
    const b = body("> quoted one\n> quoted two");
    expect(tags(b)).toEqual(["blockquote"]);
    expect(b.querySelectorAll("blockquote br")).toHaveLength(1);
  });

  test("with mentions off (tool output) a single newline is a break too", () => {
    const { container } = render(<Markdown source={"a\nb\n---\nc"} mentions={false} />);
    const b = container.firstElementChild as Element;
    expect(tags(b)).toEqual(["p", "hr", "p"]);
    expect(b.querySelectorAll("br")).toHaveLength(1);
  });
});

test("does not render raw HTML or scripts", () => {
  const { container } = render(<Markdown source={'<script>alert(1)</script><b id="x">bold</b>'} />);
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector("#x")).toBeNull();
});

test("external links open safely", () => {
  render(<Markdown source={"[x](https://example.com)"} />);
  const a = screen.getByRole("link", { name: "x" });
  expect(a).toHaveAttribute("target", "_blank");
  expect(a).toHaveAttribute("rel", "noopener noreferrer");
  expect(a).toHaveAccessibleDescription("Opens in a new tab");
});

test("internal links have no new-tab note", () => {
  render(<Markdown source={"[y](/inbox)"} />);
  const a = screen.getByRole("link", { name: "y" });
  expect(a).not.toHaveAttribute("target");
  expect(a).not.toHaveAccessibleDescription();
});

test("a link to this server opens in the app: its path, no new tab", async () => {
  renderInRouter(<Markdown source={`[z](${location.origin}/tasks/T-1?x=1#c)`} />);
  const a = await screen.findByRole("link", { name: "z" });
  expect(a).toHaveAttribute("href", "/tasks/T-1?x=1#c");
  expect(a).not.toHaveAttribute("target");
  expect(a).not.toHaveAccessibleDescription();
});

test("a link to this server's api keeps opening in a new tab", () => {
  render(<Markdown source={`[raw](${location.origin}/api/files/a)`} />);
  expect(screen.getByRole("link", { name: "raw" })).toHaveAttribute("target", "_blank");
});

test("unlabeled fenced blocks render inside <pre>, inline code does not", () => {
  const { container } = render(<Markdown source={"Use `x` here.\n\n```\nplain block\n```"} />);
  const pre = container.querySelector("pre");
  expect(pre).toBeInTheDocument();
  expect(pre).toHaveTextContent("plain block");
  const inline = screen.getByText("x");
  expect(inline.tagName).toBe("CODE");
  expect(inline.closest("pre")).toBeNull();
});

test("highlights code blocks once shiki loads", async () => {
  const { container } = render(<Markdown source={"```ts\nconst a = 1;\n```"} />);
  expect(container.querySelector("pre")).toBeInTheDocument();
  // Real Shiki (JavaScript regex engine) with both themes as CSS variables.
  await waitFor(() =>
    expect(container.querySelector("pre.shiki.github-light.github-dark")).toBeInTheDocument(),
  );
  expect(container.querySelector("pre.shiki")).toHaveTextContent("const a = 1;");
});

test("renders mermaid blocks with strict security", async () => {
  render(<Markdown source={"```mermaid\ngraph TD; A-->B\n```"} />);
  await waitFor(() => expect(screen.getByTestId("mermaid-svg")).toBeInTheDocument());
  const mermaid = (await import("mermaid")).default;
  expect(mermaid.initialize).toHaveBeenCalledWith(
    expect.objectContaining({ securityLevel: "strict" }),
  );
});

test("a link that would not go anywhere safe is plain text: no <a>, so no click navigates the app away", () => {
  render(
    <Markdown
      untrusted
      source={
        "[js](javascript:alert(1)) [data](data:text/html,x) [vb](vbscript:x) [proto](//evil.example/x) [ok](https://example.com) [mail](mailto:a@b.co) [in](/inbox) [frag](#top)"
      }
    />,
  );
  for (const name of ["js", "data", "vb", "proto"]) {
    const el = screen.getByText(name);
    expect(el.closest("a")).toBeNull();
    expect(el.tagName).toBe("SPAN");
  }
  expect(screen.getByRole("link", { name: "ok" })).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.getByRole("link", { name: "mail" })).toHaveAttribute("href", "mailto:a@b.co");
  expect(screen.getByRole("link", { name: "in" })).toHaveAttribute("href", "/inbox");
  expect(screen.getByRole("link", { name: "frag" })).toHaveAttribute("href", "#top");
});

test("javascript: links are not rendered as executable hrefs", () => {
  render(<Markdown source={"[x](javascript:alert(1))"} />);
  const a = screen.getByText("x").closest("a");
  expect(a?.getAttribute("href") ?? "").not.toMatch(/^\s*javascript:/i);
});

test("an invalid mermaid diagram shows a short error note and the source", async () => {
  const { container } = render(<Markdown source={"```mermaid\nbad graph\n```"} />);
  expect(await screen.findByText("Couldn't render this diagram.")).toBeInTheDocument();
  // Only the parser's first line, capped, follows the note.
  const detail = screen.getByText(/^Parse error on line 1:/);
  expect(detail).toHaveTextContent(/^Parse error on line 1:$/);
  expect(detail.textContent?.length).toBeLessThanOrEqual(120);
  expect(container.querySelector("pre")).toHaveTextContent("bad graph");
});

test("mermaid state follows the source: valid -> invalid -> valid", async () => {
  const doc = (s: string) => `\`\`\`mermaid\n${s}\n\`\`\``;
  const { rerender } = render(<Markdown source={doc("graph TD; A-->B")} />);
  await screen.findByTestId("mermaid-svg");
  rerender(<Markdown source={doc("bad graph")} />);
  await screen.findByText("Couldn't render this diagram.");
  expect(screen.queryByTestId("mermaid-svg")).toBeNull();
  rerender(<Markdown source={doc("graph TD; B-->C")} />);
  await screen.findByTestId("mermaid-svg");
  expect(screen.queryByText("Couldn't render this diagram.")).toBeNull();
});

test("a stale mermaid diagram is dropped while the new source renders", async () => {
  const doc = (s: string) => `\`\`\`mermaid\n${s}\n\`\`\``;
  const { rerender, container } = render(<Markdown source={doc("graph TD; A-->B")} />);
  await screen.findByTestId("mermaid-svg");
  rerender(<Markdown source={doc("graph TD; slow")} />);
  await waitFor(() => expect(screen.queryByTestId("mermaid-svg")).toBeNull());
  expect(container.querySelector("pre")).toHaveTextContent("graph TD; slow");
});

test("a code block switching to an unknown language drops the old highlight", async () => {
  const { rerender, container } = render(<Markdown source={"```ts\nconst a = 1;\n```"} />);
  await waitFor(() => expect(container.querySelector("pre.shiki")).toBeInTheDocument());
  rerender(<Markdown source={"```nope\nother code\n```"} />);
  await waitFor(() => expect(container.querySelector("pre.shiki")).toBeNull());
  expect(container.querySelector("pre")).toHaveTextContent("other code");
});

test("re-rendering the parent with the same source does not parse again", () => {
  const { rerender } = render(<Markdown source="**same**" variant="detail" />);
  const after = markdownCalls.n;
  rerender(<Markdown source="**same**" variant="detail" />);
  expect(markdownCalls.n).toBe(after);
  // A variant change only changes the wrapper's class: the parsed body is kept.
  rerender(<Markdown source="**same**" />);
  expect(markdownCalls.n).toBe(after);
  rerender(<Markdown source="**other**" />);
  expect(markdownCalls.n).toBe(after + 1);
});

test("block elements take their own direction (dir=auto), so a right-to-left paragraph reads right", () => {
  const { container } = render(
    <Markdown source={"# כותרת\n\nשלום עולם\n\n- item\n- [x] done\n\n> quote"} />,
  );
  for (const sel of ["h1", "p", "li", "blockquote"])
    expect(container.querySelector(sel)).toHaveAttribute("dir", "auto");
  expect(container.querySelector("li.task-list-item")).not.toBeNull();
});

describe("images never load (U3 §9.3)", () => {
  test.each(["default", "detail", "work"] as const)(
    "%s: an image is a link Image: alt, and no <img>",
    (variant) => {
      const { container } = render(
        <Markdown
          source={"See ![the chart](https://evil.example/x.png) here."}
          variant={variant}
        />,
      );
      expect(container.querySelector("img")).toBeNull();
      const a = screen.getByRole("link", { name: "Image: the chart" });
      expect(a).toHaveAttribute("href", "https://evil.example/x.png");
      expect(a).toHaveAttribute("target", "_blank");
      expect(a).toHaveAttribute("rel", "noopener noreferrer");
    },
  );

  test("untrusted markdown too", () => {
    const { container } = render(
      <Markdown source={"![a](https://evil.example/x.png)"} untrusted />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: "Image: a" })).toBeInTheDocument();
  });

  test("an alt over 80 characters is cut to 80 with an ellipsis; the full alt is its title", () => {
    const alt = "x".repeat(120);
    render(<Markdown source={`![${alt}](https://evil.example/x.png)`} />);
    const a = screen.getByRole("link", { name: /^Image: x+…$/ });
    const shown = (a.textContent ?? "").replace(/^Image: /, "");
    expect(shown).toHaveLength(80);
    expect(a).toHaveAttribute("title", alt);
  });

  test("no alt: the host", () => {
    render(<Markdown source={"![](https://cdn.evil.example/a/b.png?x=1)"} />);
    expect(screen.getByRole("link", { name: "Image: cdn.evil.example" })).toBeInTheDocument();
  });

  test("a reference-style image is a link too", () => {
    const { container } = render(
      <Markdown source={"![logo][l]\n\n[l]: https://evil.example/l.png"} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: "Image: logo" })).toBeInTheDocument();
  });

  test("an image inside a link stays inside one link", () => {
    const { container } = render(
      <Markdown source={"[![badge](https://evil.example/b.svg)](https://example.com)"} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("a a")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Image: badge" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
  });

  test("a javascript: image source is not a link", () => {
    const { container } = render(<Markdown source={"![x](javascript:alert(1))"} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.getByText("Image: x")).toBeInTheDocument();
  });
});

describe("untrusted markdown", () => {
  test("a mermaid fence renders as plain code, never a diagram", async () => {
    const mermaid = (await import("mermaid")).default;
    vi.mocked(mermaid.render).mockClear();
    const { container } = render(
      <Markdown source={"```mermaid\ngraph TD; A-->B\n```"} variant="work" untrusted />,
    );
    const code = container.querySelector("pre > code");
    expect(code).toHaveTextContent("graph TD; A-->B");
    expect(container.querySelector(".md-diagram")).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("mermaid-svg")).not.toBeInTheDocument();
    expect(mermaid.render).not.toHaveBeenCalled();
  });

  test("trusted markdown still renders mermaid", async () => {
    render(<Markdown source={"```mermaid\ngraph TD; A-->B\n```"} variant="work" />);
    await waitFor(() => expect(screen.getByTestId("mermaid-svg")).toBeInTheDocument());
  });

  test("other fences still highlight", async () => {
    const { container } = render(<Markdown source={"```ts\nconst a = 1;\n```"} untrusted />);
    await waitFor(() => expect(container.querySelector("pre.shiki")).toBeInTheDocument());
  });
});

test("an upper-case HTTP:// link (or image) still opens safely in a new tab", () => {
  render(<Markdown source={"[x](HTTP://example.com) ![pic](HTTPS://evil.example/p.png)"} />);
  for (const name of ["x", "Image: pic"]) {
    const a = screen.getByRole("link", { name });
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
  }
});

test("data: and protocol-relative image sources are plain text, never links or images", () => {
  const { container } = render(
    <Markdown source={"![d](data:image/png;base64,AAAA) ![p](//evil.example/p.png)"} />,
  );
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("a")).toBeNull();
  expect(container).toHaveTextContent("Image: d Image: p");
});

test("the bidi overrides keep hast props: GFM footnotes keep their sr-only label and item ids", () => {
  const { container } = render(<Markdown source={"A claim.[^1]\n\n[^1]: The source."} />);
  expect(container.querySelector("h2#footnote-label")).not.toBeNull();
  const item = container.querySelector("li#user-content-fn-1");
  expect(item).not.toBeNull();
  expect(item).toHaveAttribute("dir", "auto");
});

test("the prose's last child is the content, so typography's last-child margin reset reaches it", () => {
  const { container } = render(<Markdown source={"One.\n\nTwo, see [x](https://example.com)."} />);
  const prose = container.querySelector(".prose-bwn") as HTMLElement;
  expect(prose.lastElementChild?.tagName).toBe("P");
  expect(prose.lastElementChild).toHaveTextContent("Two");
  // The link's shared description still exists, outside the prose.
  expect(screen.getByRole("link")).toHaveAccessibleDescription("Opens in a new tab");
});

describe("root-relative links and images (skill files)", () => {
  const FROM = "references/a.md";
  const links: MarkdownLinks = {
    link: (href) => {
      const r = resolveRelative(FROM, href);
      return r
        ? ({
            to: "/tasks/$key",
            params: { key: r.path.replace(/\//g, "_") },
          } as unknown as LinkOptions)
        : null;
    },
    image: (src) => {
      const r = resolveRelative(FROM, src);
      return r ? `/api/raw?path=${encodeURIComponent(r.path)}` : null;
    },
  };
  const view = (source: string) =>
    renderInRouter(<Markdown source={source} links={links} untrusted />);

  test("a relative link goes through links.link to an in-app href", async () => {
    view("[b](./b.md)");
    const a = await screen.findByRole("link", { name: "b" });
    expect(a).toHaveAttribute("href", "/tasks/references_b.md");
  });

  test.each(["[x](../../../etc/passwd)", "[x](%2e%2e/%2e%2e/x)", "[x](/etc/passwd)"])(
    "%s escapes the root: text, no link",
    async (source) => {
      const { container } = view(source);
      await waitFor(() => expect(container.textContent).toContain("x"));
      expect(screen.queryByRole("link")).toBeNull();
      expect(container.querySelector("a")).toBeNull();
      expect(container.querySelector("[data-inert-link]")).toHaveTextContent("x");
    },
  );

  test("http(s), mailto and #anchor links behave as before", async () => {
    view("[h](https://ok.example/p) [m](mailto:a@b.example) [f](#sec)");
    expect(await screen.findByRole("link", { name: "h" })).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "m" })).toHaveAttribute("href", "mailto:a@b.example");
    expect(screen.getByRole("link", { name: "f" })).toHaveAttribute("href", "#sec");
  });

  test("a javascript: link has no anchor with that href", async () => {
    const { container } = view("[x](javascript:alert(1))");
    await waitFor(() => expect(container.textContent).toContain("x"));
    for (const a of container.querySelectorAll("a"))
      expect(a.getAttribute("href") ?? "").not.toMatch(/javascript/i);
    expect(container.querySelector("a")).toBeNull();
  });

  test("a relative image loads from the resolved path by a signed link, alt shown with controls visible", async () => {
    mockApi({ "POST /api/links": mintLinks() });
    const { container } = view("![d\u202Ee](./d.png)");
    await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toMatch(
      /^\/api\/raw\?path=references%2Fd\.png&uid=u1&sid=s1&exp=\d+&sig=sig\d+$/,
    );
    expect(img).toHaveAttribute("alt", "d\u27E8U+202E\u27E9e");
    expect(img).toHaveAttribute("loading", "lazy");
  });

  test("a relative image that escapes the root is not loaded", async () => {
    const { container } = view("![d](../../d.png)");
    await waitFor(() => expect(container.textContent).toContain("Image: d"));
    expect(container.querySelector("img")).toBeNull();
  });

  test.each(["![e](//evil/e.png)", "![e](http://evil/e.png)", "![e](data:image/png;base64,AAAA)"])(
    "%s stays a link or text, never an img",
    async (source) => {
      const { container } = view(source);
      await waitFor(() => expect(container.textContent).toContain("Image: e"));
      expect(container.querySelector("img")).toBeNull();
    },
  );

  test("an absolute http image is a link Image: e", async () => {
    view("![e](https://evil/e.png)");
    expect(await screen.findByRole("link", { name: "Image: e" })).toHaveAttribute(
      "href",
      "https://evil/e.png",
    );
  });

  test("raw script and onerror html render no script or img", async () => {
    const { container } = view(
      "hello\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>",
    );
    await waitFor(() => expect(container.textContent).toContain("hello"));
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
  });

  test("a mermaid fence is code, not a diagram", async () => {
    const { container } = view("```mermaid\ngraph TD; A-->B\n```");
    await waitFor(() => expect(container.querySelector("pre code, pre")).not.toBeNull());
    expect(container.querySelector("pre")).toHaveTextContent("graph TD; A-->B");
    expect(screen.queryByTestId("mermaid-svg")).toBeNull();
  });

  test("hidden: html and invisible characters are dropped and counted", async () => {
    const hidden = { comments: 0, html: 0, invisible: 0 };
    const { container } = renderInRouter(
      <Markdown
        source={"a\u202Eb <!-- c -->\n\n<div>d</div>\n\n```ts\nlet x\u202E;\n```"}
        links={links}
        hidden={hidden}
        untrusted
      />,
    );
    await waitFor(() => expect(container.textContent).toContain("ab"));
    expect(container.textContent).not.toContain("\u202E");
    expect(container.textContent).toContain("let x;");
    expect(hidden).toEqual({ comments: 1, html: 1, invisible: 2 });
    expect(total(hidden)).toBe(4);
  });

  test("without links, a relative image stays text and a relative link stays a plain anchor (chat, tasks, inbox)", () => {
    const { container } = render(<Markdown source={"![d](./d.png) [b](./b.md)"} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("Image: d");
    const a = screen.getByRole("link", { name: "b" });
    expect(a).toHaveAttribute("href", "./b.md");
  });
});
