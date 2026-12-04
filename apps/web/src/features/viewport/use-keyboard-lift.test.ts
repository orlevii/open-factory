import { expect, test } from "vitest";
import { liftFor } from "./use-keyboard-lift";

test.each([
  {
    name: "a field clear of the keyboard",
    i: { fieldTop: 100, fieldBottom: 130, boxTop: 0, keyboardTop: 500 },
    lift: 0,
  },
  {
    name: "a field just clear of the 12px gap",
    i: { fieldTop: 458, fieldBottom: 488, boxTop: 0, keyboardTop: 500 },
    lift: 0,
  },
  {
    name: "a field 30px under the keyboard top",
    i: { fieldTop: 500, fieldBottom: 530, boxTop: 0, keyboardTop: 500 },
    lift: 42,
  },
  {
    name: "a field taller than the room aligns its top at box top + 8",
    i: { fieldTop: 200, fieldBottom: 800, boxTop: 50, keyboardTop: 500 },
    lift: 142,
  },
  {
    name: "a field already above box top + 8 never lifts down",
    i: { fieldTop: 40, fieldBottom: 900, boxTop: 50, keyboardTop: 500 },
    lift: 0,
  },
])("liftFor: $name → $lift", ({ i, lift }) => {
  expect(liftFor(i)).toBe(lift);
});
