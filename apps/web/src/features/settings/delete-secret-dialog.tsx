import type { SecretSummary } from "@open-factory/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SecretUsersList } from "./secret-users-peek";

/** Users listed before Show all (spec §13.7). */
const CAP = 8;

/** What deleting costs: the agents using it restart and fail to start until it's reassigned (archived ones never start,
 *  so only live agents are counted). Names the users, capped, archived marked. */
export function DeleteSecretDialog({
  secret,
  open,
  onOpenChange,
  onDelete,
  onCloseAutoFocus,
}: {
  secret: SecretSummary;
  open: boolean;
  onOpenChange(open: boolean): void;
  onDelete(): Promise<void>;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const live = secret.usedBy.agents.filter((a) => !a.archived).length;
  const { kits, profiles, agents } = secret.usedBy;
  const body =
    live === 0
      ? "Its value is erased. No running agent uses it."
      : `${live} ${live === 1 ? "agent restarts and fails" : "agents restart and fail"} to start until it's reassigned.`;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${secret.displayName}?`}
      body={body}
      detail={
        kits.length + profiles.length + agents.length > 0 ? (
          <div className="grid gap-1.5 text-[0.8125rem] leading-[1.125rem]">
            <SecretUsersList users={secret.usedBy} limit={CAP} />
          </div>
        ) : null
      }
      confirmLabel="Delete secret"
      pendingLabel="Deleting…"
      onConfirm={onDelete}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
}
