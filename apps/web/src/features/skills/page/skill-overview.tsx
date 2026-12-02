import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { splitFrontmatter } from "@/components/markdown/frontmatter";
import { countHidden, total } from "@/components/markdown/hidden";
import { UntrustedProse } from "@/components/untrusted-text";
import { openFileQuery } from "@/features/files/api";
import { RenderedMarkdown } from "@/features/files/markdown-file";
import { useFileRoot } from "@/features/files/root";
import { useMarkdownView } from "@/features/files/use-markdown-view";
import { skillQueryOptions } from "@/lib/library";
import { RunsCode } from "./runs-code";
import { FrontmatterError } from "./skill-states";
import { UsersList } from "./users-list";

const H = "mb-2 text-xs font-medium text-muted-foreground";

/** SKILL.md under the Overview: always Rendered (the file view follows the toggle). */
function SkillMd() {
  const root = useFileRoot();
  const [, setView] = useMarkdownView();
  const view = useQuery(openFileQuery(root, "SKILL.md")).data?.view;
  const text = view?.kind === "text" ? view.content : undefined;
  const hidden = useMemo(
    () => (text === undefined ? 0 : total(countHidden(splitFrontmatter(text).body))),
    [text],
  );
  if (text === undefined) return null;
  return (
    <section className="space-y-2 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-heading text-base leading-5 font-semibold tracking-[-0.01em]">
          SKILL.md
        </h2>
        <Link {...root.href("SKILL.md")} className="text-[0.8125rem] underline underline-offset-2">
          Open file
        </Link>
      </div>
      {hidden > 0 && (
        <p className="text-[0.8125rem] text-muted-foreground">
          Rendering hides {hidden} {hidden === 1 ? "item" : "items"} ·{" "}
          <Link
            {...root.href("SKILL.md")}
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => setView("source")}
          >
            View source
          </Link>
        </p>
      )}
      <RenderedMarkdown path="SKILL.md" text={text} />
    </section>
  );
}

/** The skill's Overview (path ""): description, Runs code, Used by, then SKILL.md rendered. */
export function SkillOverview({ group, name }: { group: string; name: string }) {
  const detail = useQuery(skillQueryOptions(group, name)).data;
  return (
    <div className="max-w-3xl space-y-4 pb-4">
      {detail?.frontmatterError && <FrontmatterError error={detail.frontmatterError} />}
      {detail?.description && (
        <p className="text-sm">
          <UntrustedProse text={detail.description} />
        </p>
      )}
      {detail && detail.hooks.length > 0 && (
        <section>
          <h2 className={H}>Runs code</h2>
          <RunsCode hooks={detail.hooks} />
        </section>
      )}
      {detail &&
        (detail.users.agents.length > 0 ||
          detail.users.profiles.length > 0 ||
          detail.users.kits.length > 0) && (
          <section>
            <h2 className={H}>Used by</h2>
            <UsersList users={detail.users} />
          </section>
        )}
      <SkillMd />
    </div>
  );
}
