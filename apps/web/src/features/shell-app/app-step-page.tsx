import { Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AuthColumn } from "@/components/auth-card";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Toaster } from "@/components/ui/toaster";
import { useEmbedded } from "@/lib/embedded";
import { useTeamIdentity } from "@/lib/team-identity";
import { useDocumentTitle } from "@/lib/use-document-title";
import { disarmAppStep } from "./app-step";
import { openInApp } from "./open-in-app";

/** After an invite sign-up, before onboarding (design §9.3): a full-screen step in the auth column. */
export function AppStepPage() {
  const embedded = useEmbedded();
  const team = useTeamIdentity();
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  useDocumentTitle("You're in");
  // Shown once: leaving the page, by a button or any other way, ends it.
  useEffect(() => disarmAppStep, []);

  // Never drawn when the page is framed (the shell is already the app).
  if (embedded) return <Navigate to="/" replace />;

  const open = () => {
    setOpening(true);
    void openInApp().finally(() => setOpening(false));
  };

  return (
    <AuthColumn>
      <h1 className="mb-3 font-heading text-[1.375rem] leading-7 font-bold tracking-[-0.015em]">
        You're in.
      </h1>
      <p className="mb-6 text-[0.8125rem] leading-[1.125rem]">
        Open {team.name === "Brownie" ? "this server" : team.name} in the Brownie app to have all
        your servers in one place, with notifications on your phone.
      </p>
      <div className="flex flex-col gap-2">
        <Button type="button" className="h-9 w-full" disabled={opening} onClick={open}>
          {opening && <Spinner size="text" />}
          Open in the Brownie app
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-9 w-full"
          onClick={() => {
            disarmAppStep();
            void navigate({ to: "/" });
          }}
        >
          Continue in the browser
        </Button>
      </div>
      <p className="mt-6 text-[0.8125rem] text-muted-foreground">
        You can add it to the app later from your account menu.
      </p>
      <Toaster />
    </AuthColumn>
  );
}
