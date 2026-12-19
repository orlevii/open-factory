import { describe, expect, test } from "vitest";
import { driveContract } from "./drive-contract.ts";
import { createFakeDrive } from "./fake-drive.ts";

driveContract(() => createFakeDrive());

describe("the fake's inspection helpers", () => {
  test("acl, anchor and files report what was set", async () => {
    const drive = createFakeDrive();
    await drive.setAcl("/t/team", [{ principal: "group:g", write: false }]);
    await drive.setAnchor("/t/team", "off");
    await drive.write("/t/team/a", Buffer.from("x"));
    expect(drive.acl("/t/team")).toEqual([{ principal: "group:g", write: false }]);
    expect(drive.anchor("/t/team")).toBe("off");
    expect([...drive.files().keys()]).toEqual(["/t/team/a"]);
  });
});
