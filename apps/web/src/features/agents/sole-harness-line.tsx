import { ApiError, HARNESS_NOT_INSTALLED, HARNESSES, type HarnessId } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { ReadOnlyLine } from "@/components/read-only-line";
import { Skeleton } from "@/components/ui/skeleton";
import { harnessesQueryOptions } from "@/features/settings/api";
import { FORM_MSG } from "@/lib/form-messages.ts";

/**
 * The harness a blank create names: the one installed on this server, or undefined (not loaded, none installed, or
 * several: a choice no form offers yet). `loading` is the request still in flight; `refusal` says why there is none,
 * for the submit that can't name one (the server's own message when it answered with an error, else "unreachable").
 */
export function useSoleHarness(): { id: HarnessId | undefined; refusal: string; loading: boolean } {
  const query = useQuery(harnessesQueryOptions);
  const list = query.data;
  const installed = list?.filter((h) => h.installed);
  const only = installed?.length === 1 ? installed[0] : undefined;
  if (only) return { id: only.id, refusal: "", loading: false };
  if (list && list.length === 1) {
    const [h] = list;
    if (h)
      return {
        id: undefined,
        refusal: HARNESS_NOT_INSTALLED(HARNESSES[h.id].label),
        loading: false,
      };
  }
  if (list) return { id: undefined, refusal: "Pick a harness.", loading: false };
  if (query.isError)
    return {
      id: undefined,
      refusal: query.error instanceof ApiError ? query.error.message : FORM_MSG.unreachable,
      loading: false,
    };
  return {
    id: undefined,
    refusal: "Still checking the installed harnesses. Try again in a moment.",
    loading: true,
  };
}

/** With exactly one harness installed there is nothing to choose (spec §17.1): "Harness · Claude Code", read-only. */
export function SoleHarnessLine() {
  const { id, loading } = useSoleHarness();
  // The line keeps its height while the list loads, so nothing jumps when it lands.
  if (loading)
    return (
      <ReadOnlyLine label="Harness">
        <Skeleton
          role="status"
          aria-busy="true"
          aria-label="Loading the harness"
          className="inline-block h-3 w-24 rounded-sm align-middle"
        />
      </ReadOnlyLine>
    );
  if (!id) return null;
  return <ReadOnlyLine label="Harness">{HARNESSES[id].label}</ReadOnlyLine>;
}
