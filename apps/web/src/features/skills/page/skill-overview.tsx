import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { FrontmatterError } from "@/components/frontmatter-error";
import { splitFrontmatter } from "@/components/markdown/frontmatter";
import { countHidden, total } from "@/components/markdown/hidden";
import { UntrustedProse } from "@/components/untrusted-text";
import { openFileQuery } from "@/features/files/api";
import { RenderedMarkdown } from "@/features/files/markdown-file";
import { useFileRoot } from "@/features/files/root";
import { useMarkdownView } from "@/features/files/use-markdown-view";
import { skillQueryOptions } from "@/lib/library";
import { RunsCode } from "./runs-code";
import { type Users, UsersList } from "./users-list";

const H = "mb-2 text-xs font-medium text-muted-foreground";

/** SKILL.md under the Overview: always Rendered (the file view follows the toggle). */
function SkillMd({ hookCount }: { hookCount: number }) {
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
      <RenderedMarkdown path="SKILL.md" text={text} hookCount={hookCount} />
    </section>
  );
}

/** A skill bundled in a profile or kit is used by that one owner, which the facts already name: nothing to add. */
function onlyRepeatsOwner(group: string, u: Users): boolean {
  if (u.agents.length > 0) return false;
  if (group.startsWith("profile:")) {
    return u.kits.length === 0 && u.profiles.length === 1 && u.profiles[0] === group.slice(8);
  }
  if (group.startsWith("kit:")) {
    return u.profiles.length === 0 && u.kits.length === 1 && u.kits[0] === group.slice(4);
  }
  return false;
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
        !onlyRepeatsOwner(group, detail.users) &&
        (detail.users.agents.length > 0 ||
          detail.users.profiles.length > 0 ||
          detail.users.kits.length > 0) && (
          <section>
            <h2 className={H}>Used by</h2>
            <UsersList users={detail.users} />
          </section>
        )}
      <SkillMd hookCount={detail?.hooks.length ?? 0} />
    </div>
  );
}
