import type { SecretSummary } from "@open-factory/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ErrorLine } from "@/components/error-line";
import { InlineOutcome } from "@/components/inline-outcome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDay } from "@/features/session/format";
import { secretsQueryOptions, useDeleteSecret } from "@/features/settings/api";
import {
  focusOutcome,
  monoClass,
  RowLine,
  SettingsList,
  SettingsSection,
  smallClass,
  TimeAgo,
} from "@/features/settings/shared";
import {
  closeSheet,
  openSheet,
  openSheetForResult,
  returnFocusAfterChild,
} from "@/features/sheets/sheet-store";
import { DeleteSecretDialog } from "./delete-secret-dialog";
import { SecretUsersPeek } from "./secret-users-peek";

type Outcome = { tone: "success" | "error" | "pending"; content: ReactNode; focusKey?: number };

const matches = (s: SecretSummary, q: string) =>
  s.displayName.toLowerCase().includes(q) || s.key.includes(q);

export function SecretsSection({ addSecret }: { addSecret?: string }) {
  const query = useQuery({ ...secretsQueryOptions, refetchOnMount: false }); // the settings loader just fetched it
  const { data } = query;
  const qc = useQueryClient();
  const remove = useDeleteSecret();
  const [outcome, setOutcome] = useState<Outcome>();
  // Only the key is held: the dialog reads the secret from the list, so its count and users stay current.
  const [confirmKey, setConfirmKey] = useState<string>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [search, setSearch] = useState("");
  const deleted = useRef(false);

  // Add secret is a sheet over this page. Its result (the new key) names the row to return focus to.
  const openAdd = useCallback(
    (name: string) => {
      setOutcome(undefined);
      openSheetForResult({ kind: "add-secret", name }, (key) => {
        const added = qc
          .getQueryData<SecretSummary[]>(secretsQueryOptions.queryKey)
          ?.find((s) => s.key === key);
        setOutcome({ tone: "success", content: `Added ${added?.displayName ?? key}.` });
        returnFocusAfterChild(
          () =>
            document.getElementById(`secret-edit-button-${key}`) ??
            document.getElementById("secrets-add"),
        );
      });
    },
    [qc],
  );

  // ?addSecret=NAME (a link from New agent's warnings, now or later) opens the sheet with that display name. Only once
  // the list is loaded: a taken key is refused on the Key line, which needs the keys.
  const loaded = data !== undefined;
  useEffect(() => {
    if (!addSecret || !loaded) return;
    closeSheet(); // a later link replaces an open Add secret rather than stacking over it
    openAdd(addSecret);
  }, [addSecret, loaded, openAdd]);

  const confirming = confirmKey === undefined ? undefined : data?.find((s) => s.key === confirmKey);
  const secrets = data ?? [];
  const q = search.trim().toLowerCase();
  const shown = q ? secrets.filter((s) => matches(s, q)) : secrets;

  const addButton = (
    <Button id="secrets-add" type="button" variant="ghost" onClick={() => openAdd("")}>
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
      {data && secrets.length === 0 && (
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
                          onClick={() => openSheet({ kind: "edit-secret", key: s.key })}
                        >
                          Edit
                        </Button>
                        <Button
                          id={`secret-replace-button-${s.key}`}
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => openSheet({ kind: "replace-secret", key: s.key })}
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
                            setConfirmKey(s.key);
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
                    {s.provided && (
                      // Chief of Staff design §10.7: who provided it through a form, and the day. A line of its own
                      // under the name (from md, under the row's metadata), so the rest of the row lays out as it
                      // does without it.
                      <span
                        className={`${smallClass} -mt-0.5 min-w-0 basis-full text-muted-foreground [overflow-wrap:anywhere] md:order-last`}
                      >
                        Provided by {s.provided.by} ·{" "}
                        <time
                          dateTime={s.provided.at}
                          title={new Date(s.provided.at).toLocaleString()}
                        >
                          {formatDay(new Date(s.provided.at), new Date())}
                        </time>
                      </span>
                    )}
                    {/* Under md the name column has no fixed width, so beside it these facts started at a different x
                        on every row: there they are one line of their own under the name ("Updated … · 1 agent");
                        from md, `contents` lets the two parts sit in the row as their own items again. */}
                    <span
                      className={`${smallClass} min-w-0 basis-full text-muted-foreground md:contents`}
                    >
                      <span>
                        Updated <TimeAgo iso={s.updatedAt} />
                      </span>
                      <span aria-hidden="true" className="md:hidden">
                        {" · "}
                      </span>
                      <span className={smallClass}>
                        <SecretUsersPeek secret={s} />
                      </span>
                    </span>
                  </RowLine>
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
      {data && secrets.length > 0 && <div>{addButton}</div>}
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
