import { HARNESS_NOT_INSTALLED, HARNESSES, type HarnessId } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { ReadOnlyLine } from "@/components/read-only-line";
import { harnessesQueryOptions } from "@/features/settings/api";
import { FORM_MSG } from "@/lib/form-messages.ts";

/**
 * The harness a blank create names: the one installed on this server, or undefined (not loaded, none installed, or
 * several: a choice no form offers yet). `refusal` says why there is none, for the submit that can't name one.
 */
export function useSoleHarness(): { id: HarnessId | undefined; refusal: string } {
  const list = useQuery(harnessesQueryOptions).data;
  const installed = list?.filter((h) => h.installed);
  const only = installed?.length === 1 ? installed[0] : undefined;
  if (only) return { id: only.id, refusal: "" };
  if (list && list.length === 1) {
    const [h] = list;
    if (h) return { id: undefined, refusal: HARNESS_NOT_INSTALLED(HARNESSES[h.id].label) };
  }
  return { id: undefined, refusal: list ? "Pick a harness." : FORM_MSG.unreachable };
}

/** With exactly one harness installed there is nothing to choose (spec §17.1): "Harness · Claude Code", read-only. */
export function SoleHarnessLine() {
  const { id } = useSoleHarness();
  if (!id) return null;
  return <ReadOnlyLine label="Harness">{HARNESSES[id].label}</ReadOnlyLine>;
}
