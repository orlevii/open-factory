import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { secretsQueryOptions } from "@/features/settings/api";
import { SecretsSection } from "./secrets-section";

test("the Secrets section description names bwn run", () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(secretsQueryOptions.queryKey, []);
  render(
    <QueryClientProvider client={qc}>
      <SecretsSection />
    </QueryClientProvider>,
  );
  expect(
    screen.getByText(
      "Secrets agents can use with `bwn run` when their configuration grants them. Values can't be viewed after saving.",
    ),
  ).toBeInTheDocument();
});
