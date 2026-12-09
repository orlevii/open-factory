import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const agentBrowserVersion = readFileSync(
  new URL("../../images/base/agent-browser-version", import.meta.url),
  "utf8",
).trim();
const rootPkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
// The image tag is the version only for a build at that version's release tag (`v<version>`); any other build runs
// the images CI publishes from main.
const exactTag = (() => {
  try {
    return execFileSync("git", ["describe", "--tags", "--exact-match", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
})();
const imageTag = exactTag === `v${rootPkg.version}` ? rootPkg.version : "main";
// Third-party deps stay external (resolved from apps/server/node_modules); workspace packages are bundled.
const external = Object.entries(pkg.dependencies ?? {})
  .filter(([, v]) => !String(v).startsWith("workspace:"))
  .flatMap(([name]) => [name, `${name}/*`]);

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external,
  define: {
    __FACTORY_VERSION__: JSON.stringify(rootPkg.version),
    __FACTORY_IMAGE_TAG__: JSON.stringify(imageTag),
    __BUNDLED__: "true",
    __AGENT_BROWSER_VERSION__: JSON.stringify(agentBrowserVersion),
  },
  sourcemap: true,
  logLevel: "info",
});
