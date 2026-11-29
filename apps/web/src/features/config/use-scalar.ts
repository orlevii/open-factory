import { useCallback } from "react";
import { type ConfigField, FIELD_PATHS } from "./fields";
import { useConfigScope } from "./scope";
import { readAt } from "./tolerant";

/** The unset item of a scalar Select: Radix forbids "" as an item value. */
export const INHERIT = "__inherit";

/**
 * A scalar field's read and write: its raw value in the config doc and a stable setter. `undefined` removes the key
 * (the value is then the layer below's: the factory default for an agent, Claude Code's for a template).
 */
export function useScalar(field: ConfigField) {
  const scope = useConfigScope();
  const path = FIELD_PATHS[field];
  const own = readAt(scope.state.doc, path);
  const { update } = scope.actions;
  const set = useCallback((v: unknown) => update(path, () => v), [update, path]);
  return { scope, path, own, set };
}
