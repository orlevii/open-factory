import { ApiError } from "@open-factory/shared";
import { createFileRoute } from "@tanstack/react-router";
import { folderQuery, openFileQuery } from "@/features/files/api";
import { ancestorsOf } from "@/features/files/paths";
import { SkillPage } from "@/features/skills/page/skill-page";
import { isReadableState } from "@/features/skills/readable";
import { skillRoot } from "@/features/skills/skill-root";
import { libraryQueryOptions, skillQueryOptions } from "@/lib/library";

export const Route = createFileRoute("/_app/skills/$group/$name/$")({
  // A hover or focus on a link reads nothing. Every failure is the page's own state (a gone skill included), so
  // nothing here throws notFound().
  loader: async ({ context, params, preload }) => {
    if (preload) return;
    const { group, name } = params;
    const path = params._splat ?? "";
    const qc = context.queryClient;
    const root = skillRoot(group, name, false);
    // The page decides Refresh from the Library list: have it before the first paint (the parent route usually has).
    void qc.ensureQueryData(libraryQueryOptions).catch(() => undefined);
    // An unreadable or gone skill's file routes 409/404: ask for its files only once its detail says it has some.
    const { data: detail, error } = await qc
      .fetchQuery(skillQueryOptions(group, name))
      .then((data) => ({ data, error: undefined }))
      .catch((error: unknown) => ({ data: undefined, error }));
    if (error instanceof ApiError && error.code === "skill_not_found") return;
    if (detail && !isReadableState(detail.state)) return;
    for (const ancestor of ancestorsOf(path)) void qc.prefetchQuery(folderQuery(root, ancestor));
    await qc.fetchQuery(openFileQuery(root, path)).catch(() => undefined);
  },
  component: SkillRoute,
});

function SkillRoute() {
  const { group, name, _splat } = Route.useParams();
  return <SkillPage key={`${group}/${name}`} group={group} name={name} path={_splat ?? ""} />;
}
