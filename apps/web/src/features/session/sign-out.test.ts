import { expect, test, vi } from "vitest";
import { signOut } from "@/features/session/sign-out";
import { createQueryClient } from "@/lib/query-client";
import { refreshSession } from "@/lib/session";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice } from "@/test/render-app";

vi.mock("@/lib/auth-client", () => ({
  authClient: { signOut: vi.fn(async () => ({ data: null, error: null })) },
}));

test("signing out forgets the previous user's principals, agents and chats, so the next user in the tab sees none of them", async () => {
  const qc = createQueryClient({ queries: { retry: false } });
  // What the previous user's shell had loaded: their own Chief of Staff is visible only to them.
  const hiddenChief = { ref: refFor("alice-cos"), handle: "alice-chief-of-staff", kind: "agent" };
  qc.setQueryData(["session"], alice);
  qc.setQueryData(["principals"], [hiddenChief]);
  qc.setQueryData(["agents", false], [{ ref: hiddenChief.ref }]);
  qc.setQueryData(["chats", hiddenChief.ref], { messages: [] });
  const api = mockApi({
    "GET /api/me": () => json({ error: { code: "unauthorized", message: "no" } }, 401),
  });

  await signOut(qc);
  expect(qc.getQueryData(["session"])).toBeNull();

  const bob = { ...alice.user, id: "u2", name: "Bob", handle: "bob", ref: refFor("bob") };
  api.on("GET /api/me", () => json(bob));
  await refreshSession(qc);

  expect(qc.getQueryData(["session"])).toEqual({ user: bob });
  const left = qc
    .getQueryCache()
    .getAll()
    .map((q) => q.queryKey);
  expect(left).toEqual([["session"]]);
});
