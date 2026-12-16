import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { fromFrame, msg, post, resetDb, setupShell, workspace } from "~/test-shell.tsx";

beforeEach(resetDb);

const A = workspace("a.example", 0);
const B = workspace("b.example", 1);

describe("reload", () => {
  test("it mounts the live frame again and puts it back to loading", async () => {
    const { value } = await setupShell("/w/a.example/", [A, B]);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("signed-in", { token: "t" }), fromFrame(A));
    await waitFor(() => expect(value().state.status["a.example"]).toBe("ready"));
    const before = screen.getByTitle("Team a.example");
    act(() => value().actions.reload("a.example"));
    expect(screen.getByTitle("Team a.example")).not.toBe(before);
    expect(value().state.status["a.example"]).toBe("loading");
    expect(value().state.reloads["a.example"]).toBe(1);
  });

  test("a workspace that is not live has nothing to reload", async () => {
    const { value } = await setupShell("/w/a.example/", [A, B]);
    act(() => value().actions.reload("b.example"));
    expect(value().state.reloads["b.example"]).toBeUndefined();
    expect(value().state.live).toEqual(["a.example"]);
  });
});

describe("a refused store write", () => {
  test("a signed-in add that can't be saved says so, and keeps working", async () => {
    const { value, store } = await setupShell("/w/b.example/", [B]);
    vi.spyOn(store, "put").mockRejectedValue(new Error("quota"));
    await act(() =>
      value().actions.add({
        ok: true,
        host: "a.example",
        origin: "https://a.example",
        info: {
          contract: { version: 1, min: 1 },
          server: { version: "1.0.0" },
          origin: "https://a.example",
          team: { name: "Team a.example", iconUrl: null, maskableIconUrl: null },
          push: { key: "k" },
          allowed: true,
          apps: { origins: [] },
        },
        v: 1,
      }),
    );
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("signed-in", { token: "t" }), fromFrame(A));
    expect(
      await screen.findByText(
        "Couldn't save this server on this device. It works until you close the app.",
      ),
    ).toBeInTheDocument();
    // It stays in the rail for this session.
    expect(value().state.workspaces.map((w) => w.host)).toContain("a.example");
  });
});
