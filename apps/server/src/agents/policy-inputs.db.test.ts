import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { PolicyInputs } from "./policy-inputs.ts";

let t: Awaited<ReturnType<typeof makeTestApp>>;
let policy: PolicyInputs;
let factoryDefault: "docker" | "local" = "docker";

const writeProfile = (name: string, yaml: string) => {
  const d = path.join(t.factoryHome, "profiles", name);
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, "profile.yaml"), yaml);
  writeFileSync(path.join(d, "AGENTS.md"), `# ${name}\n`);
};

beforeAll(async () => {
  t = await makeTestApp();
  await seedTestUser(t.db, "or");
  policy = new PolicyInputs({ db: t.db, defaultRuntime: () => factoryDefault });
  writeProfile("dockertpl", "description: D.\nruntime: docker\n");
  writeProfile("defaulted", "description: D.\n");
  writeProfile("localtpl", "description: L.\nruntime: local\n");
  await t.app.profiles.scan();
});
afterAll(() => t.close());

test("profileRuntimes: each name's runtime, the factory default when it names none, local for no valid parse", async () => {
  const names = ["dockertpl", "defaulted", "localtpl", "missing"];
  expect(await policy.profileRuntimes(names)).toEqual(["docker", "docker", "local", "local"]);
  factoryDefault = "local";
  try {
    expect(await policy.profileRuntimes(names)).toEqual(["docker", "local", "local", "local"]);
  } finally {
    factoryDefault = "docker";
  }
});
