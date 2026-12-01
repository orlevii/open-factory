import { MSG } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { memo, type ReactNode, useId, useRef } from "react";
import { IssueIcon } from "@/components/code-editor/issue-list";
import { secretsQueryOptions } from "@/features/settings/api";
import { AddSecretForm } from "@/features/settings/forms/add-secret-form";
import { linkClass } from "@/features/settings/shared";
import { withSecret } from "@/features/sheets/add-to-list";
import { useInlineAdd } from "@/features/sheets/inline-add";
import { useViewerIsHuman } from "@/lib/session";
import type { RowNote } from "./config-list";
import { EnvName, EnvRowShell, ItemNote, RemoveButton } from "./env-row-shell";
import { CONFIG_COPY, secretNotSet } from "./messages";

/**
 * A `secrets:` entry (spec §13.0): its env name, then the secret's display name and its key in mono, muted. The value
 * never leaves the server. A key that names no secret is the crimson missing-reference row ("Secret for GH_TOKEN isn't
 * set · Add it"); for a human, Add it opens the inline create with that key.
 */
export const SecretRow = memo(function SecretRow({
  env,
  secretKey,
  index,
  note,
  source,
  readOnly,
  onRemove,
  onAssign,
}: {
  env: string;
  secretKey: string;
  index: number;
  note?: RowNote | undefined;
  /** Line 2 when this mapping overrides a kit's. */
  source?: ReactNode;
  readOnly: boolean;
  onRemove: (env: string, index: number) => void;
  /** Points this entry at a secret's key: Add it assigns the created one, whatever key the form derived. */
  onAssign: (env: string, key: string) => void;
}) {
  const q = useQuery(secretsQueryOptions);
  const human = useViewerIsHuman();
  const create = useInlineAdd({ noun: "secret" });
  const row = useRef<HTMLLIElement & HTMLDivElement>(null);
  const noteId = useId();
  const secret = q.data?.find((s) => s.key === secretKey);
  const missing = q.data !== undefined && secret === undefined;
  // The server says the same of a missing key ("No such secret."): the crimson line says it once.
  const shownNote = missing && note?.message === MSG.noSuchSecret ? undefined : note;
  const describedBy = shownNote ? noteId : undefined;

  return (
    <EnvRowShell
      ref={row}
      envName={env}
      source={source}
      note={
        shownNote || create.open ? (
          <>
            {shownNote ? <ItemNote id={noteId} note={shownNote} /> : null}
            {create.open ? (
              <AddSecretForm
                key={create.round}
                frame="embedded"
                embed={create.embed}
                initialName={create.embed.start.name ?? ""}
                existing={(q.data ?? []).map((s) => s.key)}
                onCancel={create.cancel}
                onDone={(s) =>
                  void create.finish(
                    secretsQueryOptions.queryKey,
                    withSecret(s),
                    () => onAssign(env, s.key),
                    () => row.current?.querySelector<HTMLElement>("button[data-remove]"),
                  )
                }
              />
            ) : null}
          </>
        ) : null
      }
    >
      <EnvName>{env}</EnvName>
      {missing ? (
        <p className="flex min-w-0 items-start gap-1.5 py-1.5 text-[0.8125rem] text-destructive">
          <IssueIcon severity="error" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {secretNotSet(env)}
            {human && !readOnly ? (
              <>
                {" · "}
                <button
                  type="button"
                  className={linkClass}
                  data-skip-validate
                  {...create.triggerProps}
                  // Seeds the display name with the key; whatever key is created is then assigned to this entry.
                  onClick={(e) => create.expand(e.currentTarget, { name: secretKey })}
                >
                  {CONFIG_COPY.addIt}
                </button>
              </>
            ) : (
              <>
                {" · "}
                <Link to="/settings/secrets" className={linkClass}>
                  {CONFIG_COPY.openSecrets}
                </Link>
              </>
            )}
          </span>
        </p>
      ) : (
        <span className="min-w-0 py-1.5 text-[0.8125rem] [overflow-wrap:anywhere]">
          {secret ? <>{secret.displayName} </> : null}
          <span className="font-mono text-muted-foreground">{secretKey}</span>
        </span>
      )}
      {readOnly ? null : (
        <RemoveButton
          label={`Remove secret ${env}`}
          noteId={describedBy}
          onClick={() => onRemove(env, index)}
        />
      )}
    </EnvRowShell>
  );
});
