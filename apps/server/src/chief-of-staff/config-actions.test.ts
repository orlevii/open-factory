import type { ConfigDoc } from "@open-factory/shared";
import { expect, test } from "vitest";
import {
  type ConfigSide,
  type SensitiveChange,
  sensitiveChanges,
  sensitiveEffect,
} from "./config-actions.ts";

const side = (yaml: Record<string, unknown>): ConfigSide => ({
  doc: { yaml, settings: {}, mcp: { mcpServers: {} } } as ConfigDoc,
});

test("a Chief of Staff turning Docker inside on records docker_on with Review section docker", () => {
  const change: SensitiveChange = { verb: "docker_on" };
  expect(sensitiveChanges(side({}), side({ docker: { enabled: true } }))).toEqual([change]);
  expect(sensitiveEffect(change, "@dev", new Map())).toEqual({
    verb: "docker_on",
    effect: "Turned on Docker inside for @dev",
    detail: "docker",
    object: null,
  });
});

test("turning Docker inside off records docker_off with no Review", () => {
  const change: SensitiveChange = { verb: "docker_off" };
  expect(sensitiveChanges(side({ docker: { enabled: true } }), side({}))).toEqual([change]);
  expect(sensitiveEffect(change, "@dev", new Map())).toEqual({
    verb: "docker_off",
    effect: "Turned off Docker inside for @dev",
    detail: null,
    object: null,
  });
});

test("a Docker inside change that leaves the switch as it was records nothing", () => {
  expect(
    sensitiveChanges(side({ docker: { enabled: true } }), side({ docker: { enabled: true } })),
  ).toEqual([]);
  expect(sensitiveChanges(side({}), side({ docker: { enabled: false } }))).toEqual([]);
});
