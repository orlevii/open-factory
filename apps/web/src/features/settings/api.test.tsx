import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { json, mockApi } from "@/test/mock-api";
import { putTeamIcon, useCreateSecret, useReplaceSecretValue } from "./api";

afterEach(() => vi.unstubAllGlobals());

const VALUE = "s3cr3t-plaintext-value-9f2c";
const secret = {
  key: "k",
  displayName: "K",
  updatedAt: new Date().toISOString(),
  usedBy: { kits: [], profiles: [], agents: [] },
};
const failure = () => json({ error: { code: "internal", message: "boom" } }, 500);

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}
/** Everything the MutationCache still holds, serialised (variables, state, options). */
const held = (qc: QueryClient) =>
  JSON.stringify(
    qc
      .getMutationCache()
      .getAll()
      .map((m) => ({
        options: m.options.mutationKey,
        variables: m.state.variables,
        state: m.state,
      })),
  );

test.each([
  ["a create", "POST /api/secrets", () => json({ secret }, 201)],
  ["a failed create", "POST /api/secrets", failure],
])("%s leaves no value in the mutation cache once the form lets go", async (_n, route, handler) => {
  mockApi({ [route]: handler });
  const { qc, wrapper } = setup();
  const { result } = renderHook(() => useCreateSecret(), { wrapper });
  await act(async () => {
    await result.current
      .mutateAsync({ key: "my-key", displayName: "K", value: VALUE })
      .catch(() => {});
  });
  // The form lets go of the mutation once it settles (`reset`), and `gcTime: 0` then drops it from the cache.
  act(() => result.current.reset());
  await waitFor(() => expect(qc.getMutationCache().getAll()).toHaveLength(0));
  expect(held(qc)).not.toContain(VALUE);
});

test.each([
  ["a replace", () => json({ secret })],
  ["a failed replace", failure],
])("%s leaves no value in the mutation cache once the form lets go", async (_n, handler) => {
  mockApi({ "PUT /api/secrets/my-key/value": handler });
  const { qc, wrapper } = setup();
  const { result } = renderHook(() => useReplaceSecretValue(), { wrapper });
  await act(async () => {
    await result.current.mutateAsync({ key: "my-key", value: VALUE }).catch(() => {});
  });
  // The form lets go of the mutation once it settles (`reset`), and `gcTime: 0` then drops it from the cache.
  act(() => result.current.reset());
  await waitFor(() => expect(qc.getMutationCache().getAll()).toHaveLength(0));
  expect(held(qc)).not.toContain(VALUE);
});

test("the icon upload sends both PNGs as base64 text, the server's body shape", async () => {
  const api = mockApi({ "PUT /api/team/icon": () => json({ iconHash: "0123456789abcdef" }) });
  await putTeamIcon(new Blob(["abc"]), new Blob(["wxyz"]));
  expect(api.calls[0]?.body).toEqual({ icon: "YWJj", maskable: "d3h5eg==" });
});
