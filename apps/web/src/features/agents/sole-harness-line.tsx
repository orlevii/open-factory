import { HARNESSES } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { ReadOnlyLine } from "@/components/read-only-line";
import { harnessesQueryOptions } from "@/features/settings/api";

/** With exactly one harness installed there is nothing to choose (spec §17.1): "Harness · Claude Code", read-only. */
export function SoleHarnessLine() {
  const installed = useQuery(harnessesQueryOptions).data?.filter((h) => h.installed);
  const only = installed?.length === 1 ? installed[0] : undefined;
  if (!only) return null;
  return <ReadOnlyLine label="Harness">{HARNESSES[only.id].label}</ReadOnlyLine>;
}
