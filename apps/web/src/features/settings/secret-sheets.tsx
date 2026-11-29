import type { SecretSummary } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { SheetBody, SheetFooter } from "@/components/ui/sheet";
import { notify } from "@/components/ui/toaster";
import { BodySkeleton } from "@/features/sheets/body-skeleton";
import type { BodyProps } from "@/features/sheets/sheet-bodies";
import { secretsQueryOptions } from "./api";
import { EditSecretForm } from "./forms/edit-secret-form";
import { ReplaceSecretValueForm } from "./forms/replace-secret-value-form";

/** The secret a sheet is about, read from the list (never a snapshot taken at open), or what to show instead. */
function SecretBody({
  secretKey,
  kind,
  close,
  children,
}: {
  secretKey: string;
  kind: "edit-secret" | "replace-secret";
  close(): void;
  children(secret: SecretSummary): React.ReactNode;
}) {
  const query = useQuery(secretsQueryOptions);
  const secret = query.data?.find((s) => s.key === secretKey);
  if (secret) return children(secret);
  if (!query.data && !query.isError) return <BodySkeleton kind={kind} />;
  return (
    <>
      <SheetBody className="text-sm">
        <p role="status">
          {query.data ? "This secret no longer exists." : "Couldn't load this secret."}
        </p>
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="ghost" onClick={close}>
          Close
        </Button>
      </SheetFooter>
    </>
  );
}

export function EditSecretSheet({ spec, close }: BodyProps<{ kind: "edit-secret"; key: string }>) {
  return (
    <SecretBody secretKey={spec.key} kind="edit-secret" close={close}>
      {(secret) => (
        <EditSecretForm
          secret={secret}
          onCancel={close}
          onDone={(s) => {
            close();
            notify({ text: `Saved ${s.displayName}.` });
          }}
        />
      )}
    </SecretBody>
  );
}

export function ReplaceSecretSheet({
  spec,
  close,
}: BodyProps<{ kind: "replace-secret"; key: string }>) {
  return (
    <SecretBody secretKey={spec.key} kind="replace-secret" close={close}>
      {(secret) => (
        <ReplaceSecretValueForm
          secret={secret}
          onCancel={close}
          onDone={(s) => {
            close();
            notify({ text: `Replaced the value of ${s.displayName}.` });
          }}
        />
      )}
    </SecretBody>
  );
}
