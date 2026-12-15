/**
 * "Focus moves to the Restore button in the notice" after End (design §5.2). The End button (or the menu that ended
 * the session) is gone by the time the notice mounts, so ending leaves a short-lived claim that the Restore button for
 * that agent takes when it mounts. A module store, as the confirm hosts are: the claimant has unmounted.
 */
const CLAIM_MS = 5000;
let claim: { ref: string; until: number } | undefined;

/** Called as an End succeeds: the next Restore button for `ref` to mount takes focus. */
export function claimRestoreFocus(ref: string): void {
  claim = { ref, until: Date.now() + CLAIM_MS };
}

/** Whether a claim for `ref` is waiting (the confirm dialog then leaves focus for the Restore button to take). */
export function hasRestoreClaim(ref: string): boolean {
  return claim?.ref === ref && Date.now() < claim.until;
}

/** True once for the claimed agent, within a few seconds of the End. */
export function takeRestoreFocus(ref: string): boolean {
  const mine = claim?.ref === ref && Date.now() < claim.until;
  if (mine) claim = undefined;
  return mine;
}
