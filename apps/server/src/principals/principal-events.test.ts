import { afterAll, beforeAll, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";
import { publishPrincipal } from "./principal-events.ts";

/** Vis §5: an owner's rename publishes the redacted Chief of Staff to all, then the full one to the owner, with no gap. */
let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => t.close());

test("the redacted Chief of Staff frames and the owner's full one are published in one synchronous block, the full one last", async () => {
  const owner = await t.signUpUser({ handle: "or", name: "Or Levi" });
  const c = await t.seedAgent({ handle: "or-chief-of-staff", reportsTo: owner.user.id });
  await t.sql`update agents set chief_of_staff = true where id = ${c.id}`;
  type Call = { to: "all" | "owner"; principal: Record<string, unknown>; tick: number };
  const calls: Call[] = [];
  let tick = 0;
  const bump = () => void queueMicrotask(() => tick++);
  const frame = (to: Call["to"], m: { principal: unknown }) => {
    calls.push({ to, principal: m.principal as Record<string, unknown>, tick });
    bump();
  };
  await publishPrincipal(
    {
      bus: {
        publishAll: (m) => frame("all", m as never),
        publishToUser: (_u, m) => frame("owner", m as never),
      },
      db: t.db,
      configs: t.app.configStore,
    },
    owner.user.id,
  );
  const aboutC = calls.filter((x) => x.principal.ref === c.ref);
  expect(aboutC.map((x) => x.to)).toEqual(["all", "owner"]);
  expect(aboutC[0]?.principal).toHaveProperty("private");
  expect(aboutC.at(-1)?.principal).toMatchObject({ handle: "or-chief-of-staff" });
  // No microtask (so no await) ran between the first frame and the last.
  expect(new Set(calls.map((x) => x.tick)).size).toBe(1);
});
