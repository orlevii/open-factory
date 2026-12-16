import { createRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { ADD } from "~/copy.ts";
import { AddForm } from "~/features/add/add-form.tsx";
import { Column, Title } from "~/features/add/column.tsx";
import { useWorkspaces } from "~/workspaces/provider.tsx";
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
  const { actions } = useWorkspaces();
  return (
    <Column>
      <Title>{ADD.title}</Title>
      <p className="mb-6 text-sm text-muted-foreground">{ADD.intro}</p>
      <AddForm
        initialServer={server}
        // A passing server opens as the pending add (its sign-in is the frame's own page); it is stored once signed in.
        onAdded={(r) => actions.add(r)}
        // Back to the last workspace: `/` opens the first one, or first run if there is none.
        onCancel={() => navigate({ to: "/" })}
        onOpenExisting={(host) => actions.open(host)}
      />
    </Column>
  );
}
