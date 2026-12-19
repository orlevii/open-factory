// TASK7: delete. The web still reads a `runtime` in the payloads (the agent summary, Configure's effective values,
// onboarding, the profile and kit lists); Task 7 gives it the runner (its name, status and capabilities) instead.
/** The payloads' `runtime` field, from the `sandboxed` capability of the runner the agent or profile names. */
export const payloadRuntime = (sandboxed: boolean): "local" | "docker" =>
  sandboxed ? "docker" : "local";
