import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { SecretTextarea, trimSecret } from "@/components/secret-textarea";

afterEach(() => vi.unstubAllGlobals());

const stubSupport = (supported: boolean) => vi.stubGlobal("CSS", { supports: () => supported });

function Harness({ onSubmit }: { onSubmit?: (v: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.(trimSecret(value));
      }}
    >
      <SecretTextarea aria-label="Secret value" value={value} onChange={setValue} />
      <output data-testid="state">{JSON.stringify(value)}</output>
      <button type="submit">Send</button>
    </form>
  );
}

test("the field is labelled, has autocomplete, autocorrect and spellcheck off, and the reveal eye hides it again on blur and on submit", async () => {
  stubSupport(true);
  const user = userEvent.setup();
  render(<Harness />);
  const field = screen.getByLabelText("Secret value");
  expect(field).toHaveAttribute("autocomplete", "off");
  expect(field).toHaveAttribute("autocorrect", "off");
  expect(field).toHaveAttribute("autocapitalize", "off");
  expect(field).toHaveAttribute("spellcheck", "false");
  expect(field).toHaveAttribute("data-1p-ignore");
  expect(field).toHaveAttribute("data-lpignore", "true");
  expect(field).not.toHaveAttribute("name");

  const eye = screen.getByRole("button", { name: "Show Secret value" });
  expect(eye).toHaveAttribute("aria-pressed", "false");
  await user.click(eye);
  expect(screen.getByRole("button", { name: "Hide Secret value" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.submit(field.closest("form") as HTMLFormElement);
  expect(screen.getByRole("button", { name: "Show Secret value" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("reveal shows the value and blur hides it again", async () => {
  stubSupport(true);
  const user = userEvent.setup();
  render(<Harness />);
  const field = screen.getByLabelText("Secret value");
  expect(field.className).toContain("text-security");
  await user.click(field);
  await user.click(screen.getByRole("button", { name: "Show Secret value" }));
  expect(field.className).not.toContain("text-security");
  expect(field).toHaveFocus();
  await user.tab();
  await user.tab();
  expect(screen.getByRole("button", { name: "Show Secret value" })).toBeInTheDocument();
  expect(field.className).toContain("text-security");
});

test("a pasted multi-line value survives in the fallback", async () => {
  stubSupport(false);
  const user = userEvent.setup();
  render(<Harness />);
  const field = screen.getByLabelText("Secret value");
  expect(field).toHaveAttribute("type", "password");
  await user.click(field);
  await user.paste("line one\nline two");
  expect(screen.getByTestId("state")).toHaveTextContent(JSON.stringify("line one\nline two"));
  await user.type(field, "!");
  expect(screen.getByTestId("state")).toHaveTextContent(JSON.stringify("line one\nline two!"));
});

test("trailing newlines are trimmed on submit", async () => {
  stubSupport(true);
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(<Harness onSubmit={onSubmit} />);
  await user.click(screen.getByLabelText("Secret value"));
  await user.paste("a\nb\n\n  ");
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(onSubmit).toHaveBeenCalledWith("a\nb");
});

test("the eye is named after the field's label, or plain Show/Hide without one", () => {
  stubSupport(true);
  const { unmount } = render(<SecretTextarea value="" onChange={() => {}} />);
  expect(screen.getByRole("button", { name: "Show" })).toBeInTheDocument();
  unmount();
  render(<SecretTextarea aria-label="Token" value="" onChange={() => {}} />);
  expect(screen.getByRole("button", { name: "Show Token" })).toBeInTheDocument();
});

test.each([true, false])(
  "a caller's onBlur still runs and the value still re-masks (native: %s)",
  async (native) => {
    stubSupport(native);
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<SecretTextarea aria-label="Token" value="" onChange={() => {}} onBlur={onBlur} />);
    const field = screen.getByLabelText("Token");
    await user.click(field);
    await user.click(screen.getByRole("button", { name: "Show Token" }));
    expect(screen.getByRole("button", { name: "Hide Token" })).toBeInTheDocument();
    await user.tab();
    await user.tab();
    expect(onBlur).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Show Token" })).toBeInTheDocument();
  },
);

function Spy({ onPaste, seen }: { onPaste: () => void; seen: string[] }) {
  const [value, setValue] = useState("");
  return (
    <SecretTextarea
      aria-label="Token"
      value={value}
      onPaste={onPaste}
      onChange={(v) => {
        seen.push(v);
        setValue(v);
      }}
    />
  );
}

test("the fallback keeps a caller's onPaste and never hands U+2028 or carriage returns to the parent", async () => {
  stubSupport(false);
  const user = userEvent.setup();
  const onPaste = vi.fn();
  const seen: string[] = [];
  render(<Spy onPaste={onPaste} seen={seen} />);
  await user.click(screen.getByLabelText("Token"));
  await user.paste("a\r\nb\rc\u2028d");
  await user.type(screen.getByLabelText("Token"), "!");
  expect(onPaste).toHaveBeenCalledTimes(1);
  expect(seen.length).toBeGreaterThan(1);
  for (const v of seen) {
    expect(v).not.toContain("\u2028");
    expect(v).not.toContain("\r");
  }
  expect(seen.at(-1)).toBe("a\nb\nc\nd!");
});
