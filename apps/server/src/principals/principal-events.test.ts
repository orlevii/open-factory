import { afterAll, beforeAll, expect, test } from "vitest";
import { makeTestApp } from "../test/helpers.ts";
import { loadPrincipalItems, publishPrincipal } from "./principal-events.ts";
import { SYSTEM } from "./viewer.ts";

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

test("a session's principal item carries its parent's avatar version and colour", async () => {
  const parent = await t.seedAgent({ handle: "av-parent" });
  const session = await t.seedAgent({ handle: "av-session", reportsTo: parent.id });
  await t.sql`update agents set kind = 'session', started_by = ${parent.id} where id = ${session.id}`;
  await t.sql`update agents set color = 5 where id = ${parent.id}`;
  const items = await loadPrincipalItems(
    t.db,
    { avatarVersion: async (ref) => `v-${ref}` },
    SYSTEM,
    { refs: [parent.ref, session.ref] },
  );
  const avatar = (ref: string) => {
    const i = items.find((x) => x.ref === ref);
    return i && "avatar" in i ? i.avatar : undefined;
  };
  expect(avatar(parent.ref)).toEqual({ avatarVersion: `v-${parent.ref}`, color: 5 });
  expect(avatar(session.ref)).toEqual({ avatarVersion: `v-${parent.ref}`, color: 5 });
});

// B5 Task 0 (Q134): the web draws a session's chip from its principal item alone, so the item names its parent (the
// generated face's seed) and wears the parent's avatar and colour, read at request time.
test("the principal item of a session carries the parent's avatarVersion and color; a parent's change shows on the next read", async () => {
  const parent = await t.seedAgent({ handle: "rd-parent" });
  const session = await t.seedAgent({ handle: "rd-parent-pricing", reportsTo: parent.id });
  await t.sql`update agents set kind = 'session', started_by = ${parent.id} where id = ${session.id}`;
  await t.sql`update agents set color = 3 where id = ${parent.id}`;
  let version = "v1";
  const configs = { avatarVersion: async (ref: string) => (ref === parent.ref ? version : null) };
  const read = async () => {
    const [item] = await loadPrincipalItems(t.db, configs, SYSTEM, { refs: [session.ref] });
    return item && "avatar" in item ? item : undefined;
  };
  const first = await read();
  expect(first?.avatar).toEqual({ avatarVersion: "v1", color: 3 });
  expect(first?.parentRef).toBe(parent.ref);
  await t.sql`update agents set color = 8 where id = ${parent.id}`;
  version = "v2";
  expect((await read())?.avatar).toEqual({ avatarVersion: "v2", color: 8 });
  // A plain agent names no parent.
  const [plain] = await loadPrincipalItems(t.db, configs, SYSTEM, { refs: [parent.ref] });
  expect(plain && "avatar" in plain ? plain.parentRef : "redacted").toBeUndefined();
});
