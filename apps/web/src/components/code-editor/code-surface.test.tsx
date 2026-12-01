import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CodeSurface } from "./code-surface";

// The editor's chunk never arrives: the surface stays on its textarea.
vi.mock("./code-editor", () => new Promise(() => {}));

const surface = (lineSeparator?: string) => (
  <CodeSurface
    id="e"
    label="file"
    labelledBy="n"
    language={{ fileName: "a.txt" }}
    value={"a\r\nb"}
    onChange={() => {}}
    fileKey="a.txt"
    states={new Map()}
    diagnostics={[]}
    lineSeparator={lineSeparator}
  />
);

test("a file with CRLF endings can't be typed into before the editor loads", () => {
  render(surface("\r\n"));
  expect(screen.getByRole("textbox", { name: "file" })).toHaveAttribute("readonly");
});

test("a file with LF endings can be typed into before the editor loads", () => {
  render(surface());
  expect(screen.getByRole("textbox", { name: "file" })).not.toHaveAttribute("readonly");
});
