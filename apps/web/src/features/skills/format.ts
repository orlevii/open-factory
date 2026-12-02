import type { SkillGroupsResponse } from "@open-factory/shared";

type SkillGroups = SkillGroupsResponse["groups"];

/** "190 agents", with a non-breaking space: only a number and its noun are kept together (spec §10.2). */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Used by 2 agents · 3 profiles · 1 kit", the order the skill page uses, zero kinds left out, or "Not used". */
export function usedByText(kits: number, profiles: number, agents: number): string {
  const parts = [
    ...(agents > 0 ? [count(agents, "agent")] : []),
    ...(profiles > 0 ? [count(profiles, "profile")] : []),
    ...(kits > 0 ? [count(kits, "kit")] : []),
  ];
  return parts.length === 0 ? "Not used" : `Used by ${parts.join(" · ")}`;
}

type SourceFields = {
  kind: "folder" | "github";
  path: string | null;
  repo: string | null;
  subpath: string | null;
  pin: string | null;
};

/** A source's name: the repo and subpath, or the folder path. */
export const sourceLabel = (s: Pick<SourceFields, "kind" | "path" | "repo" | "subpath">) =>
  s.kind === "github"
    ? s.subpath
      ? `${s.repo ?? ""}/${s.subpath}`
      : (s.repo ?? "")
    : (s.path ?? "");

/** The short, muted name of a Library group beside a skill elsewhere ("Host", the source, "profile dev", "kit k1"). */
export function skillGroupLabel(g: SkillGroups[number]): string {
  switch (g.kind) {
    case "host":
      return "Host";
    case "source":
      return sourceLabel(g.source);
    case "profile":
      return `profile ${g.profile}`;
    case "kit":
      return `kit ${g.kit}`;
    case "unknown":
      return "Unknown";
  }
}

/** A GitHub source shows its pin as a short sha (none while it is still being added); a folder is always live. */
export const pinLabel = (s: Pick<SourceFields, "kind" | "pin">) =>
  s.kind === "folder" ? "Live" : s.pin ? s.pin.slice(0, 7) : undefined;
