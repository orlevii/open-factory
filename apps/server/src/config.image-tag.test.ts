import { describe, expect, test, vi } from "vitest";

// A release build: the bundle was made at v0.0.3, so its own images default to :0.0.3.
vi.mock("./version.ts", () => ({ FACTORY_VERSION: "0.0.3", FACTORY_IMAGE_TAG: "0.0.3" }));

const { loadConfig } = await import("./config.ts");

const ok = { DATABASE_URL: "postgres://u:p@localhost:5432/db", FACTORY_SECRET_KEY: "x".repeat(32) };

describe("FACTORY_IMAGE_TAG", () => {
  test("unset: the build's tag makes both default images", () => {
    const c = loadConfig(ok);
    expect(c.imageTag).toBe("0.0.3");
    expect(c.defaultImage).toBe("ghcr.io/orlevii/open-factory/base:0.0.3");
    expect(c.browserImage).toBe("ghcr.io/orlevii/open-factory/browser:0.0.3");
  });

  test("main: a release build tracks the :main images", () => {
    const c = loadConfig({ ...ok, FACTORY_IMAGE_TAG: "main" });
    expect(c.imageTag).toBe("main");
    expect(c.defaultImage).toBe("ghcr.io/orlevii/open-factory/base:main");
    expect(c.browserImage).toBe("ghcr.io/orlevii/open-factory/browser:main");
  });

  test("an explicit image wins over the tag, each on its own", () => {
    const c = loadConfig({
      ...ok,
      FACTORY_IMAGE_TAG: "main",
      FACTORY_DEFAULT_IMAGE: "ghcr.io/acme/agent:7",
    });
    expect(c.defaultImage).toBe("ghcr.io/acme/agent:7");
    expect(c.browserImage).toBe("ghcr.io/orlevii/open-factory/browser:main");
    expect(
      loadConfig({ ...ok, FACTORY_BROWSER_IMAGE: "ghcr.io/acme/browser:2" }).browserImage,
    ).toBe("ghcr.io/acme/browser:2");
  });

  test("a value that isn't a Docker tag is a config error (an empty one is unset)", () => {
    for (const bad of ["-main", ".x", "a/b", "v0.0.3:x", "a b", "x".repeat(129)])
      expect(() => loadConfig({ ...ok, FACTORY_IMAGE_TAG: bad }), bad).toThrow(/FACTORY_IMAGE_TAG/);
    expect(loadConfig({ ...ok, FACTORY_IMAGE_TAG: "0.0.2" }).imageTag).toBe("0.0.2");
  });
});
