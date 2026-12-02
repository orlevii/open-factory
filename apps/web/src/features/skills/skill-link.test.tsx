import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { libraryGroupOf } from "@/lib/library";
import { json, mockApi } from "@/test/mock-api";
import { hostGroup, library, skill, source, sourceGroup } from "./fixtures";
import { SkillLink } from "./skill-link";
import { skillRoot } from "./skill-root";

function renderLink(group: string, name: string, path: string) {
  const root = createRootRoute({
    component: () => (
      <>
        <SkillLink group={group} name={name} path={path}>
          go
        </SkillLink>
        <Outlet />
      </>
    ),
  });
  const target = createRoute({
    getParentRoute: () => root,
    path: "/skills/$group/$name/$",
    component: () => <p>there</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([target]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

test.each([
  ["host", "tdd", ""],
  ["source:7f3c-1", "a.b", "references/x y.md"],
  ["profile:my profile", "s", "#a/%b"],
])("a SkillLink to %s/%s/%s lands on exactly those params", async (group, name, path) => {
  const router = renderLink(group, name, path);
  await userEvent.click(await screen.findByRole("link", { name: "go" }));
  await screen.findByText("there");
  const match = router.state.matches.at(-1);
  expect(match?.params).toMatchObject({ group, name, _splat: path });
});

test.each([
  ["host", "tdd", ""],
  ["source:7f3c-1", "a.b", "references/x y.md"],
  ["profile:my profile", "s/../x", "#a/%b"],
])("skillRoot(%s, %s) encodes group, name and path once", async (group, name, path) => {
  const base = `/api/library/skills/${encodeURIComponent(group)}/${encodeURIComponent(name)}`;
  const api = mockApi({
    [`GET ${base}/list?`]: () => json({ path: "", entries: [], total: 0 }),
  });
  await skillRoot(group, name, false).list(path);
  const root = skillRoot(group, name, false);
  expect(api.calls[0]?.url).toBe(`${base}/list?path=${encodeURIComponent(path)}`);
  expect(root.rawUrl(path, true)).toBe(`${base}/raw?path=${encodeURIComponent(path)}&download=1`);
});

test("skillRoot carries the pin state", () => {
  expect(skillRoot("host", "tdd", false).pinned).toBe(false);
  expect(skillRoot("source:a", "tdd", true).pinned).toBe(true);
});

const readySource = (id: string) => source(id, { state: "ready" });

test("libraryGroupOf prefers the first ready source listing the name", () => {
  const data = library([
    hostGroup([skill("tdd")]),
    sourceGroup(readySource("A"), [skill("tdd")]),
    sourceGroup(readySource("B"), [skill("tdd")]),
  ]);
  expect(libraryGroupOf(data, "tdd")).toBe("source:A");
});

test("libraryGroupOf answers host when only the host lists it", () => {
  expect(libraryGroupOf(library([hostGroup([skill("tdd")])]), "tdd")).toBe("host");
});

test("libraryGroupOf answers unknown when nothing lists it", () => {
  expect(libraryGroupOf(library([hostGroup([skill("x")])]), "tdd")).toBe("unknown");
});

test("libraryGroupOf skips a source still being added", () => {
  const adding = source("A", { state: "adding" });
  expect(
    libraryGroupOf(
      library([hostGroup([skill("tdd")]), sourceGroup(adding, [skill("tdd")])]),
      "tdd",
    ),
  ).toBe("host");
  expect(libraryGroupOf(library([sourceGroup(adding, [skill("tdd")])]), "tdd")).toBe("unknown");
});

test("an isolated link: a click or Enter on it does not reach the row around it", async () => {
  const row = vi.fn();
  const root = createRootRoute({
    component: () => (
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for a row with its own handlers
      <div onClick={row} onKeyDown={row}>
        <SkillLink group="host" name="tdd" isolate>
          tdd
        </SkillLink>
      </div>
    ),
  });
  const target = createRoute({
    getParentRoute: () => root,
    path: "/skills/$group/$name/$",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([target]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  const link = await screen.findByRole("link", { name: "tdd" });
  await userEvent.click(link);
  link.focus();
  await userEvent.keyboard("{Enter}");
  expect(row).not.toHaveBeenCalled();
});

test("a link that is not isolated lets clicks and keys reach the row around it", async () => {
  const row = vi.fn();
  const root = createRootRoute({
    component: () => (
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for a list that handles its rows' keys
      <div onKeyDown={row}>
        <SkillLink group="host" name="tdd">
          tdd
        </SkillLink>
      </div>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/skills/$group/$name/$",
        component: () => null,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  (await screen.findByRole("link", { name: "tdd" })).focus();
  await userEvent.keyboard("j");
  expect(row).toHaveBeenCalledTimes(1);
});
