import type { skillStateSchema } from "@open-factory/shared";
import type { z } from "zod";

/** A skill whose files the server will list and open: usable, or merely hidden from agents. Any other state 409s. */
export const isReadableState = (state: z.infer<typeof skillStateSchema>) =>
  state === "ok" || state === "hidden";
