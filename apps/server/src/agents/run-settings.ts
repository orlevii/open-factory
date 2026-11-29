import type { FactorySettings } from "../settings/factory-settings.ts";

/** The factory's side of the run-settings chain (spec §7.1): what an agent that sets none of its own follows. */
export type RunDefaults = {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  image: string;
  warmWindowMinutes: number;
  credential?: string;
};

/** Reads `FactorySettings` on every call, so a change reaches the next resolve; the image falls back to `FACTORY_DEFAULT_IMAGE`. */
export const runDefaultsFrom =
  (settings: Pick<FactorySettings, "get">, factoryDefaultImage: string) => (): RunDefaults => {
    const s = settings.get();
    return {
      ...(s.defaultModel ? { model: s.defaultModel } : {}),
      ...(s.defaultEffort ? { effort: s.defaultEffort } : {}),
      image: s.defaultImage ?? factoryDefaultImage,
      warmWindowMinutes: s.warmWindowMinutes,
      ...(s.defaultCredential ? { credential: s.defaultCredential } : {}),
    };
  };
