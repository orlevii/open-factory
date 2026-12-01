import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { McpName } from "./mcp-name";

const parts = (container: HTMLElement) => {
  const server = container.querySelector("[data-mcp-server]") as HTMLElement;
  const tool = container.querySelector("[data-mcp-tool]") as HTMLElement;
  return { server, tool };
};

test("server · tool reads in full", () => {
  const { container } = render(<McpName server="claude_ai_Google_Drive" tool="search_files" />);
  expect(container).toHaveTextContent(/^claude_ai_Google_Drive · search_files$/);
});

test("the server splits into a head and its last 6 characters, never narrower than 4 of the head plus the tail", () => {
  const { container } = render(
    <McpName server="github-cloud-connector" tool="create_pull_request" />,
  );
  const { server } = parts(container);
  expect(server).toHaveTextContent(/^github-cloud-connector$/);
  const [head, tail] = [...server.children] as HTMLElement[];
  expect(head?.textContent).toBe("github-cloud-con");
  expect(tail?.textContent).toBe("nector");
});

test("' · ' sits between the server and the tool", () => {
  const { container } = render(
    <McpName server="github-cloud-connector" tool="create_pull_request" />,
  );
  const { server, tool } = parts(container);
  const sep = container.querySelector("[data-mcp-sep]") as HTMLElement;
  expect(sep.textContent).toBe(" · ");
  expect(sep.previousElementSibling).toBe(server);
  expect(sep.nextElementSibling).toBe(tool);
  expect(tool.textContent).toBe("create_pull_request");
});

test("the tool cuts from its start: a right-to-left box around left-to-right text", () => {
  const { container } = render(<McpName server="github" tool="create_pull_request_review" />);
  const { tool } = parts(container);
  expect(tool).toHaveAttribute("dir", "rtl");
  // The text itself stays left-to-right inside the right-to-left box.
  expect(tool.firstElementChild).toHaveAttribute("dir", "ltr");
  expect(tool).toHaveTextContent(/^create_pull_request_review$/);
});

test("a short server never shrinks", () => {
  const { container } = render(<McpName server="gh" tool="create_pull_request" />);
  const { server } = parts(container);
  expect(server).toHaveTextContent(/^gh$/);
});

test("a one-letter server does not break", () => {
  const { container } = render(<McpName server="x" tool="y" />);
  expect(container).toHaveTextContent(/^x · y$/);
});
