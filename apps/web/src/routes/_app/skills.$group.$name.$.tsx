import { createFileRoute } from "@tanstack/react-router";
import { folderQuery, openFileQuery } from "@/features/files/api";
import { ancestorsOf } from "@/features/files/paths";
import { SkillPage } from "@/features/skills/page/skill-page";
import { skillRoot } from "@/features/skills/skill-root";
import { skillQueryOptions } from "@/lib/library";

export const Route = createFileRoute("/_app/skills/$group/$name/$")({
  // A hover or focus on a link reads nothing. Every failure is the page's own state (a gone skill included), so
  // nothing here throws notFound().
  loader: async ({ context, params, preload }) => {
    if (preload) return;
    const { group, name } = params;
    const path = params._splat ?? "";
    const qc = context.queryClient;
    const root = skillRoot(group, name, false);
    for (const ancestor of ancestorsOf(path)) void qc.prefetchQuery(folderQuery(root, ancestor));
    await Promise.allSettled([
      qc.fetchQuery(skillQueryOptions(group, name)),
      qc.fetchQuery(openFileQuery(root, path)),
    ]);
  },
  component: SkillRoute,
});

function SkillRoute() {
  const { group, name, _splat } = Route.useParams();
  return <SkillPage key={`${group}/${name}`} group={group} name={name} path={_splat ?? ""} />;
}
