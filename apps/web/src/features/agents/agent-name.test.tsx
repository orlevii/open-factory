import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { AgentName } from "./agent-tree";

test("a session's head is trimmed and a doubled space before ' · ' collapses, so the ellipsis sits one space from it; the text reads whole", () => {
  const { container } = render(
    <AgentName agent={{ displayName: "Factory Chief  · pricing", kind: "session" }} />,
  );
  const [head, tail] = container.querySelectorAll("[aria-hidden=true]");
  expect(head?.textContent).toBe("Factory Chief");
  expect(tail?.textContent).toBe(" · pricing");
  expect(container.querySelector(".sr-only")?.textContent).toBe("Factory Chief  · pricing");
});

test("the usual single space still splits as head and ' · tail'", () => {
  const { container } = render(
    <AgentName agent={{ displayName: "Factory CPO · ab12", kind: "ephemeral" }} />,
  );
  const [head, tail] = container.querySelectorAll("[aria-hidden=true]");
  expect(head?.textContent).toBe("Factory CPO");
  expect(tail?.textContent).toBe(" · ab12");
});
