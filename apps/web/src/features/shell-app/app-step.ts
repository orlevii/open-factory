/**
 * The "Open in the Brownie app" step is shown once, right after an invite sign-up. A sign-up arms it, the route lets
 * a visit through only while it is armed, and leaving the step (either button, or the page going away) disarms it,
 * so a reload or the back button never shows it again. In memory on purpose: a fresh page load is "not just signed up".
 */
let armed = false;

export function armAppStep(): void {
  armed = true;
}

export function appStepArmed(): boolean {
  return armed;
}

export function disarmAppStep(): void {
  armed = false;
}
