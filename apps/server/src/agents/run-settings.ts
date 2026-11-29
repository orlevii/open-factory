import type { FactorySettingsValues } from "@open-factory/shared";
import type { FactorySettings } from "../settings/factory-settings.ts";

/** The factory's side of the run-settings chain (spec §7.1): what an agent that sets none of its own follows. */
export type RunDefaults = {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  image: string;
  warmWindowMinutes: number;
  credential?: string;
};

/** The run defaults a set of factory settings gives; the image falls back to `FACTORY_DEFAULT_IMAGE`. */
export const runDefaultsOf = (
  s: FactorySettingsValues,
  factoryDefaultImage: string,
): RunDefaults => ({
  ...(s.defaultModel ? { model: s.defaultModel } : {}),
  ...(s.defaultEffort ? { effort: s.defaultEffort } : {}),
  image: s.defaultImage ?? factoryDefaultImage,
  warmWindowMinutes: s.warmWindowMinutes,
  ...(s.defaultCredential ? { credential: s.defaultCredential } : {}),
});

/** Reads `FactorySettings` on every call, so a change reaches the next resolve. */
export const runDefaultsFrom =
  (settings: Pick<FactorySettings, "get">, factoryDefaultImage: string) => (): RunDefaults =>
    runDefaultsOf(settings.get(), factoryDefaultImage);
