import { createHash } from "node:crypto";
// A JSON import, so esbuild bundles the committed profile into the server bundle.
import profile from "../../../../images/browser/seccomp/chromium.json";

/** The committed Chromium seccomp profile (images/browser/seccomp), compact, as `--security-opt seccomp=` takes it. */
export const SECCOMP_PROFILE: string = JSON.stringify(profile);
export const seccompHash: string = createHash("sha256").update(SECCOMP_PROFILE).digest("hex");
