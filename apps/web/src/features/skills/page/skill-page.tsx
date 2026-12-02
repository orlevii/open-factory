import { ApiError, type SkillGroupsResponse } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { PageHeader } from "@/components/page-header";
import { visibleControls } from "@/components/untrusted-text";
import { FileBrowser } from "@/features/files/file-browser";
import { nameOf } from "@/features/files/paths";
import { FileRootProvider } from "@/features/files/root";
import { isReadableState } from "@/features/skills/readable";
import { skillRoot } from "@/features/skills/skill-root";
import { libraryQueryOptions, skillQueryOptions, sourceIdOf } from "@/lib/library";
import { SkillFacts } from "./skill-facts";
import { SkillOverview } from "./skill-overview";
import { SkillGone, SkillUnavailable } from "./skill-states";

/** A GitHub source's skill is pinned to a commit; folder, host, profile and kit skills are live. */
const selectPinned = (group: string) => (data: SkillGroupsResponse) =>
  data.groups.some((g) => g.group === group && g.kind === "source" && g.source.kind === "github");

const isGoneError = (e: unknown) => e instanceof ApiError && e.code === "skill_not_found";

export function SkillPage({ group, name, path }: { group: string; name: string; path: string }) {
  // Until the Library list says what the skill is, treat it as pinned: no Refresh to show and then take away.
  const select = useMemo(() => selectPinned(group), [group]);
  const pinned = useQuery({ ...libraryQueryOptions, select }).data ?? true;
  // The loader already asked: a mount refetch would clear a gone error to pending and mount the tree for a moment.
  const detailQuery = useQuery({ ...skillQueryOptions(group, name), retryOnMount: false });
  const detail = detailQuery.data;
  const files = detail?.files;
  const treeFooter =
    files && files.total > files.shown
      ? `Showing ${files.shown.toLocaleString("en-US")} of ${files.total.toLocaleString("en-US")} files`
      : undefined;
  const frontmatterError = detail?.frontmatterError ?? null;
  const forceSource = useMemo(
    () =>
      frontmatterError === null
        ? undefined
        : {
            path: "SKILL.md",
            diagnostics: [
              { line: 1, message: visibleControls(frontmatterError), severity: "error" as const },
            ],
          },
    [frontmatterError],
  );
  const title = visibleControls(name);
  const documentTitle =
    path === "" ? `${title} · Skills` : `${visibleControls(nameOf(path))} · ${title} · Skills`;
  const header = (refresh: ReactNode | null) => (
    <PageHeader
      title={title}
      documentTitle={documentTitle}
      titleClassName="font-mono"
      actions={refresh ?? undefined}
    />
  );
  const lead = (
    <>
      <BackToSkills />
      <SkillFacts group={group} name={name} />
    </>
  );
  const body = (children: ReactNode) => (
    <div className="flex h-svh min-h-0 flex-col">
      {header(null)}
      <div className="@container flex min-h-0 flex-1 flex-col gap-3 px-4 pt-6 pb-4 md:px-6">
        {children}
      </div>
    </div>
  );
  if (isGoneError(detailQuery.error)) return body(<SkillGone />);
  // Its file routes answer 409: no tree and no pane, so no list or file request is made.
  if (detail && !isReadableState(detail.state)) {
    return body(
      <>
        {lead}
        <SkillUnavailable
          detail={detail.stateDetail}
          sourceId={detail.fetchAgain === true ? sourceIdOf(group) : undefined}
        />
      </>,
    );
  }
  return (
    <FileRootProvider root={skillRoot(group, name, pinned)}>
      <FileBrowser
        path={path}
        header={header}
        lead={lead}
        treeFooter={treeFooter}
        overview={<SkillOverview group={group} name={name} />}
        gone={{ when: isGoneError, render: <SkillGone /> }}
        forceSource={forceSource}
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
