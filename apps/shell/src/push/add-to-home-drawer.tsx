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
import { ADD_TO_HOME } from "~/copy.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";

/**
 * The iPhone "Add to Home Screen" how-to (the PWA design's sheet, in the shell's own markup): three numbered rows
 * and Done, no images. Rendered once in the layout; `state.addToHomeOpen` opens it.
 */
export function AddToHomeDrawer() {
  const { state, actions } = useWorkspaces();
  return (
    <Drawer open={state.addToHomeOpen} onOpenChange={actions.setAddToHomeOpen}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>{ADD_TO_HOME.title}</DrawerTitle>
        </DrawerHeader>
        <DrawerDescription className="sr-only">{ADD_TO_HOME.description}</DrawerDescription>
        <DrawerBody>
          <ol>
            {ADD_TO_HOME.steps.map((step, i) => (
              <li
                key={step.title}
                className="flex min-h-14 items-start gap-3 border-b border-border px-2 py-3 last:border-b-0"
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-[0.8125rem] text-muted-foreground tabular-nums"
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.875rem] font-medium">
                    {step.title}
                    {i === 0 ? (
                      <>
                        {" "}
                        <Share
                          aria-hidden="true"
                          className="inline size-4 align-text-bottom text-muted-foreground"
                        />
                      </>
                    ) : null}
                  </span>
                  <span className="block text-[0.8125rem] text-muted-foreground">{step.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </DrawerBody>
        <DrawerFooter>
          <Button onClick={() => actions.setAddToHomeOpen(false)}>{ADD_TO_HOME.done}</Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
