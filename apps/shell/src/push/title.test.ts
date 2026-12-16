import { describe, expect, test } from "vitest";
import { notificationTitle } from "./title.ts";

const ws = (name: string, host: string) => ({ name, host });
const A = ws("Brownie", "a.example");
const B = ws("Acme", "b.example");

describe("a notification's title (the CPO's prefix rules)", () => {
  test.each([
    [
      "one workspace: the server's title as sent",
      { title: "@cto: Needs a secret", team: "" },
      A,
      [A],
      "@cto: Needs a secret",
    ],
    [
      "one workspace with a custom team: as sent, prefix included",
      { title: "mindmount · @cto: Needs a secret", team: "mindmount" },
      ws("mindmount", "a.example"),
      [ws("mindmount", "a.example")],
      "mindmount · @cto: Needs a secret",
    ],
    [
      "two workspaces, the server sent no team: the workspace's name leads",
      { title: "@cto: Needs a secret", team: "" },
      A,
      [A, B],
      "Brownie · @cto: Needs a secret",
    ],
    [
      "two named Brownie, the server sent no team: the host tells them apart",
      { title: "@cto: Needs a secret", team: "" },
      ws("Brownie", "b.example"),
      [A, ws("Brownie", "b.example")],
      "Brownie (b.example) · @cto: Needs a secret",
    ],
    [
      "two workspaces, the server sent its team: its prefix is kept, not doubled",
      { title: "mindmount · @cto: Needs a secret", team: "mindmount" },
      ws("mindmount", "a.example"),
      [ws("mindmount", "a.example"), B],
      "mindmount · @cto: Needs a secret",
    ],
    [
      "two named mindmount, the server sent its team: the host is added to its prefix",
      { title: "mindmount · @cto: Needs a secret", team: "mindmount" },
      ws("mindmount", "a.example"),
      [ws("mindmount", "a.example"), ws("mindmount", "b.example")],
      "mindmount (a.example) · @cto: Needs a secret",
    ],
    [
      "a team the server sent without its prefix in the title: the prefix is added once",
      { title: "@cto: Needs a secret", team: "mindmount" },
      ws("mindmount", "a.example"),
      [ws("mindmount", "a.example"), B],
      "mindmount · @cto: Needs a secret",
    ],
    [
      "a renamed team (stored name is stale): the server's team names the prefix",
      { title: "newname · @cto: hi", team: "newname" },
      ws("oldname", "a.example"),
      [ws("oldname", "a.example"), ws("newname", "b.example")],
      "newname (a.example) · @cto: hi",
    ],
  ])("%s", (_, payload, self, all, expected) => {
    expect(notificationTitle(payload, self, all)).toBe(expected);
  });
});
