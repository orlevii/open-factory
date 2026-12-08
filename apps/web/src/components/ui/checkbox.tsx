import * as React from "react"
import { cn } from "cn"
import { Checkbox as CheckboxPrimitive } from "radix-ui"
import { CheckIcon } from "lucide-react"

/**
 * `held`: a checkbox that keeps its shape and stays focusable, but ignores click and Space (`aria-disabled`, not
 * `disabled`, so focus and its description still reach it). It takes the disabled look and no opacity fade.
 */
function Checkbox({
  className,
  held,
  onClick,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root> & { held?: boolean }) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      aria-disabled={held || undefined}
      onClick={
        held
          ? (e) => {
              // Radix skips its own toggle when the click is default-prevented; Space clicks the button too.
              e.preventDefault();
            }
          : onClick
      }
      className={cn(
        "peer relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input transition-colors bg-card after:absolute after:-inset-x-3 after:-inset-y-2 disabled:cursor-not-allowed disabled:border-border disabled:bg-transparent disabled:data-checked:border-transparent disabled:data-checked:bg-muted-foreground disabled:data-checked:text-card aria-[disabled=true]:cursor-not-allowed aria-[disabled=true]:border-border aria-[disabled=true]:bg-transparent aria-invalid:border-destructive aria-invalid:aria-checked:border-primary dark:aria-invalid:border-destructive/50 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none [&>svg]:size-3.5"
      >
        <CheckIcon />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
