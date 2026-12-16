import { afterAll, beforeAll, expect, test } from "vitest";
import type { Actor } from "../tasks/permission.ts";
import { makeTestApp, signUp } from "../test/helpers.ts";
import { testPng } from "../test/png.ts";
import { testRef } from "../test/principals.ts";

/** Spec §4.5: the installed app is named and pictured for the team, from a public route. */
let t: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t.close();
});

const manifest = async () => {
  const res = await t.app.inject({ url: "/manifest.webmanifest" });
  expect(res.statusCode, res.body).toBe(200);
  return res;
};

test("with the defaults the manifest is Brownie's", async () => {
  const res = await manifest();
  expect(res.headers["content-type"]).toMatch(/^application\/manifest\+json/);
  expect(res.headers["cache-control"]).toBe("no-cache");
  const body = res.json();
  expect(body).toMatchObject({
    name: "Brownie",
    short_name: "Brownie",
    start_url: "/",
    scope: "/",
  });
  expect(body.icons.map((i: { src: string }) => i.src)).toContain("/icons/icon-maskable-512.png");
});

test("the installed app is named for the team", async () => {
  const or = await signUp(t.app, { handle: "namer" });
  const actor: Actor = { kind: "human", id: or.user.id, ref: testRef(or.user.id), handle: "namer" };
  try {
    await t.app.teamSettings.update({ name: "mindmount" }, or.user.id, actor);
    const body = (await manifest()).json();
    expect(body.name).toBe("mindmount");
    expect(body.short_name).toBe("mindmount");
  } finally {
    await t.app.teamSettings.update({ name: "" }, or.user.id, actor);
  }
});

test("a custom icon becomes the installed icon", async () => {
  const { cookie } = await signUp(t.app, { handle: "iconer" });
  const put = await t.app.inject({
    method: "PUT",
    url: "/api/team/icon",
    headers: { cookie },
    payload: {
      icon: testPng(256, 256).toString("base64"),
      maskable: testPng(512, 512).toString("base64"),
    },
  });
  expect(put.statusCode, put.body).toBe(200);
  const { iconHash } = put.json();
  try {
    const icons = (await manifest()).json().icons as {
      src: string;
      sizes: string;
      purpose: string;
    }[];
    expect(icons.find((i) => i.purpose === "any")).toMatchObject({
      src: `/api/team/icon/${iconHash}.png`,
      sizes: "256x256",
    });
    expect(icons.find((i) => i.purpose === "maskable")).toMatchObject({
      src: `/api/team/maskable/${iconHash}.png`,
      sizes: "512x512",
    });
    expect(icons.some((i) => i.purpose === "monochrome")).toBe(true);
    const served = await t.app.inject({ url: `/api/team/icon/${iconHash}.png` });
    expect(served.statusCode).toBe(200);
  } finally {
    await t.app.inject({ method: "DELETE", url: "/api/team/icon", headers: { cookie } });
  }
});
