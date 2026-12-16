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
});
