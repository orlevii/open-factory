import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { AuthCard } from "@/components/auth-card";
import { PageHeader } from "@/components/page-header";
import { SidebarProvider } from "@/components/ui/sidebar";
import { createQueryClient } from "@/lib/query-client";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi } from "@/test/mock-api";

const discovery = (name: string, iconUrl: string | null) => ({
  contract: { version: 1, min: 1 },
  server: { version: "1.0.0" },
  origin: "http://localhost",
  team: { name, iconUrl, maskableIconUrl: null },
  push: { key: "k" },
  allowed: true,
  apps: { origins: [] },
});

function card() {
  const qc = createQueryClient();
  render(
    <QueryClientProvider client={qc}>
      <AuthCard
        title="Sign in"
        submitLabel="Sign in"
        pendingLabel="Signing in…"
        submitting={false}
        outcome={{ outcomeKey: 0 }}
        onSubmit={() => {}}
        footer={null}
      >
        <input aria-label="Email" />
      </AuthCard>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  document.title = "";
});

test("the sign-in page shows the team's name and icon when set", async () => {
  mockApi({
    "GET /api/shell": () => json(discovery("mindmount", "http://localhost/api/team/icon/h.png")),
  });
  card();
  expect(await screen.findByRole("img", { name: "mindmount" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sign in to mindmount");
  await waitFor(() => expect(document.title).toBe("Sign in · mindmount"));
});

test("a custom name with no icon shows the default icon beside it, named for the team", async () => {
  mockApi({ "GET /api/shell": () => json(discovery("mindmount", null)) });
  card();
  expect(await screen.findByText("mindmount", { selector: "span.sr-only" })).toBeInTheDocument();
  expect(screen.queryByRole("img", { name: "Brownie" })).toBeNull();
  expect(document.querySelector("main svg path")).not.toBeNull();
});

test("with the defaults the sign-in page shows the Brownie wordmark", async () => {
  const api = mockApi({ "GET /api/shell": () => json(discovery("Brownie", null)) });
  card();
  await waitFor(() => expect(api.calls).toHaveLength(1));
  expect(screen.getByRole("img", { name: "Brownie" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Sign in$/);
  expect(document.title).toBe("Sign in · Brownie");
});

test("the tab title carries the team name", async () => {
  fakeMatchMedia.install(false);
  mockApi({ "GET /api/shell": () => json(discovery("mindmount", null)) });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <SidebarProvider>
        <PageHeader title="Inbox" />
      </SidebarProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.title).toBe("Inbox · mindmount"));
});
