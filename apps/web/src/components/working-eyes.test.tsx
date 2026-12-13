import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { WorkingEyes } from "./working-eyes";

test("the eyes are hidden from assistive tech", () => {
  const { container } = render(
    <p>
      Ada is working <WorkingEyes />
    </p>,
  );
  const eyes = container.querySelector("[data-working-eyes]");
  expect(eyes).toHaveAttribute("aria-hidden", "true");
  expect(eyes).toBeEmptyDOMElement();
  expect(container.querySelector("p")).toHaveTextContent(/^Ada is working$/);
});

test("the size variant is exposed as data-size", () => {
  const badge = render(<WorkingEyes size="badge" />).container.firstElementChild;
  expect(badge).toHaveAttribute("data-size", "badge");
  const md = render(<WorkingEyes />).container.firstElementChild;
  expect(md).toHaveAttribute("data-working-eyes");
  expect(md).not.toHaveAttribute("data-size", "badge");
  expect(md).toHaveClass("bwn-eyes");
});

test("data-* props pass through and the class merges", () => {
  const el = render(<WorkingEyes data-status-mark="working" className="ml-1" />).container
    .firstElementChild;
  expect(el).toHaveAttribute("data-status-mark", "working");
  expect(el).toHaveClass("bwn-eyes", "ml-1");
});
