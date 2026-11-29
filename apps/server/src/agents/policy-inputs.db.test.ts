import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { PolicyInputs } from "./policy-inputs.ts";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let policy: PolicyInputs;

const writeTemplate = (name: string, yaml: string) => {
  const d = path.join(t.factoryHome, "templates", name);
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, "template.yaml"), yaml);
  writeFileSync(path.join(d, "AGENTS.md"), `# ${name}\n`);
};

beforeAll(async () => {
  t = await makeTestApp();
  await seedTestUser(t.db, "or");
  policy = new PolicyInputs({ db: t.db });
  writeTemplate("dockertpl", "name: dockertpl\ndisplay_name: D\nruntime: docker\n");
  writeTemplate("defaulted", "name: defaulted\ndisplay_name: D\n");
  writeTemplate("localtpl", "name: localtpl\ndisplay_name: L\nruntime: local\n");
  await t.app.templates.scan();
});
afterAll(() => t.close());

test("templateRuntimes: each name's runtime, docker by default, local for a name with no valid parse", async () => {
  expect(await policy.templateRuntimes(["dockertpl", "defaulted", "localtpl", "missing"])).toEqual([
    "docker",
    "docker",
    "local",
    "local",
  ]);
});
