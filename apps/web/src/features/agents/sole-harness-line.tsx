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
} {
  const query = useQuery(harnessesQueryOptions);
  const list = query.data;
  const installed = list?.filter((h) => h.installed);
  const only = installed?.length === 1 ? installed[0] : undefined;
  if (only) return { id: only.id, refusal: "", loading: false, none: false };
  if (list && list.length === 1) {
    const [h] = list;
    if (h)
      return {
        id: undefined,
        refusal: HARNESS_NOT_INSTALLED(HARNESSES[h.id].label),
        loading: false,
        none: true,
      };
  }
  if (list) return { id: undefined, refusal: "Pick a harness.", loading: false, none: false };
  if (query.isError)
    return {
      id: undefined,
      refusal: query.error instanceof ApiError ? query.error.message : FORM_MSG.unreachable,
      loading: false,
      none: false,
    };
  return {
    id: undefined,
    refusal: "Still checking the installed harnesses. Try again in a moment.",
    loading: true,
    none: false,
  };
}

/**
 * With exactly one harness installed there is nothing to choose (spec §17.1): "Harness · Claude Code", read-only.
 * While the list loads the line is a placeholder; a refused Create (`attempted`) says why under it, and the note
 * clears itself when the check finishes. With nothing installed the same note slot carries the server's sentence.
 */
export function SoleHarnessLine({ attempted = false }: { attempted?: boolean }) {
  const { id, loading, none, refusal } = useSoleHarness();
  const error = none ? refusal : loading && attempted ? refusal : undefined;
  // The line keeps its height while the list loads, so nothing jumps when it lands.
  if (loading || none)
    return (
      <div className="grid gap-0.5">
        <ReadOnlyLine label="Harness" describedBy={error ? "harness-line-error" : undefined}>
          {loading ? (
            <Skeleton
              role="status"
              aria-busy="true"
              aria-label="Loading the harness"
              className="inline-block h-3 w-24 rounded-sm align-middle"
            />
          ) : (
            "None"
          )}
        </ReadOnlyLine>
        {/* Mounted with the line, so a refusal appearing in it is announced (it was the form's alert before). */}
        <div role="status">
          <FieldNote id="harness-line" error={error} />
        </div>
      </div>
    );
  if (!id) return null;
  return <ReadOnlyLine label="Harness">{HARNESSES[id].label}</ReadOnlyLine>;
}
