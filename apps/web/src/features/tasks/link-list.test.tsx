import { screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderInRouter } from "@/test/render-in-router";
import { LinkList } from "./link-list";

test("a link to this server opens in place: its path, no new tab", async () => {
  renderInRouter(
    <LinkList
      links={[{ kind: "url", target: `${location.origin}/tasks/T-1?x=1#c`, title: "Here" }]}
    />,
  );
  const a = await screen.findByRole("link", { name: "Here" });
  expect(a).toHaveAttribute("href", "/tasks/T-1?x=1#c");
  expect(a).not.toHaveAttribute("target");
});

test("an external link still opens in a new tab", async () => {
  renderInRouter(
    <LinkList links={[{ kind: "url", target: "https://example.com/x", title: "There" }]} />,
  );
  expect(await screen.findByRole("link", { name: /There/ })).toHaveAttribute("target", "_blank");
});

test("a link to this server's api stays a plain new-tab link", async () => {
  renderInRouter(
    <LinkList links={[{ kind: "url", target: `${location.origin}/api/files/a`, title: "Raw" }]} />,
  );
  expect(await screen.findByRole("link", { name: /Raw/ })).toHaveAttribute("target", "_blank");
});
