import { ApiError, HARNESS_NOT_INSTALLED, HARNESSES, type HarnessId } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { FieldNote } from "@/components/field-note";
import { ReadOnlyLine } from "@/components/read-only-line";
import { Skeleton } from "@/components/ui/skeleton";
import { harnessesQueryOptions } from "@/features/settings/api";
import { FORM_MSG } from "@/lib/form-messages.ts";

/**
 * The harness a blank create names: the one installed on this server, or undefined (not loaded, none installed, or
 * several: a choice no form offers yet). `loading` is the request still in flight; `refusal` says why there is none,
 * for the submit that can't name one (the server's own message when it answered with an error, else "unreachable").
 */
export function useSoleHarness(): {
  id: HarnessId | undefined;
  refusal: string;
  loading: boolean;
  /** The only known harness isn't installed: nothing can be created, and the line says so itself. */
  none: boolean;
  /** The label of the one known harness when it isn't installed (`none`): the line keeps naming it. */
  label: string;
} {
  const query = useQuery(harnessesQueryOptions);
  const list = query.data;
  const installed = list?.filter((h) => h.installed);
  const only = installed?.length === 1 ? installed[0] : undefined;
  if (only) return { id: only.id, refusal: "", loading: false, none: false, label: "" };
  if (list && list.length === 1) {
    const [h] = list;
    if (h)
      return {
        id: undefined,
        refusal: HARNESS_NOT_INSTALLED(HARNESSES[h.id].label),
        loading: false,
        none: true,
        label: HARNESSES[h.id].label,
      };
  }
  if (list)
    return { id: undefined, refusal: "Pick a harness.", loading: false, none: false, label: "" };
  if (query.isError)
    return {
      id: undefined,
      refusal: query.error instanceof ApiError ? query.error.message : FORM_MSG.unreachable,
      loading: false,
      none: false,
      label: "",
    };
  return {
    id: undefined,
    refusal: "Still checking the installed harnesses. Try again in a moment.",
    loading: true,
    none: false,
    label: "",
  };
}

/**
 * With exactly one harness installed there is nothing to choose (spec §17.1): "Harness · Claude Code", read-only.
 * While the list loads the line is a placeholder; a refused Create (`attempted`) says why under it, and the note
 * clears itself when the check finishes. With the one known harness not installed the line keeps its name and the
 * note under it is a standing warning (like Settings → Credentials) that becomes the crimson alert once Create is
 * pressed (a validation error shows on leave or submit, never on open). With several harnesses and none installed
 * there is no one name to show: no line, and Create says "Pick a harness.".
 */
export function SoleHarnessLine({ attempted = false }: { attempted?: boolean }) {
  const { id, loading, none, label, refusal } = useSoleHarness();
  // The line keeps its height while the list loads, so nothing jumps when it lands.
  if (loading || none)
    return (
      <div className="grid gap-0.5">
        <ReadOnlyLine
          label="Harness"
          describedBy={none || attempted ? "harness-line-error" : undefined}
        >
          {loading ? (
            <Skeleton
              role="status"
              aria-busy="true"
              aria-label="Loading the harness"
              className="inline-block h-3 w-24 rounded-sm align-middle"
            />
          ) : (
            label
          )}
        </ReadOnlyLine>
        {/* Mounted with the line, so a note appearing in it is announced. The key remounts the note when the warning
            escalates to the alert on a press, so the same sentence is announced again. */}
        <div role="status">
          {none ? (
            attempted ? (
              <FieldNote key="alert" id="harness-line" error={refusal} />
            ) : (
              <FieldNote key="warning" id="harness-line" warning={refusal} />
            )
          ) : (
            <FieldNote id="harness-line" error={attempted ? refusal : undefined} />
          )}
        </div>
      </div>
    );
  if (!id) return null;
  return <ReadOnlyLine label="Harness">{HARNESSES[id].label}</ReadOnlyLine>;
}
