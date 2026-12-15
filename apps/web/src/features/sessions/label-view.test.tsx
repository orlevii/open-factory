import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { AgentName } from "@/features/agents/agent-tree";

const session = (nameRepeats: boolean) => ({
  displayName: "Factory CPO · pricing",
  handle: "of-cpo-pricing-k7x2m",
  kind: "session" as const,
  session: { name: "pricing", nameRepeats },
});

test("a repeated session name is followed by its id in muted text, and its screen-reader name has it too", () => {
  const { container } = render(<AgentName agent={session(true)} />);
  const id = container.querySelector(".text-muted-foreground");
  expect(id).toHaveTextContent(/^· k7x2m$/);
  expect(id).toHaveClass("shrink-0");
  expect(container.querySelector(".sr-only")).toHaveTextContent("Factory CPO · pricing · k7x2m");
});

test("a unique session name adds no id", () => {
  const { container } = render(<AgentName agent={session(false)} />);
  expect(container.querySelector(".text-muted-foreground")).toBeNull();
  expect(container.querySelector(".sr-only")).toHaveTextContent(/^Factory CPO · pricing$/);
});
