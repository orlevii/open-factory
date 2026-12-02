import type { SkillGroupsResponse } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PageHeader } from "@/components/page-header";
import { visibleControls } from "@/components/untrusted-text";
import { FileBrowser } from "@/features/files/file-browser";
import { nameOf } from "@/features/files/paths";
import { FileRootProvider } from "@/features/files/root";
import { skillRoot } from "@/features/skills/skill-root";
import { libraryQueryOptions, skillQueryOptions } from "@/lib/library";
import { SkillFacts } from "./skill-facts";
import { SkillOverview } from "./skill-overview";

/** A GitHub source's skill is pinned to a commit; folder, host, profile and kit skills are live. */
const selectPinned = (group: string) => (data: SkillGroupsResponse) =>
  data.groups.some((g) => g.group === group && g.kind === "source" && g.source.kind === "github");

export function SkillPage({ group, name, path }: { group: string; name: string; path: string }) {
  const pinned = useQuery({ ...libraryQueryOptions, select: selectPinned(group) }).data ?? false;
  const files = useQuery(skillQueryOptions(group, name)).data?.files;
  const treeFooter =
    files && files.total > files.shown
      ? `Showing ${files.shown.toLocaleString("en-US")} of ${files.total.toLocaleString("en-US")} files`
      : undefined;
  const title = visibleControls(name);
  const documentTitle =
    path === "" ? `${title} · Skills` : `${visibleControls(nameOf(path))} · ${title} · Skills`;
  return (
    <FileRootProvider root={skillRoot(group, name, pinned)}>
      <FileBrowser
        path={path}
        header={(refresh) => (
          <PageHeader
            title={title}
            documentTitle={documentTitle}
            titleClassName="font-mono"
            actions={refresh ?? undefined}
          />
        )}
        lead={
          <>
            <BackToSkills />
            <SkillFacts group={group} name={name} />
          </>
        }
        treeFooter={treeFooter}
        overview={<SkillOverview group={group} name={name} />}
      />
    </FileRootProvider>
  );
}

function BackToSkills() {
  return (
    <Link
      to="/skills"
      className="w-fit text-[0.8125rem] leading-[1.125rem] text-muted-foreground hover:text-foreground hover:underline"
    >
      ← Skills
    </Link>
  );
}
