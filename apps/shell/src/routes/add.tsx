import { createRoute, useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { z } from "zod";
import { notify } from "@/components/ui/toaster";
import { ADD } from "~/copy.ts";
import { AddForm } from "~/features/add/add-form.tsx";
import { dropArrivalCode, takeArrivalCode } from "~/features/add/arrival-code.ts";
import { Column, Title } from "~/features/add/column.tsx";
import type { AddResult } from "~/lib/add-checks.ts";
import { claimCode, signOutRemote } from "~/lib/api.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { rootRoute } from "./__root.tsx";

export const addRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/add",
  // `/add?server=<host>`, from the invite step: the field is filled and it stops at Continue. A `#code=` with it
  // was taken out of the address at load (`arrival-code.ts`).
  validateSearch: z.object({ server: z.string().optional().catch(undefined) }),
  component: Add,
});

function Add() {
  const { server } = addRoute.useSearch();
  const navigate = useNavigate();
  const { actions, meta } = useWorkspaces();

  // A passing server opens as the pending add (its sign-in is the frame's own page); it is stored once signed in.
  // With the link's add code it is claimed first, on the origin that just passed the checks, and opens signed in.
  // Cancel leaves this page for good, so a check or claim still in flight must not add anything behind it.
  const cancelled = useRef(false);
  async function added(result: Extract<AddResult, { ok: true }>) {
    if (cancelled.current) return;
    const code = takeArrivalCode(server, result.host);
    if (code === null) return actions.add(result);
    const claim = await claimCode(result.origin, code, meta.fetch);
    // A used, expired or refused code falls back to the frame's own sign-in, silently (spec §5.3).
    if (!claim.ok) return cancelled.current ? undefined : actions.add(result);
    if (cancelled.current) {
      // Cancelled mid-claim: the session it made is ended, nothing is stored.
      await signOutRemote(result.origin, claim.token, meta.fetch);
      return;
    }
    await actions.add(result, claim.token);
    // Plain text: sonner renders the names as text, never markup.
    notify({ text: ADD.claimed(result.info.team.name, claim.user.name, claim.user.email) });
  }

  return (
    <Column>
      <Title>{ADD.title}</Title>
      <p className="mb-6 text-sm text-muted-foreground">{ADD.intro}</p>
      <AddForm
        initialServer={server}
        onAdded={added}
        // Back to the last workspace: `/` opens the first one, or first run if there is none.
        onCancel={() => {
          cancelled.current = true;
          dropArrivalCode();
          navigate({ to: "/" });
        }}
        onOpenExisting={(host) => {
          dropArrivalCode();
          actions.open(host);
        }}
      />
    </Column>
  );
}
