import { createRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { ADD } from "~/copy.ts";
import { AddForm } from "~/features/add/add-form.tsx";
import { Checked } from "~/features/add/checked.tsx";
import { Column, Title } from "~/features/add/column.tsx";
import type { AddResult } from "~/lib/add-checks.ts";
import { rootRoute } from "./__root.tsx";

export const addRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/add",
  // `/add?server=<host>`, from the invite step: the field is filled and the checks run on load.
  validateSearch: z.object({ server: z.string().optional().catch(undefined) }),
  component: Add,
});

function Add() {
  const { server } = addRoute.useSearch();
  const navigate = useNavigate();
  const [passed, setPassed] = useState<Extract<AddResult, { ok: true }> | null>(null);
  return (
    <Column>
      <Title>{ADD.title}</Title>
      <p className="mb-6 text-sm text-muted-foreground">{ADD.intro}</p>
      {passed ? (
        <Checked result={passed} />
      ) : (
        <AddForm
          initialServer={server}
          onAdded={setPassed}
          // Back to the last workspace: `/` opens the first one, or first run if there is none.
          onCancel={() => navigate({ to: "/" })}
          onOpenExisting={(host) => navigate({ href: `/w/${host}` })}
        />
      )}
    </Column>
  );
}
