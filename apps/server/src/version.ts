import { readFileSync } from "node:fs";

declare const __BROWNIE_VERSION__: string | undefined;
declare const __BROWNIE_IMAGE_TAG__: string | undefined;

function readRootVersion(): string {
  const pkg = JSON.parse(
    readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  return pkg.version;
}

/** Injected by esbuild in the bundle; read from the root package.json when running from source. */
export const BROWNIE_VERSION: string =
  process.env.SPIKE_VERSION ??
  (typeof __BROWNIE_VERSION__ === "string" ? __BROWNIE_VERSION__ : readRootVersion());

/**
 * The tag of Brownie's own images (`base`, `browser`): the version when the bundle was built at that version's
 * release tag, `main` for any other build and when running from source.
 */
export const BROWNIE_IMAGE_TAG: string =
  typeof __BROWNIE_IMAGE_TAG__ === "string" ? __BROWNIE_IMAGE_TAG__ : "main";
