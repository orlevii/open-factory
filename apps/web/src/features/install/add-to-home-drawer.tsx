import { Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { closeAddToHome, useAddToHomeOpen } from "./install-state";

const STEPS = [
  {
    key: "share",
    body: (
      <>
        <span className="block text-[0.875rem] font-medium">
          Tap Share{" "}
          <Share
            aria-hidden="true"
            className="inline size-4 align-text-bottom text-muted-foreground"
          />
        </span>
        <span className="block text-[0.8125rem] text-muted-foreground">
          In Safari, the square with an arrow, at the bottom of the screen.
        </span>
      </>
    ),
  },
  {
    key: "add",
    body: (
      <>
        <span className="block text-[0.875rem] font-medium">Choose Add to Home Screen</span>
        <span className="block text-[0.8125rem] text-muted-foreground">
          Scroll down in the list if you don't see it.
        </span>
      </>
    ),
  },
  {
    key: "open",
    body: (
      <>
        <span className="block text-[0.875rem] font-medium">
          Open Open Factory from your Home Screen
        </span>
        <span className="block text-[0.8125rem] text-muted-foreground">
          It starts signed out: sign in again, then turn on Notifications.
        </span>
      </>
    ),
  },
];

const LIST = (
  <ol>
    {STEPS.map(({ key, body }, i) => (
      <li
        key={key}
        className="flex min-h-14 items-start gap-3 border-b border-border px-2 py-3 last:border-b-0"
      >
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-[0.8125rem] text-muted-foreground tabular-nums"
        >
          {i + 1}
        </span>
        <span className="min-w-0 flex-1">{body}</span>
      </li>
    ))}
  </ol>
);

/** The iPhone "Show me" sheet (docs/designs/pwa-ux.md §1). Mounted once in the app shell. */
export function AddToHomeDrawer() {
  const open = useAddToHomeOpen();
  return (
    <Drawer open={open} onOpenChange={(next) => !next && closeAddToHome()}>
      <DrawerContent>
        <DrawerHeader>
          {/* Archivo's word space reads shut after "d" at 16px/600 (2.84px measured), so this title opens it
              to ~4.1px. Issue #273: a type-system follow-up sets the word space of Archivo headings
              everywhere (font-heading, recorded in DESIGN.md Typography); this scoped class goes then. */}
          <DrawerTitle className="[word-spacing:0.08em]">Add to Home Screen</DrawerTitle>
        </DrawerHeader>
        <DrawerDescription className="sr-only">Three steps in Safari.</DrawerDescription>
        <DrawerBody>{LIST}</DrawerBody>
        <DrawerFooter>
          <Button onClick={closeAddToHome}>Done</Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
