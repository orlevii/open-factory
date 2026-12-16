import { fireEvent, render } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { WorkspaceIcon } from "./workspace-icon.tsx";

describe("WorkspaceIcon", () => {
  test("it draws the team icon without a referrer", () => {
    const { container } = render(
      <WorkspaceIcon iconUrl="https://a.example/i.png" className="size-10" />,
    );
    const img = container.querySelector("img");
    expect(img).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(img).toHaveClass("size-10");
  });

  test("it falls back to the default tile when there is no icon or it fails to load", () => {
    const none = render(<WorkspaceIcon iconUrl={null} className="size-5" />);
    expect(none.container.querySelector("img")).toBeNull();
    expect(none.container.querySelector("svg")).not.toBeNull();
    none.unmount();
    const { container } = render(<WorkspaceIcon iconUrl="https://a.example/i.png" />);
    const img = container.querySelector("img");
    if (!img) throw new Error("no img");
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  test("the default tile insets its mark by its own size, never by the parent's width", () => {
    // Percentage padding resolves against the containing block's width: in the 375px phone header it was 56px a side
    // on a 28px tile, which grew into a blank block (the e2e's screenshots, every engine).
    const { container } = render(<WorkspaceIcon iconUrl={null} className="size-7" />);
    const tile = container.firstElementChild as HTMLElement;
    expect(tile.className).not.toMatch(/(^|\s)p-\[/);
    expect(tile).toHaveClass("size-7", "grid", "place-items-center");
    expect(container.querySelector("svg")).toHaveClass("size-[70%]");
  });
});
