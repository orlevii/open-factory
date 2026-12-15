import { expect, test } from "vitest";
import { displayLabel, labelId, sessionLabel } from "./label";

const named = (nameRepeats: boolean) => ({
  displayName: "Factory CPO · pricing",
  handle: "of-cpo-pricing-k7x2m",
  kind: "session" as const,
  session: { name: "pricing", nameRepeats },
});

test("a repeated name adds its id; a unique one doesn't; an unnamed session shows its id", () => {
  expect(displayLabel(named(true))).toBe("Factory CPO · pricing · k7x2m");
  expect(labelId(named(true))).toBe("k7x2m");
  expect(displayLabel(named(false))).toBe("Factory CPO · pricing");
  expect(labelId(named(false))).toBeNull();
  // Unnamed: the server's display name already ends in the id, so nothing is added twice.
  const unnamed = {
    displayName: "Factory CPO · k9d4p",
    handle: "of-cpo-k9d4p",
    kind: "session" as const,
    session: { name: null, nameRepeats: false },
  };
  expect(displayLabel(unnamed)).toBe("Factory CPO · k9d4p");
  expect(sessionLabel({ name: null, handle: "of-cpo-k9d4p", nameRepeats: false })).toBe("k9d4p");
  expect(sessionLabel({ name: "pricing", handle: "of-cpo-pricing-k7x2m", nameRepeats: true })).toBe(
    "pricing · k7x2m",
  );
  expect(sessionLabel({ name: "pricing", handle: "of-cpo-pricing-k7x2m" })).toBe("pricing");
});

test("an agent that isn't a session keeps its display name", () => {
  expect(displayLabel({ displayName: "Dev", handle: "dev", kind: "persistent" })).toBe("Dev");
});
