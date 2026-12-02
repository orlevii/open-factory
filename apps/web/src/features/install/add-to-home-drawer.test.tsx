import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { endAnimation } from "@/test/end-animation";
import { AddToHomeDrawer } from "./add-to-home-drawer";
import { closeAddToHome, openAddToHome } from "./install-state";

afterEach(() => act(() => closeAddToHome()));

test("Show me opens Add to Home Screen with the three steps and Done closes it", async () => {
  render(<AddToHomeDrawer />);
  expect(screen.queryByRole("dialog")).toBeNull();

  act(() => openAddToHome());
  const dialog = await screen.findByRole("dialog", { name: "Add to Home Screen" });
  const items = within(dialog).getAllByRole("listitem");
  expect(items).toHaveLength(3);
  expect(items[0]).toHaveTextContent("Tap Share");
  expect(items[0]).toHaveTextContent(
    "In Safari, the square with an arrow, at the bottom of the screen.",
  );
  expect(items[1]).toHaveTextContent("Choose Add to Home Screen");
  expect(items[1]).toHaveTextContent("Scroll down in the list if you don't see it.");
  expect(items[2]).toHaveTextContent("Open Open Factory from your Home Screen");
  expect(items[2]).toHaveTextContent(
    "It starts signed out: sign in again, then turn on Notifications.",
  );

  await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  endAnimation(dialog);
  expect(screen.queryByRole("dialog")).toBeNull();
});
