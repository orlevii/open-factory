import { visibleControls } from "@/components/untrusted-text";

export function BrokenLink({ target }: { target: string }) {
  return (
    <p className="py-2 text-sm text-muted-foreground break-words">
      Link target missing: {visibleControls(target)}
    </p>
  );
}
