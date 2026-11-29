import { expect, test } from "vitest";
import {
  createAgentToolSchema,
  createTemplateToolSchema,
  updateAgentToolSchema,
  writeAgentFileToolSchema,
  writeTemplateFileToolSchema,
} from "./org-tools.ts";

test("update_agent: identity fields pass; credential, projects, config and base_hash are refused", () => {
  expect(updateAgentToolSchema.safeParse({ target: "dev", display_name: "Dev" }).success).toBe(
    true,
  );
  for (const extra of [
    { credential: "work" },
    { projects: ["site"] },
    { config: {} },
    { base_hash: "abc" },
  ]) {
    const r = updateAgentToolSchema.safeParse({ target: "dev", ...extra });
    expect(r.success, JSON.stringify(extra)).toBe(false);
  }
});

const create = {
  template: "dev",
  handle: "dev-1",
  display_name: "Dev",
  description: "",
  reports_to: "@or",
};

test("create_agent: credential is optional and may_spawn is a list of template names", () => {
  expect(createAgentToolSchema.safeParse(create).success).toBe(true);
  expect(
    createAgentToolSchema.safeParse({ ...create, credential: "work", may_spawn: ["lead"] }).success,
  ).toBe(true);
});

test("create_agent: has no way to set manage_org, a config or a runtime", () => {
  for (const extra of [{ manage_org: true }, { config: {} }, { runtime: "local" }])
    expect(createAgentToolSchema.safeParse({ ...create, ...extra }).success).toBe(false);
});

test("write_agent_file: one of the four config files, the whole content and the base hash it was read at", () => {
  const ok = { target: "dev", file: "settings.json", content: "{}", base_hash: "abc" };
  expect(writeAgentFileToolSchema.safeParse(ok).success).toBe(true);
  expect(writeAgentFileToolSchema.safeParse({ ...ok, base_hash: null }).success).toBe(true);
  expect(writeAgentFileToolSchema.safeParse({ ...ok, file: "template.yaml" }).success).toBe(false);
  const { base_hash: _, ...noHash } = ok;
  expect(writeAgentFileToolSchema.safeParse(noHash).success).toBe(false);
});

test("write_agent_file: AGENTS.md over 256 KiB is refused in the schema", () => {
  const r = writeAgentFileToolSchema.safeParse({
    target: "dev",
    file: "AGENTS.md",
    content: "x".repeat(256 * 1024 + 1),
    base_hash: "abc",
  });
  expect(r.success).toBe(false);
});

test("create_template and write_template_file refuse can_spawn", () => {
  expect(
    createTemplateToolSchema.safeParse({ name: "t", display_name: "T", can_spawn: ["dev"] })
      .success,
  ).toBe(false);
  expect(
    writeTemplateFileToolSchema.safeParse({
      name: "t",
      file: "template.yaml",
      content: "name: t\n",
      base_hash: null,
      can_spawn: ["dev"],
    }).success,
  ).toBe(false);
});
