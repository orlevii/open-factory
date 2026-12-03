import { Switch as SwitchPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "cn";

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "group relative h-5 w-9 shrink-0 after:absolute after:-inset-x-0.5 after:-inset-y-2.5 rounded-full border border-input bg-card transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-4 translate-x-0.5 rounded-full bg-muted-foreground transition-transform data-[state=checked]:translate-x-[1.125rem] data-[state=checked]:bg-background group-disabled:bg-border" />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
