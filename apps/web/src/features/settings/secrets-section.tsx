import type { SecretSummary } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { ErrorLine } from "@/components/error-line";
import { InlineOutcome } from "@/components/inline-outcome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { secretsQueryOptions, useDeleteSecret } from "@/features/settings/api";
import {
  focusOutcome,
  monoClass,
  RowLine,
  SettingsList,
  SettingsSection,
  smallClass,
  TimeAgo,
  useFocusLater,
} from "@/features/settings/shared";
import { DeleteSecretDialog } from "./delete-secret-dialog";
import { AddSecretForm } from "./forms/add-secret-form";
import { EditSecretForm } from "./forms/edit-secret-form";
import { ReplaceSecretValueForm } from "./forms/replace-secret-value-form";
import { SecretUsersPeek } from "./secret-users-peek";

type Outcome = { tone: "success" | "error" | "pending"; content: ReactNode; focusKey?: number };
type Open = { kind: "edit" | "replace"; key: string };

const matches = (s: SecretSummary, q: string) =>
  s.displayName.toLowerCase().includes(q) || s.key.includes(q);

export function SecretsSection({ addSecret }: { addSecret?: string }) {
  const query = useQuery({ ...secretsQueryOptions, refetchOnMount: false }); // the settings loader just fetched it
  const { data } = query;
  const remove = useDeleteSecret();
  const focusLater = useFocusLater();
  const [adding, setAdding] = useState(Boolean(addSecret));
  const [prefill, setPrefill] = useState(addSecret ?? "");
  const [outcome, setOutcome] = useState<Outcome>();
  const [rowOutcome, setRowOutcome] = useState<Record<string, Outcome>>({});
  const [open, setOpen] = useState<Open>();
  const [confirming, setConfirming] = useState<SecretSummary>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [search, setSearch] = useState("");
  const deleted = useRef(false);

  // A later link to ?addSecret=NAME (while already here) opens the form with that display name. Adjusted
  // during render, so the form opens in the same pass rather than after an effect.
  const [seen, setSeen] = useState(addSecret);
  if (addSecret && addSecret !== seen) {
    setSeen(addSecret);
    setPrefill(addSecret);
    setAdding(true);
  }

  const setRow = (key: string, o: Outcome | undefined) =>
    setRowOutcome((x) => {
      const next = { ...x };
      if (o) next[key] = o;
      else delete next[key];
      return next;
    });

  const secrets = data ?? [];
  const q = search.trim().toLowerCase();
  const shown = q ? secrets.filter((s) => matches(s, q)) : secrets;

  const addButton = (
    <Button
      id="secrets-add"
      type="button"
      variant="ghost"
      onClick={() => {
        setOutcome(undefined);
        setAdding(true);
      }}
    >
      <Plus aria-hidden="true" data-icon="inline-start" />
      Add secret
    </Button>
  );

  return (
    <SettingsSection
      id="secrets"
      title="Secrets"
      description="Environment variables agents receive when their configuration lists them. Values can't be viewed after saving."
    >
      {!data && query.isError && (
        <ErrorLine text="Couldn't load secrets." onRetry={() => void query.refetch()} />
      )}
      {data && secrets.length === 0 && !adding && (
        <div className="grid justify-items-start gap-2">
          <p className="text-sm text-muted-foreground">No secrets yet.</p>
          {addButton}
        </div>
      )}
      {data && secrets.length > 0 && (
        <>
          <Input
            type="search"
            aria-label="Search secrets"
            placeholder="Search secrets"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoComplete="off"
            className="h-9 max-w-xs"
          />
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">No matches.</p>
          ) : (
            <SettingsList>
              {shown.map((s) => (
                <li
                  key={s.key}
                  data-name={s.key}
                  className="grid grid-cols-[minmax(0,1fr)] gap-1 px-2 py-1.5"
                >
                  <RowLine
                    actions={
                      <>
                        <Button
                          id={`secret-edit-button-${s.key}`}
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setRow(s.key, undefined);
                            setOpen({ kind: "edit", key: s.key });
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          id={`secret-replace-button-${s.key}`}
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setRow(s.key, undefined);
                            setOpen({ kind: "replace", key: s.key });
                          }}
                        >
                          Replace value
                        </Button>
                        <Button
                          id={`secret-delete-button-${s.key}`}
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            deleted.current = false;
                            setConfirming(s);
                            setConfirmOpen(true);
                          }}
                        >
                          Delete…
                        </Button>
                      </>
                    }
                  >
                    <span className="grid min-w-0 gap-0.5 md:w-64 md:shrink-0">
                      <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                        {s.displayName}
                      </span>
                      <span
                        className={`${monoClass} min-w-0 text-muted-foreground [overflow-wrap:anywhere]`}
                      >
                        {s.key}
                      </span>
                    </span>
                    <span className={`${smallClass} text-muted-foreground`}>
                      Updated <TimeAgo iso={s.updatedAt} />
                    </span>
                    <span className={smallClass}>
                      <SecretUsersPeek secret={s} />
                    </span>
                  </RowLine>
                  <InlineOutcome
                    tone={rowOutcome[s.key]?.tone}
                    focusKey={rowOutcome[s.key]?.focusKey}
                  >
                    {rowOutcome[s.key]?.content}
                  </InlineOutcome>
                  {open?.key === s.key && open.kind === "edit" && (
                    <EditSecretForm
                      frame="inline"
                      secret={s}
                      onCancel={() => {
                        setOpen(undefined);
                        focusLater(`secret-edit-button-${s.key}`);
                      }}
                      onDone={() => {
                        setOpen(undefined);
                        setRow(s.key, { tone: "success", content: "Saved.", focusKey: Date.now() });
                      }}
                    />
                  )}
                  {open?.key === s.key && open.kind === "replace" && (
                    <ReplaceSecretValueForm
                      secret={s}
                      onCancel={() => {
                        setOpen(undefined);
                        focusLater(`secret-replace-button-${s.key}`);
                      }}
                      onDone={() => {
                        setOpen(undefined);
                        setRow(s.key, {
                          tone: "success",
                          content: "Value replaced.",
                          focusKey: Date.now(),
                        });
                      }}
                    />
                  )}
                </li>
              ))}
            </SettingsList>
          )}
        </>
      )}
      {/* Empty, it takes no space; it stays mounted so its text is announced. */}
      <div id="secrets-outcome" className="[&:not(:has([tabindex]))]:-mt-3">
        <InlineOutcome tone={outcome?.tone} focusKey={outcome?.focusKey}>
          {outcome?.content}
        </InlineOutcome>
      </div>
      {/* Only once the list is loaded: a taken key is refused on the Key line, which needs the keys. */}
      {data && adding ? (
        <AddSecretForm
          frame="inline"
          // A later ?addSecret remounts the open form with the new name and refocuses Value.
          key={prefill}
          initialName={prefill}
          existing={secrets.map((s) => s.key)}
          onCancel={() => {
            setAdding(false);
            setPrefill("");
            focusLater("secrets-add");
          }}
          onDone={(s) => {
            setAdding(false);
            setPrefill("");
            setOutcome({
              tone: "success",
              content: `Added ${s.displayName}.`,
              focusKey: Date.now(),
            });
          }}
        />
      ) : (
        data && secrets.length > 0 && <div>{addButton}</div>
      )}
      {confirming && (
        <DeleteSecretDialog
          secret={confirming}
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          onDelete={async () => {
            await remove.mutateAsync(confirming.key);
            deleted.current = true;
            setOutcome({ tone: "success", content: `Deleted ${confirming.displayName}.` });
          }}
          onCloseAutoFocus={(e) => {
            // No Radix trigger to return to: back to Delete…, or, after a delete (the row is gone),
            // to the outcome line.
            e.preventDefault();
            if (deleted.current) focusOutcome("secrets-outcome");
            else document.getElementById(`secret-delete-button-${confirming.key}`)?.focus();
          }}
        />
      )}
    </SettingsSection>
  );
}
