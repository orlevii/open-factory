import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { chiefOfStaffOf, goToChief } from "@/features/chief-of-staff/chief-slot";
import { newTask } from "@/features/tasks/actions";
import { useShortcut } from "@/lib/shortcuts";
import { setShortcutsSheetOpen, toggleShortcutsSheet } from "./sheet-store";
import { SHORTCUTS_SHEET_ID, ShortcutsSheet } from "./shortcuts-sheet";

/** Below 768 the sheet is a modal drawer, and `?` still closes it; behind any other modal it stays blocked. */
const ownsSheet = (modal: Element) => modal.id === SHORTCUTS_SHEET_ID;

/** Registers the app-wide single-key bindings (§10.3) and hosts the sheet that lists them. Matching
 *  is on `event.key`, so `?` works on layouts where it needs Shift. */
export function GlobalShortcuts() {
  const navigate = useNavigate();
  const router = useRouter();
  const qc = useQueryClient();
  useShortcut("g i", () => void navigate({ to: "/inbox" }));
  useShortcut("g t", () => void navigate({ to: "/tasks" }));
  useShortcut("g p", () => void navigate({ to: "/profiles" }));
  useShortcut("g x", () => void navigate({ to: "/kits" }));
  useShortcut("g k", () => void navigate({ to: "/skills" }));
  useShortcut("g s", () => void navigate({ to: "/schedules" }));
  useShortcut("g u", () => void navigate({ to: "/usage" }));
  useShortcut("g a", () => void navigate({ to: "/agents" }));
  // Its chat, or onboarding's step 2 while there is none.
  useShortcut("g c", () => void goToChief(navigate, chiefOfStaffOf(qc)));
  useShortcut("c", () => newTask(router));
  useShortcut("?", toggleShortcutsSheet, { allowInModal: ownsSheet });
  // Leaving the shell (sign-out) closes it, so the next shell doesn't open with it.
  useEffect(() => () => setShortcutsSheetOpen(false), []);
  return <ShortcutsSheet />;
}
