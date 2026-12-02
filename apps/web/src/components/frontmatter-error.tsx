import { CircleAlert } from "lucide-react";
import { visibleControls } from "@/components/untrusted-text";

/** SKILL.md has a `---` block that doesn't parse: the Overview's line and the one above the Source editor. */
export function FrontmatterError({ error }: { error: string }) {
  return (
    <p className="flex items-start gap-2 text-[0.8125rem]">
      <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {`SKILL.md frontmatter doesn't parse: ${visibleControls(error)}`}
      </span>
    </p>
  );
}
