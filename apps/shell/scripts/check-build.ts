/**
 * Runs after `vite build` (the shell's build script, so CI runs it) and fails the build when:
 * 1. dist/_headers' CSP lost its boundary: script-src exactly 'self', frame-ancestors 'none' and
 *    require-trusted-types-for 'script' and trusted-types brownie-sw alone (spec §8.7).
 * 2. The bundle pulls in apps/web code that talks to a server or runs its app (the API client, the
 *    auth client, its router or routes). Biome checks the shell's direct imports only; this catches
 *    what a shared component pulls in transitively.
 * 3. An icon the manifest or index.html names is missing from dist.
 * 4. dist/sw.js (the one worker script) is missing, evaluates code from a string, or caches nothing for the offline
 *    launch.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCsp } from "../headers.ts";
import { MODULES_FILE } from "../vite/headers-plugin.ts";

const FORBIDDEN = [
  "apps/web/src/lib/api",
  "apps/web/src/lib/auth-client",
  "apps/web/src/router",
  "apps/web/src/routes",
];

const shell = fileURLToPath(new URL("../", import.meta.url));
const failures: string[] = [];

function read(file: string): string {
  if (!existsSync(shell + file)) {
    failures.push(`${file} is missing`);
    return "";
  }
  return readFileSync(shell + file, "utf8");
}

// 1. The CSP of the catch-all rule.
const headers = read("dist/_headers");
const catchAll = headers.split(/\n\s*\n/).find((block) => block.split("\n")[0]?.trim() === "/*");
const cspLine = catchAll
  ?.split("\n")
  .map((line) => line.trim())
  .find((line) => line.toLowerCase().startsWith("content-security-policy:"));
const csp = parseCsp(cspLine?.slice(cspLine.indexOf(":") + 1) ?? "");
const expect = (directive: string, sources: string[]) => {
  const actual = csp.get(directive);
  if (JSON.stringify(actual) !== JSON.stringify(sources))
    failures.push(`CSP ${directive} is ${JSON.stringify(actual)}, must be ${sources.join(" ")}`);
};
expect("script-src", ["'self'"]);
expect("frame-ancestors", ["'none'"]);
expect("require-trusted-types-for", ["'script'"]);
expect("trusted-types", ["brownie-sw"]);

// 2. Every bundled module (written by vite/headers-plugin.ts).
const modules = JSON.parse(read(MODULES_FILE) || "[]") as string[];
if (modules.length === 0) failures.push(`no bundled modules listed in ${MODULES_FILE}`);
for (const id of modules)
  if (FORBIDDEN.some((prefix) => id.startsWith(prefix)))
    failures.push(`the bundle includes ${id}, which the shell must never ship`);

// No inline script in the page (the CSP would block it anyway; fail at build, not in a browser).
const html = read("dist/index.html");
for (const tag of html.match(/<script\b[^>]*>/gi) ?? [])
  if (!/\bsrc\s*=/i.test(tag)) failures.push(`dist/index.html has an inline script: ${tag}`);

// 3. Every icon the manifest and the page name was generated into dist.
const manifest = JSON.parse(read("dist/manifest.webmanifest") || "{}") as {
  icons?: { src: string }[];
};
const iconPaths = (manifest.icons ?? []).map((icon) => icon.src);
if (iconPaths.length === 0) failures.push("dist/manifest.webmanifest lists no icons");
for (const href of html.matchAll(
  /<link\b[^>]*\brel="(?:icon|apple-touch-icon)"[^>]*\bhref="([^"]+)"/g,
))
  iconPaths.push(href[1] as string);
for (const src of iconPaths)
  if (!existsSync(`${shell}dist${src}`)) failures.push(`icon ${src} is not in dist`);

// 4. The worker script. Its CSP is the page's (dist/_headers' catch-all, checked above): no eval there either.
const worker = read("dist/sw.js");
for (const forbidden of [/\beval\s*\(/, /\bnew\s+Function\b/, /\bimportScripts\s*\(/])
  if (forbidden.test(worker))
    failures.push(`dist/sw.js matches ${forbidden}, which the CSP forbids`);
if (worker && !worker.includes("/assets/"))
  failures.push("dist/sw.js caches none of the build's assets for the offline launch");

if (failures.length > 0) {
  console.error(`check-build failed:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
console.log(
  `check-build: CSP boundary intact, ${modules.length} modules, none forbidden, sw.js without eval`,
);
