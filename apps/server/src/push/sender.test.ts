import { describe, expect, test } from "vitest";
import { vapidSubject } from "./sender.ts";

describe("vapidSubject", () => {
  test.each([
    ["https://factory.example.com", "https://factory.example.com"],
    ["http://localhost:3000", "mailto:noreply@open-factory.invalid"],
    ["", "mailto:noreply@open-factory.invalid"],
    ["not a url", "mailto:noreply@open-factory.invalid"],
  ])("the VAPID subject is the public URL when it is https, else a mailto (%s)", (url, subject) => {
    expect(vapidSubject(url)).toBe(subject);
  });
});
