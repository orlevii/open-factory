import { parse } from "smol-toml";
import { expect, test } from "vitest";
import { hostMountPoint, hostTokenFile, mountConfigToml } from "./mount-config.ts";
import { DRIVE_REJECTED_NAMES } from "./names.ts";

test("the mount config rejects the API's names and claims only lock files at once", () => {
  expect(parse(mountConfigToml())).toEqual({
    rejected_names: [...DRIVE_REJECTED_NAMES],
    immediate_claim_names: ["*.lock"],
  });
});

test("a Host mounts at ~/brownie/<ref> with its token under the runtime dir, else ~/.brownie/run", () => {
  expect(hostMountPoint("ada", "/home/u")).toBe("/home/u/brownie/ada");
  expect(hostTokenFile("ada", { XDG_RUNTIME_DIR: "/run/user/1" }, "/home/u")).toBe(
    "/run/user/1/brownie/ada.token",
  );
  expect(hostTokenFile("ada", {}, "/home/u")).toBe("/home/u/.brownie/run/ada.token");
});
